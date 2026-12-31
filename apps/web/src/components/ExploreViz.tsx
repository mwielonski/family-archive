import { useEffect, useMemo, useState } from 'react';
import {
  CircleDot,
  GitBranch,
  GanttChart,
  MapPin,
  Play,
  Pause,
  RotateCcw,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from './Badges.js';
import { TreeView } from '../views/TreeView.js';
import { MapView, type MapMode } from '../views/MapView.js';

export type VizMode = 'circle' | 'tree' | 'lifetimes' | 'map';

interface VizPerson {
  id: string;
  displayName: string;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  living: boolean;
  confidence: string;
  famousRelative: boolean;
}

interface VizUnion {
  id: string;
  side: string;
  branchClass: 'pat' | 'mat' | 'mix' | 'root' | 'sib';
  partnerAId: string | null;
  partnerBId: string | null;
  fatherUnionId: string | null;
  motherUnionId: string | null;
  directChildId: string | null;
}

interface EnrichedPerson extends VizPerson {
  birthYear: number | null;
  deathYear: number | null;
  isCoarseDate: boolean;
  generation: number;
  branch: 'pat' | 'mat' | 'mix' | 'root' | 'other';
  color: string;
}

const BRANCH_COLORS: Record<string, string> = {
  pat: '#5b7d9e',
  mat: '#6d8f6d',
  mix: '#8a7ba6',
  root: '#b08d2f',
  other: '#9a6a86',
};

const STORAGE_KEY = 'ft_viz_mode_v1';

const MODE_CAPTIONS: Record<VizMode, string> = {
  circle: 'Concentric rings around the family root — tap any dot to see who it is.',
  tree: 'Full pedigree view — hover or tap any card to trace parents and children.',
  lifetimes: 'One bar is one life. Pale bars rest on estimated or year-only dates.',
  map: 'Where each life unfolded — zoom in and clusters separate into individual places.',
};

function getInitialMode(propMode?: VizMode): VizMode {
  if (propMode) return propMode;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'circle' || saved === 'tree' || saved === 'lifetimes' || saved === 'map') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  // D-1.6-VIZ-DEFAULT: first open lands on Circle
  return 'circle';
}

function parseYear(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const m = /^(\d{4})/.exec(dateStr);
  return m ? Number(m[1]) : null;
}

function isYearOnly(dateStr: string | null): boolean {
  if (!dateStr) return true;
  return dateStr.endsWith('-01-01') || dateStr.length === 4;
}

export function ExploreViz({
  initialMode,
  onOpenPerson,
  onOpenDocument,
  onAskArchive,
  onContribute,
  treeSide,
  treeMode,
  treeFocus,
}: {
  initialMode?: VizMode;
  onOpenPerson: (slug: string) => void;
  onOpenDocument: (docSlug: string) => void;
  onAskArchive: (question?: string) => void;
  onContribute?: (topic?: string) => void;
  treeSide?: 'both' | 'line_a' | 'line_b';
  treeMode?: 'canvas' | 'outline';
  treeFocus?: string | null;
}) {
  const [mode, setMode] = useState<VizMode>(() => getInitialMode(initialMode));
  const [mapMode, setMapMode] = useState<MapMode>('places');
  const [peopleMap, setPeopleMap] = useState<Record<string, VizPerson>>({});
  const [unions, setUnions] = useState<VizUnion[]>([]);
  const [loading, setLoading] = useState(true);
  const [branchFilter, setBranchFilter] = useState<'all' | 'pat' | 'mat' | 'mix'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const currentYear = new Date().getFullYear();
  const [cursorYear, setCursorYear] = useState<number>(currentYear);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiFetch<{ unions: VizUnion[]; people: Record<string, VizPerson> }>('/api/v1/tree?side=both')
      .then((res) => {
        if (cancelled) return;
        setPeopleMap(res.people || {});
        setUnions(res.unions || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Build single shared object set (VIZ-1) with deterministic BFS generation rings
  const { enriched, minYear, maxYear } = useMemo(() => {
    const branchByPerson = new Map<string, 'pat' | 'mat' | 'mix' | 'root'>();
    const unionById = new Map(unions.map((u) => [u.id, u]));
    const parentsByPerson = new Map<string, string[]>();

    for (const u of unions) {
      const b = u.branchClass === 'sib' ? 'mix' : u.branchClass;
      if (u.partnerAId && !branchByPerson.has(u.partnerAId)) branchByPerson.set(u.partnerAId, b);
      if (u.partnerBId && !branchByPerson.has(u.partnerBId)) branchByPerson.set(u.partnerBId, b);
      if (u.directChildId) {
        const list = parentsByPerson.get(u.directChildId) || [];
        if (u.partnerAId && !list.includes(u.partnerAId)) list.push(u.partnerAId);
        if (u.partnerBId && !list.includes(u.partnerBId)) list.push(u.partnerBId);
        parentsByPerson.set(u.directChildId, list);
      }
      if (u.fatherUnionId) {
        const fu = unionById.get(u.fatherUnionId);
        if (u.partnerAId && fu) {
          const list = parentsByPerson.get(u.partnerAId) || [];
          if (fu.partnerAId && !list.includes(fu.partnerAId)) list.push(fu.partnerAId);
          if (fu.partnerBId && !list.includes(fu.partnerBId)) list.push(fu.partnerBId);
          parentsByPerson.set(u.partnerAId, list);
        }
      }
      if (u.motherUnionId) {
        const mu = unionById.get(u.motherUnionId);
        if (u.partnerBId && mu) {
          const list = parentsByPerson.get(u.partnerBId) || [];
          if (mu.partnerAId && !list.includes(mu.partnerAId)) list.push(mu.partnerAId);
          if (mu.partnerBId && !list.includes(mu.partnerBId)) list.push(mu.partnerBId);
          parentsByPerson.set(u.partnerBId, list);
        }
      }
    }

    const genByPerson = new Map<string, number>();
    const roots = ['alex-vance', 'sam-reed'].filter((id) => peopleMap[id]);
    const queue: Array<[string, number]> = roots.map((id) => [id, 0]);
    for (const r of roots) genByPerson.set(r, 0);
    while (queue.length > 0) {
      const [curr, g] = queue.shift()!;
      for (const pid of parentsByPerson.get(curr) || []) {
        if (!genByPerson.has(pid) && peopleMap[pid]) {
          genByPerson.set(pid, Math.min(g + 1, 7));
          queue.push([pid, g + 1]);
        }
      }
    }

    let minY = 1800;
    const all: EnrichedPerson[] = Object.values(peopleMap).map((p) => {
      const birthYear = parseYear(p.birthDate);
      const deathYear = parseYear(p.deathDate);
      if (birthYear && birthYear < minY) minY = birthYear;
      const b = branchByPerson.get(p.id) || 'other';
      const fallbackGen =
        birthYear !== null ? Math.min(7, Math.max(0, Math.floor((1980 - birthYear) / 28))) : 4;
      const generation = genByPerson.get(p.id) ?? fallbackGen;
      return {
        ...p,
        birthYear,
        deathYear,
        isCoarseDate: isYearOnly(p.birthDate) || isYearOnly(p.deathDate),
        generation,
        branch: b,
        color: BRANCH_COLORS[b] || BRANCH_COLORS.other,
      };
    });

    all.sort((a, b) => a.generation - b.generation || (a.birthYear ?? 9999) - (b.birthYear ?? 9999) || a.displayName.localeCompare(b.displayName));
    return { enriched: all, minYear: Math.max(1500, minY), maxYear: currentYear };
  }, [peopleMap, unions, currentYear]);

  const filtered = useMemo(() => {
    if (branchFilter === 'all') return enriched;
    return enriched.filter((p) => p.branch === branchFilter || p.branch === 'root');
  }, [enriched, branchFilter]);

  // VIZ-5 play/scrub time cursor (never auto-plays)
  useEffect(() => {
    if (!playing) return;
    if (cursorYear >= maxYear) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => {
      setCursorYear((y) => Math.min(maxYear, y + 4));
    }, 180);
    return () => window.clearTimeout(t);
  }, [playing, cursorYear, maxYear]);

  const reachedCount = useMemo(() => {
    return filtered.filter((p) => (p.birthYear ?? minYear) <= cursorYear).length;
  }, [filtered, cursorYear, minYear]);

  const selectedPerson = selectedId ? enriched.find((p) => p.id === selectedId) || null : null;

  // Compute Circle concentric ring coordinates (deterministic SVG 640×640)
  const circleNodes = useMemo(() => {
    const cx = 320;
    const cy = 320;
    const byGen = new Map<number, EnrichedPerson[]>();
    for (const p of filtered) {
      const list = byGen.get(p.generation) || [];
      list.push(p);
      byGen.set(p.generation, list);
    }
    const coords: Array<{ person: EnrichedPerson; x: number; y: number; r: number }> = [];
    for (const [gen, list] of byGen.entries()) {
      const radius = gen === 0 ? 18 : 48 + gen * 36;
      const step = (2 * Math.PI) / Math.max(1, list.length);
      list.forEach((person, idx) => {
        const angle = -Math.PI / 2 + idx * step;
        coords.push({
          person,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
          r: gen === 0 ? 8 : Math.max(4, 6.5 - gen * 0.35),
        });
      });
    }
    return coords;
  }, [filtered]);

  const lifetimeRows = useMemo(() => {
    return filtered.filter((p) => p.birthYear !== null).slice(0, 120);
  }, [filtered]);

  const spanYears = Math.max(1, maxYear - minYear);

  return (
    <div className="space-y-4">
      {/* Persistent Chrome (VIZ-2) */}
      <div className="card-surface p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Segmented Mode Switcher: Circle / Tree / Lifetimes / Map */}
          <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface-alt)] p-1">
            {(
              [
                { id: 'circle', label: 'Circle', icon: CircleDot },
                { id: 'tree', label: 'Tree', icon: GitBranch },
                { id: 'lifetimes', label: 'Lifetimes', icon: GanttChart },
                { id: 'map', label: 'Map', icon: MapPin },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 sm:px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent)] text-white shadow-sm'
                      : 'text-[var(--dim)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Branch Filter Chip (VIZ-6) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Everyone' },
                { id: 'pat', label: 'Paternal' },
                { id: 'mat', label: 'Maternal' },
                { id: 'mix', label: 'Mixed / Siblings' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBranchFilter(opt.id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  branchFilter === opt.id
                    ? 'border-[var(--text)] bg-[var(--text)] text-[var(--bg)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Summary Line + Mode Caption + Time Scrubber (VIZ-2 / VIZ-5) */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 pt-2 border-t border-[var(--border)]">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-editorial text-xl font-bold text-[var(--text)]">
                {filtered.length} people
              </span>
              {cursorYear < maxYear && (
                <span className="text-xs tabular-nums text-[var(--accent)]">
                  · {reachedCount} by {cursorYear}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--dim)]">{MODE_CAPTIONS[mode]}</p>
          </div>

          {(mode === 'circle' || mode === 'lifetimes') && (
            <div className="flex items-center gap-2 min-w-[220px] sm:min-w-[280px]">
              <button
                type="button"
                aria-label={playing ? 'Pause timeline' : 'Play through time'}
                onClick={() => {
                  if (cursorYear >= maxYear) setCursorYear(minYear);
                  setPlaying((p) => !p);
                }}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <input
                type="range"
                aria-label="Filter year"
                min={minYear}
                max={maxYear}
                value={cursorYear}
                onChange={(e) => {
                  setPlaying(false);
                  setCursorYear(Number(e.target.value));
                }}
                className="w-full accent-[var(--accent)] cursor-pointer"
              />
              <span className="tabular-nums text-xs font-semibold text-[var(--text)] w-11 text-right">
                {cursorYear}
              </span>
              {cursorYear < maxYear && (
                <button
                  type="button"
                  aria-label="Reset year"
                  onClick={() => {
                    setPlaying(false);
                    setCursorYear(maxYear);
                  }}
                  className="rounded-full border border-[var(--border)] p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mode Body */}
      {mode === 'circle' && (
        <div className="panel-enter grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8 card-surface p-4 flex items-center justify-center">
            {loading ? (
              <div className="skeleton h-[420px] w-full max-w-[520px] rounded-full" />
            ) : (
              <svg
                viewBox="0 0 640 640"
                className="w-full max-w-[560px] h-auto select-none"
                role="img"
                aria-label={`Concentric family fan chart with ${filtered.length} people`}
              >
                {[48, 84, 120, 156, 192, 228, 264, 300].map((r, i) => (
                  <circle
                    key={r}
                    cx={320}
                    cy={320}
                    r={r}
                    fill="none"
                    stroke="var(--border)"
                    strokeDasharray={i === 0 ? undefined : '2 4'}
                    opacity={0.75}
                  />
                ))}

                {circleNodes.map(({ person, x, y, r }) => {
                  const isDimmed = (person.birthYear ?? minYear) > cursorYear;
                  const isSelected = person.id === selectedId;
                  return (
                    <circle
                      key={person.id}
                      cx={x}
                      cy={y}
                      r={isSelected ? r + 3 : r}
                      fill={person.color}
                      stroke={isSelected ? 'var(--text)' : 'var(--surface)'}
                      strokeWidth={isSelected ? 2.5 : 1.5}
                      opacity={isDimmed ? 0.16 : 0.94}
                      className="cursor-pointer transition-[transform,opacity,background-color,border-color,box-shadow,width] duration-300"
                      onClick={() => setSelectedId(person.id)}
                    >
                      <title>
                        {person.displayName}
                        {person.birthYear ? ` (b. ${person.birthYear})` : ''}
                      </title>
                    </circle>
                  );
                })}
                <text
                  x={320}
                  y={324}
                  textAnchor="middle"
                  className="fill-[var(--dim)] text-[10px] font-semibold uppercase tracking-widest pointer-events-none"
                >
                  Root
                </text>
              </svg>
            )}
          </div>

          <aside className="lg:col-span-4 space-y-3">
            {selectedPerson ? (
              <div key={selectedPerson.id} className="card-surface panel-enter p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-xl font-bold leading-tight">
                      {selectedPerson.displayName}
                    </h2>
                    <p className="text-xs text-[var(--dim)] mt-0.5">
                      {selectedPerson.birthYear ? `b. ${selectedPerson.birthYear}` : 'Birth year unknown'}
                      {selectedPerson.living
                        ? ' · living'
                        : selectedPerson.deathYear
                          ? ` – ${selectedPerson.deathYear}`
                          : ''}
                    </p>
                  </div>
                  <span
                    className="h-3.5 w-3.5 rounded-full shrink-0 mt-1"
                    style={{ background: selectedPerson.color }}
                    title={`Branch: ${selectedPerson.branch}`}
                  />
                </div>
                <ConfidenceTag tier={selectedPerson.confidence} />
                {selectedPerson.birthPlace && (
                  <p className="text-xs text-[var(--dim)]">Born in {selectedPerson.birthPlace}</p>
                )}
                <button
                  type="button"
                  onClick={() => onOpenPerson(selectedPerson.id)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
                >
                  <User className="h-3.5 w-3.5" />
                  Open full profile
                </button>
              </div>
            ) : (
              <div className="card-surface p-4 text-xs text-[var(--dim)] space-y-2">
                <p className="font-semibold text-[var(--text)]">Tap any dot in the Circle</p>
                <p>
                  Each ring steps outward one generation from the root couple. Colors distinguish paternal, maternal, and sibling branches.
                </p>
                <div className="pt-2 flex flex-wrap gap-2">
                  {Object.entries({
                    Paternal: BRANCH_COLORS.pat,
                    Maternal: BRANCH_COLORS.mat,
                    Mixed: BRANCH_COLORS.mix,
                    Root: BRANCH_COLORS.root,
                  }).map(([label, hex]) => (
                    <span key={label} className="inline-flex items-center gap-1.5 text-[11px]">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: hex }} />
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      {mode === 'lifetimes' && (
        <div className="panel-enter card-surface p-4 space-y-3 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--dim)]">
            <span>Showing {lifetimeRows.length} dated people ({minYear}–{maxYear})</span>
            <span>Pale bars rest on estimated or year-only dates.</span>
          </div>
          <div className="min-w-[540px] space-y-1.5">
            {lifetimeRows.map((p) => {
              const start = Math.max(minYear, p.birthYear ?? minYear);
              const rawEnd = p.living ? maxYear : p.deathYear ?? Math.min(maxYear, start + 70);
              const end = Math.min(rawEnd, cursorYear);
              const leftPct = ((start - minYear) / spanYears) * 100;
              const widthPct = end >= start ? Math.max(0.8, ((end - start) / spanYears) * 100) : 0;
              const isSelected = p.id === selectedId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(p.id);
                    onOpenPerson(p.id);
                  }}
                  className="group flex w-full items-center gap-3 text-left text-xs hover:bg-[var(--surface-alt)] rounded px-1 py-0.5 cursor-pointer"
                >
                  <span className="w-40 shrink-0 truncate font-medium text-[var(--text)]">
                    {p.displayName}
                  </span>
                  <div className="relative flex-1 h-4 rounded bg-[var(--surface-alt)]/70">
                    {widthPct > 0 && (
                      <div
                        className="absolute inset-y-0.5 rounded-full transition-[transform,opacity,background-color,border-color,box-shadow,width] duration-300"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          background: p.color,
                          opacity: p.isCoarseDate ? 0.55 : isSelected ? 1 : 0.9,
                        }}
                      />
                    )}
                  </div>
                  <span className="w-20 shrink-0 text-right tabular-nums text-[10px] text-[var(--dim)]">
                    {p.birthYear}–{p.living ? 'now' : p.deathYear || '?'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {mode === 'tree' && (
        <div className="panel-enter">
          <TreeView
            onOpenPerson={onOpenPerson}
            initialSide={treeSide}
            initialMode={treeMode}
            focusPersonSlug={treeFocus}
          />
        </div>
      )}

      {mode === 'map' && (
        <div className="panel-enter">
          <MapView
            mode={mapMode}
            onChangeMode={setMapMode}
            onOpenPerson={onOpenPerson}
            onOpenDocument={onOpenDocument}
            onAskArchive={onAskArchive}
            onContribute={onContribute}
          />
        </div>
      )}
    </div>
  );
}
