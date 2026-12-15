import { invoke } from '@tauri-apps/api/core'
import type { BrowserStatus } from '../ecosystem/ecosystem'
import type { UsageSignal } from '../ecosystem/today'

/** A prompt that waits for its turn. LEVI Browser shows and changes the same list. */
export interface Prompt { id: string; text: string; spaceId: string | null; state: 'waiting' | 'opened' | 'sent'; createdAtUnix: number; changedAtUnix: number }
export interface SpaceUsage { spaceId: string; spaceName: string; seenAtUnix: number; meters: { name: string; used: number; resetAtUnix: number | null }[] }
export interface PromptBoard { prompts: Prompt[]; problem: string | null; browser: BrowserStatus; limits: UsageSignal[]; usage: SpaceUsage[] }

type Change =
  | { action: 'add'; text: string; spaceId: string | null }
  | { action: 'edit'; id: string; text: string; spaceId: string | null }
  | { action: 'remove'; id: string }
  | { action: 'move'; id: string; up: boolean }
  | { action: 'state'; id: string; state: Prompt['state'] }
  | { action: 'clear-sent' }

export const getPrompts = () => invoke<PromptBoard>('get_prompts')
export const changePrompts = (input: Change) => invoke<PromptBoard>('change_prompts', { input })
export const openPrompt = (id: string, spaceId: string | null) => invoke<'levi-browser' | 'default-browser'>('open_prompt', { id, spaceId })

export function timeLeft(untilUnix: number, now = Date.now()) {
  const minutes = Math.max(1, Math.ceil((untilUnix * 1000 - now) / 60_000))
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60)
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`
}

export function clock(atUnix: number) {
  const date = new Date(atUnix * 1000), today = date.toDateString() === new Date().toDateString()
  return date.toLocaleString([], today ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/** The value a date-and-time field takes, in local time. */
export function localInput(atUnix: number) {
  const date = new Date(atUnix * 1000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
