import type { DbHandle } from '../db/index.js';
import type { AiAdapter, ChatTurn, RetrievedChunk } from '../adapters/ai.js';

export interface AskResult {
  answer: string;
  citations: Array<{
    index: number;
    entity_type: string;
    entity_id: string;
    title: string;
    tier: string | null;
    snippet: string;
    source_ids: string[];
  }>;
  mode: 'gemini' | 'mock';
}

/**
 * Hybrid RAG retrieval: combines pgvector cosine similarity + Postgres tsvector keyword search
 * using Reciprocal Rank Fusion (RRF).
 *
 * Security / Invariant guarantees:
 * - R5: visibility='internal' rows are physically excluded from both search_documents and archive_embeddings.
 * - R8: famous_only=true rows are filtered out unless famous=true.
 */
export class RagService {
  constructor(
    private readonly dbHandle: DbHandle,
    private readonly ai: AiAdapter,
  ) {}

  async retrieve(question: string, famous = false, limit = 8): Promise<RetrievedChunk[]> {
    let vectorRows: Array<{
      entity_type: string;
      entity_id: string;
      display_title: string;
      chunk_text: string;
      tier: string | null;
      source_ids: string[] | null;
      distance: number;
    }> = [];

    // 1. Semantic vector search via pgvector cosine distance (falls back gracefully to tsvector if embedding quota hit)
    try {
      const queryVec = await this.ai.embedText(question);
      const vecLiteral = `[${queryVec.join(',')}]`;
      vectorRows = await this.dbHandle.queryRaw(
        `
        SELECT
          entity_type,
          entity_id,
          display_title,
          chunk_text,
          tier,
          source_ids,
          (embedding <=> $1::vector) AS distance
        FROM archive_embeddings
        WHERE ($2::boolean = true OR famous_only = false)
        ORDER BY embedding <=> $1::vector ASC
        LIMIT 15
        `,
        [vecLiteral, famous],
      );
    } catch (err) {
      console.warn('[RAG] Vector embedding skipped, using keyword retrieval fallback:', err instanceof Error ? err.message : err);
    }

    // 2. Keyword full-text search via tsvector
    const keywordRows = await this.dbHandle.queryRaw<{
      entity_type: string;
      entity_id: string;
      title: string;
      body: string;
      tier: string | null;
      rank: number;
    }>(
      `
      SELECT
        entity_type,
        entity_id,
        title,
        body,
        tier,
        ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) AS rank
      FROM search_documents
      WHERE ($2::boolean = true OR famous_only = false)
        AND tsv @@ websearch_to_tsquery('english', $1)
      ORDER BY rank DESC
      LIMIT 15
      `,
      [question, famous],
    );

    // 3. Reciprocal Rank Fusion (k = 60)
    const rrfK = 60;
    const merged = new Map<string, RetrievedChunk>();

    vectorRows.forEach((row, idx) => {
      const key = `${row.entity_type}:${row.entity_id}`;
      const rrf = 1 / (rrfK + idx + 1);
      // Only keep vector hits with reasonable cosine similarity (or top few)
      const simBoost = Math.max(0, 1 - Number(row.distance || 0)) * 0.01;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, {
          entityType: row.entity_type,
          entityId: row.entity_id,
          displayTitle: row.display_title,
          chunkText: row.chunk_text,
          tier: row.tier,
          sourceIds: row.source_ids ?? [],
          score: rrf + simBoost,
        });
      } else {
        existing.score += rrf * 0.5;
      }
    });

    keywordRows.forEach((row, idx) => {
      const key = `${row.entity_type}:${row.entity_id}`;
      const rrf = 1.25 / (rrfK + idx + 1); // slight boost for exact name/date matches
      const existing = merged.get(key);
      if (existing) {
        existing.score += rrf;
      } else {
        merged.set(key, {
          entityType: row.entity_type,
          entityId: row.entity_id,
          displayTitle: row.title,
          chunkText: row.body.slice(0, 1200),
          tier: row.tier,
          sourceIds: [],
          score: rrf,
        });
      }
    });

    return Array.from(merged.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async streamAnswer(
    question: string,
    history: ChatTurn[],
    famous: boolean,
    onDelta: (delta: string) => void,
  ): Promise<AskResult> {
    const chunks = await this.retrieve(question, famous, 8);
    const answer = await this.ai.streamGroundedAnswer(question, chunks, history, onDelta);

    return {
      answer,
      mode: this.ai.mode,
      citations: chunks.map((c, idx) => ({
        index: idx + 1,
        entity_type: c.entityType,
        entity_id: c.entityId,
        title: c.displayTitle,
        tier: c.tier,
        snippet: c.chunkText.slice(0, 220),
        source_ids: c.sourceIds,
      })),
    };
  }
}
