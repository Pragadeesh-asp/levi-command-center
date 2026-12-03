/**
 * SQLite timestamps in this app are UTC without a zone marker ("2026-12-03 10:00:00"),
 * both from datetime('now') and from dates the forms convert before saving.
 */
export function fromSqlite(value: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`)
}

export function countdown(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(minutes / 60)
  return h ? `${h}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`
}

export function greeting(now = new Date()): string {
  const hour = now.getHours()
  return hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening'
}
