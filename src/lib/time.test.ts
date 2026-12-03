import { expect, it } from 'vitest'
import { countdown, fromSqlite, greeting } from './time'

it('reads SQLite timestamps as UTC', () => {
  expect(fromSqlite('2026-12-03 10:00:00').toISOString()).toBe('2026-12-03T10:00:00.000Z')
  expect(fromSqlite('2026-12-03T10:00:00+05:30').toISOString()).toBe('2026-12-03T04:30:00.000Z')
})
it('formats a countdown and greets by the local hour', () => {
  expect(countdown(95 * 60000)).toBe('1h 35m')
  expect(countdown(-5)).toBe('0m')
  expect([6, 13, 20, 2].map(hour => greeting(new Date(2026, 0, 1, hour)))).toEqual(['Good morning', 'Good afternoon', 'Good evening', 'Good evening'])
})
