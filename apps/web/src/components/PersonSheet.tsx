import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X, PlusCircle, FileText, MapPin, BookOpen, HelpCircle, Link2, Check, MessagesSquare, GitBranch, Heart } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from './Badges.js';
import { RichText } from './RichText.js';
import { ErrorRetryCard } from './StateFeedback.js';
import { LineThroughYouCard } from './LineThroughYouCard.js';

interface PersonProfileResponse {
  person: {
    id: string;
    side: string;
    branch: string;
    displayName: string;
    maidenName: string | null;
    birthDate: string | null;
    birthDatePrecision: string;
    birthPlace: string | null;
    deathDate: string | null;
    deathDatePrecision: string;
    deathPlace: string | null;
    living: boolean;
    confidence: string;
    bioMd: string;
    famousRelative: boolean;
  };
  claims: Array<{
    id: string;
    field: string;
    valueJson: Record<string, unknown>;
    tier: string;
    isInference: boolean;
    source: { title: string; citation: string } | null;
  }>;
  residences: Array<{
    id: string;
    valueJson: { dates?: string; place?: string; address?: string; note?: string };
    tier: string;
    source: { title: string; citation: string } | null;
  }>;
  gallery: Array<{
    id: string;
    captionMd: string;
    transcriptionMd: string | null;
    credit: string;
    mimeType: string;
    rehostable: boolean;
    url: string | null;
  }>;
  stories: Array<{ id: string; title: string; bodyMd: string; sourceLine: string }>;
  questions: Array<{ id: string; topic: string; questionMd: string; status: string; answerMd: string | null }>;
  open_questions?: Array<{
    id: string;
    topic: string;
    question_md: string;
    rests_on_md: string | null;
    settles_it_md: string | null;
    ask_to: string;
    ask_to_context: string | null;
    interest_count: number;
    viewer_has_interest: boolean;
  }>;
  tree_placement?: {
    placed: boolean;
    side: string;
    famous_only: boolean;
  };
  line_to_root?: Array<{
    id: string;
    displayName: string;
    year: string | null;
    tier?: string;
  }>;
  viewer_relationship?: string | null;
  families?: Array<{
    id: string;
    unionType: string;
    partnerAId: string | null;
    partnerBId: string | null;
    unknownLabel?: string;
    displayLine?: string;
    children: Array<{
      personId: string;
      displayName?: string;
      relationship: string;
      tier: string;
    }>;
  }>;
  unresolved_children?: Array<{
    personId: string;
    displayName: string;
    relationship: string;
    tier: string;
  }>;
  related_people?: Record<string, { id: string; displayName: string; confidence: string }>;
}

function formatVitalDate(dateStr: string | null, precision?: string): string {
  if (!dateStr) return 'Unknown';
  const year = dateStr.slice(0, 4);
  if (precision === 'circa') return `c. ${year}`;
  if (precision === 'year') return year;
  if (precision === 'month') {
    const dt = new Date(`${dateStr}T00:00:00`);
    return isNaN(dt.getTime()) ? year : dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }
  const dt = new Date(`${dateStr}T00:00:00`);
  return isNaN(dt.getTime()) ? dateStr : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PersonSheet({
  slug,
  onClose,
  onSelectPerson,
  onSuggestEdit,
  onChatWithAncestor,
  onShowInTree,
  onAnswerQuestion,
}: {
  slug: string | null;
  onClose: () => void;
  onSelectPerson?: (personSlug: string) => void;
  onSuggestEdit?: (personSlug: string, displayName: string) => void;
  onChatWithAncestor?: (personSlug: string) => void;
  onShowInTree?: (side: string, personSlug: string) => void;
  onAnswerQuestion?: (questionId: string, questionMd: string, personSlug: string, displayName: string) => void;
}) {
  const [data, setData] = useState<PersonProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [interestBusyId, setInterestBusyId] = useState<string | null>(null);

  async function toggleQuestionInterest(questionId: string, currentlyInterested: boolean) {
    setInterestBusyId(questionId);
    try {
      const res = await apiFetch<{ interest_count: number; viewer_has_interest: boolean }>(
        `/api/v1/questions/${encodeURIComponent(questionId)}/interest`,
        { method: currentlyInterested ? 'DELETE' : 'POST' },
      );
      setData((prev) =>
        prev && prev.open_questions
          ? {
              ...prev,
              open_questions: prev.open_questions.map((q) =>
                q.id === questionId
                  ? { ...q, interest_count: res.interest_count, viewer_has_interest: res.viewer_has_interest }
                  : q,
              ),
            }
          : prev,
      );
    } finally {
      setInterestBusyId(null);
    }
  }

  useEffect(() => {
    if (!slug) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    apiFetch<PersonProfileResponse>(`/api/v1/people/${slug}`)
      .then(setData)
      .catch((err) => {
        setData(null);
        setError(err instanceof Error ? err.message : 'Unable to load this profile.');
      })
      .finally(() => setLoading(false));
  }, [slug, retryKey]);

  return (
    <>
      <Dialog.Root open={Boolean(slug)} onOpenChange={(o) => !o && onClose()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
          <Dialog.Content className="fixed inset-x-0 bottom-0 sm:inset-y-0 sm:left-auto sm:right-0 z-50 flex max-h-[88vh] sm:max-h-none w-full sm:w-[28rem] flex-col rounded-t-2xl sm:rounded-none bg-[var(--surface)] border-t sm:border-t-0 sm:border-l border-[var(--border)] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
              <div>
                <Dialog.Title className="font-editorial text-2xl font-semibold leading-tight">
                  {data?.person.displayName || 'Loading profile…'}
                </Dialog.Title>
                {data && (
                  <p className="mt-1 text-xs text-[var(--dim)]">
                    {data.person.side === 'line_a' ? "Line A" : "Line B"} · {data.person.branch}
                    {data.person.maidenName ? ` · née ${data.person.maidenName}` : ''}
                    {data.viewer_relationship ? ` · ${data.viewer_relationship.replace(/^your /, 'Your ')}` : ''}
                  </p>
                )}
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close profile"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
              {loading && (
                <div className="space-y-4">
                  <div className="skeleton h-5 w-28" />
                  <div className="skeleton h-20 w-full" />
                  <div className="space-y-2">
                    <div className="skeleton h-4 w-full" />
                    <div className="skeleton h-4 w-5/6" />
                    <div className="skeleton h-4 w-4/6" />
                  </div>
                </div>
              )}
              {!loading && error && (
                <ErrorRetryCard
                  title="Could not load profile"
                  message={error}
                  onRetry={() => setRetryKey((k) => k + 1)}
                />
              )}
              {!loading && !error && data && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <ConfidenceTag tier={data.person.confidence} />
                    {onShowInTree && data.tree_placement?.placed && (
                      <button
                        type="button"
                        onClick={() => onShowInTree(data.tree_placement!.side, data.person.id)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors cursor-pointer"
                      >
                        <GitBranch className="h-3 w-3" />
                        Show in tree
                      </button>
                    )}
                  </div>

                  {/* Vitals */}
                  <div className="panel-recessed p-3.5 space-y-2 text-sm">
                    <div className="flex gap-3">
                      <span className="w-14 shrink-0 text-xs font-medium uppercase tracking-wider text-[var(--dim)]">
                        Born
                      </span>
                      <span>
                        {formatVitalDate(data.person.birthDate, data.person.birthDatePrecision)}
                        {data.person.birthPlace ? ` · ${data.person.birthPlace}` : ''}
                      </span>
                    </div>
                    <div className="flex gap-3">
                      <span className="w-14 shrink-0 text-xs font-medium uppercase tracking-wider text-[var(--dim)]">
                        {data.person.living ? 'Status' : 'Died'}
                      </span>
                      <span>
                        {data.person.living
                          ? 'Living'
                          : `${formatVitalDate(data.person.deathDate, data.person.deathDatePrecision)}${data.person.deathPlace ? ` · ${data.person.deathPlace}` : ''}`}
                      </span>
                    </div>
                  </div>

                  {/* Bio */}
                  {data.person.bioMd && (
                    <RichText text={data.person.bioMd} className="font-editorial text-base leading-relaxed" />
                  )}

                  {/* Spec 1.6 §6 (CHAIN-1..6): Animated "The Line Through You" */}
                  {data.line_to_root && data.line_to_root.length >= 2 && (
                    <LineThroughYouCard
                      nodes={data.line_to_root}
                      currentPersonId={data.person.id}
                      onSelectPerson={onSelectPerson}
                    />
                  )}

                  {/* Spec 1.2-views §5.1: "What we don't know yet" open-question block (absent if empty) */}
                  {data.open_questions && data.open_questions.length > 0 && (
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)] flex items-center gap-1.5">
                        <HelpCircle className="h-3.5 w-3.5 text-[var(--tier-open)]" />
                        What we don&apos;t know yet
                      </h3>
                      <div className="space-y-3">
                        {data.open_questions.map((oq) => (
                          <div
                            key={oq.id}
                            className="rounded-xl border border-dashed border-[var(--tier-open)]/50 bg-[var(--tier-open)]/5 p-3.5 space-y-2"
                          >
                            <p className="font-editorial text-sm font-medium leading-snug">
                              {oq.question_md}
                            </p>
                            {oq.rests_on_md && (
                              <div className="text-xs text-[var(--dim)]">
                                <strong className="text-[var(--text)]">Rests on:</strong> {oq.rests_on_md}
                              </div>
                            )}
                            {oq.settles_it_md && (
                              <div className="text-xs text-[var(--dim)]">
                                <strong className="text-[var(--text)]">What would settle it:</strong> {oq.settles_it_md}
                              </div>
                            )}
                            {oq.ask_to && (
                              <div className="text-[11px] text-[var(--dim)]">
                                Directed to: {oq.ask_to}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {onAnswerQuestion && (
                                <button
                                  type="button"
                                  onClick={() => onAnswerQuestion(oq.id, oq.question_md, data.person.id, data.person.displayName)}
                                  className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 cursor-pointer"
                                >
                                  I know something
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={interestBusyId === oq.id}
                                onClick={() => void toggleQuestionInterest(oq.id, oq.viewer_has_interest)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                  oq.viewer_has_interest
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]'
                                }`}
                              >
                                <Heart className={`h-3 w-3 ${oq.viewer_has_interest ? 'fill-current' : ''}`} />
                                {oq.viewer_has_interest ? 'Want to know' : 'I want to know too'}
                              </button>
                              {oq.interest_count >= 1 && (
                                <span className="text-[11px] text-[var(--dim)]">
                                  {oq.interest_count} {oq.interest_count === 1 ? 'relative wants' : 'relatives want'} to know
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Family / Families block (§10.3 — no singular spouse field, no former/current/ordinal labels) */}
                  {data.families && data.families.length > 0 && (
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        {data.families.length === 1 ? 'Family' : 'Families'}
                      </h3>
                      <div className="space-y-2.5">
                        {data.families.map((fam) => {
                          const partnerId =
                            fam.partnerAId === data.person.id ? fam.partnerBId : fam.partnerAId;
                          const partner = partnerId ? data.related_people?.[partnerId] : null;
                          return (
                            <div
                              key={fam.id}
                              className="panel-recessed p-3.5 space-y-2 border border-[var(--border)]"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] font-editorial text-xs font-semibold text-[var(--dim)]"
                                >
                                  &amp;
                                </span>
                                {partner ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectPerson?.(partner.id)}
                                    className="font-editorial text-base font-semibold text-[var(--text)] hover:text-[var(--accent)] hover:underline text-left cursor-pointer"
                                  >
                                    {partner.displayName}
                                  </button>
                                ) : (
                                  <span className="font-editorial text-sm italic text-[var(--dim)]">
                                    {fam.unknownLabel || 'Partner not yet identified'}
                                  </span>
                                )}
                              </div>
                              {fam.displayLine && (
                                <div className="pl-8 font-editorial text-xs italic text-[var(--dim)]">
                                  {fam.displayLine}
                                </div>
                              )}
                              {fam.children.length > 0 && (
                                <div className="pl-8 flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--dim)]">
                                    Children:
                                  </span>
                                  {fam.children.map((ch) => (
                                    <button
                                      key={ch.personId}
                                      type="button"
                                      onClick={() => onSelectPerson?.(ch.personId)}
                                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                                    >
                                      {ch.displayName || ch.personId}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {data.unresolved_children && data.unresolved_children.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        Children — union not yet established
                      </h3>
                      <div className="flex flex-wrap gap-1.5">
                        {data.unresolved_children.map((ch) => (
                          <button
                            key={ch.personId}
                            type="button"
                            onClick={() => onSelectPerson?.(ch.personId)}
                            className="rounded-full border border-dashed border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                          >
                            {ch.displayName}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Residences (R4: street addresses shown; deduplicated for display) */}
                  {data.residences.length > 0 && (() => {
                    const seenRes = new Set<string>();
                    const uniqueRes = data.residences.filter((r) => {
                      const key = `${r.valueJson.dates || ''}|${r.valueJson.address || ''}|${r.valueJson.place || ''}|${r.valueJson.note || ''}`.toLowerCase();
                      if (seenRes.has(key)) return false;
                      seenRes.add(key);
                      return true;
                    });
                    return (
                    <section className="space-y-3">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        <MapPin className="h-3.5 w-3.5" />
                        Residences
                      </h3>
                      <div className="space-y-3">
                        {uniqueRes.map((r) => (
                          <div key={r.id} className="border-l-2 border-[var(--border)] pl-3 space-y-1">
                            <div className="text-sm font-medium">
                              {r.valueJson.dates ? `${r.valueJson.dates} — ` : ''}
                              {r.valueJson.address || r.valueJson.place}
                            </div>
                            {r.valueJson.address && r.valueJson.place && (
                              <div className="text-xs text-[var(--dim)]">{r.valueJson.place}</div>
                            )}
                            {r.valueJson.note && <div className="text-xs text-[var(--dim)]">{r.valueJson.note}</div>}
                            <ConfidenceTag tier={r.tier} sourceCitation={r.source?.citation} />
                          </div>
                        ))}
                      </div>
                    </section>
                    );
                  })()}

                  {/* Other claims (human-formatted dates + deduplicated verbatim rows) */}
                  {data.claims.filter((c) => c.field !== 'residence').length > 0 && (() => {
                    const formatClaimValue = (vj: Record<string, unknown>): string => {
                      const rawDate = typeof vj.date === 'string' ? vj.date : null;
                      const prec = typeof vj.precision === 'string' ? vj.precision : null;
                      if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
                        const [y, m, d] = rawDate.split('-');
                        let formatted = rawDate;
                        if (prec === 'year') formatted = y;
                        else if (prec === 'circa') formatted = `c. ${y}`;
                        else if (prec === 'month') {
                          const dt = new Date(`${y}-${m}-01T00:00:00Z`);
                          formatted = dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
                        } else if (prec === 'day') {
                          const dt = new Date(`${y}-${m}-${d}T00:00:00Z`);
                          formatted = dt.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                        }
                        const extras = Object.entries(vj)
                          .filter(([k, v]) => k !== 'date' && k !== 'precision' && Boolean(v))
                          .map(([, v]) => String(v));
                        return [formatted, ...extras].join(' · ');
                      }
                      return Object.values(vj).filter(Boolean).join(' · ');
                    };
                    const seenFacts = new Set<string>();
                    const uniqueFacts = data.claims
                      .filter((c) => c.field !== 'residence')
                      .filter((c) => {
                        const display = formatClaimValue(c.valueJson);
                        const key = `${c.field}|${display}`.toLowerCase();
                        if (seenFacts.has(key)) return false;
                        seenFacts.add(key);
                        return true;
                      });
                    return (
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        Documented Facts
                      </h3>
                      {uniqueFacts.map((c) => (
                          <div key={c.id} className="rounded-lg border border-[var(--border)] p-3 space-y-1">
                            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                              {c.field.replace(/_/g, ' ')}
                            </div>
                            <div className="text-sm">
                              {formatClaimValue(c.valueJson)}
                            </div>
                            <ConfidenceTag
                              tier={c.tier}
                              isInference={c.isInference}
                              sourceCitation={c.source?.citation}
                            />
                          </div>
                        ))}
                    </section>
                    );
                  })()}

                  {/* Stories */}
                  {data.stories.length > 0 && (
                    <section className="space-y-3">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        <BookOpen className="h-3.5 w-3.5" />
                        Related Stories
                      </h3>
                      {data.stories.map((st) => (
                        <div key={st.id} className="card-surface p-3.5 space-y-1.5">
                          <div className="font-editorial font-semibold">{st.title}</div>
                          <p className="font-editorial text-sm leading-relaxed text-[var(--dim)]">{st.bodyMd}</p>
                          {st.sourceLine && (
                            <p className="text-[11px] text-[var(--dim)] border-t border-dashed border-[var(--border)] pt-2">
                              {st.sourceLine}
                            </p>
                          )}
                        </div>
                      ))}
                    </section>
                  )}

                  {/* Gallery */}
                  {data.gallery.length > 0 && (
                    <section className="space-y-3">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        <FileText className="h-3.5 w-3.5" />
                        From the family archive
                      </h3>
                      {data.gallery.map((m) => (
                        <div key={m.id} className="space-y-2">
                          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] p-2">
                            {m.rehostable && m.url && !m.mimeType?.includes('pdf') ? (
                              <img
                                src={m.url}
                                alt={m.captionMd}
                                onClick={() => setLightboxUrl(m.url)}
                                className="max-h-72 w-full rounded-md object-contain cursor-zoom-in"
                              />
                            ) : m.rehostable && m.url && m.mimeType?.includes('pdf') ? (
                              <a
                                href={m.url}
                                target="_blank"
                                rel="noreferrer"
                                className="block py-6 text-center text-xs font-medium text-[var(--accent)] underline"
                              >
                                Open archival PDF document →
                              </a>
                            ) : (
                              <div className="py-6 text-center text-xs text-[var(--dim)]">
                                Citation-only archival reference (external copyright — not re-hosted)
                              </div>
                            )}
                          </div>
                          <p className="text-xs text-[var(--dim)]">
                            {m.captionMd}{' '}
                            {m.rehostable && m.url && (
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(m.url)}
                                className="underline text-[var(--accent)] cursor-pointer"
                              >
                                Tap to enlarge
                              </button>
                            )}
                          </p>
                          {m.transcriptionMd && (
                            <details className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-xs">
                              <summary className="cursor-pointer font-medium">Read the full transcription</summary>
                              <p className="mt-2 font-editorial text-sm leading-relaxed whitespace-pre-wrap">
                                {m.transcriptionMd}
                              </p>
                            </details>
                          )}
                        </div>
                      ))}
                    </section>
                  )}

                  {/* Open Questions */}
                  {data.questions.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                        <HelpCircle className="h-3.5 w-3.5" />
                        Questions
                      </h3>
                      {data.questions.map((q) => (
                        <div key={q.id} className="panel-recessed p-3 text-sm space-y-1">
                          <div className="font-editorial">{q.questionMd}</div>
                          {q.answerMd && <p className="text-xs text-[var(--dim)]">Answer: {q.answerMd}</p>}
                        </div>
                      ))}
                    </section>
                  )}
                </>
              )}
            </div>

            {data && (
              <div className="border-t border-[var(--border)] p-4 space-y-2 bg-[var(--surface)]">
                <div className="flex items-center gap-2">
                  {onChatWithAncestor && !data.person.living && (
                    <button
                      type="button"
                      onClick={() => onChatWithAncestor(data.person.id)}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition-colors cursor-pointer"
                    >
                      <MessagesSquare className="h-3.5 w-3.5" />
                      Chat with {data.person.displayName.split(/\s+/)[0]} (AI Simulation)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/#people?person=${encodeURIComponent(data.person.id)}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer ${
                      !(onChatWithAncestor && !data.person.living) ? 'flex-1' : ''
                    }`}
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--tier-verified)]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5 text-[var(--dim)]" />
                        Copy link
                      </>
                    )}
                  </button>
                </div>
                {onSuggestEdit && (
                  <button
                    type="button"
                    onClick={() => onSuggestEdit(data.person.id, data.person.displayName)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <PlusCircle className="h-4 w-4" />
                    Suggest a correction or add a photo
                  </button>
                )}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 cursor-zoom-out"
          onClick={() => setLightboxUrl(null)}
        >
          <img src={lightboxUrl} alt="Enlarged archival document" className="max-h-[92vh] max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </>
  );
}
