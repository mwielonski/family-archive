import type {
  claims as claimsTable,
  eraNotes as eraNotesTable,
  persons as personsTable,
  questions as questionsTable,
  questionSubjects as questionSubjectsTable,
  sources as sourcesTable,
} from '@familytree/schema';
import {
  isVisibleToAudience,
  projectSourceForAudience,
  type Audience,
  type UnionView,
} from './unionProjection.js';
import type { ProjectedDocumentSummary } from './documentProjection.js';

type PersonRow = typeof personsTable.$inferSelect;
type ClaimRow = typeof claimsTable.$inferSelect;
type SourceRow = typeof sourcesTable.$inferSelect;
type QuestionRow = typeof questionsTable.$inferSelect;
type QuestionSubjectRow = typeof questionSubjectsTable.$inferSelect;
type EraNoteRow = typeof eraNotesTable.$inferSelect;

export type TimelineEntryType = 'event' | 'document' | 'question' | 'era-note';

export interface TimelineEntry {
  id: string;
  entry_type: TimelineEntryType;
  sort_date: string; // YYYY-MM-DD
  year: number;
  precision: string;
  display_date: string;
  title: string;
  summary_md: string;
  tier: string | null;
  is_inference: boolean;
  sides: string[];
  branches: string[];
  person_ids: string[];
  union_id?: string | null;
  document_id?: string | null;
  question_id?: string | null;
  source_citation: string | null;
}

// D-TIMELINE-ERA default: small sourced starter set of historical context notes (NO family facts inside!)
const STARTER_ERA_NOTES: Array<{
  id: string;
  title: string;
  body_md: string;
  anchor_date: string;
  date_precision: string;
  source_citation: string;
}> = [
  {
    id: 'era-galicia-austrian-partition',
    title: 'Partitions of Poland & Galician parish registers',
    body_md:
      'From 1795 to 1918, historic Poland was divided among Austria-Hungary, Prussia, and Russia. Civil and church vital records were kept in Latin, German, Polish, or Russian depending on the partition and decade.',
    anchor_date: '1867-01-01',
    date_precision: 'year',
    source_citation: 'General historical context (Austro-Hungarian, Prussian, and Russian civil registration statutes).',
  },
  {
    id: 'era-ellis-island-opens',
    title: 'Ellis Island immigration station opens',
    body_md:
      'On January 1, 1892, the federal immigration station at Ellis Island in New York Harbor opened, replacing Castle Garden as the primary arrival point for transatlantic steerage passengers.',
    anchor_date: '1892-01-01',
    date_precision: 'day',
    source_citation: 'U.S. National Park Service, Ellis Island historical chronology.',
  },
  {
    id: 'era-us-census-1930',
    title: '1930 U.S. Federal Census & Great Depression',
    body_md:
      'Enumerated as of April 1, 1930, the 15th U.S. Census captured household addresses, occupations, immigration years, and naturalization status during the first spring of the Great Depression.',
    anchor_date: '1930-04-01',
    date_precision: 'day',
    source_citation: 'U.S. National Archives (NARA), 1930 Federal Population Census instructions.',
  },
  {
    id: 'era-us-census-1950',
    title: '1950 U.S. Federal Census released (72-year rule)',
    body_md:
      'Taken as of April 1, 1950, the 17th U.S. Census became publicly available on April 1, 2022 under the 72-year privacy rule, offering post-war snapshots of residences, industries, and wages.',
    anchor_date: '1950-04-01',
    date_precision: 'day',
    source_citation: 'U.S. National Archives (NARA), 1950 Census release record.',
  },
];

function formatDate(dateStr: string, precision: string): string {
  const year = dateStr.slice(0, 4);
  if (precision === 'circa') return `c. ${year}`;
  if (precision === 'before') return `before ${year}`;
  if (precision === 'after') return `after ${year}`;
  if (precision === 'year') return year;
  if (precision === 'month') {
    const dt = new Date(`${dateStr}T00:00:00`);
    return Number.isNaN(dt.getTime())
      ? year
      : dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }
  const dt = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(dt.getTime())
    ? dateStr
    : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function normalizeSortDate(raw: string): string | null {
  const trimmed = raw.trim();
  const full = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (full) return `${full[1]}-${full[2]}-${full[3]}`;
  const yr = trimmed.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  if (yr) return `${yr[1]}-01-01`;
  return null;
}

/**
 * Spec 1.2-views §8.2 / §8.4: Read-time chronological stream derived strictly from projections (V1 / V6).
 * - Internal union ends/dates produce NO entry, NO gap, NO axis-bound shift (Dec 16 §10.4).
 * - Undated entries do not appear (V4).
 * - Open questions render as open research states and disappear when answered (V3).
 */
export function buildTimelineEntries(params: {
  people: PersonRow[];
  projectedUnions: UnionView[];
  claims: ClaimRow[];
  documents: ProjectedDocumentSummary[];
  questions: QuestionRow[];
  questionSubjects: QuestionSubjectRow[];
  eraNotes: EraNoteRow[];
  sourcesById: Record<string, SourceRow>;
  audience: Audience;
  filters?: {
    person?: string;
    side?: string;
    branch?: string;
    types?: string[];
    from?: string;
    to?: string;
    order?: 'asc' | 'desc';
  };
}): TimelineEntry[] {
  const {
    people,
    projectedUnions,
    documents,
    questions,
    questionSubjects,
    eraNotes,
    sourcesById,
    audience,
    filters,
  } = params;

  const peopleById = Object.fromEntries(
    people
      .filter((p) => isVisibleToAudience(p.visibility, audience))
      .map((p) => [p.id, p]),
  );

  const entries: TimelineEntry[] = [];

  // 1. Life events from visible persons (birth, death)
  for (const p of Object.values(peopleById)) {
    const tier =
      p.confidence === 'verified'
        ? 'record-verified'
        : p.confidence === 'family'
          ? 'family-confirmed'
          : 'open-lead';

    if (p.birthDate && p.birthDatePrecision !== 'unknown') {
      const sd = normalizeSortDate(String(p.birthDate));
      if (sd) {
        entries.push({
          id: `birth:${p.id}`,
          entry_type: 'event',
          sort_date: sd,
          year: Number(sd.slice(0, 4)),
          precision: p.birthDatePrecision,
          display_date: formatDate(sd, p.birthDatePrecision),
          title: `${p.displayName} born`,
          summary_md: p.birthPlace ? `Born in ${p.birthPlace}.` : '',
          tier,
          is_inference: false,
          sides: [p.side],
          branches: [p.branch],
          person_ids: [p.id],
          source_citation: null,
        });
      }
    }

    if (!p.living && p.deathDate && p.deathDatePrecision !== 'unknown') {
      const sd = normalizeSortDate(String(p.deathDate));
      if (sd) {
        entries.push({
          id: `death:${p.id}`,
          entry_type: 'event',
          sort_date: sd,
          year: Number(sd.slice(0, 4)),
          precision: p.deathDatePrecision,
          display_date: formatDate(sd, p.deathDatePrecision),
          title: `${p.displayName} died`,
          summary_md: p.deathPlace ? `Died in ${p.deathPlace}.` : '',
          tier,
          is_inference: false,
          sides: [p.side],
          branches: [p.branch],
          person_ids: [p.id],
          source_citation: null,
        });
      }
    }
  }

  // 2. Visible union start events ONLY (from unionProjection.ts — internal starts/ends are strictly absent!)
  for (const u of projectedUnions) {
    if (!u.start?.ceremonyDate?.sortDate) continue;
    const sd = normalizeSortDate(u.start.ceremonyDate.sortDate);
    if (!sd) continue;
    const pA = u.partnerAId ? peopleById[u.partnerAId] : null;
    const pB = u.partnerBId ? peopleById[u.partnerBId] : null;
    const names = [pA?.displayName, pB?.displayName].filter(Boolean).join(' & ');
    if (!names) continue;
    entries.push({
      id: `union-start:${u.id}`,
      entry_type: 'event',
      sort_date: sd,
      year: Number(sd.slice(0, 4)),
      precision: u.start.ceremonyDate.precision,
      display_date: u.start.ceremonyDate.display,
      title: `${names} married`,
      summary_md: u.start.ceremonyPlace ? `Ceremony in ${u.start.ceremonyPlace}.` : '',
      tier: u.start.tier,
      is_inference: u.start.isInference,
      sides: Array.from(new Set([pA?.side, pB?.side].filter((s): s is 'line_a' | 'line_b' => Boolean(s)))),
      branches: Array.from(new Set([pA?.branch, pB?.branch].filter((b): b is string => Boolean(b)))),
      person_ids: [u.partnerAId, u.partnerBId].filter((id): id is string => Boolean(id)),
      union_id: u.id,
      source_citation: u.start.source?.citation ?? null,
    });
  }

  // 3. Dated Archive documents
  for (const doc of documents) {
    if (!doc.document_date?.date) continue;
    const sd = normalizeSortDate(doc.document_date.date);
    if (!sd) continue;
    entries.push({
      id: `doc:${doc.id}`,
      entry_type: 'document',
      sort_date: sd,
      year: Number(sd.slice(0, 4)),
      precision: doc.document_date.precision,
      display_date: doc.document_date.display,
      title: doc.title,
      summary_md: doc.caption_md || '',
      tier: doc.document_date.tier || doc.tier,
      is_inference: doc.document_date.is_inference,
      sides: doc.sides,
      branches: doc.branches,
      person_ids: doc.linked_people.map((p) => p.person_id),
      document_id: doc.id,
      source_citation: doc.source_citation,
    });
  }

  // 4. Anchored OPEN questions only (V3: answered questions leave the Timeline)
  for (const q of questions) {
    if (q.status !== 'open' || !q.anchorDate || q.anchorDatePrecision === 'unknown') continue;
    const sd = normalizeSortDate(String(q.anchorDate));
    if (!sd) continue;
    const subjectIds = questionSubjects
      .filter((qs) => qs.questionId === q.id && Boolean(peopleById[qs.personId]))
      .map((qs) => qs.personId);
    const subjectSides = Array.from(new Set(subjectIds.map((id) => peopleById[id]?.side).filter((s): s is 'line_a' | 'line_b' => Boolean(s))));
    const subjectBranches = Array.from(new Set(subjectIds.map((id) => peopleById[id]?.branch).filter((b): b is string => Boolean(b))));
    entries.push({
      id: `question:${q.id}`,
      entry_type: 'question',
      sort_date: sd,
      year: Number(sd.slice(0, 4)),
      precision: q.anchorDatePrecision,
      display_date: formatDate(sd, q.anchorDatePrecision),
      title: q.questionMd,
      summary_md: [
        q.restsOnMd ? `Rests on: ${q.restsOnMd}` : null,
        q.settlesItMd ? `What would settle it: ${q.settlesItMd}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      tier: 'open-lead',
      is_inference: false,
      sides: subjectSides,
      branches: subjectBranches,
      person_ids: subjectIds,
      question_id: q.id,
      source_citation: null,
    });
  }

  // 5. Era-context notes (DB rows if present, otherwise sourced starter set per D-TIMELINE-ERA)
  const visibleEraNotes = eraNotes.filter((n) => isVisibleToAudience(n.visibility, audience));
  if (visibleEraNotes.length > 0) {
    for (const n of visibleEraNotes) {
      const projSrc = projectSourceForAudience(sourcesById[n.sourceId], audience);
      if (!projSrc) continue;
      const sd = normalizeSortDate(String(n.anchorDate));
      if (!sd) continue;
      entries.push({
        id: `era:${n.id}`,
        entry_type: 'era-note',
        sort_date: sd,
        year: Number(sd.slice(0, 4)),
        precision: n.datePrecision,
        display_date: formatDate(sd, n.datePrecision),
        title: n.title,
        summary_md: n.bodyMd,
        tier: n.tier,
        is_inference: false,
        sides: n.scope === 'all' ? ['line_a', 'line_b'] : [n.scope],
        branches: n.branch ? [n.branch] : [],
        person_ids: [],
        source_citation: projSrc.citation,
      });
    }
  } else {
    for (const sn of STARTER_ERA_NOTES) {
      entries.push({
        id: `era:${sn.id}`,
        entry_type: 'era-note',
        sort_date: sn.anchor_date,
        year: Number(sn.anchor_date.slice(0, 4)),
        precision: sn.date_precision,
        display_date: formatDate(sn.anchor_date, sn.date_precision),
        title: sn.title,
        summary_md: sn.body_md,
        tier: 'record-verified',
        is_inference: false,
        sides: ['line_a', 'line_b'],
        branches: [],
        person_ids: [],
        source_citation: sn.source_citation,
      });
    }
  }

  // Apply projection filters (V1 / V6)
  const filtered = entries.filter((e) => {
    if (filters?.types && filters.types.length > 0 && !filters.types.includes(e.entry_type)) return false;
    if (filters?.person) {
      if (!e.person_ids.includes(filters.person)) return false;
    }
    if (filters?.side && (filters.side === 'line_a' || filters.side === 'line_b')) {
      if (e.sides.length > 0 && !e.sides.includes(filters.side)) return false;
    }
    if (filters?.branch) {
      if (e.branches.length > 0 && !e.branches.includes(filters.branch)) return false;
    }
    if (filters?.from && e.sort_date < filters.from) return false;
    if (filters?.to && e.sort_date > filters.to) return false;
    return true;
  });

  const dir = filters?.order === 'desc' ? -1 : 1;
  filtered.sort((a, b) => {
    const cmp = a.sort_date.localeCompare(b.sort_date);
    if (cmp !== 0) return cmp * dir;
    return a.title.localeCompare(b.title);
  });

  return filtered;
}
