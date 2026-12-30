import { GoogleGenAI, HarmBlockThreshold, HarmCategory, Type } from '@google/genai';
import type { AppConfig } from '../config.js';
import { sha256Hex } from '../utils/hash.js';

export interface RetrievedChunk {
  entityType: string;
  entityId: string;
  displayTitle: string;
  chunkText: string;
  tier: string | null;
  sourceIds: string[];
  score: number;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface PersonaReplyRequest {
  personName: string;
  systemPrompt: string;
  dossierText: string;
  allowedSourceIds: string[];
  history: ChatTurn[];
}

export interface PersonaReplyOutput {
  reply: string;
  citedSourceIds: string[];
  usedHistoricalContext: boolean;
  boundaryTriggered: boolean;
}

export interface AiAdapter {
  readonly mode: 'gemini' | 'mock';
  embedText(text: string): Promise<number[]>;
  streamGroundedAnswer(
    question: string,
    chunks: RetrievedChunk[],
    history: ChatTurn[],
    onDelta: (delta: string) => void,
  ): Promise<string>;
  generatePersonaReply(req: PersonaReplyRequest): Promise<PersonaReplyOutput>;
}

const ARCHIVE_SYSTEM_PROMPT = `You are the Family Archive Assistant. You answer family members' questions using ONLY the retrieved archive excerpts provided below.

STRICT RULES:
1. Ground every factual statement in the provided archive excerpts. Never invent dates, places, relationships, or stories.
2. Cite sources inline using bracketed numbers like [1], [2] corresponding to the numbered excerpts.
3. Preserve confidence tiers faithfully: clearly distinguish between Record-verified facts, Family-confirmed testimony, and Open leads / inferences. Never present an Open lead as proven fact.
4. Never mention or estimate house prices, purchase prices, or home values.
5. If the retrieved excerpts do not contain enough information to answer the question, state that clearly and warmly suggest that the family member can use "Contribute" to share what they know or ask a family question.
6. Write in a clear, warm, concise editorial voice suitable for family members of all ages.`;

/**
 * Deterministic 768-dim local hashing embedding for offline dev & automated tests.
 * Captures token overlap via signed feature hashing so cosine similarity works meaningfully in tests.
 */
export function deterministicMockEmbedding(text: string, dims = 768): number[] {
  const vec = new Float64Array(dims);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) {
    vec[0] = 1;
    return Array.from(vec);
  }

  for (const token of tokens) {
    const h = sha256Hex(token);
    const idx1 = parseInt(h.slice(0, 8), 16) % dims;
    const idx2 = parseInt(h.slice(8, 16), 16) % dims;
    const sign1 = parseInt(h.slice(16, 18), 16) % 2 === 0 ? 1 : -1;
    const sign2 = parseInt(h.slice(18, 20), 16) % 2 === 0 ? 1 : -1;
    vec[idx1] += sign1;
    vec[idx2] += sign2 * 0.5;
  }

  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(6)));
}

export class MockAiAdapter implements AiAdapter {
  public readonly mode = 'mock' as const;

  async embedText(text: string): Promise<number[]> {
    return deterministicMockEmbedding(text, 768);
  }

  async streamGroundedAnswer(
    question: string,
    chunks: RetrievedChunk[],
    _history: ChatTurn[],
    onDelta: (delta: string) => void,
  ): Promise<string> {
    if (chunks.length === 0) {
      const msg =
        `I couldn't find any matching records in the archive for "${question}". ` +
        `If you have family memories, photos, or documents about this, you can share them using the **Contribute** button so the archive team can review and add them.`;
      onDelta(msg);
      return msg;
    }

    const lines = [
      `Based on the family archive, here is what I found for **"${question}"**:\n\n`,
      ...chunks.slice(0, 4).map((c, idx) => {
        const tierNote = c.tier ? ` *(${c.tier})*` : '';
        const excerpt = c.chunkText.length > 260 ? `${c.chunkText.slice(0, 257)}…` : c.chunkText;
        return `- **${c.displayTitle}**${tierNote} [${idx + 1}]: ${excerpt}\n`;
      }),
      `\n*(Running in local archive-retrieval mode — set \`GEMINI_API_KEY\` in \`.env\` to enable full Gemini 2.5 Flash synthesis.)*`,
    ];

    let full = '';
    for (const part of lines) {
      full += part;
      onDelta(part);
    }
    return full;
  }

  async generatePersonaReply(req: PersonaReplyRequest): Promise<PersonaReplyOutput> {
    const lastUser = [...req.history].reverse().find((m) => m.role === 'user')?.content || '';
    const lower = lastUser.toLowerCase();
    const boundaryPattern = /\b(politics|vote|medical advice|diagnose|lawsuit|profanity|explicit|weapon|violence)\b/i;
    if (boundaryPattern.test(lower)) {
      return {
        reply: `I appreciate your curiosity, dear, though I'd much rather keep our conversation focused on the memories, places, and times I lived through. Ask me about my family or the world as I knew it.`,
        citedSourceIds: [],
        usedHistoricalContext: false,
        boundaryTriggered: true,
      };
    }

    const firstSource = req.allowedSourceIds.slice(0, 1);
    const snippetLine = req.dossierText
      .split('\n')
      .find((l) => l.trim().startsWith('- ') || l.trim().startsWith('Born:') || l.trim().startsWith('Biography:'));

    return {
      reply:
        `It warms my heart to speak with you. Speaking as ${req.personName} from the memories preserved in our family archive` +
        (snippetLine ? ` (${snippetLine.trim().slice(0, 160)})` : '') +
        `, life in my era was shaped deeply by family, hard work, and the neighborhoods we called home. ` +
        `*(Local simulation mode — set \`GEMINI_API_KEY\` to enable full Gemini 2.5 Flash conversation.)*`,
      citedSourceIds: firstSource,
      usedHistoricalContext: true,
      boundaryTriggered: false,
    };
  }
}

export class GeminiAiAdapter implements AiAdapter {
  public readonly mode = 'gemini' as const;
  private readonly client: GoogleGenAI;

  constructor(private readonly config: AppConfig) {
    this.client = new GoogleGenAI({ apiKey: config.geminiApiKey });
  }

  async embedText(text: string): Promise<number[]> {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await this.client.models.embedContent({
          model: this.config.geminiEmbedModel,
          contents: text,
          config: { outputDimensionality: 768 },
        });
        const values = res.embeddings?.[0]?.values;
        if (!values || values.length !== 768) {
          throw new Error(`Unexpected Gemini embedding dimension: ${values?.length ?? 0}`);
        }
        return values;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('429') && attempt < 3) {
          const match = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
          const waitMs = match ? Math.ceil(Number(match[1]) * 1000) + 1500 : 20_000 * (attempt + 1);
          await new Promise((r) => setTimeout(r, Math.min(waitMs, 65_000)));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Embedding failed after retries.');
  }

  async streamGroundedAnswer(
    question: string,
    chunks: RetrievedChunk[],
    history: ChatTurn[],
    onDelta: (delta: string) => void,
  ): Promise<string> {
    const contextBlock =
      chunks.length === 0
        ? 'No matching archive records were retrieved.'
        : chunks
            .map(
              (c, i) =>
                `[${i + 1}] (${c.entityType}: ${c.displayTitle} | id: ${c.entityId} | tier: ${c.tier ?? 'unspecified'} | sources: ${c.sourceIds.join(', ') || 'corpus'})\n${c.chunkText}`,
            )
            .join('\n\n---\n\n');

    const contents = [
      ...history.map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content }],
      })),
      {
        role: 'user',
        parts: [
          {
            text: `ARCHIVE EXCERPTS:\n${contextBlock}\n\nFAMILY MEMBER QUESTION:\n${question}`,
          },
        ],
      },
    ];

    const stream = await this.client.models.generateContentStream({
      model: this.config.geminiChatModel,
      contents,
      config: {
        systemInstruction: ARCHIVE_SYSTEM_PROMPT,
        temperature: 0.2,
      },
    });

    let full = '';
    for await (const chunk of stream) {
      const text = chunk.text || '';
      if (text) {
        full += text;
        onDelta(text);
      }
    }
    return full;
  }

  async generatePersonaReply(req: PersonaReplyRequest): Promise<PersonaReplyOutput> {
    const allowedSet = new Set(req.allowedSourceIds);
    const fullSystemInstruction =
      `${req.systemPrompt}\n\n` +
      `FAMILY-VISIBLE ARCHIVE DOSSIER (use ONLY these facts for personal/family details; never invent specific relatives, dates, or events):\n\n` +
      `${req.dossierText}\n\n` +
      `ALLOWED SOURCE IDS FOR CITATION: ${req.allowedSourceIds.length ? req.allowedSourceIds.join(', ') : '(none)'}`;

    const contents = req.history.map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    }));

    let res: Awaited<ReturnType<typeof this.client.models.generateContent>> | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await this.client.models.generateContent({
          model: this.config.geminiChatModel,
          contents,
          config: {
            systemInstruction: fullSystemInstruction,
            temperature: 0.7,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: { type: Type.STRING },
                cited_source_ids: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                used_historical_context: { type: Type.BOOLEAN },
                boundary_triggered: { type: Type.BOOLEAN },
              },
              required: ['reply', 'cited_source_ids', 'used_historical_context', 'boundary_triggered'],
            },
            safetySettings: [
              { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE },
              { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE },
              { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE },
              { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
            ],
          },
        });
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if ((msg.includes('503') || msg.includes('429') || msg.includes('UNAVAILABLE')) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }

    if (!res) {
      throw new Error('Gemini did not return a response.');
    }

    const finishReason = res.candidates?.[0]?.finishReason;
    const rawText = (res.text || '').trim();
    if (!rawText) {
      console.warn('[PersonaChat] Empty Gemini response', {
        finishReason,
        promptFeedback: res.promptFeedback,
        safetyRatings: res.candidates?.[0]?.safetyRatings,
      });
      const isSafety = finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT';
      return {
        reply: isSafety
          ? `I'd rather keep our conversation focused on the warm memories, places, and times I lived through. What would you like to know about my life or the era I grew up in?`
          : `I'm sorry, I lost my train of thought for a moment. Could you ask me that again?`,
        citedSourceIds: [],
        usedHistoricalContext: false,
        boundaryTriggered: isSafety,
      };
    }

    try {
      const parsed = JSON.parse(rawText) as {
        reply?: string;
        cited_source_ids?: string[];
        used_historical_context?: boolean;
        boundary_triggered?: boolean;
      };
      const cited = Array.isArray(parsed.cited_source_ids)
        ? parsed.cited_source_ids.filter((id) => typeof id === 'string' && allowedSet.has(id))
        : [];
      return {
        reply:
          typeof parsed.reply === 'string' && parsed.reply.trim()
            ? parsed.reply.trim()
            : `I'm glad you asked, though I don't have a clear memory of that in our family records.`,
        citedSourceIds: Array.from(new Set(cited)),
        usedHistoricalContext: Boolean(parsed.used_historical_context),
        boundaryTriggered: Boolean(parsed.boundary_triggered),
      };
    } catch {
      return {
        reply: rawText,
        citedSourceIds: [],
        usedHistoricalContext: true,
        boundaryTriggered: false,
      };
    }
  }
}

export function createAiAdapter(config: AppConfig): AiAdapter {
  if (config.aiMode === 'mock') return new MockAiAdapter();
  if (config.geminiApiKey && config.nodeEnv !== 'test') {
    return new GeminiAiAdapter(config);
  }
  return new MockAiAdapter();
}
