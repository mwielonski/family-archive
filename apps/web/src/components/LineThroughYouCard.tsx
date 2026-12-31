import { useEffect, useState } from 'react';
import { Play, RotateCcw, Sparkles, ShieldAlert } from 'lucide-react';
import { ConfidenceTag } from './Badges.js';

export interface ChainNode {
  id: string;
  displayName: string;
  year: string | null;
  tier?: string;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function formatWeakestLinkNote(nodes: ChainNode[]): string | null {
  const hasOpen = nodes.some((n) => n.tier === 'open-lead' || n.tier === 'unknown');
  if (!hasOpen) return null;
  const count = nodes.filter((n) => n.tier === 'open-lead' || n.tier === 'unknown').length;
  return `This line runs through ${count} ${count === 1 ? 'link' : 'links'} we are still proving.`;
}

/**
 * Spec 1.6 §6 (CHAIN-1..6) + U10:
 * Animated counterfactual "The Line Through You" card.
 * - Tap-to-play generational grey-out wave (NEVER auto-plays).
 * - Holds an information-equivalent static end state (ancestor lit, viewer lit, descendants greyed, "N gone").
 * - Under prefers-reduced-motion, offers a direct toggle between lit and final state with no wave delay.
 * - Preserves grade treatments in both lit and greyed states (CHAIN-3).
 */
export function LineThroughYouCard({
  nodes,
  currentPersonId,
  onSelectPerson,
  counterfactualBanner,
  outcomeBanner,
}: {
  nodes: ChainNode[];
  currentPersonId: string;
  onSelectPerson?: (id: string) => void;
  counterfactualBanner?: string;
  outcomeBanner?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();
  // All descendants after the ancestor (including the root viewer at the end)
  const middleCount = Math.max(0, nodes.length - 2);
  const totalDescendants = Math.max(0, nodes.length - 1);
  // Start in resting static end state (U10: complete information without watching animation)
  const [greyedCount, setGreyedCount] = useState(middleCount);
  const [playing, setPlaying] = useState(false);
  const [showOutcome, setShowOutcome] = useState(true);

  useEffect(() => {
    setGreyedCount(Math.max(0, nodes.length - 2));
    setPlaying(false);
    setShowOutcome(true);
  }, [nodes.length, currentPersonId]);

  useEffect(() => {
    if (!playing || reducedMotion) return;
    if (greyedCount >= middleCount) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setGreyedCount((c) => Math.min(middleCount, c + 1));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [playing, greyedCount, middleCount, reducedMotion]);

  if (nodes.length < 2) return null;

  const ancestor = nodes[0];
  const viewer = nodes[nodes.length - 1];
  const weakestNote = formatWeakestLinkNote(nodes);
  const cfText = counterfactualBanner || `If ${ancestor.displayName} hadn't made it`;
  const outText = outcomeBanner || `${ancestor.displayName} carried the line forward`;

  function handlePlayOrToggle() {
    if (reducedMotion) {
      const nextFinal = greyedCount < middleCount;
      setGreyedCount(nextFinal ? middleCount : 0);
      setShowOutcome(nextFinal);
      return;
    }
    setShowOutcome(false);
    setGreyedCount(0);
    setPlaying(true);
    window.setTimeout(() => setShowOutcome(true), 260);
  }

  function handleReset() {
    setPlaying(false);
    setShowOutcome(true);
    setGreyedCount(middleCount);
  }

  return (
    <section
      className="rounded-2xl border border-[var(--border)] bg-[#1f2621] text-[var(--surface-cinema-text)] p-4 space-y-3 shadow-sm"
      aria-label="The line through you"
    >
      {/* Two-state Banner Pill (CHAIN-1) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
            showOutcome
              ? 'bg-[#cfe3cf] text-[#1c2b1e]'
              : 'bg-[#f3dfb0] text-[#3a2a07]'
          }`}
        >
          <Sparkles className="h-3 w-3 shrink-0" />
          <span>{showOutcome ? outText : cfText}</span>
        </div>

        <span className="tabular-nums text-xs font-semibold text-[var(--accent-gold)]">
          {greyedCount >= middleCount
            ? `${totalDescendants} gone — and the last one is you`
            : `${greyedCount} gone…`}
        </span>
      </div>

      <div className="text-xs text-[#b7c0b7]">
        Everyone from <strong className="text-[var(--surface-cinema-text)]">{ancestor.displayName}</strong> down to{' '}
        <strong className="text-[var(--surface-cinema-text)]">{viewer.displayName}</strong>
      </div>

      {/* Ordered Generational Chain (screen-reader accessible <ol>) */}
      <ol className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
        {nodes.map((node, idx) => {
          const isEndpoint = idx === 0 || idx === nodes.length - 1;
          const middleIdx = idx - 1;
          const isGreyed = !isEndpoint && middleIdx < greyedCount;
          const isOpenLink = node.tier === 'open-lead' || node.tier === 'unknown';

          return (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => onSelectPerson?.(node.id)}
                disabled={node.id === currentPersonId}
                className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-[transform,opacity,background-color,border-color,box-shadow,width] ${
                  isGreyed
                    ? 'border-white/10 bg-white/[0.03] text-[#8d948d]'
                    : 'border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 text-[#f5ecd3]'
                } ${node.id === currentPersonId ? 'cursor-default' : 'hover:border-[var(--accent-gold)] cursor-pointer'}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full shrink-0 transition-colors ${
                      isGreyed ? 'bg-[#6e746e]' : 'bg-[var(--accent-gold)]'
                    }`}
                  />
                  <span className={`truncate font-medium ${isGreyed ? 'line-through decoration-white/30' : ''}`}>
                    {node.displayName}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {node.year && (
                    <span className="tabular-nums text-[10px] opacity-75">b. {node.year}</span>
                  )}
                  {isOpenLink && (
                    <span title="Open lead / unverified link">
                      <ConfidenceTag tier={node.tier || 'open-lead'} />
                    </span>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Weakest-link Grade Notice (CHAIN-3 — visible before, during, and after wave) */}
      {weakestNote && (
        <div className="flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[11px] text-[var(--accent-gold)]">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>{weakestNote}</span>
        </div>
      )}

      {/* Controls: Tap-to-play (never auto-plays) / Reduced-motion toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
        <button
          type="button"
          onClick={handlePlayOrToggle}
          disabled={playing}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-gold)] px-3.5 py-1.5 text-xs font-semibold text-[#1f2621] hover:opacity-90 disabled:opacity-60 cursor-pointer transition-opacity"
        >
          <Play className="h-3.5 w-3.5" />
          {reducedMotion
            ? greyedCount < middleCount
              ? 'Show affected state'
              : 'Show all lit'
            : playing
              ? 'Playing wave…'
              : 'Replay the line'}
        </button>

        {playing && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-full border border-white/20 px-3 py-1 text-[11px] text-[#d5dcd5] hover:bg-white/10 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Skip to end
          </button>
        )}
      </div>
    </section>
  );
}
