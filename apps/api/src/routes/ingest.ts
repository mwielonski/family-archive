import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import {
  bulkIngestBundleSchema,
  claims,
  documentPeople,
  eraNotes,
  geoCohorts,
  geoDistances,
  geoPlaces,
  geoRetracingTrips,
  geoRoutes,
  ingestClaimSchema,
  ingestJourneySchema,
  ingestLoreSchema,
  ingestMediaMetadataSchema,
  ingestPageSchema,
  ingestPersonSchema,
  ingestQuestionSchema,
  ingestSourceSchema,
  ingestStorySchema,
  ingestUnionSchema,
  journeys,
  journeyStops,
  lintClaim,
  lintJourneyStop,
  lintSourcesRequired,
  lintTextForPrices,
  loreItems,
  loreVersions,
  mediaAssets,
  objectMedia,
  objectSources,
  pages,
  persons,
  placeLinks,
  places,
  questions,
  questionSubjects,
  reconciliationFlags,
  sources,
  stories,
  treeUnionLayouts,
  unionChildren,
  unions,
  type LintViolation,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { ApiError } from '../utils/errors.js';
import { canonicalHash } from '../utils/hash.js';
import { writeAuditEvent } from '../services/audit.js';

function assertNoViolations(violations: LintViolation[]) {
  if (violations.length > 0) {
    throw new ApiError(
      422,
      'urn:familytree:validation:lint-failed',
      'Content Invariant Violation',
      `Failed ${violations.length} content rule check(s): ${violations.map((v) => `[${v.rule}] ${v.field}: ${v.message}`).join('; ')}`,
      violations,
    );
  }
}

export async function registerIngestRoutes(app: FastifyInstance, ctx: AppContext) {
  // Encapsulated scope: unconditionally enforce dual-factor Agent auth on EVERY ingest route (§5.5)
  app.addHook('preHandler', async (req) => {
    await ctx.authService.authenticateAgent(req);
  });

  // Helper: link object_sources (R2)
  async function syncObjectSources(objectType: string, objectId: string, sourceIds: string[]) {
    if (sourceIds.length === 0) return;
    await ctx.db
      .delete(objectSources)
      .where(and(eq(objectSources.objectType, objectType), eq(objectSources.objectId, objectId)));
    for (const sourceId of Array.from(new Set(sourceIds))) {
      await ctx.db
        .insert(objectSources)
        .values({ objectType, objectId, sourceId })
        .onConflictDoNothing();
    }
  }

  // PUT /api/v1/ingest/sources/:slug
  app.put('/api/v1/ingest/sources/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    const parsed = ingestSourceSchema.parse({ ...(req.body as object), id: slug });
    const hash = canonicalHash(parsed);

    const [existing] = await ctx.db.select().from(sources).where(eq(sources.id, slug)).limit(1);
    const ifMatch = req.headers['if-match'];
    if (existing && ifMatch && ifMatch !== existing.versionHash) {
      throw new ApiError(409, 'urn:familytree:concurrency:mismatch', 'Conflict', 'Version hash mismatch.', {
        current_hash: existing.versionHash,
      });
    }
    if (existing && existing.versionHash === hash) {
      return { id: slug, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(sources)
      .values({
        id: parsed.id,
        type: parsed.type,
        title: parsed.title,
        citation: parsed.citation,
        url: parsed.url ?? null,
        suppliedBy: parsed.supplied_by,
        suppliedAt: parsed.supplied_at ?? null,
        mediaId: parsed.media_id ?? null,
        notesMd: parsed.notes_md,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: sources.id,
        set: {
          type: parsed.type,
          title: parsed.title,
          citation: parsed.citation,
          url: parsed.url ?? null,
          suppliedBy: parsed.supplied_by,
          suppliedAt: parsed.supplied_at ?? null,
          mediaId: parsed.media_id ?? null,
          notesMd: parsed.notes_md,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'source.upsert',
      entityType: 'source',
      entityId: slug,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });

    return { id: slug, version_hash: hash, created: !existing, unchanged: false };
  });

  // Helper: upsert person (used by both PUT and bulk)
  async function upsertPerson(rawBody: unknown, ifMatch?: string) {
    const parsed = ingestPersonSchema.parse(rawBody);
    const violations: LintViolation[] = [
      ...lintTextForPrices(parsed.bio_md, 'bio_md'),
      ...lintTextForPrices(parsed.birth_place, 'birth_place'),
      ...lintTextForPrices(parsed.death_place, 'death_place'),
    ];
    if (parsed.sources.length === 0 && parsed.claims.length === 0) {
      violations.push(...lintSourcesRequired(parsed.sources, 'sources'));
    }
    parsed.claims.forEach((c, idx) => {
      violations.push(...lintClaim(c, `claims[${idx}]`));
    });
    assertNoViolations(violations);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(persons).where(eq(persons.id, parsed.id)).limit(1);
    if (existing && ifMatch && ifMatch !== existing.versionHash) {
      throw new ApiError(409, 'urn:familytree:concurrency:mismatch', 'Conflict', 'Version hash mismatch.', {
        current_hash: existing.versionHash,
      });
    }
    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true, skipped_user_owned: [] as string[] };
    }

    // R7: respect locked_fields set by approved submissions
    const locked = new Set(existing?.lockedFields ?? []);
    const skipped: string[] = [];
    const pick = <T,>(field: string, incoming: T, current: T | undefined): T => {
      if (existing && locked.has(field)) {
        skipped.push(field);
        return current as T;
      }
      return incoming;
    };

    await ctx.db
      .insert(persons)
      .values({
        id: parsed.id,
        side: parsed.side,
        branch: parsed.branch,
        displayName: parsed.display_name,
        maidenName: parsed.maiden_name ?? null,
        birthDate: parsed.birth_date ?? null,
        birthDatePrecision: parsed.birth_date_precision,
        birthPlace: parsed.birth_place ?? null,
        deathDate: parsed.death_date ?? null,
        deathDatePrecision: parsed.death_date_precision,
        deathPlace: parsed.death_place ?? null,
        living: parsed.living,
        confidence: parsed.confidence,
        bioMd: parsed.bio_md,
        childOfUnionId: parsed.child_of_union_id ?? null,
        famousRelative: parsed.famous_relative,
        visibility: parsed.visibility,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: persons.id,
        set: {
          side: parsed.side,
          branch: pick('branch', parsed.branch, existing?.branch),
          displayName: pick('display_name', parsed.display_name, existing?.displayName),
          maidenName: pick('maiden_name', parsed.maiden_name ?? null, existing?.maidenName),
          birthDate: pick('birth_date', parsed.birth_date ?? null, existing?.birthDate),
          birthDatePrecision: pick('birth_date_precision', parsed.birth_date_precision, existing?.birthDatePrecision),
          birthPlace: pick('birth_place', parsed.birth_place ?? null, existing?.birthPlace),
          deathDate: pick('death_date', parsed.death_date ?? null, existing?.deathDate),
          deathDatePrecision: pick('death_date_precision', parsed.death_date_precision, existing?.deathDatePrecision),
          deathPlace: pick('death_place', parsed.death_place ?? null, existing?.deathPlace),
          living: pick('living', parsed.living, existing?.living),
          confidence: parsed.confidence,
          bioMd: pick('bio_md', parsed.bio_md, existing?.bioMd),
          childOfUnionId: parsed.child_of_union_id ?? null,
          famousRelative: parsed.famous_relative,
          visibility: parsed.visibility,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await syncObjectSources('person', parsed.id, parsed.sources);

    // Embedded claims
    for (const c of parsed.claims) {
      const claimHash = canonicalHash({ ...c, subject_type: 'person', subject_id: parsed.id });
      const existingClaims = await ctx.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.subjectType, 'person'),
            eq(claims.subjectId, parsed.id),
            eq(claims.versionHash, claimHash),
          ),
        )
        .limit(1);
      if (existingClaims.length === 0) {
        await ctx.db.insert(claims).values({
          ...(c.id ? { id: c.id } : {}),
          subjectType: 'person',
          subjectId: parsed.id,
          field: c.field,
          valueJson: c.value_json,
          tier: c.tier,
          isInference: c.is_inference,
          sourceId: c.source_id,
          visibility: c.visibility,
          status: c.status,
          supersedesId: c.supersedes_id ?? null,
          createdBy: c.created_by,
          versionHash: claimHash,
        });
      }
    }

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'person.upsert',
      entityType: 'person',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
      detail: skipped.length ? { skipped_user_owned: skipped } : {},
    });

    await ctx.indexer.reindexPerson(parsed.id);

    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false, skipped_user_owned: skipped };
  }

  app.put('/api/v1/ingest/people/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertPerson({ ...(req.body as object), id: slug }, req.headers['if-match'] as string | undefined);
  });

  async function upsertUnion(rawBody: unknown, ifMatch?: string) {
    const parsed = ingestUnionSchema.parse(rawBody);
    const violations = [
      ...lintSourcesRequired(parsed.sources, 'sources'),
      ...lintTextForPrices(parsed.note_md, 'note_md'),
      ...lintTextForPrices(parsed.marriage_line, 'marriage_line'),
    ];
    assertNoViolations(violations);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(unions).where(eq(unions.id, parsed.id)).limit(1);
    if (existing && ifMatch && ifMatch !== existing.versionHash) {
      throw new ApiError(409, 'urn:familytree:concurrency:mismatch', 'Conflict', 'Version hash mismatch.', {
        current_hash: existing.versionHash,
      });
    }
    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(unions)
      .values({
        id: parsed.id,
        side: parsed.side,
        branchClass: parsed.branch_class,
        partnerAId: parsed.partner_a_id ?? null,
        partnerBId: parsed.partner_b_id ?? null,
        unknownLabel: parsed.unknown_label ?? null,
        marriageLine: parsed.marriage_line,
        noteMd: parsed.note_md,
        childrenText: parsed.children_text,
        directChildId: parsed.direct_child_id ?? null,
        fatherUnionId: parsed.father_union_id ?? null,
        motherUnionId: parsed.mother_union_id ?? null,
        famousOnly: parsed.famous_only,
        visibility: parsed.visibility,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: unions.id,
        set: {
          side: parsed.side,
          branchClass: parsed.branch_class,
          partnerAId: parsed.partner_a_id ?? null,
          partnerBId: parsed.partner_b_id ?? null,
          unknownLabel: parsed.unknown_label ?? null,
          marriageLine: parsed.marriage_line,
          noteMd: parsed.note_md,
          childrenText: parsed.children_text,
          directChildId: parsed.direct_child_id ?? null,
          fatherUnionId: parsed.father_union_id ?? null,
          motherUnionId: parsed.mother_union_id ?? null,
          famousOnly: parsed.famous_only,
          visibility: parsed.visibility,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await syncObjectSources('union', parsed.id, parsed.sources);
    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'union.upsert',
      entityType: 'union',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });
    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false };
  }

  app.put('/api/v1/ingest/unions/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertUnion({ ...(req.body as object), id: slug }, req.headers['if-match'] as string | undefined);
  });

  async function upsertStory(rawBody: unknown, ifMatch?: string, skipR3 = false) {
    const parsed = ingestStorySchema.parse(rawBody);
    assertNoViolations([
      ...lintSourcesRequired(parsed.sources, 'sources'),
      ...(skipR3 ? [] : lintTextForPrices(parsed.body_md, 'body_md')),
    ]);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(stories).where(eq(stories.id, parsed.id)).limit(1);
    if (existing && ifMatch && ifMatch !== existing.versionHash) {
      throw new ApiError(409, 'urn:familytree:concurrency:mismatch', 'Conflict', 'Version hash mismatch.');
    }
    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(stories)
      .values({
        id: parsed.id,
        side: parsed.side,
        branchLabel: parsed.branch_label,
        title: parsed.title,
        bodyMd: parsed.body_md,
        sourceLine: parsed.source_line,
        personId: parsed.person_id ?? null,
        visibility: parsed.visibility,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: stories.id,
        set: {
          side: parsed.side,
          branchLabel: parsed.branch_label,
          title: parsed.title,
          bodyMd: parsed.body_md,
          sourceLine: parsed.source_line,
          personId: parsed.person_id ?? null,
          visibility: parsed.visibility,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await syncObjectSources('story', parsed.id, parsed.sources);
    for (const ml of parsed.media_links) {
      await ctx.db
        .insert(objectMedia)
        .values({
          objectType: 'story',
          objectId: parsed.id,
          mediaId: ml.media_id,
          role: ml.role,
          sortOrder: ml.sort_order,
        })
        .onConflictDoNothing();
    }

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'story.upsert',
      entityType: 'story',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });

    await ctx.indexer.indexDocument({
      entityType: 'story',
      entityId: parsed.id,
      title: parsed.title,
      body: [parsed.branch_label, parsed.body_md, parsed.source_line].filter(Boolean).join('\n\n'),
      side: parsed.side,
      branch: parsed.branch_label,
      tier: 'record-verified',
      sourceIds: parsed.sources,
      visibility: parsed.visibility,
    });

    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false };
  }

  app.put('/api/v1/ingest/stories/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertStory({ ...(req.body as object), id: slug }, req.headers['if-match'] as string | undefined);
  });

  async function upsertJourney(rawBody: unknown, skipR3 = false) {
    const parsed = ingestJourneySchema.parse(rawBody);
    const violations: LintViolation[] = [
      ...(parsed.sources.length === 0 && parsed.source_records.length === 0
        ? lintSourcesRequired(parsed.sources, 'sources')
        : []),
      ...(skipR3 ? [] : lintTextForPrices(parsed.narrative_md, 'narrative_md')),
    ];
    parsed.stops.forEach((st, idx) =>
      violations.push(
        ...lintJourneyStop(st, `stops[${idx}]`).filter((v) => !(skipR3 && v.rule === 'R3')),
      ),
    );
    assertNoViolations(violations);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(journeys).where(eq(journeys.id, parsed.id)).limit(1);
    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(journeys)
      .values({
        id: parsed.id,
        title: parsed.title,
        colorHex: parsed.color_hex,
        subjectPersonIds: parsed.subject_person_ids,
        narrativeMd: parsed.narrative_md,
        sourceRecords: parsed.source_records,
        visibility: parsed.visibility,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: journeys.id,
        set: {
          title: parsed.title,
          colorHex: parsed.color_hex,
          subjectPersonIds: parsed.subject_person_ids,
          narrativeMd: parsed.narrative_md,
          sourceRecords: parsed.source_records,
          visibility: parsed.visibility,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await ctx.db.delete(journeyStops).where(eq(journeyStops.journeyId, parsed.id));
    for (const st of parsed.stops) {
      await ctx.db.insert(journeyStops).values({
        ...(st.id ? { id: st.id } : {}),
        journeyId: parsed.id,
        sortOrder: st.sort_order,
        label: st.label,
        placeName: st.place_name,
        placeKind: st.place_kind,
        lat: st.lat != null ? String(st.lat) : null,
        lng: st.lng != null ? String(st.lng) : null,
        located: st.located,
        datesLabel: st.dates_label,
        tier: st.tier,
        noteMd: st.note_md,
      });
    }

    await syncObjectSources('journey', parsed.id, parsed.sources);
    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'journey.upsert',
      entityType: 'journey',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });

    await ctx.indexer.indexDocument({
      entityType: 'journey',
      entityId: parsed.id,
      title: parsed.title,
      body: [
        parsed.narrative_md,
        ...parsed.stops.map((s) => `${s.label} (${s.place_name}, ${s.dates_label}): ${s.note_md}`),
      ]
        .filter(Boolean)
        .join('\n\n'),
      sourceIds: parsed.sources,
      visibility: parsed.visibility,
    });

    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false };
  }

  app.put('/api/v1/ingest/journeys/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertJourney({ ...(req.body as object), id: slug });
  });

  async function upsertLore(rawBody: unknown) {
    const parsed = ingestLoreSchema.parse(rawBody);
    const violations: LintViolation[] = [
      ...lintSourcesRequired(parsed.sources, 'sources'),
      ...lintTextForPrices(parsed.framing_md, 'framing_md'),
    ];
    parsed.versions.forEach((v, i) => {
      violations.push(...lintTextForPrices(v.claim_md, `versions[${i}].claim_md`));
      violations.push(...lintTextForPrices(v.verdict_note_md, `versions[${i}].verdict_note_md`));
    });
    assertNoViolations(violations);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(loreItems).where(eq(loreItems.id, parsed.id)).limit(1);
    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(loreItems)
      .values({
        id: parsed.id,
        title: parsed.title,
        teller: parsed.teller ?? null,
        framingMd: parsed.framing_md,
        relatedPersonIds: parsed.related_person_ids,
        visibility: parsed.visibility,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: loreItems.id,
        set: {
          title: parsed.title,
          teller: parsed.teller ?? null,
          framingMd: parsed.framing_md,
          relatedPersonIds: parsed.related_person_ids,
          visibility: parsed.visibility,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await ctx.db.delete(loreVersions).where(eq(loreVersions.loreItemId, parsed.id));
    for (const v of parsed.versions) {
      await ctx.db.insert(loreVersions).values({
        ...(v.id ? { id: v.id } : {}),
        loreItemId: parsed.id,
        sortOrder: v.sort_order,
        label: v.label,
        claimMd: v.claim_md,
        verdict: v.verdict,
        verdictNoteMd: v.verdict_note_md,
        evidenceForMd: v.evidence_for_md,
        evidenceAgainstMd: v.evidence_against_md,
      });
    }

    await syncObjectSources('lore_item', parsed.id, parsed.sources);
    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'lore.upsert',
      entityType: 'lore_item',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });

    await ctx.indexer.indexDocument({
      entityType: 'lore',
      entityId: parsed.id,
      title: parsed.title,
      body: [
        parsed.framing_md,
        ...parsed.versions.map((v) => `${v.label} (${v.verdict}): ${v.claim_md} ${v.verdict_note_md}`),
      ].join('\n\n'),
      sourceIds: parsed.sources,
      visibility: parsed.visibility,
    });

    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false };
  }

  app.put('/api/v1/ingest/lore/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertLore({ ...(req.body as object), id: slug });
  });

  async function upsertPage(rawBody: unknown) {
    const parsed = ingestPageSchema.parse(rawBody);
    const violations: LintViolation[] = [...lintSourcesRequired(parsed.sources, 'sources')];
    parsed.sections.forEach((s, i) => violations.push(...lintTextForPrices(s.body_md, `sections[${i}].body_md`)));
    assertNoViolations(violations);

    const hash = canonicalHash(parsed);
    const [existing] = await ctx.db.select().from(pages).where(eq(pages.slug, parsed.slug)).limit(1);
    if (existing && existing.versionHash === hash) {
      return { id: parsed.slug, version_hash: hash, created: false, unchanged: true };
    }

    await ctx.db
      .insert(pages)
      .values({
        slug: parsed.slug,
        title: parsed.title,
        subtitle: parsed.subtitle ?? null,
        sections: parsed.sections,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: pages.slug,
        set: {
          title: parsed.title,
          subtitle: parsed.subtitle ?? null,
          sections: parsed.sections,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await syncObjectSources('page', parsed.slug, parsed.sources);
    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'page.upsert',
      entityType: 'page',
      entityId: parsed.slug,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
    });

    await ctx.indexer.indexDocument({
      entityType: 'page',
      entityId: parsed.slug,
      title: parsed.title,
      body: parsed.sections.map((s) => `${s.heading}\n${s.body_md}`).join('\n\n'),
      sourceIds: parsed.sources,
      visibility: 'family',
    });

    return { id: parsed.slug, version_hash: hash, created: !existing, unchanged: false };
  }

  app.put('/api/v1/ingest/pages/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertPage({ ...(req.body as object), slug });
  });

  // Questions upsert — strictly honors R7 (user-owned answer fields NEVER overwritten once set)
  async function upsertQuestion(rawBody: unknown) {
    const parsed = ingestQuestionSchema.parse(rawBody);
    assertNoViolations([
      ...lintSourcesRequired(parsed.sources, 'sources'),
      ...lintTextForPrices(parsed.question_md, 'question_md'),
      ...lintTextForPrices(parsed.answer_md, 'answer_md'),
    ]);

    const [existing] = await ctx.db.select().from(questions).where(eq(questions.id, parsed.id)).limit(1);
    const hasExistingAnswer = Boolean(existing?.answerMd);
    const skippedUserOwned: string[] = [];

    const effectiveAnswerMd = hasExistingAnswer ? existing!.answerMd : (parsed.answer_md ?? null);
    const effectiveAnsweredBy = hasExistingAnswer ? existing!.answeredBy : (parsed.answered_by ?? null);
    const effectiveAnsweredAt = hasExistingAnswer
      ? existing!.answeredAt
      : parsed.answered_at
        ? new Date(parsed.answered_at)
        : null;
    const effectiveStatus = hasExistingAnswer ? existing!.status : parsed.status;

    if (hasExistingAnswer && (parsed.answer_md !== undefined || parsed.status !== existing!.status)) {
      skippedUserOwned.push('answer_md', 'answered_by', 'answered_at', 'status');
    }

    const hash = canonicalHash({
      id: parsed.id,
      ask_to: parsed.ask_to,
      topic: parsed.topic,
      question_md: parsed.question_md,
      sort_order: parsed.sort_order,
      sources: parsed.sources,
      answer_md: effectiveAnswerMd,
      status: effectiveStatus,
    });

    if (existing && existing.versionHash === hash) {
      return { id: parsed.id, version_hash: hash, created: false, unchanged: true, skipped_user_owned: skippedUserOwned };
    }

    await ctx.db
      .insert(questions)
      .values({
        id: parsed.id,
        askTo: parsed.ask_to,
        askToContext: parsed.ask_to_context ?? null,
        askToPersonId: parsed.ask_to_person_id ?? null,
        topic: parsed.topic,
        questionMd: parsed.question_md,
        status: effectiveStatus,
        answerMd: effectiveAnswerMd,
        answeredBy: effectiveAnsweredBy,
        answeredAt: effectiveAnsweredAt,
        answerSourceId: parsed.answer_source_id ?? null,
        sortOrder: parsed.sort_order,
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: questions.id,
        set: {
          askTo: parsed.ask_to,
          askToContext: parsed.ask_to_context ?? null,
          askToPersonId: parsed.ask_to_person_id ?? null,
          topic: parsed.topic,
          questionMd: parsed.question_md,
          status: effectiveStatus,
          answerMd: effectiveAnswerMd,
          answeredBy: effectiveAnsweredBy,
          answeredAt: effectiveAnsweredAt,
          sortOrder: parsed.sort_order,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    await syncObjectSources('question', parsed.id, parsed.sources);
    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'question.upsert',
      entityType: 'question',
      entityId: parsed.id,
      beforeHash: existing?.versionHash ?? null,
      afterHash: hash,
      detail: skippedUserOwned.length ? { skipped_user_owned: skippedUserOwned } : {},
    });

    await ctx.indexer.indexDocument({
      entityType: 'question',
      entityId: parsed.id,
      title: `Question for ${parsed.ask_to}: ${parsed.topic}`,
      body: [parsed.question_md, effectiveAnswerMd ? `Answer: ${effectiveAnswerMd}` : ''].filter(Boolean).join('\n\n'),
      tier: effectiveAnswerMd ? 'family-confirmed' : 'open-lead',
      sourceIds: parsed.sources,
      visibility: 'family',
    });

    return { id: parsed.id, version_hash: hash, created: !existing, unchanged: false, skipped_user_owned: skippedUserOwned };
  }

  app.put('/api/v1/ingest/questions/:slug', async (req) => {
    const { slug } = req.params as { slug: string };
    return upsertQuestion({ ...(req.body as object), id: slug });
  });

  // POST /api/v1/ingest/claims
  app.post('/api/v1/ingest/claims', async (req) => {
    const parsed = ingestClaimSchema.parse(req.body);
    assertNoViolations(lintClaim(parsed, 'claim'));
    const hash = canonicalHash(parsed);

    const [created] = await ctx.db
      .insert(claims)
      .values({
        ...(parsed.id ? { id: parsed.id } : {}),
        subjectType: parsed.subject_type,
        subjectId: parsed.subject_id,
        field: parsed.field,
        valueJson: parsed.value_json,
        tier: parsed.tier,
        isInference: parsed.is_inference,
        sourceId: parsed.source_id,
        visibility: parsed.visibility,
        status: parsed.status,
        supersedesId: parsed.supersedes_id ?? null,
        createdBy: parsed.created_by,
        versionHash: hash,
      })
      .returning();

    if (parsed.supersedes_id) {
      await ctx.db
        .update(claims)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(eq(claims.id, parsed.supersedes_id));
    }

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: 'agent:claude',
      action: 'claim.create',
      entityType: 'claim',
      entityId: created.id,
      afterHash: hash,
    });

    if (parsed.subject_type === 'person') {
      await ctx.indexer.reindexPerson(parsed.subject_id);
    }

    return { id: created.id, version_hash: hash, created: true };
  });

  // POST /api/v1/ingest/media/initiate (§7.2.5)
  app.post('/api/v1/ingest/media/initiate', async (req) => {
    const parsed = ingestMediaMetadataSchema.parse(req.body);
    const skipR3 = (req.headers['x-adjudicated-r3'] as string) === '1';
    if (!skipR3) {
      assertNoViolations([
        ...lintTextForPrices(parsed.caption_md, 'caption_md'),
        ...lintTextForPrices(parsed.transcription_md, 'transcription_md'),
      ]);
    }
    const allLinks = [...parsed.links, ...parsed.object_links];

    const hash = canonicalHash(parsed);

    // Citation-only assets skip binary upload entirely (§7.2.5 #4)
    if (!parsed.rehostable) {
      await ctx.db
        .insert(mediaAssets)
        .values({
          id: parsed.id,
          kind: parsed.kind,
          status: 'live',
          gcsPath: null,
          sha256: null,
          mimeType: parsed.mime_type,
          byteSize: 0,
          captionMd: parsed.caption_md,
          transcriptionMd: parsed.transcription_md ?? null,
          credit: parsed.credit,
          rehostable: false,
          visibility: parsed.visibility,
          uploadedBy: 'agent:claude',
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: mediaAssets.id,
          set: {
            captionMd: parsed.caption_md,
            transcriptionMd: parsed.transcription_md ?? null,
            credit: parsed.credit,
            rehostable: false,
            visibility: parsed.visibility,
            versionHash: hash,
            updatedAt: new Date(),
          },
        });
      for (const link of allLinks) {
        await ctx.db
          .insert(objectMedia)
          .values({
            objectType: link.object_type,
            objectId: link.object_id,
            mediaId: parsed.id,
            role: link.role,
            sortOrder: link.sort_order,
          })
          .onConflictDoNothing();
      }
      await writeAuditEvent(ctx.db, {
        actorType: 'agent',
        actorId: 'agent:claude',
        action: 'media.upsert_citation_only',
        entityType: 'media',
        entityId: parsed.id,
        afterHash: hash,
      });
      return { id: parsed.id, rehostable: false, already_present: true };
    }

    // Dedupe by SHA-256 (§7.2.5 #1)
    if (parsed.sha256) {
      const [dup] = await ctx.db
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.sha256, parsed.sha256), eq(mediaAssets.status, 'live')))
        .limit(1);
      if (dup && dup.id === parsed.id) {
        return { id: parsed.id, already_present: true };
      }
    }

    const gcsPath = `originals/${parsed.id}`;
    await ctx.db
      .insert(mediaAssets)
      .values({
        id: parsed.id,
        kind: parsed.kind,
        status: 'pending',
        gcsPath,
        sha256: parsed.sha256 ?? null,
        mimeType: parsed.mime_type,
        byteSize: parsed.byte_size,
        captionMd: parsed.caption_md,
        transcriptionMd: parsed.transcription_md ?? null,
        credit: parsed.credit,
        rehostable: true,
        visibility: parsed.visibility,
        uploadedBy: 'agent:claude',
        versionHash: hash,
      })
      .onConflictDoUpdate({
        target: mediaAssets.id,
        set: {
          kind: parsed.kind,
          status: 'pending',
          gcsPath,
          sha256: parsed.sha256 ?? null,
          mimeType: parsed.mime_type,
          byteSize: parsed.byte_size,
          captionMd: parsed.caption_md,
          transcriptionMd: parsed.transcription_md ?? null,
          credit: parsed.credit,
          visibility: parsed.visibility,
          versionHash: hash,
          updatedAt: new Date(),
        },
      });

    for (const link of parsed.links) {
      await ctx.db
        .insert(objectMedia)
        .values({
          objectType: link.object_type,
          objectId: link.object_id,
          mediaId: parsed.id,
          role: link.role,
          sortOrder: link.sort_order,
        })
        .onConflictDoNothing();
    }

    const uploadUrl = await ctx.storage.getSignedUploadUrl(gcsPath, parsed.mime_type, 30);
    return { id: parsed.id, upload_url: uploadUrl, already_present: false };
  });

  // POST /api/v1/ingest/media/:id/complete (§7.2.5 #3)
  app.post('/api/v1/ingest/media/:id/complete', async (req) => {
    const { id } = req.params as { id: string };
    const [asset] = await ctx.db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).limit(1);
    if (!asset || !asset.gcsPath) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', `Media asset "${id}" not found.`);
    }

    try {
      const verified = await ctx.storage.verifyAndDerivePreview(
        asset.gcsPath,
        asset.sha256 || '',
        asset.mimeType,
      );
      await ctx.db
        .update(mediaAssets)
        .set({
          status: 'live',
          sha256: verified.sha256,
          byteSize: verified.byteSize,
          derivedPath: verified.derivedPath,
          updatedAt: new Date(),
        })
        .where(eq(mediaAssets.id, id));

      await writeAuditEvent(ctx.db, {
        actorType: 'agent',
        actorId: 'agent:claude',
        action: 'media.complete',
        entityType: 'media',
        entityId: id,
        afterHash: verified.sha256,
      });

      await ctx.indexer.indexDocument({
        entityType: 'media',
        entityId: id,
        title: asset.captionMd.slice(0, 120) || id,
        body: [asset.captionMd, asset.transcriptionMd, asset.credit].filter(Boolean).join('\n\n'),
        tier: 'record-verified',
        visibility: asset.visibility,
      });

      return { id, status: 'live', sha256: verified.sha256, byte_size: verified.byteSize, derived_path: verified.derivedPath };
    } catch (err) {
      await ctx.db
        .update(mediaAssets)
        .set({ status: 'quarantined', updatedAt: new Date() })
        .where(eq(mediaAssets.id, id));
      throw new ApiError(
        422,
        'urn:familytree:media:integrity-failed',
        'Media Verification Failed',
        err instanceof Error ? err.message : 'Media integrity check failed.',
      );
    }
  });

  // POST /api/v1/ingest/bulk (§7.2.2) — allow 50 MB body ONLY on authenticated bulk ingest
  app.post('/api/v1/ingest/bulk', { bodyLimit: 50 * 1024 * 1024 }, async (req) => {
    const bundle = bulkIngestBundleSchema.parse(req.body);

    // Pre-validate duplicate slugs within the same entity type (cross-type slugs are allowed since all tables/indexes key by (entity_type, entity_id))
    const seenByType = new Set<string>();
    const collisions: LintViolation[] = [];
    const registerSlug = (type: string, slug: string) => {
      const key = `${type}:${slug}`;
      if (seenByType.has(key)) {
        collisions.push({
          rule: 'SLUG',
          field: `${type}.${slug}`,
          message: `Duplicate slug "${slug}" within ${type}.`,
        });
      }
      seenByType.add(key);
    };

    bundle.people.forEach((p) => registerSlug('person', p.id));
    bundle.unions.forEach((u) => registerSlug('union', u.id));
    bundle.stories.forEach((s) => registerSlug('story', s.id));
    bundle.journeys.forEach((j) => registerSlug('journey', j.id));
    bundle.lore.forEach((l) => registerSlug('lore', l.id));
    bundle.questions.forEach((q) => registerSlug('question', q.id));
    assertNoViolations(collisions);

    const makeCounter = () => ({ created: 0, updated: 0, unchanged: 0, rejected: [] as Array<{ id: string; reason: string }> });
    const summary = {
      bundle_id: bundle.bundle_id,
      dry_run: bundle.dry_run,
      sources: makeCounter(),
      people: makeCounter(),
      unions: makeCounter(),
      stories: makeCounter(),
      journeys: makeCounter(),
      lore: makeCounter(),
      pages: makeCounter(),
      questions: makeCounter(),
      media: makeCounter(),
    };

    const adjudicatedR3 = new Set(bundle.adjudicated_r3_ids);

    if (bundle.dry_run) {
      // Dry run: lint everything without writing
      const allViolations: LintViolation[] = [];
      bundle.people.forEach((p) => {
        if (!adjudicatedR3.has(p.id)) allViolations.push(...lintTextForPrices(p.bio_md, `people.${p.id}.bio_md`));
        if (p.sources.length === 0 && p.claims.length === 0) {
          allViolations.push(...lintSourcesRequired(p.sources, `people.${p.id}.sources`));
        }
        p.claims.forEach((c, i) => allViolations.push(...lintClaim(c, `people.${p.id}.claims[${i}]`)));
      });
      bundle.stories.forEach((s) => {
        allViolations.push(...lintSourcesRequired(s.sources, `stories.${s.id}.sources`));
        if (!adjudicatedR3.has(s.id)) allViolations.push(...lintTextForPrices(s.body_md, `stories.${s.id}.body_md`));
      });
      bundle.journeys.forEach((j) => {
        j.stops.forEach((st, i) =>
          allViolations.push(
            ...lintJourneyStop(st, `journeys.${j.id}.stops[${i}]`).filter((v) => !(adjudicatedR3.has(j.id) && v.rule === 'R3')),
          ),
        );
      });
      assertNoViolations(allViolations);
      return { ...summary, lint_ok: true };
    }

    const record = (bucket: ReturnType<typeof makeCounter>, res: { created: boolean; unchanged?: boolean }) => {
      if (res.unchanged) bucket.unchanged++;
      else if (res.created) bucket.created++;
      else bucket.updated++;
    };

    // Pass 0: insert media metadata rows first so sources.media_id FKs resolve cleanly
    for (const m of bundle.media) {
      const hash = canonicalHash(m);
      const [existing] = await ctx.db.select().from(mediaAssets).where(eq(mediaAssets.id, m.id)).limit(1);
      if (existing && existing.versionHash === hash) {
        summary.media.unchanged++;
        continue;
      }
      await ctx.db
        .insert(mediaAssets)
        .values({
          id: m.id,
          kind: m.kind,
          status: m.rehostable ? (existing?.status ?? 'pending') : 'live',
          gcsPath: m.rehostable ? `originals/${m.id}` : null,
          sha256: m.sha256 ?? null,
          mimeType: m.mime_type,
          byteSize: m.byte_size,
          captionMd: m.caption_md,
          transcriptionMd: m.transcription_md ?? null,
          credit: m.credit,
          rehostable: m.rehostable,
          visibility: m.visibility,
          uploadedBy: 'agent:claude',
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: mediaAssets.id,
          set: {
            captionMd: m.caption_md,
            transcriptionMd: m.transcription_md ?? null,
            credit: m.credit,
            rehostable: m.rehostable,
            visibility: m.visibility,
            versionHash: hash,
            updatedAt: new Date(),
          },
        });
      for (const link of [...m.links, ...m.object_links]) {
        await ctx.db
          .insert(objectMedia)
          .values({
            objectType: link.object_type,
            objectId: link.object_id,
            mediaId: m.id,
            role: link.role,
            sortOrder: link.sort_order,
          })
          .onConflictDoNothing();
      }
      if (existing) summary.media.updated++;
      else summary.media.created++;
    }

    // Dependency order: sources -> people -> unions -> stories/journeys/lore/pages/questions -> object_sources
    for (const src of bundle.sources) {
      const hash = canonicalHash(src);
      const [existing] = await ctx.db.select().from(sources).where(eq(sources.id, src.id)).limit(1);
      if (existing && existing.versionHash === hash) {
        summary.sources.unchanged++;
        continue;
      }
      await ctx.db
        .insert(sources)
        .values({
          id: src.id,
          type: src.type,
          title: src.title,
          citation: src.citation,
          url: src.url ?? null,
          suppliedBy: src.supplied_by,
          suppliedAt: src.supplied_at ?? null,
          mediaId: src.media_id ?? null,
          notesMd: src.notes_md,
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: sources.id,
          set: {
            type: src.type,
            title: src.title,
            citation: src.citation,
            url: src.url ?? null,
            suppliedBy: src.supplied_by,
            suppliedAt: src.supplied_at ?? null,
            mediaId: src.media_id ?? null,
            notesMd: src.notes_md,
            versionHash: hash,
            updatedAt: new Date(),
          },
        });
      await writeAuditEvent(ctx.db, {
        actorType: 'agent',
        actorId: 'agent:claude',
        action: 'source.upsert',
        entityType: 'source',
        entityId: src.id,
        beforeHash: existing?.versionHash ?? null,
        afterHash: hash,
      });
      if (existing) summary.sources.updated++;
      else summary.sources.created++;
    }

    for (const p of bundle.people) record(summary.people, await upsertPerson(p));
    // Two-pass union upsert so parent union FKs (father_union_id / mother_union_id) resolve regardless of array order
    const unionLinksToApply: Array<{ id: string; father_union_id: string | null; mother_union_id: string | null; hash: string }> = [];
    for (const u of bundle.unions) {
      const fullParsed = ingestUnionSchema.parse(u);
      const fullHash = canonicalHash(fullParsed);
      const [existing] = await ctx.db.select().from(unions).where(eq(unions.id, fullParsed.id)).limit(1);
      if (existing && existing.versionHash === fullHash) {
        summary.unions.unchanged++;
        continue;
      }
      const res = await upsertUnion({ ...fullParsed, father_union_id: null, mother_union_id: null });
      record(summary.unions, res);
      unionLinksToApply.push({
        id: fullParsed.id,
        father_union_id: fullParsed.father_union_id ?? null,
        mother_union_id: fullParsed.mother_union_id ?? null,
        hash: fullHash,
      });
    }
    for (const link of unionLinksToApply) {
      await ctx.db
        .update(unions)
        .set({
          fatherUnionId: link.father_union_id,
          motherUnionId: link.mother_union_id,
          versionHash: link.hash,
          updatedAt: new Date(),
        })
        .where(eq(unions.id, link.id));
    }
    for (const s of bundle.stories) record(summary.stories, await upsertStory(s, undefined, adjudicatedR3.has(s.id)));
    for (const j of bundle.journeys) record(summary.journeys, await upsertJourney(j, adjudicatedR3.has(j.id)));
    for (const l of bundle.lore) record(summary.lore, await upsertLore(l));
    for (const pg of bundle.pages) record(summary.pages, await upsertPage(pg));
    for (const q of bundle.questions) record(summary.questions, await upsertQuestion(q));

    for (const os of bundle.object_sources) {
      await ctx.db
        .insert(objectSources)
        .values({ objectType: os.object_type, objectId: os.object_id, sourceId: os.source_id })
        .onConflictDoNothing();
    }

    await ctx.eventBus.publish('ingest.completed', summary);
    return summary;
  });

  // POST /api/v1/ingest/geography — idempotent geography + normal-life + retracing upsert + RAG reindex
  app.post('/api/v1/ingest/geography', async (req) => {
    const body = req.body as {
      places?: Array<typeof geoPlaces.$inferInsert>;
      routes?: Array<typeof geoRoutes.$inferInsert>;
      cohorts?: Array<typeof geoCohorts.$inferInsert>;
      distances?: Array<typeof geoDistances.$inferInsert>;
      retracing_trips?: Array<typeof geoRetracingTrips.$inferInsert>;
      reindex?: boolean;
    };

    const now = new Date();
    const placesList = body.places || [];
    const routesList = body.routes || [];
    const cohortsList = body.cohorts || [];
    const distancesList = body.distances || [];
    const tripsList = body.retracing_trips || [];

    for (const p of placesList) {
      await ctx.db
        .insert(geoPlaces)
        .values({ ...p, updatedAt: now })
        .onConflictDoUpdate({
          target: geoPlaces.id,
          set: { ...p, updatedAt: now },
        });
    }
    for (const rt of routesList) {
      await ctx.db
        .insert(geoRoutes)
        .values({ ...rt, updatedAt: now })
        .onConflictDoUpdate({
          target: geoRoutes.id,
          set: { ...rt, updatedAt: now },
        });
    }
    for (const c of cohortsList) {
      await ctx.db
        .insert(geoCohorts)
        .values({ ...c, updatedAt: now })
        .onConflictDoUpdate({
          target: geoCohorts.id,
          set: { ...c, updatedAt: now },
        });
    }
    for (const d of distancesList) {
      await ctx.db
        .insert(geoDistances)
        .values({ ...d, updatedAt: now })
        .onConflictDoUpdate({
          target: geoDistances.id,
          set: { ...d, updatedAt: now },
        });
    }
    for (const t of tripsList) {
      await ctx.db
        .insert(geoRetracingTrips)
        .values({ ...t, updatedAt: now })
        .onConflictDoUpdate({
          target: geoRetracingTrips.id,
          set: { ...t, updatedAt: now },
        });
    }

    let indexed = 0;
    if (body.reindex !== false) {
      const res = await ctx.indexer.reindexAll();
      indexed = res.indexed;
    }

    return {
      places: placesList.length,
      routes: routesList.length,
      cohorts: cohortsList.length,
      distances: distancesList.length,
      retracing_trips: tripsList.length,
      indexed,
    };
  });

  // POST /api/v1/ingest/unions-revision — Spec Revision 1.1-unions (§8)
  // Private, idempotent ingest for structural unions, union_children, tree_union_layouts, claims & internal_claims.
  // Enforces U7 (agent NEVER loosens visibility and NEVER sets 'public') and §6.5 (never echoes internal values).
  const UNION_START_KEYS = new Set([
    'ceremony_date',
    'ceremony_place',
    'license_date',
    'license_county',
    'license_case_number',
    'license_detail_id',
    'application_date',
    'filed_date',
    'officiant',
    'record_kind',
    'identity_confidence',
    'display_line',
  ]);
  const UNION_END_KEYS = new Set(['end_date', 'end_reason', 'display_line']);
  const PERSON_NAME_KEYS = new Set(['name', 'name_kind', 'display']);
  const VIS_RANK: Record<string, number> = { internal: 0, family: 1, public: 2 };

  app.post('/api/v1/ingest/unions-revision', async (req) => {
    const body = (req.body || {}) as {
      sources?: Array<{
        id: string;
        type: 'record' | 'document' | 'testimony' | 'publication' | 'web' | 'research-memo';
        title: string;
        citation: string;
        url?: string | null;
        supplied_by: string;
        supplied_at?: string | null;
        notes_md?: string;
        visibility?: 'internal' | 'family' | 'public';
        family_citation?: string | null;
      }>;
      people?: Array<{
        id: string;
        side: 'line_a' | 'line_b';
        branch: string;
        display_name: string;
        maiden_name?: string | null;
        living?: boolean;
        confidence?: 'verified' | 'family' | 'open' | 'unknown';
        bio_md?: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
      }>;
      unions?: Array<{
        id: string;
        side: 'line_a' | 'line_b';
        branch_class: 'pat' | 'mat' | 'mix' | 'root' | 'sib';
        union_type?: 'marriage' | 'partnership' | 'unknown';
        partner_a_id?: string | null;
        partner_b_id?: string | null;
        unknown_label?: string | null;
        direct_child_id?: string | null;
        father_union_id?: string | null;
        mother_union_id?: string | null;
        layout_order?: number;
        sequence_hint?: number | null;
        visibility?: 'internal' | 'family' | 'public';
        clear_legacy_marriage_line?: boolean;
      }>;
      union_children?: Array<{
        link_key: string;
        union_id?: string | null;
        anchor_person_id?: string | null;
        child_person_id: string;
        relationship?: 'biological' | 'adoptive' | 'step' | 'foster' | 'unknown';
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        is_inference?: boolean;
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
        note_md?: string | null;
      }>;
      tree_union_layouts?: Array<{
        tree_side: 'line_a' | 'line_b';
        union_id: string;
        role: 'direct' | 'attached' | 'collateral' | 'root';
        anchor_person_id?: string | null;
        anchor_union_id?: string | null;
        attachment_side?: 'left' | 'right' | null;
        generation?: number | null;
        sort_order?: number;
      }>;
      claims?: Array<{
        claim_key: string;
        subject_type: 'person' | 'union' | 'journey_stop' | 'lore_item';
        subject_id: string;
        field: string;
        value_json: Record<string, unknown>;
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        is_inference?: boolean;
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
      }>;
      internal_claims?: Array<{
        claim_key: string;
        subject_type: 'person' | 'union' | 'journey_stop' | 'lore_item';
        subject_id: string;
        field: string;
        value_json: Record<string, unknown>;
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        is_inference?: boolean;
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
      }>;
      reindex?: boolean;
    };

    const now = new Date();
    const counts = {
      sources: 0,
      people: 0,
      unions: 0,
      union_children: 0,
      tree_union_layouts: 0,
      claims: 0,
      internal_claims: 0,
    };

    // 1. Sources (no public, no loosening)
    for (const s of body.sources || []) {
      const vis = s.visibility || 'family';
      if (vis === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on source "${s.id}".`);
      }
      const [existing] = await ctx.db.select().from(sources).where(eq(sources.id, s.id)).limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on source "${s.id}".`);
      }
      const hash = canonicalHash({ id: s.id, title: s.title, citation: s.citation, vis });
      await ctx.db
        .insert(sources)
        .values({
          id: s.id,
          type: s.type,
          title: s.title,
          citation: s.citation,
          url: s.url ?? null,
          suppliedBy: s.supplied_by,
          suppliedAt: s.supplied_at ?? null,
          notesMd: s.notes_md ?? '',
          visibility: existing ? existing.visibility : vis,
          familyCitation: s.family_citation ?? null,
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: sources.id,
          set: {
            type: s.type,
            title: s.title,
            citation: s.citation,
            url: s.url ?? null,
            notesMd: s.notes_md ?? '',
            familyCitation: s.family_citation ?? existing?.familyCitation ?? null,
            versionHash: hash,
            updatedAt: now,
          },
        });
      counts.sources++;
    }

    // 2. People (no public, no loosening)
    for (const p of body.people || []) {
      const vis = p.visibility || 'family';
      if (vis === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on person "${p.id}".`);
      }
      const [existing] = await ctx.db.select().from(persons).where(eq(persons.id, p.id)).limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on person "${p.id}".`);
      }
      const hash = canonicalHash({ id: p.id, display_name: p.display_name, bio_md: p.bio_md ?? '' });
      await ctx.db
        .insert(persons)
        .values({
          id: p.id,
          side: p.side,
          branch: p.branch,
          displayName: p.display_name,
          maidenName: p.maiden_name ?? null,
          living: p.living ?? false,
          confidence: p.confidence ?? 'family',
          bioMd: p.bio_md ?? '',
          visibility: existing ? existing.visibility : vis,
          sortOrder: p.sort_order ?? 50,
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: persons.id,
          set: {
            displayName: p.display_name,
            maidenName: p.maiden_name ?? existing?.maidenName ?? null,
            branch: p.branch,
            living: p.living ?? existing?.living ?? false,
            confidence: p.confidence ?? existing?.confidence ?? 'family',
            bioMd: p.bio_md ?? existing?.bioMd ?? '',
            versionHash: hash,
            updatedAt: now,
          },
        });
      counts.people++;
    }

    // 3. Unions (structural row only; no public, no loosening)
    for (const u of body.unions || []) {
      const vis = u.visibility || 'family';
      if (vis === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on union "${u.id}".`);
      }
      const [existing] = await ctx.db.select().from(unions).where(eq(unions.id, u.id)).limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on union "${u.id}".`);
      }
      const hash = canonicalHash({ id: u.id, partner_a: u.partner_a_id, partner_b: u.partner_b_id, union_type: u.union_type });
      await ctx.db
        .insert(unions)
        .values({
          id: u.id,
          side: u.side,
          branchClass: u.branch_class,
          unionType: u.union_type ?? 'marriage',
          partnerAId: u.partner_a_id ?? null,
          partnerBId: u.partner_b_id ?? null,
          unknownLabel: u.unknown_label ?? null,
          directChildId: u.direct_child_id ?? null,
          fatherUnionId: u.father_union_id ?? null,
          motherUnionId: u.mother_union_id ?? null,
          layoutOrder: u.layout_order ?? 0,
          sequenceHint: u.sequence_hint ?? null,
          visibility: existing ? existing.visibility : vis,
          marriageLine: u.clear_legacy_marriage_line ? '' : existing?.marriageLine ?? '',
          versionHash: hash,
        })
        .onConflictDoUpdate({
          target: unions.id,
          set: {
            unionType: u.union_type ?? existing?.unionType ?? 'marriage',
            partnerAId: u.partner_a_id !== undefined ? u.partner_a_id : existing?.partnerAId ?? null,
            partnerBId: u.partner_b_id !== undefined ? u.partner_b_id : existing?.partnerBId ?? null,
            unknownLabel: u.unknown_label !== undefined ? u.unknown_label : existing?.unknownLabel ?? null,
            directChildId: u.direct_child_id !== undefined ? u.direct_child_id : existing?.directChildId ?? null,
            layoutOrder: u.layout_order ?? existing?.layoutOrder ?? 0,
            sequenceHint: u.sequence_hint !== undefined ? u.sequence_hint : existing?.sequenceHint ?? null,
            ...(u.clear_legacy_marriage_line ? { marriageLine: '' } : {}),
            versionHash: hash,
            updatedAt: now,
          },
        });
      counts.unions++;
    }

    // 4. Union children (XOR union_id vs anchor_person_id, no public, no loosening)
    for (const lnk of body.union_children || []) {
      const hasUnion = Boolean(lnk.union_id);
      const hasAnchor = Boolean(lnk.anchor_person_id);
      if (hasUnion === hasAnchor) {
        throw new ApiError(422, 'urn:familytree:validation:child-link', 'Validation Failed', `Child link "${lnk.link_key}" must specify exactly one of union_id or anchor_person_id.`);
      }
      const vis = lnk.visibility || 'family';
      if (vis === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on child link "${lnk.link_key}".`);
      }
      const [existing] = await ctx.db
        .select()
        .from(unionChildren)
        .where(eq(unionChildren.linkKey, lnk.link_key))
        .limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on child link "${lnk.link_key}".`);
      }
      await ctx.db
        .insert(unionChildren)
        .values({
          linkKey: lnk.link_key,
          unionId: lnk.union_id ?? null,
          anchorPersonId: lnk.anchor_person_id ?? null,
          childPersonId: lnk.child_person_id,
          relationship: lnk.relationship ?? 'biological',
          tier: lnk.tier,
          isInference: lnk.is_inference ?? false,
          sourceId: lnk.source_id,
          visibility: existing ? existing.visibility : vis,
          sortOrder: lnk.sort_order ?? 0,
          noteMd: lnk.note_md ?? null,
        })
        .onConflictDoUpdate({
          target: unionChildren.linkKey,
          set: {
            unionId: lnk.union_id ?? null,
            anchorPersonId: lnk.anchor_person_id ?? null,
            relationship: lnk.relationship ?? existing?.relationship ?? 'biological',
            tier: lnk.tier,
            isInference: lnk.is_inference ?? false,
            sourceId: lnk.source_id,
            sortOrder: lnk.sort_order ?? 0,
            noteMd: lnk.note_md ?? null,
            updatedAt: now,
          },
        });
      counts.union_children++;
    }

    // 5. Tree union layouts
    for (const l of body.tree_union_layouts || []) {
      if (l.role === 'attached' && !l.anchor_person_id) {
        throw new ApiError(422, 'urn:familytree:validation:layout', 'Validation Failed', `Attached layout for "${l.union_id}" requires anchor_person_id.`);
      }
      const [existing] = await ctx.db
        .select()
        .from(treeUnionLayouts)
        .where(and(eq(treeUnionLayouts.treeSide, l.tree_side), eq(treeUnionLayouts.unionId, l.union_id)))
        .limit(1);
      if (existing) {
        await ctx.db
          .update(treeUnionLayouts)
          .set({
            role: l.role,
            anchorPersonId: l.anchor_person_id ?? null,
            anchorUnionId: l.anchor_union_id ?? null,
            attachmentSide: l.attachment_side ?? null,
            generation: l.generation ?? null,
            sortOrder: l.sort_order ?? 0,
            updatedAt: now,
          })
          .where(eq(treeUnionLayouts.id, existing.id));
      } else {
        await ctx.db.insert(treeUnionLayouts).values({
          treeSide: l.tree_side,
          unionId: l.union_id,
          role: l.role,
          anchorPersonId: l.anchor_person_id ?? null,
          anchorUnionId: l.anchor_union_id ?? null,
          attachmentSide: l.attachment_side ?? null,
          generation: l.generation ?? null,
          sortOrder: l.sort_order ?? 0,
        });
      }
      counts.tree_union_layouts++;
    }

    // 6. Claims & Internal Claims (strict allowlist, no public, no loosening, zero value echo)
    const processClaim = async (
      c: NonNullable<typeof body.claims>[number],
      forceInternal: boolean,
    ) => {
      if (!c.claim_key || !c.tier || !c.source_id) {
        throw new ApiError(422, 'urn:familytree:validation:claim', 'Validation Failed', 'Claim requires claim_key, tier, and source_id.');
      }
      if (c.is_inference && c.tier === 'record-verified') {
        throw new ApiError(422, 'urn:familytree:validation:r1', 'Validation Failed', `Claim "${c.claim_key}" cannot be both inference and record-verified.`);
      }
      if (forceInternal && c.visibility && c.visibility !== 'internal') {
        throw new ApiError(422, 'urn:familytree:visibility:internal-only', 'Validation Failed', `internal_claims item "${c.claim_key}" must have visibility=internal.`);
      }
      const vis = forceInternal ? 'internal' : c.visibility || 'family';
      if (vis === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on claim "${c.claim_key}".`);
      }

      // Allowlist validation on union/name value_json keys (§4.5, §8.3)
      const keys = Object.keys(c.value_json || {});
      const allowlist =
        c.field === 'union.start'
          ? UNION_START_KEYS
          : c.field === 'union.end'
            ? UNION_END_KEYS
            : c.field === 'person.name'
              ? PERSON_NAME_KEYS
              : null;
      if (allowlist) {
        const badKey = keys.find((k) => !allowlist.has(k));
        if (badKey) {
          throw new ApiError(
            422,
            'urn:familytree:validation:claim-key',
            'Validation Failed',
            `Claim "${c.claim_key}" (${c.field}) contains disallowed key "${badKey}".`,
          );
        }
      }

      const [existing] = await ctx.db
        .select()
        .from(claims)
        .where(eq(claims.claimKey, c.claim_key))
        .limit(1);

      // U7: Agent can NEVER loosen visibility of an existing claim
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        await ctx.db
          .insert(reconciliationFlags)
          .values({
            flagKey: `no-loosen:${c.claim_key}`,
            entityType: 'claim',
            entityId: c.claim_key,
            code: 'VISIBILITY_LOOSEN_BLOCKED',
            severity: 'blocking',
            detailMd: `Ingest attempted to loosen visibility of claim ${c.claim_key} (${c.field}).`,
          })
          .onConflictDoNothing();
        throw new ApiError(
          422,
          'urn:familytree:visibility:no-loosen',
          'Visibility Loosening Blocked',
          `Ingest cannot loosen visibility on existing claim "${c.claim_key}" (${c.field}). Use the Admin visibility review flow.`,
        );
      }

      const hash = canonicalHash({
        claim_key: c.claim_key,
        field: c.field,
        value_json: c.value_json,
        tier: c.tier,
        source_id: c.source_id,
      });

      if (existing) {
        if (existing.versionHash === hash) return;
        await ctx.db
          .update(claims)
          .set({
            valueJson: c.value_json,
            tier: c.tier,
            isInference: c.is_inference ?? false,
            sourceId: c.source_id,
            versionHash: hash,
            version: existing.version + 1,
            updatedAt: now,
          })
          .where(eq(claims.id, existing.id));
      } else {
        await ctx.db.insert(claims).values({
          claimKey: c.claim_key,
          subjectType: c.subject_type,
          subjectId: c.subject_id,
          field: c.field,
          valueJson: c.value_json,
          tier: c.tier,
          isInference: c.is_inference ?? false,
          sourceId: c.source_id,
          visibility: vis,
          status: 'live',
          version: 1,
          createdBy: 'agent:claude',
          versionHash: hash,
        });
      }
    };

    for (const c of body.claims || []) {
      await processClaim(c, false);
      counts.claims++;
    }
    for (const c of body.internal_claims || []) {
      await processClaim(c, true);
      counts.internal_claims++;
    }

    if (body.reindex !== false) {
      await ctx.indexer.reindexAll();
    }

    // §6.3: Return counts only — never echo internal claim values
    return { ok: true, counts };
  });

  // POST /api/v1/ingest/views-revision — Spec 1.2-views Release 1 (§11 / §12.1)
  // Additive, idempotent ingest for Archive document metadata, document_people, question fields, and question_subjects.
  // Preserves R7 recorded answers & question_interest user data.
  app.post('/api/v1/ingest/views-revision', async (req) => {
    const body = (req.body || {}) as {
      documents?: Array<{
        id: string;
        in_archive?: boolean;
        document_title?: string | null;
        document_type?:
          | 'certificate'
          | 'obituary'
          | 'letter'
          | 'manifest'
          | 'census'
          | 'naturalization'
          | 'register-page'
          | 'newspaper'
          | 'photo-document'
          | 'other'
          | null;
        document_date?: string | null;
        document_date_precision?: 'day' | 'month' | 'year' | 'circa' | 'before' | 'after' | 'unknown';
        document_date_tier?: 'record-verified' | 'family-confirmed' | 'open-lead' | null;
        document_date_is_inference?: boolean;
        original_language?: string | null;
        transcription_md?: string | null;
        transcription_source_id?: string | null;
        translation_md?: string | null;
        translation_source_id?: string | null;
        visibility?: 'internal' | 'family' | 'public';
      }>;
      document_people?: Array<{
        media_id: string;
        person_id: string;
        role?: 'subject' | 'mentioned' | 'author' | 'informant' | 'other';
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        is_inference?: boolean;
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
      }>;
      questions?: Array<{
        id: string;
        rests_on_md?: string | null;
        settles_it_md?: string | null;
        anchor_date?: string | null;
        anchor_date_precision?: 'day' | 'month' | 'year' | 'circa' | 'before' | 'after' | 'unknown';
      }>;
      question_subjects?: Array<{
        question_id: string;
        person_id: string;
        sort_order?: number;
      }>;
      reindex?: boolean;
    };

    const violations: LintViolation[] = [];
    for (const d of body.documents || []) {
      if (d.visibility === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on document "${d.id}".`);
      }
      if (d.document_date && !d.document_date_tier) {
        violations.push({ rule: 'V2', field: `documents.${d.id}.document_date_tier`, message: 'Document date requires document_date_tier.' });
      }
      if (d.transcription_md?.trim() && !d.transcription_source_id) {
        violations.push({ rule: 'V2', field: `documents.${d.id}.transcription_source_id`, message: 'Transcription requires transcription_source_id.' });
      }
      if (d.translation_md?.trim() && !d.translation_source_id) {
        violations.push({ rule: 'V2', field: `documents.${d.id}.translation_source_id`, message: 'Translation requires translation_source_id.' });
      }
      if (d.transcription_md) violations.push(...lintTextForPrices(d.transcription_md, `documents.${d.id}.transcription_md`));
      if (d.translation_md) violations.push(...lintTextForPrices(d.translation_md, `documents.${d.id}.translation_md`));
    }
    for (const dp of body.document_people || []) {
      if (dp.visibility === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on document_people link.`);
      }
      if (!dp.tier || !dp.source_id) {
        violations.push({ rule: 'V2', field: `document_people.${dp.media_id}:${dp.person_id}`, message: 'document_people link requires tier and source_id.' });
      }
      if (dp.is_inference && dp.tier === 'record-verified') {
        violations.push({ rule: 'R1', field: `document_people.${dp.media_id}:${dp.person_id}`, message: 'Inference cannot be marked record-verified.' });
      }
    }
    for (const q of body.questions || []) {
      if (q.rests_on_md) violations.push(...lintTextForPrices(q.rests_on_md, `questions.${q.id}.rests_on_md`));
      if (q.settles_it_md) violations.push(...lintTextForPrices(q.settles_it_md, `questions.${q.id}.settles_it_md`));
    }
    assertNoViolations(violations);

    const now = new Date();
    const counts = { documents: 0, document_people: 0, questions: 0, question_subjects: 0, flags: 0 };

    // 1. Documents metadata updates
    for (const d of body.documents || []) {
      const [existing] = await ctx.db.select().from(mediaAssets).where(eq(mediaAssets.id, d.id)).limit(1);
      if (!existing) continue;
      if (d.visibility && VIS_RANK[d.visibility] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on document "${d.id}".`);
      }
      await ctx.db
        .update(mediaAssets)
        .set({
          inArchive: d.in_archive ?? existing.inArchive,
          documentTitle: d.document_title !== undefined ? d.document_title : existing.documentTitle,
          documentType: d.document_type !== undefined ? d.document_type : existing.documentType,
          documentDate: d.document_date !== undefined ? d.document_date : existing.documentDate,
          documentDatePrecision: d.document_date_precision ?? existing.documentDatePrecision,
          documentDateTier: d.document_date_tier !== undefined ? d.document_date_tier : existing.documentDateTier,
          documentDateIsInference: d.document_date_is_inference ?? existing.documentDateIsInference,
          originalLanguage: d.original_language !== undefined ? d.original_language : existing.originalLanguage,
          transcriptionMd: d.transcription_md !== undefined ? d.transcription_md : existing.transcriptionMd,
          transcriptionSourceId: d.transcription_source_id !== undefined ? d.transcription_source_id : existing.transcriptionSourceId,
          translationMd: d.translation_md !== undefined ? d.translation_md : existing.translationMd,
          translationSourceId: d.translation_source_id !== undefined ? d.translation_source_id : existing.translationSourceId,
          updatedAt: now,
        })
        .where(eq(mediaAssets.id, d.id));
      counts.documents++;
    }

    // 2. document_people links + reconciliation check against object_media (§12.1)
    for (const dp of body.document_people || []) {
      const role = dp.role ?? 'subject';
      const vis = dp.visibility ?? 'family';
      const [existing] = await ctx.db
        .select()
        .from(documentPeople)
        .where(and(eq(documentPeople.mediaId, dp.media_id), eq(documentPeople.personId, dp.person_id), eq(documentPeople.role, role)))
        .limit(1);
      if (existing) {
        if (VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
          throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on document_people link.`);
        }
        await ctx.db
          .update(documentPeople)
          .set({ tier: dp.tier, isInference: dp.is_inference ?? false, sourceId: dp.source_id, sortOrder: dp.sort_order ?? existing.sortOrder })
          .where(eq(documentPeople.id, existing.id));
      } else {
        await ctx.db.insert(documentPeople).values({
          mediaId: dp.media_id,
          personId: dp.person_id,
          role,
          tier: dp.tier,
          isInference: dp.is_inference ?? false,
          sourceId: dp.source_id,
          visibility: vis,
          sortOrder: dp.sort_order ?? 0,
        });
      }
      counts.document_people++;

      // Check object_media agreement for reconciliation flag (never auto-resolved)
      const [omMatch] = await ctx.db
        .select()
        .from(objectMedia)
        .where(and(eq(objectMedia.mediaId, dp.media_id), eq(objectMedia.objectType, 'person'), eq(objectMedia.objectId, dp.person_id)))
        .limit(1);
      if (!omMatch) {
        await ctx.db
          .insert(reconciliationFlags)
          .values({
            flagKey: `doc-om-mismatch:${dp.media_id}:${dp.person_id}`,
            entityType: 'media',
            entityId: dp.media_id,
            code: 'DOCUMENT_PEOPLE_OBJECT_MEDIA_MISMATCH',
            severity: 'info',
            detailMd: `document_people links ${dp.media_id} to ${dp.person_id} (${role}), which is not in object_media gallery links.`,
          })
          .onConflictDoNothing();
        counts.flags++;
      }
    }

    // 3. Questions additive enrichment (R7: NEVER touches answerMd/answeredBy/status)
    for (const q of body.questions || []) {
      const [existing] = await ctx.db.select().from(questions).where(eq(questions.id, q.id)).limit(1);
      if (!existing) continue;
      await ctx.db
        .update(questions)
        .set({
          restsOnMd: q.rests_on_md !== undefined ? q.rests_on_md : existing.restsOnMd,
          settlesItMd: q.settles_it_md !== undefined ? q.settles_it_md : existing.settlesItMd,
          anchorDate: q.anchor_date !== undefined ? q.anchor_date : existing.anchorDate,
          anchorDatePrecision: q.anchor_date_precision ?? existing.anchorDatePrecision,
          updatedAt: now,
        })
        .where(eq(questions.id, q.id));
      counts.questions++;
    }

    // 4. question_subjects links
    for (const qs of body.question_subjects || []) {
      await ctx.db
        .insert(questionSubjects)
        .values({
          questionId: qs.question_id,
          personId: qs.person_id,
          sortOrder: qs.sort_order ?? 0,
        })
        .onConflictDoNothing();
      counts.question_subjects++;
    }

    if (body.reindex !== false) {
      await ctx.indexer.reindexAll();
    }

    return { ok: true, counts };
  });

  // POST /api/v1/ingest/places-timeline — Spec 1.2-views Release 2 (§7.2, §8.2, §12.1)
  app.post('/api/v1/ingest/places-timeline', async (req) => {
    const body = (req.body || {}) as {
      places?: Array<{
        id: string;
        name: string;
        place_type?: 'town' | 'city' | 'county' | 'parish' | 'cemetery' | 'address' | 'region' | 'country' | 'other';
        parent_place_id?: string | null;
        lat?: number | null;
        lng?: number | null;
        located?: boolean;
        coordinate_source_id?: string | null;
        coordinate_tier?: 'record-verified' | 'family-confirmed' | 'open-lead' | null;
        notes_md?: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
      }>;
      place_links?: Array<{
        place_id: string;
        object_type: 'person' | 'union' | 'claim' | 'document' | 'journey_stop';
        object_id: string;
        link_kind?: 'birth' | 'marriage' | 'residence' | 'death' | 'burial' | 'document-origin' | 'event' | 'other';
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        is_inference?: boolean;
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
      }>;
      era_notes?: Array<{
        id: string;
        title: string;
        body_md: string;
        anchor_date: string;
        date_precision?: 'day' | 'month' | 'year' | 'circa' | 'before' | 'after' | 'unknown';
        scope?: 'all' | 'line_a' | 'line_b';
        branch?: string | null;
        place_id?: string | null;
        tier: 'record-verified' | 'family-confirmed' | 'open-lead';
        source_id: string;
        visibility?: 'internal' | 'family' | 'public';
        sort_order?: number;
      }>;
      reindex?: boolean;
    };

    const violations: LintViolation[] = [];
    for (const p of body.places || []) {
      if (p.visibility === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on place "${p.id}".`);
      }
      if (p.located) {
        if (p.lat === null || p.lat === undefined || p.lng === null || p.lng === undefined) {
          violations.push({ rule: 'R9', field: `places.${p.id}`, message: 'Located place requires lat and lng.' });
        }
        if (!p.coordinate_source_id || !p.coordinate_tier) {
          violations.push({ rule: 'V2', field: `places.${p.id}`, message: 'Located place requires coordinate_source_id and coordinate_tier.' });
        }
      }
      violations.push(...lintTextForPrices(p.name, `places.${p.id}.name`));
      if (p.notes_md) violations.push(...lintTextForPrices(p.notes_md, `places.${p.id}.notes_md`));
    }
    for (const pl of body.place_links || []) {
      if (pl.visibility === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', 'Ingest cannot set public visibility on place_links.');
      }
      if (!pl.tier || !pl.source_id) {
        violations.push({ rule: 'V2', field: `place_links.${pl.place_id}`, message: 'place_links requires tier and source_id.' });
      }
      if (pl.is_inference && pl.tier === 'record-verified') {
        violations.push({ rule: 'R1', field: `place_links.${pl.place_id}`, message: 'Inference cannot be marked record-verified.' });
      }
    }
    for (const en of body.era_notes || []) {
      if (en.visibility === 'public') {
        throw new ApiError(422, 'urn:familytree:visibility:no-public', 'Validation Failed', `Ingest cannot set public visibility on era_note "${en.id}".`);
      }
      if (!en.source_id) {
        violations.push({ rule: 'R2', field: `era_notes.${en.id}.source_id`, message: 'era_note requires source_id.' });
      }
      violations.push(...lintTextForPrices(en.body_md, `era_notes.${en.id}.body_md`));
    }
    assertNoViolations(violations);

    const now = new Date();
    const counts = { places: 0, place_links: 0, era_notes: 0 };

    for (const p of body.places || []) {
      const vis = p.visibility ?? 'family';
      const [existing] = await ctx.db.select().from(places).where(eq(places.id, p.id)).limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on place "${p.id}".`);
      }
      await ctx.db
        .insert(places)
        .values({
          id: p.id,
          name: p.name,
          placeType: p.place_type ?? 'other',
          parentPlaceId: p.parent_place_id ?? null,
          lat: p.located && p.lat !== null && p.lat !== undefined ? String(p.lat) : null,
          lng: p.located && p.lng !== null && p.lng !== undefined ? String(p.lng) : null,
          located: Boolean(p.located),
          coordinateSourceId: p.coordinate_source_id ?? null,
          coordinateTier: p.coordinate_tier ?? null,
          notesMd: p.notes_md ?? '',
          visibility: existing ? existing.visibility : vis,
          sortOrder: p.sort_order ?? 0,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: places.id,
          set: {
            name: p.name,
            placeType: p.place_type ?? existing?.placeType ?? 'other',
            parentPlaceId: p.parent_place_id ?? null,
            lat: p.located && p.lat !== null && p.lat !== undefined ? String(p.lat) : null,
            lng: p.located && p.lng !== null && p.lng !== undefined ? String(p.lng) : null,
            located: Boolean(p.located),
            coordinateSourceId: p.coordinate_source_id ?? null,
            coordinateTier: p.coordinate_tier ?? null,
            notesMd: p.notes_md ?? '',
            updatedAt: now,
          },
        });
      counts.places++;
    }

    for (const pl of body.place_links || []) {
      await ctx.db.insert(placeLinks).values({
        placeId: pl.place_id,
        objectType: pl.object_type,
        objectId: pl.object_id,
        linkKind: pl.link_kind ?? 'event',
        tier: pl.tier,
        isInference: pl.is_inference ?? false,
        sourceId: pl.source_id,
        visibility: pl.visibility ?? 'family',
        sortOrder: pl.sort_order ?? 0,
      });
      counts.place_links++;
    }

    for (const en of body.era_notes || []) {
      const vis = en.visibility ?? 'family';
      const [existing] = await ctx.db.select().from(eraNotes).where(eq(eraNotes.id, en.id)).limit(1);
      if (existing && VIS_RANK[vis] > VIS_RANK[existing.visibility]) {
        throw new ApiError(422, 'urn:familytree:visibility:no-loosen', 'Validation Failed', `Ingest cannot loosen visibility on era_note "${en.id}".`);
      }
      await ctx.db
        .insert(eraNotes)
        .values({
          id: en.id,
          title: en.title,
          bodyMd: en.body_md,
          anchorDate: en.anchor_date,
          datePrecision: en.date_precision ?? 'year',
          scope: en.scope ?? 'all',
          branch: en.branch ?? null,
          placeId: en.place_id ?? null,
          tier: en.tier,
          sourceId: en.source_id,
          visibility: existing ? existing.visibility : vis,
          sortOrder: en.sort_order ?? 0,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: eraNotes.id,
          set: {
            title: en.title,
            bodyMd: en.body_md,
            anchorDate: en.anchor_date,
            datePrecision: en.date_precision ?? 'year',
            scope: en.scope ?? 'all',
            branch: en.branch ?? null,
            placeId: en.place_id ?? null,
            tier: en.tier,
            sourceId: en.source_id,
            updatedAt: now,
          },
        });
      counts.era_notes++;
    }

    if (body.reindex !== false) {
      await ctx.indexer.reindexAll();
    }

    return { ok: true, counts };
  });

  // GET /api/v1/ingest/reconcile (§7.2 & §13.4)
  app.get('/api/v1/ingest/reconcile', async () => {
    const [pRows, uRows, sRows, jRows, lRows, qRows, mRows, srcRows, cRows] = await Promise.all([
      ctx.db.select({ id: persons.id, hash: persons.versionHash, visibility: persons.visibility }).from(persons),
      ctx.db.select({ id: unions.id, hash: unions.versionHash }).from(unions),
      ctx.db.select({ id: stories.id, hash: stories.versionHash }).from(stories),
      ctx.db.select({ id: journeys.id, hash: journeys.versionHash }).from(journeys),
      ctx.db.select({ id: loreItems.id, hash: loreItems.versionHash }).from(loreItems),
      ctx.db.select({ id: questions.id, hash: questions.versionHash, status: questions.status }).from(questions),
      ctx.db.select({ id: mediaAssets.id, hash: mediaAssets.versionHash, sha256: mediaAssets.sha256, status: mediaAssets.status }).from(mediaAssets),
      ctx.db.select({ id: sources.id, hash: sources.versionHash }).from(sources),
      ctx.db.select({ id: claims.id, tier: claims.tier, status: claims.status }).from(claims),
    ]);

    return {
      counts: {
        people: pRows.length,
        unions: uRows.length,
        stories: sRows.length,
        journeys: jRows.length,
        lore: lRows.length,
        questions: qRows.length,
        media: mRows.length,
        sources: srcRows.length,
        claims: cRows.length,
      },
      hashes: {
        people: Object.fromEntries(pRows.map((r) => [r.id, r.hash])),
        unions: Object.fromEntries(uRows.map((r) => [r.id, r.hash])),
        stories: Object.fromEntries(sRows.map((r) => [r.id, r.hash])),
        questions: Object.fromEntries(qRows.map((r) => [r.id, r.hash])),
      },
    };
  });
}
