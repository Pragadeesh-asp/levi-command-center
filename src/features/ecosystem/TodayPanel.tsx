import { useCallback, useEffect, useState } from 'react'
import type Database from '@tauri-apps/plugin-sql'
import { Check, Circle } from 'lucide-react'
import { errorMessage } from '../../lib/database'
import { getLeviOsToday, LEVI_OS_CHANGED, type LeviOsToday } from './today'
import './today.css'

interface WorkRow { id: string; title: string; overdue: number }

/** Today across apps: work tasks due or in progress here, next to LEVI Leveling's missions and habits. */
export function TodayPanel({ db, onNavigate }: { db: Database; onNavigate: (section: string) => void }) {
  const [work, setWork] = useState<WorkRow[]>([])
  const [today, setToday] = useState<LeviOsToday | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    // Deadlines are calendar dates: due today is not overdue.
    setWork(await db.select<WorkRow[]>(`SELECT id, title, COALESCE(date(deadline) < date('now','localtime'), 0) AS overdue FROM tasks
      WHERE archived_at IS NULL AND status != 'completed' AND (status = 'in_progress' OR date(deadline) <= date('now','localtime'))
      ORDER BY deadline IS NULL, deadline, priority DESC LIMIT 6`))
    try { setToday(await getLeviOsToday()); setError('') } catch (cause) { setError(errorMessage(cause)) }
  }, [db])

  useEffect(() => {
    const refresh = () => void load().catch(cause => setError(errorMessage(cause)))
    refresh()
    const timer = window.setInterval(refresh, 5 * 60000)
    window.addEventListener(LEVI_OS_CHANGED, refresh)
    return () => { window.clearInterval(timer); window.removeEventListener(LEVI_OS_CHANGED, refresh) }
  }, [load])

  return <section className="today-panel" aria-label="Today across apps">
    <header><h2>Today</h2>{today && <span>Level {today.level ?? 1} · {(today.total_xp ?? 0).toLocaleString()} XP</span>}</header>
    <div className="today-columns">
      <div><h3>Work</h3>
        {work.length ? <ul>{work.map(row => <li key={row.id}><button type="button" onClick={() => onNavigate('Tasks')}><Circle size={12}/>{row.title}{row.overdue === 1 && <em>overdue</em>}</button></li>)}</ul>
          : <p>Nothing due or in progress.</p>}
      </div>
      {today ? <>
        <div><h3>Missions</h3>
          {today.missions.length ? <ul>{today.missions.map((mission, i) => <li key={i} className={mission.status === 'completed' ? 'is-done' : ''}>{mission.status === 'completed' ? <Check size={12}/> : <Circle size={12}/>}{mission.title}</li>)}</ul> : <p>None planned in LEVI Leveling.</p>}
        </div>
        <div><h3>Habits and side quests</h3>
          {today.habits.length + today.side_quests.length ? <ul>
            {today.habits.map((habit, i) => <li key={`h${i}`} className={habit.done ? 'is-done' : ''}>{habit.done ? <Check size={12}/> : <Circle size={12}/>}{habit.name}</li>)}
            {today.side_quests.map((quest, i) => <li key={`q${i}`}><Circle size={12}/>{quest.title}<em>+{quest.xp} XP</em></li>)}
          </ul> : <p>Nothing scheduled.</p>}
        </div>
      </> : <div className="today-connect"><h3>LEVI Leveling</h3><p>{error || 'Show your missions and habits here.'}</p><button type="button" className="text-button" onClick={() => onNavigate('Settings')}>{error ? 'Open Settings' : 'Connect LEVI Leveling'}</button></div>}
    </div>
  </section>
}
