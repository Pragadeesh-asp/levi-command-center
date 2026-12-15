/** True when Windows asks for reduced motion or the user turned motion off in Settings. */
export function motionOff(): boolean {
  if (typeof window === 'undefined') return true
  return document.documentElement.dataset.reduceMotion === 'on' || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
}
