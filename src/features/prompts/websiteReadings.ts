export type Reading = { tokens: number; limit: number | null; reset: number | null }
export const key = (provider: string, space: string) => 'levi.website.usage.1.' + provider + '.' + space

export function read(provider: string, space: string): Reading | null {
  try {
    const row = JSON.parse(localStorage.getItem(key(provider, space)) ?? 'null')
    if (!row || !Number.isSafeInteger(row.tokens) || row.tokens < 0) return null
    if (row.limit !== null && (!Number.isSafeInteger(row.limit) || row.limit < 1)) return null
    if (row.reset !== null && (!Number.isSafeInteger(row.reset) || row.reset < 1)) return null
    return row
  } catch { return null }
}

export function atLimit(provider: string, space: string, now = Date.now()) {
  const row = read(provider, space)
  return !!row && row.limit !== null && row.tokens >= row.limit &&
    (row.reset === null || row.reset * 1000 > now)
}
