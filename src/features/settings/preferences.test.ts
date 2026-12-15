import { describe, expect, it } from 'vitest'
import { ACCENTS, applyAppearance, DEFAULT_PREFERENCES, loadPreferences, parsePreferences, savePreferences } from './preferences'

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }

describe('preferences', () => {
  it('ignores malformed and unknown values', () => {
    expect(parsePreferences('{broken')).toEqual(DEFAULT_PREFERENCES)
    expect(parsePreferences(JSON.stringify({ accent: 'neon', startSection: 'Gone', bell: { limit: false, reminder: 'yes' } }), ['Overview', 'Tasks']))
      .toEqual({ ...DEFAULT_PREFERENCES, bell: { ...DEFAULT_PREFERENCES.bell, limit: false } })
  })
  it('saves, reloads and applies the accent and motion setting', () => {
    savePreferences({ ...DEFAULT_PREFERENCES, accent: 'mint', reduceMotion: true, startSection: 'Tasks' })
    expect(loadPreferences(['Overview', 'Tasks'])).toMatchObject({ accent: 'mint', startSection: 'Tasks' })
    expect(document.documentElement.style.getPropertyValue('--levi-crimson')).toBe('#08463F')
    expect(document.documentElement.dataset.reduceMotion).toBe('on')
    applyAppearance(DEFAULT_PREFERENCES)
  })
  it.each(ACCENTS)('$label is readable on the light surface and under its own text', accent => {
    expect(contrast(accent.base, '#E2E4E8')).toBeGreaterThan(7)
    expect(contrast(accent.onAccent, accent.base)).toBeGreaterThan(7)
  })
})
