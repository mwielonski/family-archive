import { AlertCircle, RotateCcw } from 'lucide-react';

export function ErrorRetryCard({
  title = 'Could not load this view',
  message = 'Check your connection and try again.',
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="card-surface panel-enter p-6 text-center space-y-3 border-[var(--accent)]/30"
    >
      <AlertCircle className="mx-auto h-6 w-6 text-[var(--accent)]" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-[var(--text)]">{title}</p>
        <p className="text-xs text-[var(--dim)]">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-1.5 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer transition-colors"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Try again
      </button>
    </div>
  );
}

export function SkeletonRows({ count = 4, heightClass = 'h-20' }: { count?: number; heightClass?: string }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-live="polite">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className={`skeleton ${heightClass} w-full`} />
      ))}
    </div>
  );
}
