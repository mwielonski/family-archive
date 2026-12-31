import { useId, useState, type ReactNode } from 'react';

export interface AncestorHovercardProps {
  name: string;
  dates?: string | null;
  place?: string | null;
  branchColor?: string;
  gradeLabel?: string | null;
  onOpen?: () => void;
  children: ReactNode;
}

/**
 * Lightweight, keyboard-accessible hover/focus preview card for ancestor references.
 * Opens smoothly on hover or focus and dismisses cleanly on blur, mouse leave, or Escape.
 */
export function AncestorHovercard({
  name,
  dates,
  place,
  branchColor = 'var(--ink-root)',
  gradeLabel,
  onOpen,
  children,
}: AncestorHovercardProps) {
  const [open, setOpen] = useState(false);
  const cardId = useId();

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
      aria-describedby={open ? cardId : undefined}
    >
      {children}
      {open && (
        <div
          id={cardId}
          role="tooltip"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-56 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left shadow-lg pointer-events-auto"
        >
          <div className="flex items-start gap-2">
            <span
              className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: branchColor }}
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-0.5">
              <div className="font-editorial text-sm font-bold text-[var(--text)] leading-snug">
                {name}
              </div>
              {dates && (
                <div className="text-xs text-[var(--dim)] tabular-nums">{dates}</div>
              )}
              {place && (
                <div className="text-xs text-[var(--dim)] truncate">{place}</div>
              )}
              {gradeLabel && (
                <div className="pt-1 text-xs font-medium text-[var(--accent)]">
                  {gradeLabel}
                </div>
              )}
              {onOpen && (
                <button
                  type="button"
                  onClick={onOpen}
                  className="pt-1 text-xs font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Open profile →
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
