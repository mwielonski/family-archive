import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  ExternalLink,
  Loader2,
  Lock,
  Search,
  Sparkles,
  AlertTriangle,
  ArrowRight,
  BookOpen,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';

interface TargetPerson {
  id: string;
  displayName: string;
  side: string;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  living: boolean;
}

interface TargetsResponse {
  people: TargetPerson[];
  pending_count: number;
  gemini_configured: boolean;
}

type ResearchGoal = 'ancestors' | 'enrich' | 'stories' | 'conflicts';

interface DiscoveryFinding {
  title: string;
  proposed_type: 'new-person' | 'new-fact' | 'correction' | 'story';
  summary: string;
  evidence_tier: 'open-lead' | 'family-confirmed';
  source_name: string;
  source_url?: string;
  why_interesting: string;
  queued_submission_id?: string;
}

interface DiscoveryMemo {
  mode: 'gemini-grounded' | 'gemini-research-plan' | 'unavailable';
  target_label: string;
  goal: ResearchGoal;
  summary: string;
  notice?: string;
  discoveries: DiscoveryFinding[];
  conflicts: Array<{ topic: string; details: string; decider_record: string }>;
  negatives: Array<{ source_checked: string; details: string }>;
  next_angles: string[];
  grounded_urls: Array<{ title: string; uri: string }>;
  queued_count: number;
  living_privacy_guard: boolean;
}

const GOAL_OPTIONS: Array<{ id: ResearchGoal; title: string; desc: string }> = [
  {
    id: 'ancestors',
    title: 'Find missing ancestors',
    desc: 'Search for parents, siblings, and earlier generations',
  },
  {
    id: 'enrich',
    title: 'Enrich current profile',
    desc: 'Dates, residences, occupations, military & census records',
  },
  {
    id: 'stories',
    title: 'Find interesting stories',
    desc: 'Newspapers, town history, ship crossings & era context',
  },
  {
    id: 'conflicts',
    title: 'Resolve open conflicts',
    desc: 'Alternate spellings, disputed dates & decider records',
  },
];

export function ResearchAgentPanel({
  pendingQueueCount,
  onRefreshQueue,
  onOpenQueue,
  onToast,
}: {
  pendingQueueCount: number;
  onRefreshQueue: () => Promise<void> | void;
  onOpenQueue: () => void;
  onToast: (msg: string) => void;
}) {
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [validating, setValidating] = useState(false);

  const [targetPersonId, setTargetPersonId] = useState('');
  const [customQuery, setCustomQuery] = useState('');
  const [goal, setGoal] = useState<ResearchGoal>('ancestors');
  const [queueProposals, setQueueProposals] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [memo, setMemo] = useState<DiscoveryMemo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTargets = () =>
    apiFetch<TargetsResponse>('/api/v1/admin/research-agent/targets')
      .then(setTargets)
      .catch(() => {});

  useEffect(() => {
    loadTargets();
  }, [pendingQueueCount]);

  const handleValidatePending = async () => {
    setValidating(true);
    setError(null);
    try {
      const res = await apiFetch<{ processed: number }>('/api/v1/admin/research-agent/run', {
        method: 'POST',
      });
      onToast(`Research Agent validated ${res.processed} pending contribution(s). Review them in the Review Queue.`);
      await onRefreshQueue();
      await loadTargets();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  };

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetPersonId && !customQuery.trim()) {
      setError('Pick a person from your archive or enter a custom research focus.');
      return;
    }
    setDiscovering(true);
    setError(null);
    setMemo(null);
    try {
      const res = await apiFetch<DiscoveryMemo>('/api/v1/admin/research-agent/discover', {
        method: 'POST',
        body: JSON.stringify({
          targetPersonId: targetPersonId || undefined,
          customQuery: customQuery.trim() || undefined,
          goal,
          queueProposals,
        }),
      });
      setMemo(res);
      if (res.queued_count > 0) {
        onToast(
          `Found ${res.discoveries.length} lead(s) and queued ${res.queued_count} proposal(s) for your review.`,
        );
        await onRefreshQueue();
      } else {
        onToast('Public research pass complete.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const pendingCount = targets?.pending_count ?? pendingQueueCount;

  return (
    <div className="space-y-6">
      {/* Intro banner */}
      <div className="panel-recessed p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)]">
            <Sparkles className="h-3.5 w-3.5" />
            Archive Research Agent
          </div>
          <p className="text-sm text-[var(--text)]">
            Two jobs in one place: <strong>validate family submissions</strong> and{' '}
            <strong>search public records</strong> to grow your tree with new ancestors, facts, and stories.
            Nothing ever goes live without your approval (R6).
          </p>
        </div>
        <div className="text-[11px] text-[var(--dim)] rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          {targets?.gemini_configured
            ? 'Live web search: Ready'
            : 'Live web search: Needs GEMINI_API_KEY'}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-400/50 bg-red-500/10 px-4 py-3 text-xs text-[var(--text)] flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Two primary workflow cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Mode A: Validate user contributions */}
        <section className="card-surface p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
              <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
              A · Validate Contributions
            </div>
            <h2 className="font-editorial text-lg font-bold">Check Pending Family Submissions</h2>
            <p className="text-xs text-[var(--dim)] leading-relaxed">
              Automatically checks pending member edits for citations (R1), date conflicts, living-person privacy (R8),
              and prose rules (R3), then attaches an advisory validation report.
            </p>
            <div className="pt-2">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-xs text-[var(--dim)]">Awaiting validation</span>
                <span className="tabular-nums text-base font-bold text-[var(--text)]">{pendingCount}</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <button
              type="button"
              disabled={validating || pendingCount === 0}
              onClick={handleValidatePending}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[var(--text)] px-4 py-2 text-xs font-semibold text-[var(--bg)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              {validating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Validating…
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Validate Pending ({pendingCount})
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onOpenQueue}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-1.5 text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
            >
              Open Review Queue
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {/* Mode B: On-demand public source research */}
        <section className="card-surface p-5 lg:col-span-2">
          <form onSubmit={handleDiscover} className="space-y-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                <Compass className="h-4 w-4 text-[var(--accent)]" />
                B · Grow the Tree (Public Source Search)
              </div>
              <h2 className="font-editorial text-lg font-bold">Run an On-Demand Research Pass</h2>
              <p className="text-xs text-[var(--dim)]">
                Searches publicly available genealogy records (FamilySearch, Chronicling America, Fulton History,
                Internet Archive, Find a Grave, NARA, newspapers) and grades every clue conservatively as a Lead.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  Target Person (optional)
                </span>
                <select
                  value={targetPersonId}
                  onChange={(e) => setTargetPersonId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
                >
                  <option value="">— Custom focus below —</option>
                  {(targets?.people || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                      {p.birthDate ? ` (b. ${p.birthDate.slice(0, 4)}` : ''}
                      {p.deathDate ? `–${p.deathDate.slice(0, 4)})` : p.birthDate ? ')' : ''}
                      {p.living ? ' · Living' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                  Extra Focus / Custom Lead
                </span>
                <input
                  type="text"
                  value={customQuery}
                  onChange={(e) => setCustomQuery(e.target.value)}
                  placeholder="e.g. Check 1910 census & passenger lists..."
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] placeholder:text-[var(--dim)]/70"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)]">
                Research Goal
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {GOAL_OPTIONS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setGoal(g.id)}
                    className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                      goal === g.id
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                        : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]/50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[var(--text)]">{g.title}</div>
                    <div className="text-[11px] text-[var(--dim)]">{g.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--dim)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={queueProposals}
                  onChange={(e) => setQueueProposals(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Queue discoveries in Review Queue for my approval (R6)
              </label>

              <button
                type="submit"
                disabled={discovering || (!targetPersonId && !customQuery.trim())}
                className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {discovering ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Searching Public Sources…
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Run Public Research Pass
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Research Memo Results */}
      {memo && (
        <section className="card-surface p-5 sm:p-6 space-y-5" aria-label="Research Memo">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)]">
                <BookOpen className="h-3.5 w-3.5" />
                Research Memo · {memo.goal}
              </div>
              <h3 className="font-editorial text-xl font-bold">{memo.target_label}</h3>
              <p className="text-sm text-[var(--text)] max-w-3xl leading-relaxed">{memo.summary}</p>
            </div>
            {memo.queued_count > 0 && (
              <button
                type="button"
                onClick={onOpenQueue}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)]/15 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/25 cursor-pointer"
              >
                {memo.queued_count} queued in Review Queue
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {memo.notice && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-[var(--text)] flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>{memo.notice}</span>
            </div>
          )}

          {memo.living_privacy_guard && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2 text-xs text-[var(--dim)] flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
              Living-person privacy guard active (R8): exact birth dates, street addresses, and private notes were
              withheld from external search.
            </div>
          )}

          {/* Discoveries */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
              Discoveries &amp; Leads ({memo.discoveries.length})
            </h4>
            {memo.discoveries.length === 0 ? (
              <p className="text-xs text-[var(--dim)] italic">
                No new verifiable public leads returned for this pass. Check the negatives and next angles below.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {memo.discoveries.map((d, idx) => (
                  <article
                    key={idx}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-widest rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--accent)]">
                        {d.proposed_type} · Lead
                      </span>
                      {d.queued_submission_id && (
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                          Queued for review
                        </span>
                      )}
                    </div>
                    <h5 className="font-editorial text-base font-bold text-[var(--text)]">{d.title}</h5>
                    <p className="text-xs text-[var(--text)] leading-relaxed">{d.summary}</p>
                    <p className="text-[11px] text-[var(--dim)]">
                      <strong>Why it matters:</strong> {d.why_interesting}
                    </p>
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
                      <span>Source: {d.source_name}</span>
                      {d.source_url && (
                        <a
                          href={d.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                        >
                          Open source
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Conflicts & Negatives */}
          {(memo.conflicts.length > 0 || memo.negatives.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              {memo.conflicts.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                    Conflicts Found ({memo.conflicts.length})
                  </div>
                  {memo.conflicts.map((c, i) => (
                    <div key={i} className="text-xs space-y-0.5">
                      <div className="font-semibold text-[var(--text)]">{c.topic}</div>
                      <div className="text-[var(--dim)]">{c.details}</div>
                      <div className="text-[11px] text-[var(--text)]">
                        <strong>Decider record:</strong> {c.decider_record}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {memo.negatives.length > 0 && (
                <div className="panel-recessed p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Negatives Logged ({memo.negatives.length})
                  </div>
                  {memo.negatives.map((n, i) => (
                    <div key={i} className="text-xs space-y-0.5">
                      <div className="font-semibold text-[var(--text)]">{n.source_checked}</div>
                      <div className="text-[var(--dim)]">{n.details}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Next Research Angles & Grounded Links */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            {memo.next_angles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                  Recommended Next Angles
                </div>
                <ul className="list-disc list-inside space-y-1 text-xs text-[var(--text)]">
                  {memo.next_angles.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            )}

            {memo.grounded_urls.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                  Verified Search Sources ({memo.grounded_urls.length})
                </div>
                <ul className="space-y-1 text-xs">
                  {memo.grounded_urls.slice(0, 8).map((u, i) => (
                    <li key={i}>
                      <a
                        href={u.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline break-all"
                      >
                        {u.title}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
