import { invoke } from '@tauri-apps/api/core'
export type Credit = { provider:string; spaceId:string; kind:'used'|'remaining'; value:number; total:number|null; seenAt:number }
export const routeKey = 'levi.skipEmptyCredits'
export const freshFor = 15*60*1000

export function remaining(row: Credit) {
  return row.kind==='remaining' ? row.value : row.total===null ? null : row.total-row.value
}
export function exhausted(rows: Credit[], provider:string, spaceId:string, now=Date.now()) {
  const row=rows.find(r=>r.provider===provider && r.spaceId===spaceId)
  return !!row && now>=row.seenAt && now-row.seenAt<freshFor && remaining(row)===0
}

export async function readCredits() {
  const data=await invoke<Credit[]>('ai_website_credits')
  return Array.isArray(data)?data:[]
}
