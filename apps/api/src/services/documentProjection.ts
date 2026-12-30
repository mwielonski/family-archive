import type {
  documentPeople as documentPeopleTable,
  mediaAssets as mediaAssetsTable,
  objectMedia as objectMediaTable,
  persons as personsTable,
  sources as sourcesTable,
} from '@familytree/schema';
import { isVisibleToAudience, projectSourceForAudience, type Audience } from './unionProjection.js';

type MediaRow = typeof mediaAssetsTable.$inferSelect;
type DocPersonRow = typeof documentPeopleTable.$inferSelect;
type ObjectMediaRow = typeof objectMediaTable.$inferSelect;
type PersonRow = typeof personsTable.$inferSelect;
type SourceRow = typeof sourcesTable.$inferSelect;

export interface ProjectedDocumentPerson {
  person_id: string;
  display_name: string;
  side: string;
  branch: string;
  role: string;
  tier: string;
  is_inference: boolean;
  sort_order: number;
}

export interface ProjectedDocumentDate {
  date: string;
  precision: string;
  tier: string | null;
  is_inference: boolean;
  display: string;
  decade: number | null;
}

export interface ProjectedDocumentSummary {
  id: string;
  title: string;
  kind: string;
  document_type: string | null;
  rehostable: boolean;
  citation_only: boolean;
  mime_type: string;
  credit: string;
  has_transcription: boolean;
  has_translation: boolean;
  original_language: string | null;
  document_date: ProjectedDocumentDate | null;
  linked_people: ProjectedDocumentPerson[];
  primary_person_id: string | null;
  sides: string[];
  branches: string[];
  caption_md: string;
  source_citation: string | null;
  tier: string | null;
}

export interface ProjectedTextProvenance {
  text: string;
  source_id: string | null;
  source_title: string | null;
  citation: string | null;
  supplied_by: string | null;
  supplied_at: string | null;
  tier: string;
}

export interface ProjectedDocumentDetail extends ProjectedDocumentSummary {
  transcription: ProjectedTextProvenance | null;
  translation: ProjectedTextProvenance | null;
  side_list: Array<{
    id: string;
    title: string;
    document_type: string | null;
    document_date: ProjectedDocumentDate | null;
    citation_only: boolean;
  }>;
}

/**
 * Spec 1.2-views §4.2: Which media rows qualify as Archive documents.
 */
export function isArchiveDocument(m: MediaRow): boolean {
  if (m.status !== 'live') return false;
  if (m.inArchive) return true;
  if (m.kind === 'document' || m.kind === 'scan' || m.kind === 'pdf') return true;
  if (m.documentType === 'photo-document') return true;
  if (m.documentType && m.documentType !== 'other') return true;
  return false;
}

export function formatDocumentDateDisplay(dateStr: string, precision: string): string {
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

function deriveTitle(m: MediaRow): string {
  if (m.documentTitle && m.documentTitle.trim()) return m.documentTitle.trim();
  const caption = (m.captionMd || '').replace(/[*_#`]/g, '').trim();
  if (caption) {
    const firstSentence = caption.split(/[\n.!?]/)[0]?.trim() || caption;
    return firstSentence.length > 84 ? `${firstSentence.slice(0, 81)}…` : firstSentence;
  }
  return m.id
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Single server-side audience projection for Archive documents (Invariant V1 / V6).
 * - Internal media rows return null.
 * - Internal document_people links are stripped; if a document ONLY has internal links, it returns null.
 * - Undated documents have document_date: null (never fabricated).
 * - No internal source citations, internal IDs, or "withheld" placeholders are ever emitted.
 */
export function projectDocumentSummary(params: {
  media: MediaRow;
  docPeople: DocPersonRow[];
  objectMediaLinks: ObjectMediaRow[];
  peopleById: Record<string, PersonRow>;
  sourcesById: Record<string, SourceRow>;
  audience: Audience;
}): ProjectedDocumentSummary | null {
  const { media, docPeople, objectMediaLinks, peopleById, sourcesById, audience } = params;

  if (!isArchiveDocument(media)) return null;
  if (!isVisibleToAudience(media.visibility, audience)) return null;

  // All document_people rows for this media
  const rawLinks = docPeople.filter((dp) => dp.mediaId === media.id);
  const visibleDocLinks = rawLinks
    .filter((dp) => isVisibleToAudience(dp.visibility, audience))
    .map((dp): ProjectedDocumentPerson | null => {
      const person = peopleById[dp.personId];
      if (!person || !isVisibleToAudience(person.visibility, audience)) return null;
      const projSrc = projectSourceForAudience(sourcesById[dp.sourceId], audience);
      if (!projSrc) return null;
      return {
        person_id: person.id,
        display_name: person.displayName,
        side: person.side,
        branch: person.branch,
        role: dp.role,
        tier: dp.tier,
        is_inference: dp.isInference,
        sort_order: dp.sortOrder,
      };
    })
    .filter((x): x is ProjectedDocumentPerson => Boolean(x))
    .sort((a, b) => a.sort_order - b.sort_order || a.display_name.localeCompare(b.display_name));

  // If document_people had explicit rows but ALL were hidden from this audience, hide the document (§4.4 / V6)
  if (rawLinks.length > 0 && visibleDocLinks.length === 0) {
    return null;
  }

  // Fallback for legacy corpus bundles that only populated object_media
  let linkedPeople: ProjectedDocumentPerson[] = visibleDocLinks;
  if (linkedPeople.length === 0 && rawLinks.length === 0) {
    const omLinks = objectMediaLinks.filter(
      (om) => om.mediaId === media.id && om.objectType === 'person',
    );
    linkedPeople = omLinks
      .map((om, idx): ProjectedDocumentPerson | null => {
        const person = peopleById[om.objectId];
        if (!person || !isVisibleToAudience(person.visibility, audience)) return null;
        return {
          person_id: person.id,
          display_name: person.displayName,
          side: person.side,
          branch: person.branch,
          role: om.role === 'evidence' ? 'subject' : 'mentioned',
          tier: person.confidence === 'verified' ? 'record-verified' : 'family-confirmed',
          is_inference: false,
          sort_order: om.sortOrder ?? idx,
        };
      })
      .filter((x): x is ProjectedDocumentPerson => Boolean(x));
  }

  // Document date: only emitted when both date and tier exist (V2 / V4)
  let documentDate: ProjectedDocumentDate | null = null;
  if (media.documentDate && media.documentDatePrecision !== 'unknown') {
    const yearNum = Number(String(media.documentDate).slice(0, 4));
    documentDate = {
      date: String(media.documentDate),
      precision: media.documentDatePrecision,
      tier: media.documentDateTier ?? 'open-lead',
      is_inference: Boolean(media.documentDateIsInference),
      display: formatDocumentDateDisplay(String(media.documentDate), media.documentDatePrecision),
      decade: Number.isFinite(yearNum) && yearNum > 1000 ? Math.floor(yearNum / 10) * 10 : null,
    };
  }

  // Find primary person ('subject' with lowest sort_order, else first linked person)
  const primaryPerson =
    linkedPeople.find((p) => p.role === 'subject') ?? linkedPeople[0] ?? null;

  // Source citation for tile/viewer (never internal)
  const rawSource =
    (media.transcriptionSourceId ? sourcesById[media.transcriptionSourceId] : undefined) ||
    Object.values(sourcesById).find((s) => s.mediaId === media.id && isVisibleToAudience(s.visibility, audience));
  const projectedSource = rawSource ? projectSourceForAudience(rawSource, audience) : null;

  const hasTranscription = Boolean(
    media.transcriptionMd?.trim() || media.extractedTextMd?.trim(),
  );
  const hasTranslation = Boolean(media.translationMd?.trim());

  // Determine overall document tier
  const tier =
    media.documentDateTier ||
    (primaryPerson ? primaryPerson.tier : null) ||
    (hasTranscription ? 'open-lead' : null);

  return {
    id: media.id,
    title: deriveTitle(media),
    kind: media.kind,
    document_type: media.documentType ?? (media.kind === 'pdf' ? 'other' : media.kind === 'scan' ? 'other' : null),
    rehostable: media.rehostable,
    citation_only: !media.rehostable,
    mime_type: media.mimeType,
    credit: media.credit,
    has_transcription: hasTranscription,
    has_translation: hasTranslation,
    original_language: media.originalLanguage ?? null,
    document_date: documentDate,
    linked_people: linkedPeople,
    primary_person_id: primaryPerson?.person_id ?? null,
    sides: Array.from(new Set(linkedPeople.map((p) => p.side))),
    branches: Array.from(new Set(linkedPeople.map((p) => p.branch))),
    caption_md: media.captionMd,
    source_citation: projectedSource?.citation ?? null,
    tier,
  };
}

export function buildDocumentDetail(params: {
  summary: ProjectedDocumentSummary;
  media: MediaRow;
  sourcesById: Record<string, SourceRow>;
  allProjectedDocs: ProjectedDocumentSummary[];
  audience: Audience;
}): ProjectedDocumentDetail {
  const { summary, media, sourcesById, allProjectedDocs, audience } = params;

  const rawTranscriptionText = media.transcriptionMd?.trim() || media.extractedTextMd?.trim() || '';
  const transSrc = media.transcriptionSourceId ? sourcesById[media.transcriptionSourceId] : undefined;
  const projTransSrc = transSrc ? projectSourceForAudience(transSrc, audience) : null;
  const transcription: ProjectedTextProvenance | null = rawTranscriptionText
    ? {
        text: rawTranscriptionText,
        source_id: projTransSrc?.id ?? null,
        source_title: projTransSrc && transSrc ? transSrc.title : null,
        citation: projTransSrc?.citation ?? null,
        supplied_by: projTransSrc && transSrc ? transSrc.suppliedBy : media.uploadedBy,
        supplied_at: projTransSrc && transSrc?.suppliedAt ? String(transSrc.suppliedAt) : null,
        // Machine/agent-produced text without verified human source stays open-lead (V2)
        tier: projTransSrc && transSrc?.type === 'record' ? 'record-verified' : 'open-lead',
      }
    : null;

  const rawTranslationText = media.translationMd?.trim() || '';
  const xlSrc = media.translationSourceId ? sourcesById[media.translationSourceId] : undefined;
  const projXlSrc = xlSrc ? projectSourceForAudience(xlSrc, audience) : null;
  const translation: ProjectedTextProvenance | null = rawTranslationText
    ? {
        text: rawTranslationText,
        source_id: projXlSrc?.id ?? null,
        source_title: projXlSrc && xlSrc ? xlSrc.title : null,
        citation: projXlSrc?.citation ?? null,
        supplied_by: projXlSrc && xlSrc ? xlSrc.suppliedBy : media.uploadedBy,
        supplied_at: projXlSrc && xlSrc?.suppliedAt ? String(xlSrc.suppliedAt) : null,
        tier: projXlSrc && xlSrc?.type === 'record' ? 'record-verified' : 'open-lead',
      }
    : null;

  // Dated side list for the primary linked person, ordered by visible date, undated last (§4.1 / §4.5)
  const sideList = summary.primary_person_id
    ? allProjectedDocs
        .filter((d) =>
          d.id !== summary.id &&
          d.linked_people.some((p) => p.person_id === summary.primary_person_id),
        )
        .sort((a, b) => {
          const da = a.document_date?.date ?? null;
          const db = b.document_date?.date ?? null;
          if (da && db) return da.localeCompare(db) || a.title.localeCompare(b.title);
          if (da) return -1;
          if (db) return 1;
          return a.title.localeCompare(b.title);
        })
        .map((d) => ({
          id: d.id,
          title: d.title,
          document_type: d.document_type,
          document_date: d.document_date,
          citation_only: d.citation_only,
        }))
    : [];

  return {
    ...summary,
    transcription,
    translation,
    side_list: sideList,
  };
}

export function sortArchiveDocuments(
  docs: ProjectedDocumentSummary[],
  sort: string | undefined,
): ProjectedDocumentSummary[] {
  if (sort === 'title') {
    return [...docs].sort((a, b) => a.title.localeCompare(b.title));
  }
  // Default: visible document date ascending, undated last (V4)
  return [...docs].sort((a, b) => {
    const da = a.document_date?.date ?? null;
    const db = b.document_date?.date ?? null;
    if (da && db) return da.localeCompare(db) || a.title.localeCompare(b.title);
    if (da) return -1;
    if (db) return 1;
    return a.title.localeCompare(b.title);
  });
}
