import { useState, useRef, useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Sparkles, X, Send, ArrowUpRight, PlusCircle, RotateCcw, Users, User } from 'lucide-react';
import { apiFetch, streamAskArchive, type AskCitation } from '../lib/api.js';
import { ConfidenceTag } from './Badges.js';
import { RichText } from './RichText.js';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  citations?: AskCitation[];
  mode?: string;
}

const STARTER_PROMPTS = [
  'How far apart were Dzikowiec and Werynia in Galicia, and how close did they settle in America?',
  'What ship did Helen Hayes sail on to Ellis Island in 1910?',
  'What is the verdict on the Mayflower family lore?',
  'Who served in the U.S. Navy and worked at General Electric?',
];

const CONTEXT_PROMPTS: Record<string, string[]> = {
  trees: [
    'Which ancestors bridge Line A and Line B family branches?',
    'Who are the earliest record-verified ancestors on both sides?',
    'Which parent-child links are still open leads or unverified?',
  ],
  people: [
    'Who served in the U.S. Navy or military according to our records?',
    'Which ancestors lived in Brooklyn, Toledo, or Albany?',
    'Who in the archive worked as an architect, engineer, or draftsman?',
  ],
  stories: [
    'What is the story behind Arthur Vance and the Municipal Works Office?',
    'What do our family stories say about Ellis Island arrivals?',
    'Which stories correct an older family memoir or assumption?',
  ],
  map: [
    'How far apart were Dzikowiec and Werynia in Galicia, and how close did they settle in America?',
    'Which ports did our immigrant ancestors sail through?',
    'Where did the Vance and Reed families live across New York and Ohio?',
  ],
  places: [
    'How far apart were Dzikowiec and Werynia in Galicia, and how close did they settle in America?',
    'Which ancestors lived in Toledo, Ohio?',
    'Which places are still unpinned and need exact coordinates?',
  ],
  journeys: [
    'What ship did Helen Hayes sail on to Ellis Island in 1910?',
    'Which voyages crossed from Europe to New York in the early 1900s?',
    'What records document the immigration journeys on Line A?',
  ],
  archive: [
    'Which documents include full transcriptions or translations?',
    'What do the census records tell us about the Vance household?',
    'Which archival items are citation-only?',
  ],
  timeline: [
    'What major family milestones happened between 1900 and 1950?',
    'Which records are dated only to a year or circa?',
    'Who was born during the Great Depression or World War II?',
  ],
  lore: [
    'What is the verdict on the Mayflower family lore?',
    'Which family legends have been confirmed by records vs. corrected?',
    'Are there any unresolved royal or famous-relative claims?',
  ],
  questions: [
    'What are the most important open research questions right now?',
    'Which open questions could living family members help answer?',
    'What records would settle our biggest open leads?',
  ],
};

export function AskDrawer({
  open,
  onOpenChange,
  initialQuestion,
  activeContext,
  userFirstName,
  onNavigateCitation,
  onOpenContribute,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialQuestion?: string;
  activeContext?: string;
  userFirstName?: string;
  onNavigateCitation: (entityType: string, entityId: string) => void;
  onOpenContribute: () => void;
}) {
  const starterPrompts =
    (activeContext && CONTEXT_PROMPTS[activeContext]) || STARTER_PROMPTS;
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<'none' | 'life' | 'compare'>('none');
  const [peopleList, setPeopleList] = useState<Array<{ id: string; displayName: string }>>([]);
  const [pickA, setPickA] = useState('');
  const [pickB, setPickB] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && pickerMode !== 'none' && peopleList.length === 0) {
      apiFetch<Array<{ id: string; displayName: string }>>('/api/v1/people')
        .then((rows) => {
          const sorted = [...rows].sort((a, b) => a.displayName.localeCompare(b.displayName));
          setPeopleList(sorted);
        })
        .catch(() => {});
    }
  }, [open, pickerMode, peopleList.length]);

  useEffect(() => {
    if (open && initialQuestion && initialQuestion.trim()) {
      void handleAsk(initialQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialQuestion]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function handleAsk(questionText: string) {
    const q = questionText.trim();
    if (!q || streaming) return;
    setError(null);
    setInput('');

    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: 'user', content: q }, { role: 'assistant', content: '' }]);
    setStreaming(true);

    try {
      await streamAskArchive(
        { question: q, famous: false, history },
        (delta) => {
          setMessages((prev) => {
            const copy = [...prev];
            const last = copy[copy.length - 1];
            if (last && last.role === 'assistant') {
              copy[copy.length - 1] = { ...last, content: last.content + delta };
            }
            return copy;
          });
        },
        (meta) => {
          setMessages((prev) => {
            const copy = [...prev];
            const last = copy[copy.length - 1];
            if (last && last.role === 'assistant') {
              copy[copy.length - 1] = { ...last, citations: meta.citations, mode: meta.mode };
            }
            return copy;
          });
        },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the archive assistant.');
    } finally {
      setStreaming(false);
    }
  }

  const friendlyFirstName = (() => {
    if (!userFirstName) return undefined;
    const raw = userFirstName.trim();
    if (raw.toLowerCase() === 'archive-admin') return 'Admin';
    if (raw.includes('@')) return raw.split('@')[0];
    return raw;
  })();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <Dialog.Title className="font-editorial text-base font-bold">
                  {friendlyFirstName ? `What do you want to know, ${friendlyFirstName}?` : 'Ask the Archive'}
                </Dialog.Title>
                <Dialog.Description className="text-xs text-[var(--dim)]">
                  Perspective: the archive’s family archive
                  {activeContext ? ` · Asking about ${activeContext}` : ''}
                </Dialog.Description>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {messages.length > 0 && !streaming && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setError(null);
                  }}
                  title="Start a new conversation"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  New chat
                </button>
              )}
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close Ask drawer"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {messages.length === 0 && (
              <div className="space-y-4 py-3">
                <p className="font-editorial text-base leading-relaxed text-[var(--dim)]">
                  Ask anything about our family history—vital dates, migrations, occupations, family lore verdicts, or transcribed documents. Every answer cites its archive source and confidence tier.
                </p>

                {/* Spec 1.6 ASK-6: Two primary actions ("Tell me somebody's life" & "Compare two people") */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPickerMode((m) => (m === 'life' ? 'none' : 'life'))}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      pickerMode === 'life'
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--text)] text-[var(--bg)] hover:opacity-90'
                    }`}
                  >
                    <User className="h-3.5 w-3.5" />
                    Tell me somebody’s life
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerMode((m) => (m === 'compare' ? 'none' : 'compare'))}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      pickerMode === 'compare'
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--text)] text-[var(--bg)] hover:opacity-90'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Compare two people
                  </button>
                </div>

                {pickerMode !== 'none' && (
                  <div className="panel-recessed panel-enter p-3 space-y-2.5 text-xs">
                    <label className="block space-y-1">
                      <span className="font-medium text-[var(--dim)]">
                        {pickerMode === 'life' ? 'Choose a family member' : 'First person'}
                      </span>
                      <select
                        value={pickA}
                        onChange={(e) => setPickA(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
                      >
                        <option value="">Select person…</option>
                        {peopleList.map((p) => (
                          <option key={p.id} value={p.displayName}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                    </label>
                    {pickerMode === 'compare' && (
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--dim)]">Second person</span>
                        <select
                          value={pickB}
                          onChange={(e) => setPickB(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
                        >
                          <option value="">Select person…</option>
                          {peopleList.map((p) => (
                            <option key={p.id} value={p.displayName}>
                              {p.displayName}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={pickerMode === 'life' ? !pickA : !pickA || !pickB || pickA === pickB}
                      onClick={() => {
                        const q =
                          pickerMode === 'life'
                            ? `Tell me the documented life story of ${pickA}, citing archive sources and confidence tiers.`
                            : `Compare ${pickA} and ${pickB} side by side using only documented archive facts: dates, places, occupations, and any shared places or people. Cite sources for every fact.`;
                        setPickerMode('none');
                        void handleAsk(q);
                      }}
                      className="w-full rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                    >
                      {pickerMode === 'life' ? 'Tell their story' : 'Compare side by side'}
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Try asking
                  </div>
                  <div className="flex flex-col gap-2">
                    {starterPrompts.map((prompt, idx) => (
                      <button
                        key={prompt}
                        type="button"
                        style={{ animationDelay: `${idx * 70}ms` }}
                        onClick={() => void handleAsk(prompt)}
                        className="panel-enter rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-left text-sm text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={idx} className={m.role === 'user' ? 'flex justify-end' : 'space-y-2.5'}>
                {m.role === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl bg-[var(--text)] px-4 py-2.5 text-sm text-[var(--bg)]">
                    {m.content}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-3">
                    <div className="font-editorial text-[15px] leading-relaxed">
                      {m.content ? (
                        <RichText text={m.content} />
                      ) : streaming ? (
                        <div className="flex items-center gap-2 text-sm text-[var(--dim)]">
                          <span className="inline-flex gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-pulse [animation-delay:150ms]" />
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-pulse [animation-delay:300ms]" />
                          </span>
                          <span>Searching the family archive…</span>
                        </div>
                      ) : null}
                    </div>

                    {m.content && (
                      <div className="text-[10px] font-medium text-[var(--dim)] pt-1">
                        Perspective: the archive’s family archive
                        {friendlyFirstName ? ` (signed in as ${friendlyFirstName})` : ''}
                      </div>
                    )}

                    {m.citations && m.citations.length > 0 && (
                      <div className="border-t border-dashed border-[var(--border)] pt-3 space-y-2">
                        <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--dim)]">
                          From the archive ({m.citations.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {m.citations.map((c) => (
                            <button
                              key={`${c.entity_type}-${c.entity_id}`}
                              type="button"
                              onClick={() => {
                                onOpenChange(false);
                                onNavigateCitation(c.entity_type, c.entity_id);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs hover:border-[var(--accent)] transition-colors cursor-pointer"
                            >
                              <span className="tabular-nums text-[10px] text-[var(--accent)]">[{c.index}]</span>
                              <span className="font-medium truncate max-w-[180px]">{c.title}</span>
                              <ArrowUpRight className="h-3 w-3 text-[var(--dim)]" />
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-3 pt-1">
                          {m.citations.slice(0, 3).map((c) =>
                            c.tier ? <ConfidenceTag key={c.entity_id} tier={c.tier} /> : null,
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {error && (
              <div className="rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">
                {error}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Footer input */}
          <div className="border-t border-[var(--border)] p-4 space-y-2.5 bg-[var(--surface)]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk(input);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about family, places…"
                className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
                disabled={streaming}
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-medium text-white disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Ask
              </button>
            </form>
            <div className="flex items-center justify-end text-[11px] text-[var(--dim)]">
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onOpenContribute();
                }}
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
              >
                <PlusCircle className="h-3 w-3" />
                Know something we’re missing? Contribute
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
