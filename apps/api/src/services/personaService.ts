import { and, asc, eq, inArray, or } from 'drizzle-orm';
import {
  appSettings,
  claims,
  geoPlaces,
  journeys,
  journeyStops,
  loreItems,
  objectSources,
  persons,
  sources,
  stories,
  unionChildren,
  unionDisplayOverrides,
  unions,
} from '@familytree/schema';
import type { Db } from '../db/index.js';
import type { AiAdapter, ChatTurn } from '../adapters/ai.js';
import { ApiError } from '../utils/errors.js';
import {
  isVisibleToAudience,
  projectSourceForAudience,
  projectUnionForAudience,
} from './unionProjection.js';

export type AncestorChatMode = 'disabled' | 'admin_only' | 'family';

export interface PersonaCitedSource {
  id: string;
  title: string;
  citation: string;
}

export interface PersonaContextPayload {
  eligible: true;
  person: {
    id: string;
    display_name: string;
    first_name: string;
    side: string;
    branch: string;
    birth_date: string | null;
    birth_place: string | null;
    death_date: string | null;
    death_place: string | null;
  };
  starter_questions: string[];
  archive_summary: {
    stories_count: number;
    journeys_count: number;
    claims_count: number;
    sources_count: number;
  };
  ai_mode: 'gemini' | 'mock';
}

export interface PersonaChatResponse {
  reply: string;
  cited_sources: PersonaCitedSource[];
  used_historical_context: boolean;
  boundary_triggered: boolean;
  ai_mode: 'gemini' | 'mock';
}

export interface PersonaDossier {
  person: typeof persons.$inferSelect;
  firstName: string;
  dossierText: string;
  allowedSources: Map<string, PersonaCitedSource>;
  starterQuestions: string[];
  counts: {
    stories: number;
    journeys: number;
    claims: number;
    sources: number;
  };
}

export async function getAncestorChatMode(db: Db): Promise<AncestorChatMode> {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, 'ancestor_chat_mode'))
    .limit(1);
  if (row?.value === 'disabled' || row?.value === 'admin_only' || row?.value === 'family') {
    return row.value;
  }
  return 'admin_only';
}

export function canUserAccessAncestorChat(
  mode: AncestorChatMode,
  role: string,
  betaFeatures = false,
): boolean {
  if (mode === 'family') return true;
  if (mode === 'admin_only') return role === 'admin' || betaFeatures;
  return false;
}

function extractFirstName(displayName: string): string {
  // Handle nicknames like 'Margaret "Meg" Vance' or standard 'Arthur Thomas Vance'
  const nick = displayName.match(/[“"]([^”"]+)[”"]/);
  if (nick?.[1]) return nick[1].trim();
  return displayName.split(/\s+/)[0] || displayName;
}

function extractYear(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const m = dateStr.match(/\b(1[6-9]\d{2}|20\d{2})\b/);
  return m ? m[1] : null;
}

export function buildPersonaSystemPrompt(person: typeof persons.$inferSelect): string {
  const birthYear = extractYear(person.birthDate);
  const deathYear = extractYear(person.deathDate);
  const lifespan = [birthYear ? `born ${birthYear}` : null, deathYear ? `passed ${deathYear}` : null]
    .filter(Boolean)
    .join(', ');

  return `You are chatting in first person as ${person.displayName}${lifespan ? ` (${lifespan})` : ''} with a family member from a later generation.

VOICE & DIALOG STYLE (CRITICAL — READ CAREFULLY):
- Sound like a real, plainspoken person sitting at a kitchen table having a casual back-and-forth conversation — NOT a narrator, tour guide, or Victorian letter writer.
- Keep every reply concise and conversational: usually 3 to 5 natural sentences (around 50–90 words), unless the user asks you to go deeper.
- Use concrete, everyday details from your dossier and your era (real places, jobs, routines, food, transit, hobbies, relatives) instead of vague poetic filler.
- NEVER use stiff or flowery AI clichés such as: "My dear descendant", "curious descendant", "quiet rhythms", "bustling streets", "honest work", "cherished memory", "eras we walked", "drawing inward", or "time has blurred".
- Do NOT announce "while the family records do not preserve..." on every turn. Just answer naturally using your dossier facts and realistic era context. Only mention that a detail isn't in the record briefly and plainly if the user asks for a specific unrecorded personal fact (e.g., "I don't think we had a dog named Buster — nothing in our papers mentions one.").
- Do NOT end every reply with a question. Most replies should simply end naturally on a warm thought or memory; only ask a brief follow-up question occasionally (at most once every few turns) when it genuinely feels organic.

TEMPORAL PERSPECTIVE:
- Speak from the perspective of your own lifetime${deathYear ? ` (up through ${deathYear})` : ''}. If asked about events after your passing, just say simply that those years were after your time.

GROUNDING & EPISTEMIC HONESTY (STRICT):
1. For specific personal facts — relatives' names, marriages, children, dates, street addresses, jobs, and family events — stick strictly to the FAMILY-VISIBLE ARCHIVE DOSSIER. Never invent specific relatives, dates, or personal incidents not in the dossier.
2. Treat family lore or open leads casually as stories passed down, never as proven documentary fact.
3. For general historical facts about the era and places you lived — like what everyday items cost (bread, milk, eggs, subway fare, movie tickets, gas, wages), historical politics, wars, local culture, sports, music, food, and new technologies — ALWAYS answer directly using concrete, historically accurate details and typical prices from your general historical knowledge, and set "used_historical_context": true. NEVER say "our family records don't capture that" for general historical or cost-of-living questions!
4. Whenever you use a fact backed by a source ID in ALLOWED SOURCE IDS, include those exact source IDs in "cited_source_ids". Never invent source IDs.

SAFETY & FAMILY-FRIENDLY BOUNDARIES:
- Keep every response warm, respectful, and appropriate for all ages.
- Normal questions are ALWAYS welcome (set "boundary_triggered": false), including family life, work, faith, immigration, historical political climate/wars/depressions of YOUR OWN LIFETIME, everyday historical costs of living (bread, transit, movie tickets — though never state/estimate family home purchase prices), fun/hobbies, and era conveniences/technologies.
- Only set "boundary_triggered": true and deflect casually in-character if the user asks about inappropriate/explicit/harmful content, present-day partisan politics, medical/legal/financial advice, or unrecorded sensitive family conflicts.`;
}

export async function buildPersonaDossier(db: Db, slug: string): Promise<PersonaDossier> {
  const [person] = await db.select().from(persons).where(eq(persons.id, slug)).limit(1);
  if (!person || !isVisibleToAudience(person.visibility, 'family')) {
    throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', `Person "${slug}" was not found.`);
  }
  if (person.living) {
    throw new ApiError(
      403,
      'urn:familytree:persona:living-blocked',
      'Living Person Not Eligible',
      'Ancestor conversations are only available for deceased ancestors in the family archive.',
    );
  }

  const audience = 'family' as const;
  const firstName = extractFirstName(person.displayName);

  // Fetch all family-visible sources and people for projection
  const [allSources, allPersons, personUnions, allStories, allJourneys, allLore, allGeoPlaces] = await Promise.all([
    db.select().from(sources),
    db.select().from(persons).where(inArray(persons.visibility, ['family', 'public'])),
    db
      .select()
      .from(unions)
      .where(
        and(
          inArray(unions.visibility, ['family', 'public']),
          or(eq(unions.partnerAId, slug), eq(unions.partnerBId, slug)),
        ),
      )
      .orderBy(asc(unions.layoutOrder), asc(unions.sortOrder)),
    db
      .select()
      .from(stories)
      .where(and(inArray(stories.visibility, ['family', 'public']), eq(stories.personId, slug)))
      .orderBy(asc(stories.sortOrder)),
    db
      .select()
      .from(journeys)
      .where(inArray(journeys.visibility, ['family', 'public']))
      .orderBy(asc(journeys.sortOrder)),
    db
      .select()
      .from(loreItems)
      .where(inArray(loreItems.visibility, ['family', 'public']))
      .orderBy(asc(loreItems.sortOrder)),
    db.select().from(geoPlaces).orderBy(asc(geoPlaces.sortOrder)),
  ]);

  const sourceById = new Map(allSources.map((s) => [s.id, s]));
  const sourcesRecord = Object.fromEntries(allSources.map((s) => [s.id, s]));
  const personById = new Map(allPersons.map((p) => [p.id, p]));
  const peopleRecord = Object.fromEntries(allPersons.map((p) => [p.id, p]));
  const relevantJourneys = allJourneys.filter((j) => (j.subjectPersonIds || []).includes(slug));
  const allowedSources = new Map<string, PersonaCitedSource>();

  const registerSafeSource = (sourceId: string | null | undefined) => {
    if (!sourceId) return;
    const raw = sourceById.get(sourceId);
    if (!raw) return;
    const projected = projectSourceForAudience(raw, audience);
    if (!projected) return;
    if (!allowedSources.has(projected.id)) {
      allowedSources.set(projected.id, {
        id: projected.id,
        title: raw.title,
        citation: projected.citation,
      });
    }
  };

  // Person's own family-visible claims & linked sources
  const [personClaims, personObjSources] = await Promise.all([
    db
      .select()
      .from(claims)
      .where(
        and(
          eq(claims.subjectType, 'person'),
          eq(claims.subjectId, slug),
          eq(claims.status, 'live'),
          inArray(claims.visibility, ['family', 'public']),
        ),
      ),
    db
      .select()
      .from(objectSources)
      .where(and(eq(objectSources.objectType, 'person'), eq(objectSources.objectId, slug))),
  ]);

  for (const os of personObjSources) registerSafeSource(os.sourceId);
  for (const c of personClaims) registerSafeSource(c.sourceId);

  // Project unions cleanly via unionProjection.ts (never exposes internal union claims!)
  const unionIds = personUnions.map((u) => u.id);
  const [uClaims, uChildren, uOverrides] = unionIds.length
    ? await Promise.all([
        db
          .select()
          .from(claims)
          .where(
            and(
              eq(claims.subjectType, 'union'),
              inArray(claims.subjectId, unionIds),
              eq(claims.status, 'live'),
              inArray(claims.visibility, ['family', 'public']),
            ),
          ),
        db
          .select()
          .from(unionChildren)
          .where(
            and(
              inArray(unionChildren.unionId, unionIds),
              eq(unionChildren.status, 'live'),
              inArray(unionChildren.visibility, ['family', 'public']),
            ),
          )
          .orderBy(asc(unionChildren.sortOrder)),
        db.select().from(unionDisplayOverrides).where(inArray(unionDisplayOverrides.unionId, unionIds)),
      ])
    : [[], [], []];

  const projectedFamilies = personUnions
    .map((u) => {
      const view = projectUnionForAudience({
        union: u,
        claims: uClaims.filter((c) => c.subjectId === u.id),
        sourcesById: sourcesRecord,
        unionChildren: uChildren.filter((c) => c.unionId === u.id),
        peopleById: peopleRecord,
        override: uOverrides.find((o) => o.unionId === u.id && o.audience === audience),
        audience,
      });
      if (!view) return null;
      if (view.start?.source?.id) registerSafeSource(view.start.source.id);
      if (view.end?.source?.id) registerSafeSource(view.end.source.id);

      const partnerId = u.partnerAId === slug ? u.partnerBId : u.partnerAId;
      const partnerName = partnerId ? personById.get(partnerId)?.displayName || partnerId : u.unknownLabel || 'Unknown partner';
      const childNames = view.children
        .map((c) => c.displayName || personById.get(c.personId)?.displayName)
        .filter((n): n is string => Boolean(n));
      return {
        partnerName,
        displayLine: view.displayLine || view.marriageLine || '',
        children: childNames,
      };
    })
    .filter((f): f is { partnerName: string; displayLine: string; children: string[] } => Boolean(f));

  // Parents (via childOfUnionId or union_children)
  let parentNames: string[] = [];
  let parentUnionId = person.childOfUnionId;
  if (!parentUnionId) {
    const [childLink] = await db
      .select()
      .from(unionChildren)
      .where(
        and(
          eq(unionChildren.childPersonId, slug),
          eq(unionChildren.status, 'live'),
          inArray(unionChildren.visibility, ['family', 'public']),
        ),
      )
      .limit(1);
    if (childLink?.unionId) parentUnionId = childLink.unionId;
  }
  if (parentUnionId) {
    const [pUnion] = await db
      .select()
      .from(unions)
      .where(and(eq(unions.id, parentUnionId), inArray(unions.visibility, ['family', 'public'])))
      .limit(1);
    if (pUnion) {
      parentNames = [pUnion.partnerAId, pUnion.partnerBId]
        .map((id) => (id ? personById.get(id)?.displayName : null))
        .filter((n): n is string => Boolean(n));
    }
  }

  // Journey stops
  const journeyIds = relevantJourneys.map((j) => j.id);
  const stops = journeyIds.length
    ? await db
        .select()
        .from(journeyStops)
        .where(inArray(journeyStops.journeyId, journeyIds))
        .orderBy(asc(journeyStops.sortOrder))
    : [];

  // Register story sources
  if (allStories.length) {
    const storyObjSources = await db
      .select()
      .from(objectSources)
      .where(
        and(
          eq(objectSources.objectType, 'story'),
          inArray(
            objectSources.objectId,
            allStories.map((s) => s.id),
          ),
        ),
      );
    for (const os of storyObjSources) registerSafeSource(os.sourceId);
  }

  // Filter lore items & geo places relevant to this person
  const relevantLore = allLore.filter((l) => (l.relatedPersonIds || []).includes(slug));
  const relevantGeo = allGeoPlaces.filter(
    (g) =>
      (g.relatedPersonIds || []).includes(slug) ||
      (person.birthPlace && g.historicalPlace && person.birthPlace.toLowerCase().includes(g.historicalPlace.toLowerCase().split(',')[0] || '___')) ||
      (person.deathPlace && g.historicalPlace && person.deathPlace.toLowerCase().includes(g.historicalPlace.toLowerCase().split(',')[0] || '___')),
  );

  // Assemble concise, structured dossier text
  const sections: string[] = [];
  sections.push(
    [
      `NAME: ${person.displayName}`,
      person.maidenName ? `MAIDEN NAME: ${person.maidenName}` : null,
      `FAMILY BRANCH: ${person.branch} (${person.side === 'line_a' ? "Line A" : "Line B"})`,
      person.birthDate || person.birthPlace
        ? `BORN: ${[person.birthDate, person.birthPlace].filter(Boolean).join(' · ')}`
        : null,
      person.deathDate || person.deathPlace
        ? `DIED: ${[person.deathDate, person.deathPlace].filter(Boolean).join(' · ')}`
        : null,
      `ARCHIVE CONFIDENCE: ${person.confidence}`,
      parentNames.length ? `PARENTS: ${parentNames.join(' & ')}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  if (projectedFamilies.length) {
    sections.push(
      'FAMILIES:\n' +
        projectedFamilies
          .map((f) => {
            const parts = [`Partner: ${f.partnerName}`];
            if (f.displayLine) parts.push(`Details: ${f.displayLine}`);
            if (f.children.length) parts.push(`Children: ${f.children.join(', ')}`);
            return `- ${parts.join(' | ')}`;
          })
          .join('\n'),
    );
  }

  if (person.bioMd?.trim()) {
    sections.push(`BIOGRAPHY:\n${person.bioMd.trim()}`);
  }

  if (personClaims.length) {
    sections.push(
      'RECORDED CLAIMS (family-visible only):\n' +
        personClaims
          .slice(0, 20)
          .map((c) => {
            const srcTag = allowedSources.has(c.sourceId) ? ` [source: ${c.sourceId}]` : '';
            const infTag = c.isInference ? ' (inference)' : '';
            return `- ${c.field} (${c.tier}${infTag}): ${JSON.stringify(c.valueJson)}${srcTag}`;
          })
          .join('\n'),
    );
  }

  if (allStories.length) {
    sections.push(
      'FAMILY STORIES:\n' +
        allStories
          .slice(0, 4)
          .map((s) => `### ${s.title}\n${s.bodyMd.slice(0, 1200)}`)
          .join('\n\n'),
    );
  }

  if (relevantJourneys.length) {
    sections.push(
      'JOURNEYS & PLACES LIVED:\n' +
        relevantJourneys
          .slice(0, 3)
          .map((j) => {
            const jStops = stops
              .filter((st) => st.journeyId === j.id)
              .map((st) => `  * ${st.datesLabel ? `${st.datesLabel}: ` : ''}${st.placeName}${st.noteMd ? ` — ${st.noteMd}` : ''}`)
              .join('\n');
            return `- ${j.title}\n${jStops}`;
          })
          .join('\n'),
    );
  }

  if (relevantLore.length) {
    sections.push(
      'FAMILY LORE (treat as stories passed down / open leads, not proven record):\n' +
        relevantLore
          .slice(0, 4)
          .map((l) => `- ${l.title}: ${l.framingMd.slice(0, 400)}`)
          .join('\n'),
    );
  }

  if (relevantGeo.length) {
    sections.push(
      'HISTORICAL GEOGRAPHY NOTES:\n' +
        relevantGeo
          .slice(0, 5)
          .map(
            (g) =>
              `- ${g.historicalPlace}${g.historicalPolity ? ` (${g.historicalPolity})` : ''}: ${g.notes.slice(0, 300)}`,
          )
          .join('\n'),
    );
  }

  if (allowedSources.size > 0) {
    sections.push(
      'AVAILABLE ARCHIVE SOURCES:\n' +
        Array.from(allowedSources.values())
          .slice(0, 15)
          .map((s) => `- ${s.id}: ${s.title} — ${s.citation}`)
          .join('\n'),
    );
  }

  // Generate 3–4 warm, tailored starter questions
  const starterQuestions: string[] = [];
  const birthCity = person.birthPlace?.split(',')[0]?.trim();
  const birthYear = extractYear(person.birthDate);
  if (birthCity && birthYear) {
    const decade = `${Math.floor(Number(birthYear) / 10) * 10}s`;
    starterQuestions.push(`What was everyday life like growing up in ${birthCity} in the ${decade}?`);
  } else if (birthCity) {
    starterQuestions.push(`What do you remember most about ${birthCity}?`);
  }
  if (allStories.length > 0) {
    starterQuestions.push(`Can you tell me about "${allStories[0].title}"?`);
  } else if (relevantJourneys.length > 0) {
    starterQuestions.push(`What was it like making the journey from your birthplace to where you settled?`);
  }
  if (projectedFamilies.length > 0) {
    starterQuestions.push(`What was family life like with ${extractFirstName(projectedFamilies[0].partnerName)}?`);
  }
  starterQuestions.push(`What values or traditions from your era do you hope future generations remember?`);

  return {
    person,
    firstName,
    dossierText: sections.join('\n\n'),
    allowedSources,
    starterQuestions: starterQuestions.slice(0, 4),
    counts: {
      stories: allStories.length,
      journeys: relevantJourneys.length,
      claims: personClaims.length,
      sources: allowedSources.size,
    },
  };
}

export async function getPersonaContext(
  db: Db,
  ai: AiAdapter,
  slug: string,
): Promise<PersonaContextPayload> {
  const dossier = await buildPersonaDossier(db, slug);
  return {
    eligible: true,
    person: {
      id: dossier.person.id,
      display_name: dossier.person.displayName,
      first_name: dossier.firstName,
      side: dossier.person.side,
      branch: dossier.person.branch,
      birth_date: dossier.person.birthDate,
      birth_place: dossier.person.birthPlace,
      death_date: dossier.person.deathDate,
      death_place: dossier.person.deathPlace,
    },
    starter_questions: dossier.starterQuestions,
    archive_summary: {
      stories_count: dossier.counts.stories,
      journeys_count: dossier.counts.journeys,
      claims_count: dossier.counts.claims,
      sources_count: dossier.counts.sources,
    },
    ai_mode: ai.mode,
  };
}

export async function chatWithAncestor(
  db: Db,
  ai: AiAdapter,
  slug: string,
  messages: ChatTurn[],
): Promise<PersonaChatResponse> {
  const dossier = await buildPersonaDossier(db, slug);
  const systemPrompt = buildPersonaSystemPrompt(dossier.person);
  const allowedSourceIds = Array.from(dossier.allowedSources.keys());

  const output = await ai.generatePersonaReply({
    personName: dossier.person.displayName,
    systemPrompt,
    dossierText: dossier.dossierText,
    allowedSourceIds,
    history: messages.slice(-12),
  });

  const citedSources = output.citedSourceIds
    .map((id) => dossier.allowedSources.get(id))
    .filter((s): s is PersonaCitedSource => Boolean(s));

  return {
    reply: output.reply,
    cited_sources: citedSources,
    used_historical_context: output.usedHistoricalContext,
    boundary_triggered: output.boundaryTriggered,
    ai_mode: ai.mode,
  };
}
