import { useEffect, useState } from 'react';
import {
  FileText,
  HelpCircle,
  Globe2,
  ArrowUpDown,
  Calendar,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';
import { ErrorRetryCard, SkeletonRows } from '../components/StateFeedback.js';

interface TimelineEntry {
  id: string;
  entry_type: 'event' | 'document' | 'question' | 'era-note';
  sort_date: string;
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
  document_id?: string | null;
  question_id?: string | null;
  source_citation: string | null;
}

interface TimelineResponse {
  items: TimelineEntry[];
  total: number;
  bounds: { min_year: number | null; max_year: number | null };
  facets: {
    people: Array<{ id: string; name: string }>;
    branches: string[];
  };
}

const TYPE_OPTIONS = [
  { id: 'event', label: 'Life events' },
  { id: 'document', label: 'Documents' },
  { id: 'question', label: 'Open questions' },
  { id: 'era-note', label: 'Era context' },
] as const;

export function TimelineView({
  onOpenPerson,
  onOpenDocument,
}: {
  onOpenPerson: (slug: string) => void;
  onOpenDocument: (docSlug: string) => void;
}) {
  const [data, setData] = useState<TimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [filterSide, setFilterSide] = useState('');
  const [filterPerson, setFilterPerson] = useState('');
  const [filterBranch, setFilterBranch] = useState('');
  const [activeTypes, setActiveTypes] = useState<Set<string>>(
    new Set(['event', 'document', 'question', 'era-note']),
  );

  function toggleType(id: string) {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    params.set('order', order);
    params.set('types', Array.from(activeTypes).join(','));
    if (filterSide) params.set('side', filterSide);
    if (filterPerson) params.set('person', filterPerson);
    if (filterBranch) params.set('branch', filterBranch);

    apiFetch<TimelineResponse>(`/api/v1/timeline?${params.toString()}`)
      .then(setData)
      .catch((err) => {
        setData(null);
        setError(err instanceof Error ? err.message : 'Unable to load timeline.');
      })
      .finally(() => setLoading(false));
  }, [order, filterSide, filterPerson, filterBranch, activeTypes, retryKey]);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-bold">Family Timeline</h1>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {data
              ? `${data.total} dated entries${data.bounds.min_year ? ` · ${data.bounds.min_year} – ${data.bounds.max_year}` : ''}`
              : 'Loading timeline…'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
          {order === 'asc' ? 'Oldest first' : 'Newest first'}
        </button>
      </div>

      {/* Filters */}
      <div className="card-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {TYPE_OPTIONS.map((opt) => {
            const on = activeTypes.has(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleType(opt.id)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  on
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--dim)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by side"
            value={filterSide}
            onChange={(e) => setFilterSide(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All sides</option>
            <option value="line_a">Line A</option>
            <option value="line_b">Line B</option>
          </select>
          <select
            aria-label="Filter by branch"
            value={filterBranch}
            onChange={(e) => setFilterBranch(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All branches</option>
            {(data?.facets.branches || []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by person"
            value={filterPerson}
            onChange={(e) => setFilterPerson(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs max-w-[200px]"
          >
            <option value="">All people</option>
            {(data?.facets.people || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Chronological Stream */}
      {loading ? (
        <SkeletonRows count={4} heightClass="h-20" />
      ) : error ? (
        <ErrorRetryCard
          title="Could not load timeline"
          message={error}
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      ) : !data || data.items.length === 0 ? (
        <div className="card-surface p-10 text-center space-y-2">
          <Calendar className="mx-auto h-7 w-7 text-[var(--dim)]" />
          <p className="text-sm font-medium">No dated entries match these filters</p>
          <p className="text-xs text-[var(--dim)]">Undated records do not appear on the Timeline.</p>
        </div>
      ) : (
        <div className="relative pl-4 sm:pl-24 space-y-3">
          <div className="hidden sm:block absolute left-[4.75rem] top-2 bottom-2 w-px bg-[var(--border)]" />

          {data.items.map((entry) => {
            const isEra = entry.entry_type === 'era-note';
            const isQuestion = entry.entry_type === 'question';
            const isDoc = entry.entry_type === 'document';

            return (
              <article key={entry.id} className="relative flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-5">
                {/* Year column */}
                <div className="sm:absolute sm:-left-24 sm:w-[4.25rem] sm:text-right pt-1">
                  <span className="tabular-nums text-xs font-semibold text-[var(--dim)]">
                    {entry.display_date}
                  </span>
                </div>

                {/* Axis dot */}
                <span
                  aria-hidden="true"
                  className={`hidden sm:block absolute -left-[1.45rem] top-2.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg)] ${
                    isEra
                      ? 'bg-[var(--dim)]'
                      : isQuestion
                        ? 'bg-[var(--tier-open)]'
                        : isDoc
                          ? 'bg-[var(--tier-family)]'
                          : 'bg-[var(--accent)]'
                  }`}
                />

                {/* Card body */}
                <div
                  className={`flex-1 rounded-xl p-4 space-y-1.5 ${
                    isEra
                      ? 'bg-[var(--surface-alt)]/60 border border-[var(--border)]/70'
                      : isQuestion
                        ? 'bg-[var(--tier-open)]/5 border border-dashed border-[var(--tier-open)]/60'
                        : 'card-surface'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-[var(--dim)]">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      {isEra && <Globe2 className="h-3 w-3" />}
                      {isQuestion && <HelpCircle className="h-3 w-3 text-[var(--tier-open)]" />}
                      {isDoc && <FileText className="h-3 w-3 text-[var(--tier-family)]" />}
                      {isEra
                        ? 'Era context'
                        : isQuestion
                          ? 'Open question'
                          : isDoc
                            ? 'Archive document'
                            : 'Life event'}
                      {entry.is_inference ? ' · inference' : ''}
                    </span>
                    {!isEra && entry.tier && <ConfidenceTag tier={entry.tier} />}
                  </div>

                  {isDoc && entry.document_id ? (
                    <button
                      type="button"
                      onClick={() => onOpenDocument(entry.document_id!)}
                      className="font-editorial text-base font-semibold text-[var(--accent)] hover:underline text-left cursor-pointer"
                    >
                      {entry.title}
                    </button>
                  ) : (
                    <h2 className={`font-editorial leading-snug ${isEra ? 'text-sm font-semibold text-[var(--text)]' : 'text-base font-semibold'}`}>
                      {entry.title}
                    </h2>
                  )}

                  {entry.summary_md && (
                    <p className="text-xs leading-relaxed text-[var(--dim)] whitespace-pre-wrap">
                      {entry.summary_md}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                    {entry.person_ids.map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => onOpenPerson(pid)}
                        className="text-[var(--accent)] hover:underline cursor-pointer"
                      >
                        {pid.replace(/-/g, ' ')}
                      </button>
                    ))}
                    {entry.source_citation && (
                      <span className="text-[10px] text-[var(--dim)]">
                        Source: {entry.source_citation}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
