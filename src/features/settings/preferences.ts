/**
 * Local preferences: accent colour, motion, the section Command Center opens on, and
 * which kinds of items the notification bell shows. Stored in localStorage (this
 * device only) and applied before the first paint.
 */

export const PREFERENCES_KEY = 'levi.preferences'
export const PREFERENCES_EVENT = 'levi:preferences-changed'

export interface Accent { id: string; label: string; base: string; soft: string; onAccent: string }

/** Carbon stays the surface; only the accent changes. Each passes 4.5:1 text on carbon. */
export const ACCENTS: readonly Accent[] = [
  { id: 'ice', label: 'Ice Blue', base: '#8CC4FF', soft: '#A9D3FF', onAccent: '#07121F' },
  { id: 'mint', label: 'Mint', base: '#7FE0C2', soft: '#A3EBD4', onAccent: '#06170F' },
  { id: 'copper', label: 'Copper', base: '#E0A070', soft: '#EBBA93', onAccent: '#1A0F06' },
  { id: 'violet', label: 'Violet', base: '#B9A4FF', soft: '#CFC0FF', onAccent: '#120A26' },
  { id: 'white', label: 'Frost White', base: '#E6EAF0', soft: '#F4F6F9', onAccent: '#0E0F10' },
]

export type BellCategory = 'reminder' | 'overdue' | 'handoff' | 'limit' | 'signal'
export const BELL_CATEGORIES: readonly { id: BellCategory; label: string }[] = [
  { id: 'reminder', label: 'Due reminders' },
  { id: 'overdue', label: 'Overdue tasks' },
  { id: 'handoff', label: 'Waiting handoffs' },
  { id: 'limit', label: 'Passed usage-limit resets' },
  { id: 'signal', label: 'Limit notices seen on claude.ai in LEVI Browser' },
]

export interface Preferences {
  accent: string
  reduceMotion: boolean
  startSection: string
  bell: Record<BellCategory, boolean>
}

export const DEFAULT_PREFERENCES: Preferences = {
  accent: 'ice',
  reduceMotion: false,
  startSection: 'Overview',
  bell: { reminder: true, overdue: true, handoff: true, limit: true, signal: true },
}

/** Reads stored preferences, ignoring anything malformed or unknown. */
export function parsePreferences(raw: string | null, sections: readonly string[] = []): Preferences {
  let value: Partial<Preferences> = {}
  try { value = raw ? JSON.parse(raw) as Partial<Preferences> : {} } catch { value = {} }
  const accent = ACCENTS.some(a => a.id === value.accent) ? value.accent! : DEFAULT_PREFERENCES.accent
  const startSection = typeof value.startSection === 'string' && (sections.length === 0 || sections.includes(value.startSection))
    ? value.startSection : DEFAULT_PREFERENCES.startSection
  const bell = { ...DEFAULT_PREFERENCES.bell }
  if (value.bell && typeof value.bell === 'object') {
    for (const { id } of BELL_CATEGORIES) if (typeof value.bell[id] === 'boolean') bell[id] = value.bell[id]
  }
  return { accent, reduceMotion: value.reduceMotion === true, startSection, bell }
}

export function loadPreferences(sections: readonly string[] = []): Preferences {
  try { return parsePreferences(localStorage.getItem(PREFERENCES_KEY), sections) } catch { return { ...DEFAULT_PREFERENCES } }
}

export function savePreferences(preferences: Preferences): void {
  try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)) } catch { /* storage unavailable: applies for this session only */ }
  applyAppearance(preferences)
  window.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: preferences }))
}

/** Sets the accent tokens and the motion flag on <html>. */
export function applyAppearance(preferences: Preferences, root: HTMLElement = document.documentElement): void {
  const accent = ACCENTS.find(a => a.id === preferences.accent) ?? ACCENTS[0]
  for (const token of ['--levi-crimson', '--levi-navy', '--levi-lime']) root.style.setProperty(token, accent.base)
  root.style.setProperty('--levi-crimson-soft', accent.soft)
  root.style.setProperty('--levi-crimson-wash', `${accent.base}1A`)
  root.style.setProperty('--levi-focus-ring', `0 0 0 3px ${accent.base}40`)
  root.style.setProperty('--levi-text-on-accent', accent.onAccent)
  root.dataset.reduceMotion = preferences.reduceMotion ? 'on' : 'off'
}
