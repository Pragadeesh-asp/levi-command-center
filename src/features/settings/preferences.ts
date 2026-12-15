/**
 * Local preferences: accent colour, motion, the section Command Center opens on, and
 * which kinds of items the notification bell shows. Stored in localStorage (this
 * device only) and applied before the first paint.
 */

export const PREFERENCES_KEY = 'levi.preferences'
export const PREFERENCES_EVENT = 'levi:preferences-changed'

export interface Accent { id: string; label: string; base: string; soft: string; onAccent: string }

/** The light surface stays; only the accent changes. Each passes 7:1 as text on the
 *  page background, and white text on it passes 7:1 too. Ids are kept from the dark theme
 *  so saved choices still load. */
export const ACCENTS: readonly Accent[] = [
  { id: 'ice', label: 'Signal Blue', base: '#123A9E', soft: '#1747C8', onAccent: '#FFFFFF' },
  { id: 'mint', label: 'Deep Teal', base: '#08463F', soft: '#0B5D55', onAccent: '#FFFFFF' },
  { id: 'copper', label: 'Copper', base: '#6E2E0E', soft: '#8A3B12', onAccent: '#FFFFFF' },
  { id: 'violet', label: 'Violet', base: '#4C1D95', soft: '#5B21B6', onAccent: '#FFFFFF' },
  { id: 'white', label: 'Graphite', base: '#1E2329', soft: '#2A2E35', onAccent: '#FFFFFF' },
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
