import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Film, Play, X, Subtitles } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { VerdictBadge } from '../components/Badges.js';
import { RichText } from '../components/RichText.js';

// --- STORIES VIEW ---
interface StoryMedia {
  id: string;
  captionMd: string;
  transcriptionMd: string | null;
  rehostable: boolean;
  mimeType: string;
  url: string | null;
}

interface StoryItem {
  id: string;
  side: 'line_a' | 'line_b';
  branchLabel: string;
  title: string;
  bodyMd: string;
  sourceLine: string;
  personId: string | null;
  media?: StoryMedia[];
}

interface DocumentaryInfo {
  available: boolean;
  title?: string;
  subtitle?: string;
  videoUrl?: string;
  srtUrl?: string;
}

export function StoriesView({ onOpenPerson }: { onOpenPerson: (slug: string) => void }) {
  const [side, setSide] = useState<'all' | 'line_a' | 'line_b'>('all');
  const [items, setItems] = useState<StoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [docInfo, setDocInfo] = useState<DocumentaryInfo | null>(null);
  const [showPlayer, setShowPlayer] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<DocumentaryInfo>('/api/v1/documentary')
      .then((res) => {
        if (res && res.available && res.videoUrl) setDocInfo(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const q = side === 'all' ? '' : `?side=${side}`;
    apiFetch<{ items: StoryItem[] }>(`/api/v1/stories${q}`)
      .then((r) => setItems(r.items))
      .finally(() => setLoading(false));
  }, [side]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-editorial text-2xl font-bold">People &amp; Stories</h1>
        <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
          {(['all', 'line_a', 'line_b'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                side === s ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)]'
              }`}
            >
              {s === 'all' ? 'Both sides' : s === 'line_a' ? "Line A" : "Line B"}
            </button>
          ))}
        </div>
      </div>

      {/* Private Family Documentary Theater Card (behind invite-only auth) */}
      {docInfo?.available && docInfo.videoUrl && (
        <section
          aria-label="Family Documentary"
          className="card-surface overflow-hidden border-[var(--accent)]/40"
        >
          <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 bg-[var(--surface-cinema)] text-[var(--surface-cinema-text)]">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]">
                <Film className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--accent-gold)]">
                  Archive Film · Private Family Screening
                </div>
                <h2 className="font-editorial text-lg sm:text-xl font-bold leading-snug">
                  {docInfo.title || 'How Our Lines Came Together'}
                </h2>
                <p className="text-xs text-[var(--surface-cinema-muted)]">
                  {docInfo.subtitle || 'Real archive documents & photos · Burned-in subtitles · Local Kokoro narration'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {docInfo.srtUrl && (
                <a
                  href={docInfo.srtUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-xs text-[var(--surface-cinema-text)] hover:bg-white/10"
                >
                  <Subtitles className="h-3.5 w-3.5" />
                  SRT
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowPlayer((p) => !p)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-gold)] px-4 py-1.5 text-xs font-semibold text-[var(--surface-cinema)] hover:opacity-90 cursor-pointer"
              >
                {showPlayer ? <X className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {showPlayer ? 'Close player' : 'Watch the Documentary'}
              </button>
            </div>
          </div>

          {showPlayer && (
            <div className="bg-black p-2 sm:p-4 space-y-2">
              <video
                src={docInfo.videoUrl}
                controls
                playsInline
                preload="metadata"
                className="w-full aspect-video max-h-[70vh] rounded-lg bg-black"
                onCanPlay={() => setVideoError(null)}
                onError={() =>
                  setVideoError(
                    'The video could not play inline in this browser. You can open it directly using the link below.',
                  )
                }
              />
              {videoError && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs text-[var(--surface-cinema-text)]">
                  <span>{videoError}</span>
                  <a
                    href={docInfo.videoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-[var(--accent-gold)] px-3 py-1 font-semibold text-[var(--surface-cinema)]"
                  >
                    Open Video Directly
                  </a>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Spec 1.6 §5 (CC-1..CC-7): Editorial-gated Close Calls collection */}
      <section className="panel-recessed p-4 sm:p-5 space-y-2" aria-label="Close Calls">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)]">
            Close Calls · 0 approved yet
          </div>
          <span className="text-[11px] text-[var(--dim)]">Editorial gate active</span>
        </div>
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          Survival-critical moments on a direct family line appear here only once both the peril evidence and the card title are approved. Ordinary migrations remain in the Stories collection below.
        </p>
      </section>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="card-surface p-6 space-y-3">
              <div className="skeleton h-3.5 w-36" />
              <div className="skeleton h-6 w-2/3" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-5/6" />
            </div>
          ))}
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-5">
        {items.map((st) => (
          <article key={st.id} className="card-surface p-5 sm:p-6 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">{st.branchLabel}</div>
            <h2 className="font-editorial text-xl font-bold">{st.title}</h2>
            <RichText text={st.bodyMd} className="font-editorial text-base leading-relaxed" />

            {st.media && st.media.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                {st.media.map((m) => (
                  <div key={m.id} className="space-y-2">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] p-2">
                      {m.rehostable && m.url && !m.mimeType.includes('pdf') ? (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(m.url)}
                          aria-label={`Enlarge ${m.captionMd || 'archival photo'}`}
                          className="block w-full rounded-md cursor-zoom-in"
                        >
                          <img
                            src={m.url}
                            alt={m.captionMd}
                            className="max-h-72 w-full rounded-md object-contain"
                          />
                        </button>
                      ) : m.rehostable && m.url && m.mimeType.includes('pdf') ? (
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
                          Citation-only archival reference
                        </div>
                      )}
                    </div>
                    {m.captionMd && (
                      <p className="text-xs text-[var(--dim)]">
                        {m.captionMd}{' '}
                        {m.rehostable && m.url && !m.mimeType.includes('pdf') && (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(m.url)}
                            className="min-h-0 py-0 underline text-[var(--accent)] cursor-pointer"
                          >
                            Tap to enlarge
                          </button>
                        )}
                      </p>
                    )}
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
              </div>
            )}

            {st.sourceLine && (
              <div className="border-t border-dashed border-[var(--border)] pt-3 text-xs text-[var(--dim)]">
                {st.sourceLine}
              </div>
            )}
            {st.personId && (
              <button
                type="button"
                onClick={() => onOpenPerson(st.personId!)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
              >
                Open profile <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </article>
        ))}
      </div>
      )}

      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 cursor-zoom-out"
          onClick={() => setLightboxUrl(null)}
        >
          <img src={lightboxUrl} alt="Enlarged archival document" className="max-h-[92vh] max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  );
}

// --- FAMILY LORE VIEW ---
interface LoreVersion {
  id: string;
  label: string;
  claimMd: string;
  verdict: string;
  verdictNoteMd: string;
  evidenceForMd: string;
  evidenceAgainstMd: string;
}

interface LoreItem {
  id: string;
  title: string;
  teller: string | null;
  framingMd: string;
  relatedPersonIds: string[];
  versions: LoreVersion[];
}

export function LoreView({ onOpenPerson }: { onOpenPerson: (slug: string) => void }) {
  const [items, setItems] = useState<LoreItem[]>([]);

  useEffect(() => {
    apiFetch<{ items: LoreItem[] }>('/api/v1/lore').then((r) => setItems(r.items));
  }, []);

  return (
    <div className="space-y-6">
      <div className="max-w-3xl space-y-2">
        <h1 className="font-editorial text-2xl font-bold">Family Lore</h1>
        <p className="font-editorial text-base text-[var(--dim)]">
          Handed-down stories graded transparently against primary records. Where multiple versions exist, each version is evaluated separately.
        </p>
      </div>

      <div className="card-surface p-4 flex flex-wrap gap-2">
        {['proven', 'partly-true', 'still-open', 'open1827', 'family-belief', 'not-supported', 'corrected', 'contested', 'resolved', 'both'].map((v) => (
          <VerdictBadge key={v} verdict={v} />
        ))}
      </div>

      <div className="space-y-5">
        {items.map((item) => (
          <article key={item.id} className="card-surface p-5 sm:p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="font-editorial text-xl font-bold">{item.title}</h2>
              {item.teller && <div className="text-xs text-[var(--dim)]">As told by {item.teller}</div>}
              <p className="font-editorial text-base text-[var(--dim)] pt-1">{item.framingMd}</p>
            </div>

            <div className="space-y-4">
              {item.versions.map((v, idx) => (
                <div
                  key={v.id}
                  className={idx > 0 ? 'border-t border-dashed border-[var(--border)] pt-4 space-y-2' : 'space-y-2'}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-sm">{v.label}</h3>
                    <VerdictBadge verdict={v.verdict} />
                  </div>
                  <p className="font-editorial text-base">{v.claimMd}</p>
                  {v.verdictNoteMd && <p className="text-sm font-medium text-[var(--text)]">{v.verdictNoteMd}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
                    {v.evidenceForMd && (
                      <div className="panel-recessed p-3">
                        <div className="font-semibold uppercase tracking-wider text-[var(--dim)] mb-1">Evidence for</div>
                        <p>{v.evidenceForMd}</p>
                      </div>
                    )}
                    {v.evidenceAgainstMd && (
                      <div className="panel-recessed p-3">
                        <div className="font-semibold uppercase tracking-wider text-[var(--dim)] mb-1">Evidence against</div>
                        <p>{v.evidenceAgainstMd}</p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {item.relatedPersonIds.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {item.relatedPersonIds.map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onOpenPerson(pid)}
                    className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    About {pid.replace(/-/g, ' ')} →
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

// --- QUESTIONS VIEW ---
interface QuestionItem {
  id: string;
  askTo: string;
  askToContext: string | null;
  topic: string;
  questionMd: string;
  restsOnMd?: string | null;
  settlesItMd?: string | null;
  status: 'open' | 'answered' | 'closed';
  answerMd: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  interest_count?: number;
  viewer_has_interest?: boolean;
}

export function QuestionsView({ canSubmit }: { canSubmit: boolean }) {
  const [items, setItems] = useState<QuestionItem[]>([]);
  const [stats, setStats] = useState({ answered: 0, total: 0 });
  const [activeAnswerId, setActiveAnswerId] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = () => {
    apiFetch<{ items: QuestionItem[]; answered_count: number; total: number }>('/api/v1/questions').then((r) => {
      setItems(r.items);
      setStats({ answered: r.answered_count, total: r.total });
    });
  };

  useEffect(load, []);

  async function submitAnswer(qId: string) {
    if (!answerText.trim()) return;
    await apiFetch(`/api/v1/questions/${qId}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answer_text: answerText.trim() }),
    });
    setActiveAnswerId(null);
    setAnswerText('');
    setNotice('Your answer has been submitted! The Research Agent will validate it and an archive admin will review it before it appears live.');
  }

  const pct = stats.total > 0 ? Math.round((stats.answered / stats.total) * 100) : 0;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-editorial text-2xl font-bold">Questions for the family</h1>
        <div className="flex items-center justify-between text-xs text-[var(--dim)]">
          <span>
            {stats.answered} of {stats.total} answered
          </span>
          <span>{pct}%</span>
        </div>
        <div className="h-2 w-full rounded-full bg-[var(--surface-alt)] overflow-hidden">
          <div className="h-full rounded-full bg-[var(--accent)] transition-[transform,opacity,background-color,border-color,box-shadow,width]" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-success)] bg-[var(--status-success)]/10 px-4 py-3 text-sm">
          <CheckCircle2 className="h-4 w-4 text-[var(--status-success)] shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="space-y-4">
        {items.map((q) => (
          <div key={q.id} className="card-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                  For {q.askTo} · {q.topic}
                </div>
                {q.askToContext && <div className="text-xs text-[var(--dim)]">{q.askToContext}</div>}
              </div>
              <span className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[11px] uppercase text-[var(--dim)]">
                {q.status}
              </span>
            </div>

            <p className="font-editorial text-base font-medium">{q.questionMd}</p>

            {q.status === 'open' && (q.restsOnMd || q.settlesItMd) && (
              <div className="space-y-1 text-xs text-[var(--dim)]">
                {q.restsOnMd && (
                  <p>
                    <strong className="text-[var(--text)]">Rests on:</strong> {q.restsOnMd}
                  </p>
                )}
                {q.settlesItMd && (
                  <p>
                    <strong className="text-[var(--text)]">What would settle it:</strong> {q.settlesItMd}
                  </p>
                )}
              </div>
            )}

            {q.answerMd ? (
              <div className="panel-recessed p-3.5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  What they said {q.answeredBy ? `— ${q.answeredBy}` : ''}
                </div>
                <p className="font-editorial text-sm whitespace-pre-wrap">{q.answerMd}</p>
              </div>
            ) : canSubmit ? (
              activeAnswerId === q.id ? (
                <div className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={answerText}
                    onChange={(e) => setAnswerText(e.target.value)}
                    placeholder="Share what you know here…"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm outline-none focus:border-[var(--accent)]"
                  />
                  <p className="text-xs text-[var(--dim)]">Your answer goes to the archive admin for review before it appears.</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void submitAnswer(q.id)}
                      className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
                    >
                      Submit answer for review
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveAnswerId(null)}
                      className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveAnswerId(q.id)}
                  className="rounded-lg border border-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                >
                  Share what you know
                </button>
              )
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// --- HOW THIS TREE WAS BUILT VIEW ---
export function HowBuiltView() {
  const [page, setPage] = useState<{ title: string; subtitle: string | null; sections: Array<{ heading: string; body_md: string }> } | null>(null);

  useEffect(() => {
    apiFetch<{ page: { title: string; subtitle: string | null; sections: Array<{ heading: string; body_md: string }> } }>(
      '/api/v1/pages/how-this-tree-was-built',
    )
      .then((r) => setPage(r.page))
      .catch(() => setPage(null));
  }, []);

  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-12">
      <div className="space-y-2">
        <h1 className="font-editorial text-3xl font-bold">{page?.title || 'How This Tree Was Built'}</h1>
        {page?.subtitle && <p className="text-sm text-[var(--dim)]">{page.subtitle}</p>}
      </div>
      {page?.sections.map((s, idx) => (
        <section key={idx} className="space-y-2">
          <h2 className="font-editorial text-xl font-semibold">{s.heading}</h2>
          <p className="font-editorial text-base leading-relaxed text-[var(--text)] whitespace-pre-line">{s.body_md}</p>
        </section>
      ))}
    </div>
  );
}
