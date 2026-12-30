import { and, eq } from 'drizzle-orm';
import {
  archiveEmbeddings,
  claims,
  documentPeople,
  eraNotes,
  geoCohorts,
  geoPlaces,
  geoRetracingTrips,
  journeys,
  journeyStops,
  lintTextForPrices,
  loreItems,
  loreVersions,
  mediaAssets,
  objectMedia,
  objectSources,
  pages,
  persons,
  questions,
  searchDocuments,
  sources,
  stories,
  type ClaimTier,
  type SearchEntityType,
  type Side,
} from '@familytree/schema';
import type { Db } from '../db/index.js';
import type { AiAdapter } from '../adapters/ai.js';
import { sha256Hex } from '../utils/hash.js';
import { projectSourceForAudience } from './unionProjection.js';
import { projectDocumentSummary } from './documentProjection.js';

export interface IndexDocumentInput {
  entityType: SearchEntityType;
  entityId: string;
  title: string;
  body: string;
  side?: Side | null;
  branch?: string | null;
  tier?: ClaimTier | null;
  sourceIds?: string[];
  famousOnly?: boolean;
  visibility?: 'family' | 'internal' | 'public';
}

function chunkText(text: string, maxChars = 1200, overlap = 150): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(clean.length, start + maxChars);
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

export class ArchiveIndexer {
  constructor(
    private readonly db: Db,
    private readonly ai: AiAdapter,
  ) {}

  /**
   * Upserts a document into search_documents and archive_embeddings.
   * R5: If visibility === 'internal', deletes any existing search/vector rows and NEVER indexes it.
   */
  async indexDocument(doc: IndexDocumentInput): Promise<void> {
    if (doc.visibility === 'internal') {
      await this.removeDocument(doc.entityType, doc.entityId);
      return;
    }

    // 1. Update full-text search projection
    await this.db
      .insert(searchDocuments)
      .values({
        entityType: doc.entityType,
        entityId: doc.entityId,
        title: doc.title,
        body: doc.body,
        side: doc.side ?? null,
        branch: doc.branch ?? null,
        tier: doc.tier ?? null,
        famousOnly: doc.famousOnly ?? false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [searchDocuments.entityType, searchDocuments.entityId],
        set: {
          title: doc.title,
          body: doc.body,
          side: doc.side ?? null,
          branch: doc.branch ?? null,
          tier: doc.tier ?? null,
          famousOnly: doc.famousOnly ?? false,
          updatedAt: new Date(),
        },
      });

    // 2. Update pgvector embeddings incrementally (skip unchanged chunks by content_hash)
    const fullText = `${doc.title}\n${doc.body}`.trim();
    const chunks = chunkText(fullText);

    const existing = await this.db
      .select()
      .from(archiveEmbeddings)
      .where(
        and(
          eq(archiveEmbeddings.entityType, doc.entityType),
          eq(archiveEmbeddings.entityId, doc.entityId),
        ),
      );

    const existingByIndex = new Map(existing.map((row) => [row.chunkIndex, row]));

    // Delete excess chunks if text shrank
    if (existing.length > chunks.length) {
      for (const row of existing) {
        if (row.chunkIndex >= chunks.length) {
          await this.db.delete(archiveEmbeddings).where(eq(archiveEmbeddings.id, row.id));
        }
      }
    }

    for (let i = 0; i < chunks.length; i++) {
      const text = chunks[i];
      const hash = sha256Hex(
        `${this.ai.mode}|${doc.title}|${doc.tier ?? ''}|${doc.famousOnly ? '1' : '0'}|${text}`,
      );
      const prev = existingByIndex.get(i);
      if (prev && prev.contentHash === hash) {
        continue; // Idempotent — zero redundant embedding calls
      }

      const embedding = await this.ai.embedText(text);
      if (prev) {
        await this.db
          .update(archiveEmbeddings)
          .set({
            displayTitle: doc.title,
            chunkText: text,
            contentHash: hash,
            tier: doc.tier ?? null,
            sourceIds: doc.sourceIds ?? [],
            famousOnly: doc.famousOnly ?? false,
            embedding,
            updatedAt: new Date(),
          })
          .where(eq(archiveEmbeddings.id, prev.id));
      } else {
        await this.db.insert(archiveEmbeddings).values({
          entityType: doc.entityType,
          entityId: doc.entityId,
          chunkIndex: i,
          displayTitle: doc.title,
          chunkText: text,
          contentHash: hash,
          tier: doc.tier ?? null,
          sourceIds: doc.sourceIds ?? [],
          famousOnly: doc.famousOnly ?? false,
          embedding,
        });
      }
    }
  }

  async removeDocument(entityType: SearchEntityType, entityId: string): Promise<void> {
    await this.db
      .delete(searchDocuments)
      .where(and(eq(searchDocuments.entityType, entityType), eq(searchDocuments.entityId, entityId)));
    await this.db
      .delete(archiveEmbeddings)
      .where(and(eq(archiveEmbeddings.entityType, entityType), eq(archiveEmbeddings.entityId, entityId)));
  }

  async reindexPerson(personId: string): Promise<void> {
    const [p] = await this.db.select().from(persons).where(eq(persons.id, personId)).limit(1);
    if (!p || p.visibility === 'internal') {
      await this.removeDocument('person', personId);
      return;
    }
    const [personClaims, srcLinks, allSources] = await Promise.all([
      this.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.subjectType, 'person'),
            eq(claims.subjectId, personId),
            eq(claims.status, 'live'),
            eq(claims.visibility, 'family'),
          ),
        ),
      this.db
        .select()
        .from(objectSources)
        .where(and(eq(objectSources.objectType, 'person'), eq(objectSources.objectId, personId))),
      this.db.select().from(sources),
    ]);
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));
    const visibleClaims = personClaims.filter(
      (c) => projectSourceForAudience(sourcesById[c.sourceId], 'family') !== null,
    );

    const claimLines = visibleClaims.map(
      (c) => `[${c.tier}${c.isInference ? ', inference' : ''}] ${c.field}: ${JSON.stringify(c.valueJson)}`,
    );
    const vitals = [
      p.maidenName ? `Maiden name: ${p.maidenName}` : null,
      `Side: ${p.side}, Branch: ${p.branch}`,
      p.birthDate || p.birthPlace ? `Born: ${p.birthDate ?? 'unknown'} ${p.birthPlace ?? ''}`.trim() : null,
      p.deathDate || p.deathPlace
        ? `Died: ${p.deathDate ?? 'unknown'} ${p.deathPlace ?? ''}`.trim()
        : p.living
          ? 'Living'
          : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const tierMap: Record<string, ClaimTier | null> = {
      verified: 'record-verified',
      family: 'family-confirmed',
      open: 'open-lead',
      unknown: null,
    };

    await this.indexDocument({
      entityType: 'person',
      entityId: p.id,
      title: p.maidenName ? `${p.displayName} (née ${p.maidenName})` : p.displayName,
      body: [vitals, p.bioMd, ...claimLines].filter(Boolean).join('\n\n'),
      side: p.side,
      branch: p.branch,
      tier: tierMap[p.confidence] ?? null,
      sourceIds: Array.from(new Set([...srcLinks.map((s) => s.sourceId), ...visibleClaims.map((c) => c.sourceId)])),
      famousOnly: p.famousRelative,
      visibility: p.visibility,
    });
  }

  async reindexAll(): Promise<{ indexed: number }> {
    let count = 0;

    for (const p of await this.db.select().from(persons)) {
      await this.reindexPerson(p.id);
      if (p.visibility !== 'internal') count++;
    }

    for (const s of await this.db.select().from(stories)) {
      const srcLinks = await this.db
        .select()
        .from(objectSources)
        .where(and(eq(objectSources.objectType, 'story'), eq(objectSources.objectId, s.id)));
      await this.indexDocument({
        entityType: 'story',
        entityId: s.id,
        title: s.title,
        body: [s.branchLabel, s.bodyMd, s.sourceLine ? `Source: ${s.sourceLine}` : ''].filter(Boolean).join('\n\n'),
        side: s.side,
        branch: s.branchLabel,
        tier: 'record-verified',
        sourceIds: srcLinks.map((l) => l.sourceId),
        visibility: s.visibility,
      });
      if (s.visibility !== 'internal') count++;
    }

    for (const j of await this.db.select().from(journeys)) {
      const stops = await this.db.select().from(journeyStops).where(eq(journeyStops.journeyId, j.id));
      const stopText = stops
        .map((st) => `${st.label} (${st.placeName}, ${st.datesLabel}, ${st.tier}): ${st.noteMd}`)
        .join('\n');
      await this.indexDocument({
        entityType: 'journey',
        entityId: j.id,
        title: j.title,
        body: [j.narrativeMd, stopText, j.sourceRecords.join('; ')].filter(Boolean).join('\n\n'),
        visibility: j.visibility,
      });
      if (j.visibility !== 'internal') count++;
    }

    for (const l of await this.db.select().from(loreItems)) {
      const versions = await this.db.select().from(loreVersions).where(eq(loreVersions.loreItemId, l.id));
      const verText = versions
        .map(
          (v) =>
            `Version "${v.label}" (Verdict: ${v.verdict}): ${v.claimMd}\n${v.verdictNoteMd}\nFor: ${v.evidenceForMd}\nAgainst: ${v.evidenceAgainstMd}`,
        )
        .join('\n\n');
      await this.indexDocument({
        entityType: 'lore',
        entityId: l.id,
        title: l.title,
        body: [l.framingMd, verText].filter(Boolean).join('\n\n'),
        visibility: l.visibility,
      });
      if (l.visibility !== 'internal') count++;
    }

    for (const pg of await this.db.select().from(pages)) {
      const body = pg.sections.map((sec) => `${sec.heading}\n${sec.body_md}`).join('\n\n');
      await this.indexDocument({
        entityType: 'page',
        entityId: pg.slug,
        title: pg.title,
        body,
        visibility: 'family',
      });
      count++;
    }

    for (const q of await this.db.select().from(questions)) {
      await this.indexDocument({
        entityType: 'question',
        entityId: q.id,
        title: `Question for ${q.askTo}: ${q.topic}`,
        body: [q.questionMd, q.answerMd ? `Answer (${q.answeredBy ?? 'family'}): ${q.answerMd}` : 'Status: open']
          .filter(Boolean)
          .join('\n\n'),
        tier: q.answerMd ? 'family-confirmed' : 'open-lead',
        visibility: 'family',
      });
      count++;
    }

    const [allDocPeople, allObjMedia, allPeopleForDocs, allSourcesForDocs] = await Promise.all([
      this.db.select().from(documentPeople),
      this.db.select().from(objectMedia),
      this.db.select().from(persons),
      this.db.select().from(sources),
    ]);
    const peopleByIdForDocs = Object.fromEntries(allPeopleForDocs.map((p) => [p.id, p]));
    const sourcesByIdForDocs = Object.fromEntries(allSourcesForDocs.map((s) => [s.id, s]));

    for (const m of await this.db.select().from(mediaAssets)) {
      if (m.status !== 'live' || m.visibility === 'internal') {
        await this.removeDocument('media', m.id);
        await this.removeDocument('document', m.id);
        continue;
      }

      // Spec 1.2-views §4.3: Index visible Archive documents as type 'document' (R3 swept, V6 internal-absent)
      const docSummary = projectDocumentSummary({
        media: m,
        docPeople: allDocPeople,
        objectMediaLinks: allObjMedia,
        peopleById: peopleByIdForDocs,
        sourcesById: sourcesByIdForDocs,
        audience: 'family',
      });
      if (docSummary) {
        const transText = m.transcriptionMd?.trim() || m.extractedTextMd?.trim() || '';
        const xlText = m.translationMd?.trim() || '';
        const safeTrans = transText && lintTextForPrices(transText, 'transcription_md').length === 0 ? transText : '';
        const safeXl = xlText && lintTextForPrices(xlText, 'translation_md').length === 0 ? xlText : '';
        const docBody = [
          docSummary.caption_md,
          docSummary.document_date ? `Date: ${docSummary.document_date.display}` : '',
          docSummary.document_type ? `Type: ${docSummary.document_type}` : '',
          docSummary.linked_people.map((p) => `${p.display_name} (${p.role})`).join(', '),
          safeTrans,
          safeXl,
          docSummary.credit,
        ]
          .filter(Boolean)
          .join('\n\n');
        if (docBody) {
          await this.indexDocument({
            entityType: 'document',
            entityId: m.id,
            title: docSummary.title,
            body: docBody,
            side: (docSummary.sides[0] as Side | undefined) ?? null,
            branch: docSummary.branches[0] ?? null,
            tier: (docSummary.tier as ClaimTier | null) ?? 'open-lead',
            visibility: m.visibility,
          });
          count++;
        }
      } else {
        await this.removeDocument('document', m.id);
      }

      const body = [m.captionMd, m.transcriptionMd, m.extractedTextMd, m.credit].filter(Boolean).join('\n\n');
      if (body) {
        await this.indexDocument({
          entityType: 'media',
          entityId: m.id,
          title: m.captionMd.slice(0, 120) || m.id,
          body,
          tier: 'record-verified',
          visibility: m.visibility,
        });
        count++;
      }
    }

    // Index Geography Atlas places, normal-life cohorts, and retracing itineraries under 'journey'
    for (const gp of await this.db.select().from(geoPlaces)) {
      const tier: ClaimTier =
        gp.evidenceTier === 'record-verified'
          ? 'record-verified'
          : gp.evidenceTier === 'family-confirmed'
            ? 'family-confirmed'
            : 'open-lead';
      const body = [
        `Line: ${gp.personOrLine} (${gp.familyLine})`,
        `Historical: ${gp.historicalPlace}${gp.historicalPolity ? ` — ${gp.historicalPolity}` : ''}`,
        gp.modernPlace ? `Modern: ${gp.modernPlace}${gp.modernCountry ? `, ${gp.modernCountry}` : ''}` : null,
        `Status: ${gp.evidenceTier} · Route: ${gp.portRouteStatus || 'n/a'}`,
        gp.notes,
        gp.whatWouldProve ? `What would prove this: ${gp.whatWouldProve}` : null,
        gp.source ? `Source: ${gp.source}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      await this.indexDocument({
        entityType: 'journey',
        entityId: `geo-place:${gp.id}`,
        title: `Origin & Place: ${gp.historicalPlace} (${gp.personOrLine})`,
        body,
        tier,
        visibility: 'family',
      });
      count++;
    }

    for (const gc of await this.db.select().from(geoCohorts)) {
      const body = [
        `${gc.label} (${gc.anchorYears}) — ${gc.title}`,
        gc.summaryMd,
        `${gc.vignetteTitle}\n${gc.vignetteMd}`,
        gc.familyKnownMd ? `Known about this family: ${gc.familyKnownMd}` : null,
        gc.contextMd ? `Documented for place/time/class: ${gc.contextMd}` : null,
        gc.reconstructionMd ? `Plausible reconstruction: ${gc.reconstructionMd}` : null,
        gc.verifyNextMd ? `Verify next: ${gc.verifyNextMd}` : null,
      ]
        .filter(Boolean)
        .join('\n\n');
      await this.indexDocument({
        entityType: 'journey',
        entityId: `geo-cohort:${gc.id}`,
        title: `Normal Life (${gc.label}): ${gc.title}`,
        body,
        tier: 'family-confirmed',
        visibility: 'family',
      });
      count++;
    }

    for (const gt of await this.db.select().from(geoRetracingTrips)) {
      const stopsText = gt.stopsJson
        .map((s) => `${s.base} (${s.nights}): ${s.why} ${s.caveats} Highlights: ${s.highlights.join('; ')}`)
        .join('\n');
      await this.indexDocument({
        entityType: 'journey',
        entityId: `geo-trip:${gt.id}`,
        title: `Retracing Trip: ${gt.title} (${gt.nightsLabel})`,
        body: [gt.summaryMd, stopsText].filter(Boolean).join('\n\n'),
        tier: 'family-confirmed',
        visibility: 'family',
      });
      count++;
    }

    // Spec 1.2-views Release 2 (§8.3): Index visible era_notes as type 'era-note' (V6: internal excluded)
    for (const en of await this.db.select().from(eraNotes)) {
      if (en.visibility === 'internal') {
        await this.removeDocument('era-note', en.id);
        continue;
      }
      if (lintTextForPrices(en.bodyMd, `era_notes.${en.id}.body_md`).length > 0) continue;
      await this.indexDocument({
        entityType: 'era-note',
        entityId: en.id,
        title: en.title,
        body: en.bodyMd,
        tier: en.tier,
        visibility: en.visibility,
      });
      count++;
    }

    return { indexed: count };
  }
}
