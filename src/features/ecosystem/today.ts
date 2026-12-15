import { invoke } from '@tauri-apps/api/core'

/** A usage-limit notice LEVI Browser saw on claude.ai. A suggestion, never a record. */
export interface UsageSignal { spaceId: string; spaceName: string; message: string; seenAtUnix: number; resetAtUnix?: number | null }

export interface LeviOsToday {
  date: string
  level: number | null
  total_xp: number | null
  missions: { title: string; status: string; priority: string }[]
  habits: { name: string; done: boolean }[]
  side_quests: { title: string; xp: number }[]
}

export const LEVI_OS_CHANGED = 'levi:os-connection-changed'
export const getLeviOsToday = () => invoke<LeviOsToday | null>('levi_os_today')

/** "2 of 3 missions, 1 of 2 habits" — what is left in LEVI Leveling today. */
export function todaySummary(today: LeviOsToday): string {
  const done = today.missions.filter(m => m.status === 'completed').length
  const habits = today.habits.filter(h => h.done).length
  const parts = [
    today.missions.length ? `${done} of ${today.missions.length} missions done` : 'no missions planned',
    today.habits.length ? `${habits} of ${today.habits.length} habits done` : '',
    today.side_quests.length ? `${today.side_quests.length} side quest${today.side_quests.length === 1 ? '' : 's'} open` : '',
  ]
  return parts.filter(Boolean).join(' · ')
}
