import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';

interface PersonSummary {
  id: string;
  side: 'line_a' | 'line_b';
  branch: string;
  displayName: string;
  maidenName: string | null;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  living: boolean;
  confidence: string;
  famousRelative: boolean;
}

export function PeopleView({
  onOpenPerson,
}: {
  onOpenPerson: (slug: string) => void;
}) {
  const [side, setSide] = useState<'all' | 'line_a' | 'line_b'>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<PersonSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (side !== 'all') params.set('side', side);
    apiFetch<{ items: PersonSummary[] }>(`/api/v1/people?${params.toString()}`)
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, [side]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        (p.maidenName && p.maidenName.toLowerCase().includes(q)) ||
        p.branch.toLowerCase().includes(q),
    );
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, PersonSummary[]>();
    for (const p of filtered) {
      const list = map.get(p.branch) || [];
      list.push(p);
      map.set(p.branch, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-2xl font-bold">Everyone in the trees</h1>
          <p className="text-sm text-[var(--dim)]">
            {filtered.length} {filtered.length === 1 ? 'person' : 'people'} indexed across both family sides.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
            {[
              { id: 'all', label: 'Both sides' },
              { id: 'line_a', label: "Line A" },
              { id: 'line_b', label: "Line B" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSide(opt.id as 'all' | 'line_a' | 'line_b')}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  side === opt.id ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--dim)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or branch…"
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="card-surface p-4 space-y-2.5">
              <div className="skeleton h-4 w-32" />
              <div className="skeleton h-5 w-1/2" />
              <div className="skeleton h-3.5 w-2/3" />
            </div>
          ))}
        </div>
      ) : grouped.length === 0 ? (
        <div className="card-surface p-10 text-center space-y-3">
          <div className="font-editorial text-lg font-semibold">No relatives match “{query}”</div>
          <p className="text-sm text-[var(--dim)]">
            Try searching by maiden name, branch, or switch to Both sides.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSide('all');
            }}
            className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map(([branch, list]) => (
            <section key={branch} className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">{branch}</h2>
              <div className="card-surface divide-y divide-[var(--border)] overflow-hidden">
                {list.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPerson(p.id)}
                    className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left hover:bg-[var(--surface-alt)] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-editorial text-base font-semibold">{p.displayName}</span>
                      </div>
                      <div className="text-[13px] text-[var(--dim)]">
                        {p.side === 'line_a' ? "Line A" : "Line B"}
                        {p.birthDate ? ` · b. ${p.birthDate.slice(0, 4)}` : ''}
                        {p.birthPlace ? `, ${p.birthPlace}` : ''}
                      </div>
                    </div>
                    <div className="shrink-0">
                      <ConfidenceTag tier={p.confidence} />
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
