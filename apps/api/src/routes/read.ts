import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import {
  askRequestSchema,
  claims,
  documentPeople,
  eraNotes,
  geoCohorts,
  geoDistances,
  geoPlaces,
  geoRetracingTrips,
  geoRoutes,
  journeys,
  journeyStops,
  loreItems,
  loreVersions,
  mediaAssets,
  objectMedia,
  objectSources,
  pages,
  persons,
  placeLinks,
  places,
  questionInterest,
  questions,
  questionSubjects,
  sources,
  stories,
  treeUnionLayouts,
  unionChildren,
  unionDisplayOverrides,
  unions,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { LocalDiskStorageAdapter } from '../adapters/storage.js';
import { ALLOWED_SECTIONS, recordUsageEvent } from '../services/usageTracker.js';
import { ApiError } from '../utils/errors.js';
import { writeAuditEvent } from '../services/audit.js';
import {
  isVisibleToAudience,
  projectSourceForAudience,
  projectUnionForAudience,
  sanitizeCitationForViewer,
  type UnionView,
} from '../services/unionProjection.js';
import {
  buildDocumentDetail,
  projectDocumentSummary,
  sortArchiveDocuments,
} from '../services/documentProjection.js';
import { projectOpenQuestionsForPerson } from '../services/questionProjection.js';
import { projectPlaces } from '../services/placeProjection.js';
import { buildTimelineEntries } from '../services/timelineProjection.js';
import {
  canUserAccessAncestorChat,
  chatWithAncestor,
  getAncestorChatMode,
  getPersonaContext,
} from '../services/personaService.js';

export async function registerReadRoutes(app: FastifyInstance, ctx: AppContext) {
  // Dev-only local signed-URL binary handler (for LocalDiskStorageAdapter)
  if (ctx.storage instanceof LocalDiskStorageAdapter) {
    const localStorage = ctx.storage;
    app.addContentTypeParser(/^image\/|^application\/pdf|^application\/octet-stream/, { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });

    app.put('/api/v1/dev-storage/object', { bodyLimit: 50 * 1024 * 1024 }, async (req, reply) => {
      const { path: objPath, exp, sig } = req.query as { path: string; exp: string; sig: string };
      if (!objPath || !exp || !sig || !localStorage.verifySignedUrl('PUT', objPath, Number(exp), sig)) {
        throw new ApiError(403, 'urn:familytree:storage:invalid-signature', 'Forbidden', 'Invalid or expired upload URL.');
      }
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));
      await localStorage.writeObject(objPath, buf);
      return reply.code(200).send({ ok: true });
    });

    app.get('/api/v1/dev-storage/object', async (req, reply) => {
      const { path: objPath, exp, sig } = req.query as { path: string; exp: string; sig: string };
      if (!objPath || !exp || !sig || !localStorage.verifySignedUrl('GET', objPath, Number(exp), sig)) {
        throw new ApiError(403, 'urn:familytree:storage:invalid-signature', 'Forbidden', 'Invalid or expired media URL.');
      }
      const buf = await localStorage.readObject(objPath);
      const ext = objPath.split('.').pop()?.toLowerCase();
      const mime =
        ext === 'webp'
          ? 'image/webp'
          : ext === 'png'
            ? 'image/png'
            : ext === 'pdf'
              ? 'application/pdf'
              : ext === 'zip'
                ? 'application/zip'
                : 'image/jpeg';
      return reply.type(mime).header('Cache-Control', 'private, max-age=300').send(buf);
    });
  }

  // Current authenticated user session info + feature flags
  app.get('/api/v1/me', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const chatMode = await getAncestorChatMode(ctx.db);
    return {
      user,
      features: {
        ancestor_chat: canUserAccessAncestorChat(chatMode, user.role, user.betaFeatures),
        ...(user.role === 'admin' ? { ancestor_chat_mode: chatMode } : {}),
      },
    };
  });

  // GET /api/v1/tree?side=line_a|line_b|both&famous=0|1 (R5 + R8)
  // POST /api/v1/usage/event — lightweight privacy-respecting page_view beacon (NO query/prompt text accepted)
  app.post('/api/v1/usage/event', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const body = (req.body || {}) as { section?: unknown };
    const section = typeof body.section === 'string' ? body.section.trim() : '';
    if (!section || !(ALLOWED_SECTIONS as readonly string[]).includes(section)) {
      return { ok: false };
    }
    await recordUsageEvent(ctx.db, user, {
      eventType: 'page_view',
      section,
    });
    return { ok: true };
  });

  app.get('/api/v1/tree', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as { side?: string; famous?: string };
    const side = query.side === 'line_b' ? 'line_b' : query.side === 'both' ? 'both' : 'line_a';
    const includeFamous = query.famous === '1' || query.famous === 'true';

    let unionRows = await ctx.db
      .select()
      .from(unions)
      .where(
        and(
          ...(side === 'both' ? [] : [eq(unions.side, side)]),
          ne(unions.visibility, 'internal'),
          ...(includeFamous ? [] : [eq(unions.famousOnly, false)]),
        ),
      )
      .orderBy(asc(unions.sortOrder));

    // When side=both, unify line-a-root & line-b-root into one root couple linking both sets of parents
    if (side === 'both') {
      const lineARoot = unionRows.find((u) => u.side === 'line_a' && u.branchClass === 'root' && !u.famousOnly);
      const lineBRoot = unionRows.find((u) => u.side === 'line_b' && u.branchClass === 'root' && !u.famousOnly);
      if (lineARoot && lineBRoot) {
        const lineBParentsId = lineBRoot.fatherUnionId || lineBRoot.motherUnionId;
        unionRows = unionRows
          .filter((u) => u.id !== lineBRoot.id)
          .map((u) =>
            u.id === lineARoot.id
              ? { ...u, motherUnionId: u.motherUnionId || lineBParentsId }
              : u,
          );
      }
    }

    const [allPersonRows, allUnionClaims, allSources, allUnionChildren, allLayouts, allOverrides] =
      await Promise.all([
        ctx.db
          .select()
          .from(persons)
          .where(
            and(
              ne(persons.visibility, 'internal'),
              ...(includeFamous ? [] : [eq(persons.famousRelative, false)]),
            ),
          )
          .orderBy(asc(persons.sortOrder)),
        ctx.db.select().from(claims).where(and(eq(claims.subjectType, 'union'), eq(claims.status, 'live'))),
        ctx.db.select().from(sources),
        ctx.db.select().from(unionChildren).where(eq(unionChildren.status, 'live')),
        ctx.db.select().from(treeUnionLayouts),
        ctx.db.select().from(unionDisplayOverrides),
      ]);

    const peopleById = Object.fromEntries(allPersonRows.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));
    const layoutByUnionId = new Map<string, (typeof allLayouts)[number]>();
    for (const l of allLayouts) {
      if (side === 'both' || l.treeSide === side) {
        layoutByUnionId.set(l.unionId, l);
      }
    }
    const overrideByUnionId = new Map<string, (typeof allOverrides)[number]>();
    for (const ov of allOverrides) {
      if (ov.audience === 'family') overrideByUnionId.set(ov.unionId, ov);
    }

    const projectedUnions: UnionView[] = [];
    for (const u of unionRows) {
      const proj = projectUnionForAudience({
        union: u,
        claims: allUnionClaims,
        sourcesById,
        unionChildren: allUnionChildren,
        peopleById,
        layout: layoutByUnionId.get(u.id),
        override: overrideByUnionId.get(u.id),
        audience: 'family',
        includeFamous,
      });
      if (proj) projectedUnions.push(proj);
    }

    return {
      side,
      famous: includeFamous,
      unions: projectedUnions,
      people: peopleById,
    };
  });

  // GET /api/v1/people?side=&branch=&q=&famous=0|1 (R5 + R8)
  app.get('/api/v1/people', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as { side?: string; branch?: string; q?: string; famous?: string };
    const includeFamous = query.famous === '1' || query.famous === 'true';

    const rows = await ctx.db
      .select()
      .from(persons)
      .where(
        and(
          ne(persons.visibility, 'internal'),
          ...(query.side === 'line_a' || query.side === 'line_b' ? [eq(persons.side, query.side)] : []),
          ...(query.branch ? [eq(persons.branch, query.branch)] : []),
          ...(includeFamous ? [] : [eq(persons.famousRelative, false)]),
        ),
      )
      .orderBy(asc(persons.sortOrder), asc(persons.displayName));

    const q = query.q?.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (p) =>
            p.displayName.toLowerCase().includes(q) ||
            (p.maidenName && p.maidenName.toLowerCase().includes(q)) ||
            p.branch.toLowerCase().includes(q) ||
            (p.birthPlace && p.birthPlace.toLowerCase().includes(q)),
        )
      : rows;

    return { items: filtered, total: filtered.length };
  });

  // GET /api/v1/people/:slug — full profile with claims, residences, signed gallery, stories, questions (R4, R5, Spec 1.2)
  app.get('/api/v1/people/:slug', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { slug } = req.params as { slug: string };

    const [person] = await ctx.db
      .select()
      .from(persons)
      .where(and(eq(persons.id, slug), ne(persons.visibility, 'internal')))
      .limit(1);

    if (!person) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', `Person "${slug}" not found.`);
    }
    void recordUsageEvent(ctx.db, user, {
      eventType: 'person_view',
      section: 'people',
      entityType: 'person',
      entityId: person.id,
    });

    const [
      liveClaims,
      personStories,
      personQuestions,
      mediaLinks,
      srcLinks,
      personUnions,
      allUnionClaims,
      allSources,
      allUnionChildren,
      allPeople,
      allLayouts,
      allOverrides,
    ] = await Promise.all([
      ctx.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.subjectType, 'person'),
            eq(claims.subjectId, slug),
            eq(claims.status, 'live'),
            ne(claims.visibility, 'internal'),
          ),
        ),
      ctx.db
        .select()
        .from(stories)
        .where(and(eq(stories.personId, slug), ne(stories.visibility, 'internal')))
        .orderBy(asc(stories.sortOrder)),
      ctx.db
        .select()
        .from(questions)
        .where(eq(questions.askToPersonId, slug))
        .orderBy(asc(questions.sortOrder)),
      ctx.db
        .select()
        .from(objectMedia)
        .where(and(eq(objectMedia.objectType, 'person'), eq(objectMedia.objectId, slug)))
        .orderBy(asc(objectMedia.sortOrder)),
      ctx.db
        .select()
        .from(objectSources)
        .where(and(eq(objectSources.objectType, 'person'), eq(objectSources.objectId, slug))),
      ctx.db.select().from(unions).where(ne(unions.visibility, 'internal')),
      ctx.db.select().from(claims).where(and(eq(claims.subjectType, 'union'), eq(claims.status, 'live'))),
      ctx.db.select().from(sources),
      ctx.db.select().from(unionChildren).where(eq(unionChildren.status, 'live')),
      ctx.db.select().from(persons).where(ne(persons.visibility, 'internal')),
      ctx.db.select().from(treeUnionLayouts),
      ctx.db.select().from(unionDisplayOverrides),
    ]);

    const allSourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));
    const allPeopleById = Object.fromEntries(allPeople.map((p) => [p.id, p]));
    const layoutByUnionId = new Map(allLayouts.map((l) => [l.unionId, l]));
    const overrideByUnionId = new Map(
      allOverrides.filter((ov) => ov.audience === 'family').map((ov) => [ov.unionId, ov]),
    );

    // Filter person claims strictly by audience-visible source (U4/U5)
    const audienceClaims = liveClaims.filter(
      (c) =>
        isVisibleToAudience(c.visibility, 'family') &&
        projectSourceForAudience(allSourcesById[c.sourceId], 'family') !== null,
    );

    const relatedSourceIds = Array.from(
      new Set([...srcLinks.map((s) => s.sourceId), ...audienceClaims.map((c) => c.sourceId)]),
    );
    const sourceRows = relatedSourceIds
      .map((sid) => allSourcesById[sid])
      .filter((s): s is (typeof allSources)[number] => Boolean(s && projectSourceForAudience(s, 'family')));
    const sourcesById = Object.fromEntries(sourceRows.map((s) => [s.id, s]));

    const mediaIds = mediaLinks.map((m) => m.mediaId);
    const mediaRows = mediaIds.length
      ? await ctx.db
          .select()
          .from(mediaAssets)
          .where(and(inArray(mediaAssets.id, mediaIds), eq(mediaAssets.status, 'live'), ne(mediaAssets.visibility, 'internal')))
      : [];

    const gallery = await Promise.all(
      mediaRows.map(async (m) => ({
        ...m,
        url: m.rehostable && (m.derivedPath || m.gcsPath) ? await ctx.storage.getSignedReadUrl(m.derivedPath || m.gcsPath!, 15) : null,
        original_url: m.rehostable && m.gcsPath ? await ctx.storage.getSignedReadUrl(m.gcsPath, 15) : null,
      })),
    );

    const residences = audienceClaims.filter((c) => c.field === 'residence');
    const partnerUnions = personUnions
      .filter((u) => u.partnerAId === slug || u.partnerBId === slug)
      .sort((a, b) => a.layoutOrder - b.layoutOrder || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));

    const families: UnionView[] = [];
    const relatedPeopleSummary: Record<string, { id: string; displayName: string; confidence: string }> = {};

    for (const u of partnerUnions) {
      const proj = projectUnionForAudience({
        union: u,
        claims: allUnionClaims,
        sourcesById: allSourcesById,
        unionChildren: allUnionChildren,
        peopleById: allPeopleById,
        layout: layoutByUnionId.get(u.id),
        override: overrideByUnionId.get(u.id),
        audience: 'family',
        includeFamous: true,
      });
      if (!proj) continue;
      families.push(proj);
      for (const pid of [proj.partnerAId, proj.partnerBId, ...proj.children.map((c) => c.personId)]) {
        if (pid && allPeopleById[pid]) {
          relatedPeopleSummary[pid] = {
            id: pid,
            displayName: allPeopleById[pid].displayName,
            confidence: allPeopleById[pid].confidence,
          };
        }
      }
    }

    const unresolvedChildren = allUnionChildren
      .filter(
        (lnk) =>
          lnk.anchorPersonId === slug &&
          lnk.unionId === null &&
          isVisibleToAudience(lnk.visibility, 'family') &&
          Boolean(allPeopleById[lnk.childPersonId]),
      )
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((lnk) => ({
        personId: lnk.childPersonId,
        displayName: allPeopleById[lnk.childPersonId].displayName,
        relationship: lnk.relationship,
        tier: lnk.tier,
      }));

    // Spec 1.2-views §5.3: Per-person "What we don't know yet" open-question block (projection-fed)
    const [allQs, allQSubjects, allQInterest] = await Promise.all([
      ctx.db.select().from(questions),
      ctx.db.select().from(questionSubjects),
      ctx.db.select().from(questionInterest),
    ]);
    const openQuestions = projectOpenQuestionsForPerson({
      personId: slug,
      questions: allQs,
      subjects: allQSubjects,
      interestRows: allQInterest,
      peopleById: allPeopleById,
      viewerUserId: user.id,
      audience: 'family',
    });

    // Spec 1.2-views §9: "Show in tree" placement info (no extra DB call needed)
    const placedInUnion = families.length > 0 || Boolean(person.childOfUnionId);
    const allPlacedFamousOnly = families.length > 0 && partnerUnions.every((u) => u.famousOnly);
    const treePlacement = {
      placed: placedInUnion,
      side: person.side,
      famous_only: person.famousRelative || allPlacedFamousOnly,
    };

    // Spec 1.5 §11.1: "The Line Through You" — shortest visible parent-child chain down to root couple
    const ROOT_PEOPLE = new Set(['alex-vance', 'sam-reed']);
    const unionById = new Map(personUnions.map((u) => [u.id, u]));
    const childrenByParent = new Map<string, string[]>();
    const addChildEdge = (parentId: string | null | undefined, childId: string) => {
      if (!parentId || !allPeopleById[parentId] || !allPeopleById[childId]) return;
      const list = childrenByParent.get(parentId);
      if (list) {
        if (!list.includes(childId)) list.push(childId);
      } else {
        childrenByParent.set(parentId, [childId]);
      }
    };
    for (const lnk of allUnionChildren) {
      if (!isVisibleToAudience(lnk.visibility, 'family')) continue;
      if (lnk.unionId) {
        const u = unionById.get(lnk.unionId);
        if (u) {
          addChildEdge(u.partnerAId, lnk.childPersonId);
          addChildEdge(u.partnerBId, lnk.childPersonId);
        }
      } else if (lnk.anchorPersonId) {
        addChildEdge(lnk.anchorPersonId, lnk.childPersonId);
      }
    }
    // Also honor direct childOfUnionId links on non-internal people
    for (const p of allPeople) {
      if (p.childOfUnionId) {
        const u = unionById.get(p.childOfUnionId);
        if (u) {
          addChildEdge(u.partnerAId, p.id);
          addChildEdge(u.partnerBId, p.id);
        }
      }
    }

    let lineToRoot: Array<{ id: string; displayName: string; year: string | null; tier: string }> = [];
    let viewerRelationship: string | null = null;

    const formatDirectAncestorLabel = (steps: number, name: string): string => {
      if (steps === 1) return `your parent (${name.split(' ')[0]})`;
      if (steps === 2) return 'your grandparent';
      if (steps === 3) return 'your great-grandparent';
      const nth = steps - 2;
      const suffix = nth % 10 === 1 && nth % 100 !== 11 ? 'st' : nth % 10 === 2 && nth % 100 !== 12 ? 'nd' : nth % 10 === 3 && nth % 100 !== 13 ? 'rd' : 'th';
      return `your ${nth}${suffix} great-grandparent`;
    };

    if (!ROOT_PEOPLE.has(slug)) {
      const queue: string[][] = [[slug]];
      const visited = new Set<string>([slug]);
      while (queue.length > 0) {
        const path = queue.shift()!;
        const curr = path[path.length - 1];
        if (path.length > 1 && ROOT_PEOPLE.has(curr)) {
          lineToRoot = path.map((pid) => {
            const p = allPeopleById[pid];
            return {
              id: p.id,
              displayName: p.displayName,
              year: p.birthDate ? p.birthDate.slice(0, 4) : null,
              tier: p.confidence,
            };
          });
          const steps = path.length - 1;
          viewerRelationship =
            steps === 1 ? 'your parent' : formatDirectAncestorLabel(steps, allPeopleById[slug]?.displayName || '');
          break;
        }
        if (path.length >= 12) continue;
        for (const nextId of childrenByParent.get(curr) || []) {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push([...path, nextId]);
          }
        }
      }
    }

    return {
      person,
      claims: audienceClaims.map((c) => ({
        ...c,
        source: projectSourceForAudience(allSourcesById[c.sourceId], 'family'),
      })),
      residences: residences.map((c) => ({
        ...c,
        source: projectSourceForAudience(allSourcesById[c.sourceId], 'family'),
      })),
      sources: sourceRows.map((s) => ({
        ...s,
        citation: sanitizeCitationForViewer(s.familyCitation || s.citation) || 'Family archive source',
      })),
      gallery,
      stories: personStories.map((st) => ({
        ...st,
        sourceLine: sanitizeCitationForViewer(st.sourceLine) || '',
      })),
      questions: personQuestions,
      open_questions: openQuestions,
      tree_placement: treePlacement,
      line_to_root: lineToRoot,
      viewer_relationship: viewerRelationship,
      families,
      unresolved_children: unresolvedChildren,
      related_people: relatedPeopleSummary,
      unions: families,
    };
  });

  // GET /api/v1/stories (includes signed evidence media for each story)
  app.get('/api/v1/stories', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as { side?: string; person?: string };
    const rows = await ctx.db
      .select()
      .from(stories)
      .where(
        and(
          ne(stories.visibility, 'internal'),
          ...(query.side === 'line_a' || query.side === 'line_b' ? [eq(stories.side, query.side)] : []),
          ...(query.person ? [eq(stories.personId, query.person)] : []),
        ),
      )
      .orderBy(asc(stories.sortOrder));

    const storyIds = rows.map((r) => r.id);
    const links = storyIds.length
      ? await ctx.db
          .select()
          .from(objectMedia)
          .where(and(eq(objectMedia.objectType, 'story'), inArray(objectMedia.objectId, storyIds)))
          .orderBy(asc(objectMedia.sortOrder))
      : [];

    const mediaIds = Array.from(new Set(links.map((l) => l.mediaId)));
    const mediaRows = mediaIds.length
      ? await ctx.db
          .select()
          .from(mediaAssets)
          .where(
            and(
              inArray(mediaAssets.id, mediaIds),
              eq(mediaAssets.status, 'live'),
              ne(mediaAssets.visibility, 'internal'),
            ),
          )
      : [];

    const mediaById = new Map(
      await Promise.all(
        mediaRows.map(async (m) => [
          m.id,
          {
            ...m,
            url:
              m.rehostable && (m.derivedPath || m.gcsPath)
                ? await ctx.storage.getSignedReadUrl(m.derivedPath || m.gcsPath!, 15)
                : null,
          },
        ] as const),
      ),
    );

    const mediaByStory = new Map<string, Array<ReturnType<typeof mediaById.get>>>();
    for (const l of links) {
      const m = mediaById.get(l.mediaId);
      if (!m) continue;
      const list = mediaByStory.get(l.objectId) || [];
      list.push(m);
      mediaByStory.set(l.objectId, list);
    }

    return {
      items: rows.map((r) => ({
        ...r,
        sourceLine: sanitizeCitationForViewer(r.sourceLine) || '',
        media: mediaByStory.get(r.id) || [],
      })),
    };
  });

  // GET /api/v1/documentary — Private signed URL for the family documentary inside Stories
  app.get('/api/v1/documentary', async (req) => {
    await ctx.authService.authenticateUser(req);
    try {
      const videoUrl = await ctx.storage.getSignedReadUrl('documentary/family_documentary_1080p.mp4', 60);
      const srtUrl = await ctx.storage.getSignedReadUrl('documentary/family_documentary.srt', 60);
      return {
        available: true,
        title: 'How Our Lines Came Together',
        subtitle: 'A Family Archive Documentary · Archival documentary · Every photo real, every claim graded',
        videoUrl,
        srtUrl,
      };
    } catch {
      return { available: false };
    }
  });

  app.get('/api/v1/stories/:slug', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { slug } = req.params as { slug: string };
    const [story] = await ctx.db
      .select()
      .from(stories)
      .where(and(eq(stories.id, slug), ne(stories.visibility, 'internal')))
      .limit(1);
    if (!story) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', `Story "${slug}" not found.`);
    }
    void recordUsageEvent(ctx.db, user, {
      eventType: 'story_view',
      section: 'stories',
      entityType: 'story',
      entityId: story.id,
    });
    const links = await ctx.db
      .select()
      .from(objectMedia)
      .where(and(eq(objectMedia.objectType, 'story'), eq(objectMedia.objectId, slug)))
      .orderBy(asc(objectMedia.sortOrder));
    const mediaRows = links.length
      ? await ctx.db
          .select()
          .from(mediaAssets)
          .where(
            and(
              inArray(mediaAssets.id, links.map((l) => l.mediaId)),
              eq(mediaAssets.status, 'live'),
              ne(mediaAssets.visibility, 'internal'),
            ),
          )
      : [];
    const media = await Promise.all(
      mediaRows.map(async (m) => ({
        ...m,
        url: m.rehostable && (m.derivedPath || m.gcsPath) ? await ctx.storage.getSignedReadUrl(m.derivedPath || m.gcsPath!, 15) : null,
      })),
    );
    return { story, media };
  });

  // GET /api/v1/pages/:slug
  app.get('/api/v1/pages/:slug', async (req) => {
    await ctx.authService.authenticateUser(req);
    const { slug } = req.params as { slug: string };
    const [page] = await ctx.db.select().from(pages).where(eq(pages.slug, slug)).limit(1);
    if (!page) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', `Page "${slug}" not found.`);
    }
    return { page };
  });

  // GET /api/v1/journeys
  app.get('/api/v1/journeys', async (req) => {
    await ctx.authService.authenticateUser(req);
    const journeyRows = await ctx.db
      .select()
      .from(journeys)
      .where(ne(journeys.visibility, 'internal'))
      .orderBy(asc(journeys.sortOrder));
    const stopRows = await ctx.db.select().from(journeyStops).orderBy(asc(journeyStops.sortOrder));
    const stopsByJourney = new Map<string, typeof stopRows>();
    for (const s of stopRows) {
      const list = stopsByJourney.get(s.journeyId) || [];
      list.push(s);
      stopsByJourney.set(s.journeyId, list);
    }
    return {
      items: journeyRows.map((j) => ({
        ...j,
        stops: (stopsByJourney.get(j.id) || []).map((st) => ({
          ...st,
          lat: st.located && st.lat !== null ? Number(st.lat) : null,
          lng: st.located && st.lng !== null ? Number(st.lng) : null,
        })),
      })),
    };
  });

  // GET /api/v1/geography — Origins, Ports, Normal-Life Cohorts, Compression Distances & Retracing Trips
  app.get('/api/v1/geography', async (req) => {
    await ctx.authService.authenticateUser(req);
    const [places, routes, cohorts, distances, retracingTrips] = await Promise.all([
      ctx.db.select().from(geoPlaces).orderBy(asc(geoPlaces.sortOrder)),
      ctx.db.select().from(geoRoutes).orderBy(asc(geoRoutes.sortOrder)),
      ctx.db.select().from(geoCohorts).orderBy(asc(geoCohorts.sortOrder)),
      ctx.db.select().from(geoDistances).orderBy(asc(geoDistances.sortOrder)),
      ctx.db.select().from(geoRetracingTrips).orderBy(asc(geoRetracingTrips.sortOrder)),
    ]);

    return {
      places: places.map((p) => ({
        ...p,
        lat: p.displayRule !== 'side-list-only' && p.lat !== null ? Number(p.lat) : null,
        lng: p.displayRule !== 'side-list-only' && p.lng !== null ? Number(p.lng) : null,
      })),
      routes,
      cohorts,
      distances: distances.map((d) => ({
        ...d,
        km: Number(d.km),
        miles: Number(d.miles),
      })),
      retracing_trips: retracingTrips,
    };
  });

  // GET /api/v1/lore
  app.get('/api/v1/lore', async (req) => {
    await ctx.authService.authenticateUser(req);
    const items = await ctx.db
      .select()
      .from(loreItems)
      .where(ne(loreItems.visibility, 'internal'))
      .orderBy(asc(loreItems.sortOrder));
    const versions = await ctx.db.select().from(loreVersions).orderBy(asc(loreVersions.sortOrder));
    const verByItem = new Map<string, typeof versions>();
    for (const v of versions) {
      const list = verByItem.get(v.loreItemId) || [];
      list.push(v);
      verByItem.set(v.loreItemId, list);
    }
    return {
      items: items.map((l) => ({
        ...l,
        versions: verByItem.get(l.id) || [],
      })),
    };
  });

  // GET /api/v1/questions (includes Spec 1.2 rests_on_md, settles_it_md, interest_count, viewer_has_interest)
  app.get('/api/v1/questions', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const query = req.query as { status?: string; askTo?: string };
    const [rows, interestRows] = await Promise.all([
      ctx.db.select().from(questions).orderBy(asc(questions.sortOrder)),
      ctx.db.select().from(questionInterest),
    ]);
    const countByQ = new Map<string, number>();
    const viewerSet = new Set<string>();
    for (const r of interestRows) {
      countByQ.set(r.questionId, (countByQ.get(r.questionId) || 0) + 1);
      if (r.userId === user.id) viewerSet.add(r.questionId);
    }
    const filtered = rows
      .filter((q) => {
        if (query.status && q.status !== query.status) return false;
        if (query.askTo && q.askTo.toLowerCase() !== query.askTo.toLowerCase()) return false;
        return true;
      })
      .map((q) => ({
        ...q,
        interest_count: countByQ.get(q.id) || 0,
        viewer_has_interest: viewerSet.has(q.id),
      }));
    const openCount = rows.filter((q) => q.status === 'open').length;
    const answeredCount = rows.filter((q) => q.status === 'answered').length;
    return { items: filtered, open_count: openCount, answered_count: answeredCount, total: rows.length };
  });

  // POST /api/v1/questions/:id/interest — Idempotent "I want to know too" toggle (§5.3)
  app.post('/api/v1/questions/:id/interest', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { id } = req.params as { id: string };
    const [q] = await ctx.db.select().from(questions).where(eq(questions.id, id)).limit(1);
    if (!q) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Question not found.');
    }
    if (q.status !== 'open') {
      throw new ApiError(422, 'urn:familytree:question:closed', 'Question Not Open', 'Interest can only be registered on open questions.');
    }
    await ctx.db
      .insert(questionInterest)
      .values({ questionId: id, userId: user.id })
      .onConflictDoNothing();
    await writeAuditEvent(ctx.db, {
      actorType: 'user',
      actorId: user.id,
      action: 'question.interest_add',
      entityType: 'question',
      entityId: id,
    });
    const rows = await ctx.db.select().from(questionInterest).where(eq(questionInterest.questionId, id));
    return { question_id: id, interest_count: rows.length, viewer_has_interest: true };
  });

  // DELETE /api/v1/questions/:id/interest — Remove "I want to know too" marker (§5.3)
  app.delete('/api/v1/questions/:id/interest', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { id } = req.params as { id: string };
    await ctx.db
      .delete(questionInterest)
      .where(and(eq(questionInterest.questionId, id), eq(questionInterest.userId, user.id)));
    await writeAuditEvent(ctx.db, {
      actorType: 'user',
      actorId: user.id,
      action: 'question.interest_remove',
      entityType: 'question',
      entityId: id,
    });
    const rows = await ctx.db.select().from(questionInterest).where(eq(questionInterest.questionId, id));
    return { question_id: id, interest_count: rows.length, viewer_has_interest: false };
  });

  // GET /api/v1/archive — Spec 1.2-views §4.3: Family-visible Archive document wall (projection-fed)
  app.get('/api/v1/archive', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as {
      person?: string;
      side?: string;
      type?: string;
      decade?: string;
      q?: string;
      sort?: string;
    };

    const [allMedia, allDocPeople, allObjMedia, allPeople, allSources] = await Promise.all([
      ctx.db.select().from(mediaAssets),
      ctx.db.select().from(documentPeople),
      ctx.db.select().from(objectMedia),
      ctx.db.select().from(persons),
      ctx.db.select().from(sources),
    ]);
    const peopleById = Object.fromEntries(allPeople.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));

    let docs = allMedia
      .map((m) =>
        projectDocumentSummary({
          media: m,
          docPeople: allDocPeople,
          objectMediaLinks: allObjMedia,
          peopleById,
          sourcesById,
          audience: 'family',
        }),
      )
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    // Facets computed strictly from visible docs (V6)
    const facets = {
      types: Array.from(new Set(docs.map((d) => d.document_type).filter(Boolean))).sort(),
      decades: Array.from(new Set(docs.map((d) => d.document_date?.decade).filter((n): n is number => typeof n === 'number'))).sort((a, b) => a - b),
      people: Array.from(
        new Map(
          docs.flatMap((d) => d.linked_people.map((p) => [p.person_id, { id: p.person_id, name: p.display_name }])),
        ).values(),
      ).sort((a, b) => a.name.localeCompare(b.name)),
    };

    if (query.person) {
      docs = docs.filter((d) => d.linked_people.some((p) => p.person_id === query.person));
    }
    if (query.side && (query.side === 'line_a' || query.side === 'line_b')) {
      docs = docs.filter((d) => d.sides.includes(query.side!));
    }
    if (query.type) {
      docs = docs.filter((d) => d.document_type === query.type);
    }
    if (query.decade) {
      const dec = Number(query.decade);
      docs = docs.filter((d) => d.document_date?.decade === dec);
    }
    if (query.q && query.q.trim()) {
      const needle = query.q.trim().toLowerCase();
      docs = docs.filter(
        (d) =>
          d.title.toLowerCase().includes(needle) ||
          d.caption_md.toLowerCase().includes(needle) ||
          d.linked_people.some((p) => p.display_name.toLowerCase().includes(needle)),
      );
    }

    const sorted = sortArchiveDocuments(docs, query.sort);

    // Sign thumbnails only for rehostable assets with gcsPath
    const mediaById = Object.fromEntries(allMedia.map((m) => [m.id, m]));
    const items = await Promise.all(
      sorted.map(async (d) => {
        const raw = mediaById[d.id];
        let thumbnail_url: string | null = null;
        if (d.rehostable && raw?.gcsPath && !d.mime_type.includes('pdf')) {
          try {
            thumbnail_url = await ctx.storage.getSignedReadUrl(raw.derivedPath || raw.gcsPath, 900);
          } catch {
            thumbnail_url = null;
          }
        }
        return { ...d, thumbnail_url };
      }),
    );

    return { items, total: items.length, facets };
  });

  // GET /api/v1/archive/:slug — Spec 1.2-views §4.3: Document viewer payload with scan + parsed text + side list
  app.get('/api/v1/archive/:slug', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { slug } = req.params as { slug: string };
    void recordUsageEvent(ctx.db, user, {
      eventType: 'document_view',
      section: 'archive',
      entityType: 'document',
      entityId: slug,
    });

    const [allMedia, allDocPeople, allObjMedia, allPeople, allSources] = await Promise.all([
      ctx.db.select().from(mediaAssets),
      ctx.db.select().from(documentPeople),
      ctx.db.select().from(objectMedia),
      ctx.db.select().from(persons),
      ctx.db.select().from(sources),
    ]);
    const peopleById = Object.fromEntries(allPeople.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));

    const allSummaries = allMedia
      .map((m) =>
        projectDocumentSummary({
          media: m,
          docPeople: allDocPeople,
          objectMediaLinks: allObjMedia,
          peopleById,
          sourcesById,
          audience: 'family',
        }),
      )
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    const summary = allSummaries.find((d) => d.id === slug);
    const rawMedia = allMedia.find((m) => m.id === slug);
    if (!summary || !rawMedia) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Archive document not found.');
    }

    let scan_url: string | null = null;
    if (summary.rehostable && rawMedia.gcsPath) {
      try {
        scan_url = await ctx.storage.getSignedReadUrl(rawMedia.gcsPath, 900);
      } catch {
        scan_url = null;
      }
    }

    const detail = buildDocumentDetail({
      summary,
      media: rawMedia,
      sourcesById,
      allProjectedDocs: allSummaries,
      audience: 'family',
    });

    return { ...detail, scan_url };
  });

  // GET /api/v1/places — Spec 1.2-views Release 2 (§7.3): Normalized Places + cluster counts + unlocated list
  app.get('/api/v1/places', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as { side?: string; kind?: string; person?: string };

    const [pRows, linkRows, gpRows, peopleRows, sourceRows, mediaRows] = await Promise.all([
      ctx.db.select().from(places),
      ctx.db.select().from(placeLinks),
      ctx.db.select().from(geoPlaces),
      ctx.db.select().from(persons),
      ctx.db.select().from(sources),
      ctx.db.select().from(mediaAssets),
    ]);

    const peopleById = Object.fromEntries(peopleRows.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(sourceRows.map((s) => [s.id, s]));
    const mediaById = Object.fromEntries(mediaRows.map((m) => [m.id, m]));

    const projected = projectPlaces({
      places: pRows,
      placeLinks: linkRows,
      geoPlaces: gpRows,
      peopleById,
      sourcesById,
      mediaById,
      audience: 'family',
      filters: {
        side: query.side || undefined,
        kind: query.kind || undefined,
        person: query.person || undefined,
      },
    });

    const allVis = [...projected.located, ...projected.unlocated];
    const facets = {
      kinds: Array.from(new Set(allVis.flatMap((p) => Object.keys(p.counts_by_kind)))).sort(),
      people: Array.from(
        new Map(
          allVis
            .flatMap((p) => p.person_ids)
            .filter((id) => peopleById[id] && isVisibleToAudience(peopleById[id].visibility, 'family'))
            .map((id) => [id, { id, name: peopleById[id].displayName }]),
        ).values(),
      ).sort((a, b) => a.name.localeCompare(b.name)),
    };

    return {
      located: projected.located,
      unlocated: projected.unlocated,
      total_located: projected.located.length,
      total_unlocated: projected.unlocated.length,
      facets,
    };
  });

  // GET /api/v1/places/:slug — Spec 1.2-views Release 2 (§7.3): Place panel payload
  app.get('/api/v1/places/:slug', async (req) => {
    await ctx.authService.authenticateUser(req);
    const { slug } = req.params as { slug: string };

    const [pRows, linkRows, gpRows, peopleRows, sourceRows, mediaRows] = await Promise.all([
      ctx.db.select().from(places),
      ctx.db.select().from(placeLinks),
      ctx.db.select().from(geoPlaces),
      ctx.db.select().from(persons),
      ctx.db.select().from(sources),
      ctx.db.select().from(mediaAssets),
    ]);

    const peopleById = Object.fromEntries(peopleRows.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(sourceRows.map((s) => [s.id, s]));
    const mediaById = Object.fromEntries(mediaRows.map((m) => [m.id, m]));

    const projected = projectPlaces({
      places: pRows,
      placeLinks: linkRows,
      geoPlaces: gpRows,
      peopleById,
      sourcesById,
      mediaById,
      audience: 'family',
    });

    const summary = [...projected.located, ...projected.unlocated].find((p) => p.id === slug);
    if (!summary) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Place not found.');
    }

    // Build visible parent chain (town -> county -> region -> country)
    const placeById = Object.fromEntries(
      pRows.filter((p) => isVisibleToAudience(p.visibility, 'family')).map((p) => [p.id, p]),
    );
    const parentChain: Array<{ id: string; name: string; place_type: string }> = [];
    let cur = summary.parent_place_id ? placeById[summary.parent_place_id] : undefined;
    const seen = new Set<string>([summary.id]);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parentChain.push({ id: cur.id, name: cur.name, place_type: cur.placeType });
      cur = cur.parentPlaceId ? placeById[cur.parentPlaceId] : undefined;
    }

    return {
      ...summary,
      parent_chain: parentChain,
      entries: projected.entriesByPlaceId.get(summary.id) || [],
    };
  });

  // GET /api/v1/timeline — Spec 1.2-views Release 2 (§8.3): Chronological stream from projections only
  app.get('/api/v1/timeline', async (req) => {
    await ctx.authService.authenticateUser(req);
    const query = req.query as {
      person?: string;
      side?: string;
      branch?: string;
      types?: string;
      from?: string;
      to?: string;
      order?: string;
    };

    const [
      peopleRows,
      unionRows,
      claimRows,
      sourceRows,
      childRows,
      layoutRows,
      overrideRows,
      mediaRows,
      docPeopleRows,
      omRows,
      qRows,
      qSubjRows,
      eraRows,
    ] = await Promise.all([
      ctx.db.select().from(persons),
      ctx.db.select().from(unions),
      ctx.db.select().from(claims),
      ctx.db.select().from(sources),
      ctx.db.select().from(unionChildren),
      ctx.db.select().from(treeUnionLayouts),
      ctx.db.select().from(unionDisplayOverrides),
      ctx.db.select().from(mediaAssets),
      ctx.db.select().from(documentPeople),
      ctx.db.select().from(objectMedia),
      ctx.db.select().from(questions),
      ctx.db.select().from(questionSubjects),
      ctx.db.select().from(eraNotes),
    ]);

    const peopleById = Object.fromEntries(peopleRows.map((p) => [p.id, p]));
    const sourcesById = Object.fromEntries(sourceRows.map((s) => [s.id, s]));
    const layoutByUnion = new Map(layoutRows.map((l) => [l.unionId, l]));
    const overrideByUnion = new Map(
      overrideRows.filter((o) => o.audience === 'family').map((o) => [o.unionId, o]),
    );

    const projectedUnions: UnionView[] = unionRows
      .map((u) =>
        projectUnionForAudience({
          union: u,
          claims: claimRows,
          sourcesById,
          unionChildren: childRows,
          peopleById,
          layout: layoutByUnion.get(u.id),
          override: overrideByUnion.get(u.id),
          audience: 'family',
        }),
      )
      .filter((u): u is UnionView => Boolean(u));

    const projectedDocs = mediaRows
      .map((m) =>
        projectDocumentSummary({
          media: m,
          docPeople: docPeopleRows,
          objectMediaLinks: omRows,
          peopleById,
          sourcesById,
          audience: 'family',
        }),
      )
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    const types = query.types ? query.types.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
    const entries = buildTimelineEntries({
      people: peopleRows,
      projectedUnions,
      claims: claimRows,
      documents: projectedDocs,
      questions: qRows,
      questionSubjects: qSubjRows,
      eraNotes: eraRows,
      sourcesById,
      audience: 'family',
      filters: {
        person: query.person || undefined,
        side: query.side || undefined,
        branch: query.branch || undefined,
        types,
        from: query.from || undefined,
        to: query.to || undefined,
        order: query.order === 'desc' ? 'desc' : 'asc',
      },
    });

    const minYear = entries.length ? Math.min(...entries.map((e) => e.year)) : null;
    const maxYear = entries.length ? Math.max(...entries.map((e) => e.year)) : null;
    const facets = {
      people: peopleRows
        .filter((p) => isVisibleToAudience(p.visibility, 'family'))
        .map((p) => ({ id: p.id, name: p.displayName }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      branches: Array.from(
        new Set(peopleRows.filter((p) => isVisibleToAudience(p.visibility, 'family')).map((p) => p.branch)),
      ).sort(),
    };

    return { items: entries, total: entries.length, bounds: { min_year: minYear, max_year: maxYear }, facets };
  });

  // GET /api/v1/media/:id/url (§7.1 — 404 for citation-only assets; visibility check; staged check)
  app.get('/api/v1/media/:id/url', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const { id } = req.params as { id: string };
    const [asset] = await ctx.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), ne(mediaAssets.visibility, 'internal')))
      .limit(1);

    if (!asset || !asset.rehostable || !asset.gcsPath) {
      throw new ApiError(404, 'urn:familytree:media:unavailable', 'Not Found', 'Media binary is not available.');
    }
    if (asset.status === 'staged' && user.role !== 'admin' && asset.uploadedBy !== user.id) {
      throw new ApiError(403, 'urn:familytree:auth:forbidden', 'Forbidden', 'Staged media is not visible prior to approval.');
    }
    if (asset.status !== 'live' && asset.status !== 'staged') {
      throw new ApiError(404, 'urn:familytree:media:unavailable', 'Not Found', 'Media asset is not live.');
    }

    const url = await ctx.storage.getSignedReadUrl(asset.derivedPath || asset.gcsPath, 15);
    return { url, expires_in_seconds: 900 };
  });

  // GET /api/v1/search?q=&types=&tier=&famous=0|1 (§11 — R5 enforced in search_documents)
  app.get('/api/v1/search', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const query = req.query as { q?: string; types?: string; tier?: string; famous?: string };
    const q = query.q?.trim() || '';
    if (!q) return { items: [], total: 0 };
    void recordUsageEvent(ctx.db, user, { eventType: 'search' });

    const includeFamous = query.famous === '1' || query.famous === 'true';
    const types = query.types
      ? query.types
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const normalize = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    const normQ = normalize(q);
    const tokens = normQ.split(' ').filter(Boolean);

    // Fetch audience-safe rows from search_documents and perform deterministic
    // diacritic/whitespace-insensitive token matching (fixes D-11 full-name search).
    const allRows = await ctx.dbHandle.queryRaw<{
      entity_type: string;
      entity_id: string;
      title: string;
      body: string | null;
      snippet: string;
      side: string | null;
      branch: string | null;
      tier: string | null;
    }>(
      `
      SELECT
        entity_type,
        entity_id,
        title,
        body,
        left(coalesce(body, ''), 220) AS snippet,
        side,
        branch,
        tier
      FROM search_documents
      WHERE ($1::boolean = true OR famous_only = false)
        AND ($2::text[] IS NULL OR entity_type::text = ANY($2::text[]))
        AND ($3::text IS NULL OR tier::text = $3::text)
      `,
      [includeFamous, types.length ? types : null, query.tier || null],
    );

    const scored = allRows
      .map((r) => {
        const normTitle = normalize(r.title || '');
        const normBody = normalize(r.body || '');
        const hay = `${normTitle} ${normBody}`;
        const matchesAll = tokens.every((tok) => hay.includes(tok));
        if (!matchesAll) return null;

        const isPerson = r.entity_type === 'person';
        let score = 5;
        if (normTitle === normQ && isPerson) score = 0;
        else if (normTitle === normQ) score = 1;
        else if (isPerson && normTitle.startsWith(normQ)) score = 2;
        else if (isPerson && tokens.every((tok) => normTitle.includes(tok))) score = 3;
        else if (normTitle.includes(normQ) || tokens.every((tok) => normTitle.includes(tok))) score = 4;

        return {
          entity_type: r.entity_type,
          entity_id: r.entity_id,
          title: r.title,
          snippet: r.snippet,
          side: r.side,
          branch: r.branch,
          tier: r.tier,
          rank: score,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title))
      .slice(0, 40);

    return { items: scored, total: scored.length };
  });

  // POST /api/v1/ask — Grounded GenAI Natural-Language Chat (SSE streaming + JSON fallback, rate-limited)
  app.post('/api/v1/ask', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = await ctx.authService.authenticateUser(req);
    const parsed = askRequestSchema.parse(req.body);
    void recordUsageEvent(ctx.db, user, { eventType: 'ask_ai' });
    const wantsStream = req.headers.accept?.includes('text/event-stream');

    if (wantsStream) {
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Robots-Tag': 'noindex',
      });

      const result = await ctx.ragService.streamAnswer(
        parsed.question,
        parsed.history,
        parsed.famous,
        (delta) => {
          reply.raw.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`);
        },
      );

      reply.raw.write(
        `event: done\ndata: ${JSON.stringify({ citations: result.citations, mode: result.mode })}\n\n`,
      );
      reply.raw.end();
      return reply;
    }

    const result = await ctx.ragService.streamAnswer(parsed.question, parsed.history, parsed.famous, () => {});
    return result;
  });

  // GET /api/v1/people/:slug/chat-context — Eligibility, header metadata & tailored starter prompts
  app.get('/api/v1/people/:slug/chat-context', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    const mode = await getAncestorChatMode(ctx.db);
    if (!canUserAccessAncestorChat(mode, user.role, user.betaFeatures)) {
      throw new ApiError(
        403,
        'urn:familytree:feature:disabled',
        'Feature Not Enabled',
        'Ancestor conversations are currently in prototype review.',
      );
    }
    const { slug } = req.params as { slug: string };
    return getPersonaContext(ctx.db, ctx.ai, slug);
  });

  // POST /api/v1/people/:slug/chat — Ephemeral first-person ancestor simulation (20 turns / hour)
  app.post(
    '/api/v1/people/:slug/chat',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (req) => {
      const user = await ctx.authService.authenticateUser(req);
      const mode = await getAncestorChatMode(ctx.db);
      if (!canUserAccessAncestorChat(mode, user.role, user.betaFeatures)) {
        throw new ApiError(
          403,
          'urn:familytree:feature:disabled',
          'Feature Not Enabled',
          'Ancestor conversations are currently in prototype review.',
        );
      }

      const { slug } = req.params as { slug: string };
      void recordUsageEvent(ctx.db, user, {
        eventType: 'persona_chat',
        section: 'people',
        entityType: 'person',
        entityId: slug,
      });
      const body = (req.body || {}) as {
        messages?: Array<{ role?: unknown; content?: unknown }>;
      };

      if (!Array.isArray(body.messages) || body.messages.length === 0) {
        throw new ApiError(400, 'urn:familytree:validation:messages', 'Bad Request', 'messages array is required.');
      }
      if (body.messages.length > 24) {
        throw new ApiError(400, 'urn:familytree:validation:messages', 'Bad Request', 'Conversation history exceeds maximum length.');
      }

      const cleaned: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (const m of body.messages) {
        if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
          throw new ApiError(400, 'urn:familytree:validation:messages', 'Bad Request', 'Each message must have role ("user" | "assistant") and string content.');
        }
        const trimmed = m.content.trim();
        if (!trimmed) continue;
        if (m.role === 'user' && trimmed.length > 1000) {
          throw new ApiError(400, 'urn:familytree:validation:message-length', 'Bad Request', 'Message must be 1,000 characters or fewer.');
        }
        cleaned.push({ role: m.role, content: trimmed.slice(0, 3000) });
      }

      if (cleaned.length === 0 || cleaned[cleaned.length - 1].role !== 'user') {
        throw new ApiError(400, 'urn:familytree:validation:messages', 'Bad Request', 'The latest message must be from the user.');
      }

      return chatWithAncestor(ctx.db, ctx.ai, slug, cleaned);
    },
  );
}
