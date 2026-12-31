import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  X,
  Send,
  BookOpen,
  Globe2,
  Copy,
  Check,
  RotateCcw,
  MessagesSquare,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { RichText } from './RichText.js';

interface CitedSource {
  id: string;
  title: string;
  citation: string;
}

interface PersonaContextResponse {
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

interface PersonaChatApiResponse {
  reply: string;
  cited_sources: CitedSource[];
  used_historical_context: boolean;
  boundary_triggered: boolean;
  ai_mode: 'gemini' | 'mock';
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  citedSources?: CitedSource[];
  usedHistoricalContext?: boolean;
  boundaryTriggered?: boolean;
}

function yearOf(d: string | null | undefined): string | null {
  if (!d) return null;
  const m = d.match(/\b(1[6-9]\d{2}|20\d{2})\b/);
  return m ? m[1] : null;
}

export function PersonaChatDrawer({
  slug,
  onClose,
}: {
  slug: string | null;
  onClose: () => void;
}) {
  const [context, setContext] = useState<PersonaContextResponse | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!slug) {
      setContext(null);
      setMessages([]);
      setError(null);
      setInput('');
      return;
    }
    setLoadingContext(true);
    setError(null);
    setMessages([]);
    apiFetch<PersonaContextResponse>(`/api/v1/people/${slug}/chat-context`)
      .then(setContext)
      .catch((err) => {
        setContext(null);
        setError(err instanceof Error ? err.message : 'Unable to start conversation.');
      })
      .finally(() => setLoadingContext(false));
  }, [slug]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !slug || sending) return;
    setError(null);
    const nextHistory: ChatMessage[] = [...messages, { role: 'user', content: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await apiFetch<PersonaChatApiResponse>(`/api/v1/people/${slug}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.reply,
          citedSources: res.cited_sources,
          usedHistoricalContext: res.used_historical_context,
          boundaryTriggered: res.boundary_triggered,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate a response right now.');
    } finally {
      setSending(false);
    }
  }

  function handleCopyTranscript() {
    if (!context || messages.length === 0) return;
    const lifespan = [yearOf(context.person.birth_date), yearOf(context.person.death_date)]
      .filter(Boolean)
      .join(' – ');
    const lines = [
      `# AI Historical Simulation — ${context.person.display_name}${lifespan ? ` (${lifespan})` : ''}`,
      `_Note: Simulated conversation combining the Family Archive with historical era context from public knowledge._`,
      '',
      ...messages.map((m) => {
        const speaker = m.role === 'user' ? '**You**' : `**${context.person.first_name} (AI Simulation)**`;
        const notes: string[] = [];
        if (m.citedSources?.length) {
          notes.push(`Archive sources: ${m.citedSources.map((s) => s.title).join('; ')}`);
        }
        if (m.usedHistoricalContext) {
          notes.push('Includes historical context based on available public knowledge');
        }
        return `${speaker}\n${m.content}${notes.length ? `\n_${notes.join(' · ')}_` : ''}\n`;
      }),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    setCopiedTranscript(true);
    setTimeout(() => setCopiedTranscript(false), 2000);
  }

  const lifespanLabel = context
    ? [yearOf(context.person.birth_date), yearOf(context.person.death_date)].filter(Boolean).join(' – ')
    : '';

  return (
    <Dialog.Root open={Boolean(slug)} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 sm:inset-y-0 sm:left-auto sm:right-0 z-50 flex max-h-[92vh] sm:max-h-none w-full sm:w-[32rem] flex-col rounded-t-2xl sm:rounded-none bg-[var(--surface)] border-t sm:border-t-0 sm:border-l border-[var(--border)] shadow-2xl">
          {/* Header */}
          <div className="border-b border-[var(--border)] px-5 py-4 bg-[var(--surface)]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                    <Sparkles className="h-3 w-3" />
                    AI Historical Simulation
                  </span>
                  {context?.ai_mode === 'mock' && (
                    <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] tabular-nums text-[var(--dim)]">
                      Local Mock Mode
                    </span>
                  )}
                </div>
                <Dialog.Title className="mt-1.5 font-editorial text-xl font-semibold leading-tight truncate">
                  {context ? `Chat with ${context.person.display_name}` : 'Opening conversation…'}
                </Dialog.Title>
                {context && (
                  <p className="mt-0.5 text-xs text-[var(--dim)]">
                    {lifespanLabel ? `${lifespanLabel} · ` : ''}
                    {context.person.branch}
                    {context.person.birth_place ? ` · ${context.person.birth_place}` : ''}
                  </p>
                )}
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close ancestor chat"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {/* Conversation Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {loadingContext && (
              <div className="py-12 text-center text-sm text-[var(--dim)]">
                Gathering family records and historical context…
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-[#c85a3a]/30 bg-[#c85a3a]/10 px-4 py-3 text-xs text-[#9e3f24]">
                {error}
              </div>
            )}

            {context && messages.length === 0 && !loadingContext && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/70 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                    <MessagesSquare className="h-4 w-4 text-[var(--accent)]" />
                    How this simulation works
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--dim)]">
                    This is an AI-driven historical conversation with{' '}
                    <strong className="text-[var(--text)]">{context.person.first_name}</strong>. Personal
                    details come strictly from your family archive ({context.archive_summary.sources_count}{' '}
                    family-visible sources, {context.archive_summary.stories_count} stories,{' '}
                    {context.archive_summary.journeys_count} journeys), complemented by historical context
                    about their era and geography. Chats are session-only and not saved to the server.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Suggested starters
                  </div>
                  <div className="space-y-2">
                    {context.starter_questions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void sendMessage(q)}
                        className="w-full text-left rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--surface-alt)]/50 transition-colors cursor-pointer"
                      >
                        “{q}”
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'border border-[var(--border)] bg-[var(--surface-alt)]/70 text-[var(--text)]'
                  }`}
                >
                  {m.role === 'user' ? (
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  ) : (
                    <RichText text={m.content} className="space-y-2.5 text-[13.5px] leading-relaxed" />
                  )}
                </div>

                {m.role === 'assistant' && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
                    {m.citedSources?.map((src) => (
                      <span
                        key={src.id}
                        title={src.citation}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--dim)]"
                      >
                        <BookOpen className="h-2.5 w-2.5 text-[var(--accent)]" />
                        {src.title}
                      </span>
                    ))}
                    {m.usedHistoricalContext && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] text-[var(--dim)]">
                        <Globe2 className="h-2.5 w-2.5 text-[var(--dim)]" />
                        Includes historical context · based on available public knowledge
                      </span>
                    )}
                    {m.boundaryTriggered && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] text-[var(--dim)]">
                        <ShieldCheck className="h-2.5 w-2.5 text-[var(--accent)]" />
                        Guided back to family & era topics
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-start">
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)]/70 px-4 py-3 text-xs text-[var(--dim)] animate-pulse">
                  {context?.person.first_name || 'Ancestor'} is reflecting…
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Footer Input + Ephemeral Actions */}
          {context && (
            <div className="border-t border-[var(--border)] p-4 bg-[var(--surface)] space-y-2.5">
              {messages.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-[var(--dim)]">
                  <span>Session-only chat · not saved</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyTranscript}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      {copiedTranscript ? (
                        <>
                          <Check className="h-3 w-3 text-[var(--tier-verified)]" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy transcript
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMessages([]);
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Clear
                    </button>
                  </div>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(input);
                }}
                className="flex items-end gap-2"
              >
                <input
                  type="text"
                  maxLength={1000}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={sending}
                  placeholder={`Ask ${context.person.first_name} about their life and times…`}
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Send message"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
