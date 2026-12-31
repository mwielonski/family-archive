import { useEffect, useMemo, useState } from 'react';
import { Compass, Sparkles, HelpCircle, Calendar, User, ArrowRight } from 'lucide-react';
import { apiFetch, type CurrentUser } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';

interface TreePerson {
  id: string;
  displayName: string;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  living: boolean;
  confidence: string;
  famousRelative: boolean;
}

interface TreeUnion {
  id: string;
  side: string;
  branchClass: 'pat' | 'mat' | 'mix' | 'root' | 'sib';
  partnerAId: string | null;
  partnerBId: string | null;
  directChildId: string | null;
  fatherUnionId: string | null;
  motherUnionId: string | null;
}

interface QuestionItem {
  id: string;
  topic: string;
  questionMd: string;
  askTo: string;
  status: string;
}

interface HookCandidate {
  kind: 'on-this-day' | 'question';
  eyebrow: string;
  title: string;
  subtitle: string;
  onTap: () => void;
}

const BRANCH_COLORS: Record<string, string> = {
  pat: '#5b7d9e',
  mat: '#6d8f6d',
  mix: '#8a7ba6',
  root: '#b08d2f',
  other: '#9a6a86',
};

function getInitials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function parseYear(d: string | null): number | null {
  if (!d) return null;
  const m = /^(\d{4})/.exec(d);
  return m ? Number(m[1]) : null;
}

/**
 * Spec 1.7 HOOK-4 precision rule:
 * Only true day-precision dates trigger "On this day" (never Jan 1 year-only placeholders).
 */
function isDayPrecisionDate(d: string | null): boolean {
  if (!d) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  if (d.endsWith('-01-01')) return false;
  return true;
}

export function HomeView({
  user,
  onOpenPerson,
  onOpenTrees,
  onOpenArriveMap,
  onOpenQuestions,
}: {
  user: CurrentUser;
  onOpenPerson: (slug: string) => void;
  onOpenTrees: () => void;
  onOpenArriveMap: () => void;
  onOpenQuestions: () => void;
}) {
  const [peopleMap, setPeopleMap] = useState<Record<string, TreePerson>>({});
  const [unions, setUnions] = useState<TreeUnion[]>([]);
  const [journeyCount, setJourneyCount] = useState<number>(0);
  const [openQuestions, setOpenQuestions] = useState<QuestionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      apiFetch<{ unions: TreeUnion[]; people: Record<string, TreePerson> }>('/api/v1/tree?side=both'),
      apiFetch<{ items?: unknown[] }>('/api/v1/journeys').catch(() => ({ items: [] })),
      apiFetch<{ items?: QuestionItem[] }>('/api/v1/questions?status=open').catch(() => ({ items: [] })),
    ])
      .then(([treeRes, jRes, qRes]) => {
        if (cancelled) return;
        setPeopleMap(treeRes.people || {});
        setUnions(treeRes.unions || []);
        setJourneyCount(Array.isArray(jRes.items) ? jRes.items.length : 0);
        setOpenQuestions(Array.isArray(qRes.items) ? qRes.items : []);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // HOME-2 + ROOT-1: center on viewer's linked person if available, else disclosed fallback
  const linkedPersonId = user.personId && peopleMap[user.personId] ? user.personId : null;
  const fallbackRootId = peopleMap['alex-vance']
    ? 'alex-vance'
    : Object.keys(peopleMap)[0] || null;
  const rootId = linkedPersonId || fallbackRootId;
  const rootPerson = rootId ? peopleMap[rootId] : null;
  const isFallback = !linkedPersonId;

  const {
    firstRing,
    nearestLinks,
    earliestYear,
    branchByPerson,
    outerDots,
  } = useMemo(() => {
    const branchMap = new Map<string, string>();
    const unionById = new Map(unions.map((u) => [u.id, u]));
    for (const u of unions) {
      const b = u.branchClass === 'sib' ? 'mix' : u.branchClass;
      if (u.partnerAId && !branchMap.has(u.partnerAId)) branchMap.set(u.partnerAId, b);
      if (u.partnerBId && !branchMap.has(u.partnerBId)) branchMap.set(u.partnerBId, b);
    }

    const spouses: TreePerson[] = [];
    const parents: TreePerson[] = [];
    const children: TreePerson[] = [];
    const seen = new Set<string>(rootId ? [rootId] : []);

    const pushUnique = (arr: TreePerson[], id: string | null | undefined) => {
      if (!id || seen.has(id) || !peopleMap[id]) return;
      seen.add(id);
      arr.push(peopleMap[id]);
    };

    if (rootId) {
      for (const u of unions) {
        if (u.partnerAId === rootId) {
          pushUnique(spouses, u.partnerBId);
          pushUnique(children, u.directChildId);
        } else if (u.partnerBId === rootId) {
          pushUnique(spouses, u.partnerAId);
          pushUnique(children, u.directChildId);
        }
        if (u.directChildId === rootId) {
          pushUnique(parents, u.partnerAId);
          pushUnique(parents, u.partnerBId);
        }
        if (u.partnerAId === rootId && u.fatherUnionId) {
          const fu = unionById.get(u.fatherUnionId);
          pushUnique(parents, fu?.partnerAId);
          pushUnique(parents, fu?.partnerBId);
        }
        if (u.partnerBId === rootId && u.motherUnionId) {
          const mu = unionById.get(u.motherUnionId);
          pushUnique(parents, mu?.partnerAId);
          pushUnique(parents, mu?.partnerBId);
        }
      }
    }

    const ring: Array<{ person: TreePerson; rel: string; color: string }> = [
      ...spouses.map((p) => ({ person: p, rel: 'Spouse', color: BRANCH_COLORS.root })),
      ...parents.map((p) => ({ person: p, rel: 'Parent', color: BRANCH_COLORS[branchMap.get(p.id) || 'pat'] || BRANCH_COLORS.pat })),
      ...children.map((p) => ({ person: p, rel: 'Child', color: BRANCH_COLORS.mix })),
    ];

    let earliest: number | null = null;
    for (const p of Object.values(peopleMap)) {
      const y = parseYear(p.birthDate);
      if (y && (earliest === null || y < earliest)) earliest = y;
    }

    const outer = Object.values(peopleMap)
      .filter((p) => !seen.has(p.id))
      .slice(0, 64)
      .map((p, idx, arr) => {
        const ringIdx = idx % 2;
        const r = ringIdx === 0 ? 118 : 148;
        const angle = -Math.PI / 2 + (idx / Math.max(1, arr.length)) * Math.PI * 2;
        return {
          person: p,
          x: 180 + Math.cos(angle) * r,
          y: 180 + Math.sin(angle) * r,
          color: BRANCH_COLORS[branchMap.get(p.id) || 'other'] || BRANCH_COLORS.other,
        };
      });

    return {
      firstRing: ring,
      nearestLinks: ring,
      earliestYear: earliest,
      branchByPerson: branchMap,
      outerDots: outer,
    };
  }, [peopleMap, unions, rootId]);

  // HOOK-1..6: Single deterministic hook card per (viewer, calendar date)
  const hookCard = useMemo<HookCandidate | null>(() => {
    const today = new Date();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const mmdd = `-${mm}-${dd}`;
    const isLeap = (today.getFullYear() % 4 === 0 && today.getFullYear() % 100 !== 0) || today.getFullYear() % 400 === 0;

    const candidates: HookCandidate[] = [];
    if (!(mm === '02' && dd === '29' && !isLeap)) {
      for (const p of Object.values(peopleMap)) {
        if (isDayPrecisionDate(p.birthDate) && p.birthDate!.endsWith(mmdd)) {
          candidates.push({
            kind: 'on-this-day',
            eyebrow: 'On this day',
            title: `${p.displayName} was born in ${p.birthDate!.slice(0, 4)}`,
            subtitle: 'Tap to open their documented profile and sources.',
            onTap: () => onOpenPerson(p.id),
          });
        }
      }
    }

    const daySeed = today.getFullYear() * 366 + today.getMonth() * 31 + today.getDate();
    if (candidates.length > 0) {
      return candidates[daySeed % candidates.length];
    }

    if (openQuestions.length > 0) {
      const q = openQuestions[daySeed % openQuestions.length];
      return {
        kind: 'question',
        eyebrow: `Open question · for ${q.askTo || 'the family'}`,
        title: q.questionMd,
        subtitle: 'Tap to share what you know.',
        onTap: onOpenQuestions,
      };
    }

    return null;
  }, [peopleMap, openQuestions, onOpenPerson, onOpenQuestions]);

  const totalPeople = Object.keys(peopleMap).length;
  const selectedPerson = selectedId ? peopleMap[selectedId] || null : null;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* 1. Perspective Line (always visible — U7 / ROOT-1) */}
      <div className="text-center space-y-1">
        <p className="text-xs font-medium text-[var(--dim)]">
          {isFallback ? (
            <>
              You’re viewing the family from <strong className="text-[var(--text)]">the archive’s</strong> place in it — your own spot isn’t linked to this account yet.
            </>
          ) : (
            <>
              Your family · centered on <strong className="text-[var(--text)]">{rootPerson?.displayName}</strong>
            </>
          )}
        </p>
      </div>

      {/* 2. The Circle Hero with circular medallions (HOME-2 / FACE-1..5) */}
      <section className="card-surface p-4 sm:p-6 flex flex-col items-center space-y-4">
        {loading ? (
          <div className="skeleton h-[300px] w-[300px] rounded-full" />
        ) : (
          <div className="relative w-full max-w-[360px] aspect-square mx-auto">
            <svg
              viewBox="0 0 360 360"
              className="w-full h-full select-none"
              role="img"
              aria-label={`Family Circle centered on ${rootPerson?.displayName || 'the family root'}`}
            >
              {[76, 118, 148].map((r) => (
                <circle
                  key={r}
                  cx={180}
                  cy={180}
                  r={r}
                  fill="none"
                  stroke="var(--border)"
                  strokeDasharray="2 4"
                />
              ))}

              {/* Outer ancestor field dots */}
              {outerDots.map((d) => (
                <circle
                  key={d.person.id}
                  cx={d.x}
                  cy={d.y}
                  r={selectedId === d.person.id ? 6.5 : 4}
                  fill={d.color}
                  opacity={selectedId === d.person.id ? 1 : 0.72}
                  className="cursor-pointer transition-[transform,opacity,background-color,border-color,box-shadow,width]"
                  onClick={() => setSelectedId(d.person.id)}
                >
                  <title>{d.person.displayName}</title>
                </circle>
              ))}

              {/* First ring — nearest family medallions (FACE-1) */}
              {firstRing.map((item, idx) => {
                const angle = -Math.PI / 2 + (idx / Math.max(1, firstRing.length)) * Math.PI * 2;
                const x = 180 + Math.cos(angle) * 76;
                const y = 180 + Math.sin(angle) * 76;
                const isSel = selectedId === item.person.id;
                return (
                  <g
                    key={item.person.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedId(item.person.id)}
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={isSel ? 22 : 19}
                      fill={item.color}
                      stroke="var(--surface)"
                      strokeWidth={isSel ? 3 : 2}
                    />
                    <text
                      x={x}
                      y={y + 4}
                      textAnchor="middle"
                      className="fill-white text-[10px] font-bold pointer-events-none"
                    >
                      {getInitials(item.person.displayName)}
                    </text>
                    <title>{`${item.person.displayName} · ${item.rel}`}</title>
                  </g>
                );
              })}

              {/* Center Root Medallion */}
              {rootPerson && (
                <g
                  className="cursor-pointer"
                  onClick={() => setSelectedId(rootPerson.id)}
                >
                  <circle
                    cx={180}
                    cy={180}
                    r={32}
                    fill={BRANCH_COLORS.root}
                    stroke="var(--surface)"
                    strokeWidth={3}
                  />
                  <text
                    x={180}
                    y={185}
                    textAnchor="middle"
                    className="fill-white text-[13px] font-bold pointer-events-none"
                  >
                    {getInitials(rootPerson.displayName)}
                  </text>
                  <title>{rootPerson.displayName}</title>
                </g>
              )}
            </svg>
          </div>
        )}

        {/* Selected Medallion Chip (FACE-5) */}
        {selectedPerson && (
          <div className="panel-enter inline-flex flex-wrap items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-1.5 text-xs">
            <span
              className="h-2.5 w-2.5 rounded-full shrink-0"
              style={{ background: BRANCH_COLORS[branchByPerson.get(selectedPerson.id) || 'root'] || BRANCH_COLORS.root }}
            />
            <span className="font-semibold text-[var(--text)]">{selectedPerson.displayName}</span>
            {parseYear(selectedPerson.birthDate) && (
              <span className="text-[var(--dim)]">
                b. {parseYear(selectedPerson.birthDate)}
              </span>
            )}
            <ConfidenceTag tier={selectedPerson.confidence} />
            <button
              type="button"
              onClick={() => onOpenPerson(selectedPerson.id)}
              className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              Open <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* 3. Computed Summary Line (HOME-3 — zero hard-coded counts!) */}
        {!loading && totalPeople > 0 && (
          <div className="text-center space-y-1.5">
            <p className="font-editorial text-sm sm:text-base text-[var(--text)]">
              <strong>{totalPeople}</strong> people
              {journeyCount > 0 ? (
                <>
                  {' '}· <strong>{journeyCount}</strong> journeys
                </>
              ) : null}
              {earliestYear ? (
                <>
                  {' '}· your line reaches back to <strong>{earliestYear}</strong>
                </>
              ) : null}
            </p>
            <button
              type="button"
              onClick={onOpenTrees}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
            >
              Open full Explore view <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}
      </section>

      {/* 4. Single Hook Card (HOOK-1..6 — honest absence when empty) */}
      {hookCard && (
        <button
          type="button"
          onClick={hookCard.onTap}
          className="card-surface w-full p-5 text-left hover:border-[var(--accent)] transition-colors cursor-pointer space-y-1.5"
        >
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)]">
            {hookCard.kind === 'on-this-day' ? (
              <Calendar className="h-3.5 w-3.5" />
            ) : (
              <HelpCircle className="h-3.5 w-3.5" />
            )}
            <span>{hookCard.eyebrow}</span>
          </div>
          <h2 className="font-editorial text-lg sm:text-xl font-bold text-[var(--text)] leading-snug">
            {hookCard.title}
          </h2>
          <p className="text-xs text-[var(--dim)] inline-flex items-center gap-1">
            <span>{hookCard.subtitle}</span>
            <ArrowRight className="h-3 w-3" />
          </p>
        </button>
      )}

      {/* 5. "Watch your family arrive" Play Affordance (ARRIVE-1..3 — never auto-plays) */}
      <button
        type="button"
        onClick={onOpenArriveMap}
        className="card-surface w-full p-4 flex items-center justify-between gap-3 hover:border-[var(--accent)] transition-colors cursor-pointer text-left"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[var(--text)]">Watch your family arrive</div>
            <div className="text-xs text-[var(--dim)]">
              Trace the documented voyages and settlements across Europe and America
            </div>
          </div>
        </div>
        <ArrowRight className="h-4 w-4 shrink-0 text-[var(--dim)]" />
      </button>

      {/* 6. "Your line, in words" (PER-2 nearest family medallions) */}
      {nearestLinks.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] px-1">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Your nearest family</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {nearestLinks.map(({ person, rel, color }) => (
              <button
                key={person.id}
                type="button"
                onClick={() => onOpenPerson(person.id)}
                className="card-surface flex items-center gap-3 p-3 text-left hover:border-[var(--accent)] transition-colors cursor-pointer"
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ background: color }}
                >
                  {getInitials(person.displayName)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[var(--text)] truncate">
                    {person.displayName}
                  </div>
                  <div className="text-xs text-[var(--dim)]">
                    {rel}
                    {parseYear(person.birthDate) ? ` · b. ${parseYear(person.birthDate)}` : ''}
                  </div>
                </div>
                <User className="h-3.5 w-3.5 shrink-0 text-[var(--dim)]" />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
