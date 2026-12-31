/**
 * Progressive-enhancement wrapper for the Same-Document View Transitions API.
 * Checks feature support and respects `prefers-reduced-motion: reduce`.
 */
export function withViewTransition(update: () => void): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    update();
    return;
  }

  const prefersReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const docWithVT = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };

  if (prefersReduced || typeof docWithVT.startViewTransition !== 'function') {
    update();
    return;
  }

  docWithVT.startViewTransition(update);
}
