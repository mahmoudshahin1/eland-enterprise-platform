/** R13-2 (D9): the pilot's one motion layer — short, consistent, and off entirely under reduced motion. */
export const PILOT_MOTION_FAST_MS = 160;
export const PILOT_MOTION_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
