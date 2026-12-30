import * as Popover from '@radix-ui/react-popover';
import { Star } from 'lucide-react';

const TIER_MAP: Record<string, { label: string; color: string; desc: string }> = {
  verified: { label: 'Established', color: '#5c8a5c', desc: 'Record-verified — backed by primary historical records (census, vital certificates, manifests).' },
  'record-verified': { label: 'Established', color: '#5c8a5c', desc: 'Record-verified — backed by primary historical records (census, vital certificates, manifests).' },
  established: { label: 'Established', color: '#5c8a5c', desc: 'Record-verified — backed by primary historical records.' },
  family: { label: 'Provisional', color: '#5b7d9e', desc: 'Family-confirmed — supported by first-hand family testimony or held family documents.' },
  'family-confirmed': { label: 'Provisional', color: '#5b7d9e', desc: 'Family-confirmed — supported by first-hand family testimony or held family documents.' },
  provisional: { label: 'Provisional', color: '#5b7d9e', desc: 'Supported by credible family testimony; primary record still sought.' },
  open: { label: 'Lead', color: '#c08b3e', desc: 'Open lead — active research thread or inference, not yet verified in primary records.' },
  'open-lead': { label: 'Lead', color: '#c08b3e', desc: 'Open lead — active research thread or inference, not yet verified in primary records.' },
  lead: { label: 'Lead', color: '#c08b3e', desc: 'Active research thread; not yet confirmed by primary records.' },
  conflicted: { label: 'Conflicted', color: '#b07f4f', desc: 'Competing primary records disagree; both versions are tracked openly.' },
  contested: { label: 'Conflicted', color: '#b07f4f', desc: 'Competing primary records disagree; both versions are tracked openly.' },
  rejected: { label: 'Rejected', color: '#a03a2a', desc: 'Refuted by primary historical evidence.' },
  'not-supported': { label: 'Rejected', color: '#a03a2a', desc: 'Not supported by available historical evidence.' },
  unknown: { label: 'Not yet known', color: '#a6adb8', desc: 'Not yet documented in available records.' },
};

const VERDICT_MAP: Record<string, { label: string; bg: string }> = {
  proven: { label: 'Proven', bg: '#2f7a4d' },
  supports: { label: 'Proven / Supports', bg: '#2f7a4d' },
  'partly-true': { label: 'Partly true', bg: '#7c8a2d' },
  mixed: { label: 'Partly true / Mixed', bg: '#7c8a2d' },
  'still-open': { label: 'Still open', bg: '#5b7d9e' },
  inconclusive: { label: 'Still open / Inconclusive', bg: '#5b7d9e' },
  open1827: { label: 'Still open — documented to 1827', bg: '#5b7d9e' },
  'family-belief': { label: 'Family belief', bg: '#9a6a86' },
  'not-supported': { label: 'Not supported', bg: '#a03a2a' },
  contradicts: { label: 'Not supported / Contradicts', bg: '#a03a2a' },
  corrected: { label: 'Corrected', bg: '#3d7f7a' },
  contested: { label: 'Contested', bg: '#b07f4f' },
  resolved: { label: 'Resolved', bg: '#5f6a72' },
  both: { label: 'Both true', bg: '#256d5a' },
};

export function ConfidenceTag({
  tier,
  isInference,
  sourceCitation,
}: {
  tier?: string | null;
  isInference?: boolean;
  sourceCitation?: string | null;
}) {
  const meta = TIER_MAP[tier || 'unknown'] || TIER_MAP.unknown;

  const chip = (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--dim)]">
      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
      <span>{meta.label}</span>
      {isInference && (
        <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[10px] normal-case tracking-normal">
          inference
        </span>
      )}
    </span>
  );

  if (!sourceCitation) return chip;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-[var(--surface-alt)] transition-colors cursor-pointer"
          title="Why do we believe this?"
        >
          {chip}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          className="z-50 max-w-xs rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-lg text-xs"
        >
          <div className="font-semibold uppercase tracking-wider text-[10px] text-[var(--accent)] mb-1">
            Why we believe this
          </div>
          <p className="text-[var(--dim)] mb-1.5">{meta.desc}</p>
          <p className="text-[var(--text)] font-editorial leading-relaxed">{sourceCitation}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function VerdictBadge({ verdict }: { verdict: string }) {
  const meta = VERDICT_MAP[verdict] || { label: verdict, bg: '#5f6a72' };
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white"
      style={{ backgroundColor: meta.bg }}
    >
      {meta.label}
    </span>
  );
}

export function FamousPill() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
      style={{ backgroundColor: 'var(--ink-root)' }}
    >
      <Star className="h-3 w-3 fill-current" />
      Famous relative
    </span>
  );
}
