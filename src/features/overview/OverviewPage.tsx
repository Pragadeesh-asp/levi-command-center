import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type Database from '@tauri-apps/plugin-sql'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, ChevronRight } from 'lucide-react'
import { errorMessage } from '../../lib/database'
import { countdown, fromSqlite, greeting } from '../../lib/time'
import { AnimatedNumber } from '../shell/AnimatedNumber'
import { TodayPanel } from '../ecosystem/TodayPanel'
import type { LaunchFeedback } from '../browsers/types'
import { motionOff } from './motion'
import { SeatDial } from './SeatDial'
import { ScrambleText } from './ScrambleText'
import './overview.css'

interface Counts { accounts: number; projects: number; tasks: number; overdue: number; handoffs: number; doneWeek: number; dueWeek: number }
interface SeatRow { id: string; name: string; profile_name: string | null; browser_name: string | null; detected_at: string | null; reset_at: string | null }
interface TaskRow { id: string; title: string; priority: number; status: string; project_name: string | null; deadline: string | null }
interface UpcomingRow { id: string; kind: 'task' | 'reminder'; title: string; detail: string; at: string }

const TONE_BY_PRIORITY = ['blue', 'blue', 'blue', 'blue', 'amber', 'coral']
const pad = (value: number | undefined) => value == null ? '—' : String(value).padStart(2, '0')

/** The Overview: what needs you now, from the local database only. */
export function OverviewPage({ db, onNavigate }: { db: Database; onNavigate: (section: string, from?: HTMLElement | null) => void }) {
  const [counts, setCounts] = useState<Counts | null>(null)
  const [seats, setSeats] = useState<SeatRow[]>([])
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [upcoming, setUpcoming] = useState<UpcomingRow[]>([])
  const [autoAssign, setAutoAssign] = useState<boolean | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [launching, setLaunching] = useState('')

  const load = useCallback(async () => {
    const one = async (sql: string) => (await db.select<{ n: number }[]>(sql))[0]?.n ?? 0
    const [accounts, projects, open, overdue, handoffs, doneWeek, dueWeek, seatRows, taskRows, dueTasks, reminders] = await Promise.all([
      one("SELECT COUNT(*) AS n FROM accounts WHERE archived_at IS NULL"),
      one("SELECT COUNT(*) AS n FROM projects WHERE archived_at IS NULL AND status='active'"),
      one("SELECT COUNT(*) AS n FROM tasks WHERE archived_at IS NULL AND status!='completed'"),
      one("SELECT COUNT(*) AS n FROM tasks WHERE archived_at IS NULL AND status!='completed' AND deadline IS NOT NULL AND date(deadline) < date('now','localtime')"),
      one("SELECT COUNT(*) AS n FROM task_handoffs WHERE status IN ('prepared','revision_required','submitted')"),
      one("SELECT COUNT(*) AS n FROM tasks WHERE status='completed' AND completed_at >= datetime('now','-7 day')"),
      one("SELECT COUNT(*) AS n FROM tasks WHERE archived_at IS NULL AND (status='completed' AND completed_at >= datetime('now','-7 day') OR status!='completed' AND deadline IS NOT NULL AND date(deadline) <= date('now','localtime','+7 day'))"),
      db.select<SeatRow[]>(`SELECT a.id, a.name, bp.profile_name, b.name AS browser_name, e.detected_at, e.reset_at
        FROM accounts a
        LEFT JOIN browser_profiles bp ON bp.id = a.browser_profile_id LEFT JOIN browsers b ON b.id = bp.browser_id
        LEFT JOIN usage_limit_events e ON e.id = (SELECT id FROM usage_limit_events WHERE account_id = a.id AND status = 'waiting' ORDER BY detected_at DESC LIMIT 1)
        WHERE a.archived_at IS NULL ORDER BY COALESCE(a.last_accessed_at,'') DESC, a.priority DESC, a.name`),
      db.select<TaskRow[]>(`SELECT t.id, t.title, t.priority, t.status, p.name AS project_name, t.deadline FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
        WHERE t.archived_at IS NULL AND t.status != 'completed' ORDER BY t.priority DESC, COALESCE(t.deadline,'9999-12-31'), t.created_at LIMIT 3`),
      db.select<UpcomingRow[]>(`SELECT id, 'task' AS kind, title, COALESCE((SELECT name FROM projects WHERE id = project_id), 'Task') AS detail, deadline AS at FROM tasks
        WHERE archived_at IS NULL AND status != 'completed' AND deadline IS NOT NULL AND date(deadline) >= date('now','localtime') ORDER BY deadline LIMIT 3`),
      db.select<UpcomingRow[]>(`SELECT id, 'reminder' AS kind, title, 'Reminder' AS detail, CASE WHEN status='snoozed' THEN snoozed_until ELSE due_at END AS at FROM reminders
        WHERE status IN ('pending','snoozed') ORDER BY at LIMIT 3`),
    ])
    setCounts({ accounts, projects, tasks: open, overdue, handoffs, doneWeek, dueWeek })
    setSeats(seatRows)
    setTasks(taskRows)
    setUpcoming([...dueTasks, ...reminders].sort((a, b) => sortKey(a) - sortKey(b)).slice(0, 3))
  }, [db])

  useEffect(() => {
    const refresh = () => void load().catch(cause => setError(errorMessage(cause)))
    refresh()
    void invoke<boolean>('get_auto_assignment').then(setAutoAssign).catch(() => setAutoAssign(null))
    const data = window.setInterval(refresh, 60000)
    const clock = window.setInterval(() => setNow(Date.now()), 1000)
    window.addEventListener('levi:browser-import', refresh)
    window.addEventListener('levi:queue-assignment', refresh)
    return () => { window.clearInterval(data); window.clearInterval(clock); window.removeEventListener('levi:browser-import', refresh); window.removeEventListener('levi:queue-assignment', refresh) }
  }, [load])

  const seatState = (seat: SeatRow) => {
    if (!seat.detected_at) return { free: true, label: 'FREE' }
    const reset = seat.reset_at ? fromSqlite(seat.reset_at).getTime() : null
    if (reset !== null && reset <= now) return { free: true, label: 'RESET' }
    return { free: false, label: reset === null ? 'LIMITED' : countdown(reset - now).toUpperCase(), reset }
  }
  const free = seats.filter(seat => seatState(seat).free).length
  const nextReset = seats.map(seat => seatState(seat).reset).filter((value): value is number => typeof value === 'number').sort((a, b) => a - b)[0]

  async function toggleAuto() {
    if (autoAssign === null) return
    const next = !autoAssign
    try { await invoke('set_auto_assignment', { enabled: next }); setAutoAssign(next); setNotice(next ? 'Automatic assignment is on. The queue is checked every 10 seconds, also while LEVI is in the tray.' : 'Automatic assignment is off.') }
    catch (cause) { setError(errorMessage(cause)) }
  }
  async function launch(seat: SeatRow) {
    setError(''); setLaunching(seat.id); setNotice(`Opening ${seat.name}…`)
    try { const feedback = await invoke<LaunchFeedback>('launch_account', { accountId: seat.id }); setNotice(feedback.message); await load() }
    catch (cause) { setError(errorMessage(cause)); setNotice('') }
    finally { setLaunching('') }
  }

  const title = greeting().toLowerCase().replace(/[.!]$/, '')
  const weekShare = counts && counts.dueWeek ? Math.min(100, Math.round(counts.doneWeek / counts.dueWeek * 100)) : 0
  return <div className="content cy-overview">
    <section className="cy-hero cy-rise" aria-label="Overview">
      <div className="cy-hero-tex" aria-hidden="true"><GlitchTexture/><span className="cy-mono">SIGNAL</span></div>
      <div className="cy-hero-bar cy-mono"><div><span>OPERATIONS</span><span>/</span><span>OVERVIEW</span><span>{new Date(now).getFullYear()}</span></div><span>ALL DATA LOCAL</span></div>
      <div className="cy-hero-title">
        <div className="cy-mono cy-kick"><span className="cy-star" aria-hidden="true">✳</span>YOUR OPERATIONS · AT A GLANCE</div>
        <h1><ScrambleText text={title}/><em>.</em></h1>
      </div>
      <div className="cy-hero-block">
        <button type="button" className="cy-hero-blue" onClick={event => onNavigate('Accounts', event.currentTarget)} title="Open Accounts">
          <span className="cy-mono">CLAUDE SEATS</span>
          <strong>{seats.length ? <>{free}<small>/{seats.length}</small> free</> : <small>no accounts yet</small>}</strong>
          <span className="cy-mono">{nextReset ? <>NEXT RESET {clockText(nextReset - now)}</> : seats.length ? 'NO LIMITS RECORDED' : 'ADD ONE IN ACCOUNTS'}</span>
        </button>
        <div className="cy-hero-sub cy-mono">
          <button type="button" className="cy-hl cy-hl-amber" onClick={() => onNavigate('Tasks')}>{counts?.overdue ?? 0} OVERDUE</button>
          <button type="button" className="cy-hl cy-hl-violet" onClick={() => onNavigate('Handoff Center')}>{counts?.handoffs ?? 0} HANDOFFS</button>
        </div>
      </div>
      <div className="cy-hero-foot">
        <div className="cy-grid-cell" aria-hidden="true"/>
        <div><span className="cy-pix" aria-hidden="true">{PIX.map((on, i) => <i key={i} className={on ? '' : 'o'}/>)}</span><span>Your AI operations HQ.</span></div>
        <div className="cy-mono">{counts?.tasks ?? 0} OPEN · <span className="cy-ink-coral">{counts?.overdue ?? 0} OVERDUE</span> · <span className="cy-ink-violet">{counts?.handoffs ?? 0} HANDOFFS</span></div>
      </div>
    </section>

    {(error || notice) && <div className={error ? 'inline-error' : 'inline-notice'} role={error ? 'alert' : 'status'}>{error || notice}</div>}

    <section className="cy-row cy-r2">
      <Card className="cy-rise">
        <div className="cy-card-h"><div><h2>Seat meter</h2><p>From recorded usage-limit events</p></div><span className="cy-chip cy-chip-on"><span className="cy-dot" aria-hidden="true"/>LIVE</span></div>
        <SeatDial free={free} total={seats.length}/>
        <div className="cy-dial-legend cy-mono"><span>0 FREE</span><span>{seats.length ? `${free} OF ${seats.length} FREE` : 'NO ACCOUNTS'}</span><span>ALL</span></div>
      </Card>

      <div className="cy-mid">
        <div className="cy-metrics">
          <Metric tone="teal" label="ACCOUNTS" value={counts?.accounts} detail="Registered, ready to launch" onClick={el => onNavigate('Accounts', el)}/>
          <Metric tone="blue" label="PROJECTS" value={counts?.projects} detail="Active right now" onClick={el => onNavigate('Projects', el)}/>
          <Metric tone="violet" label="OPEN TASKS" value={counts?.tasks} detail="Not finished yet" onClick={el => onNavigate('Tasks', el)}/>
          <Metric tone="coral" label="OVERDUE" value={counts?.overdue} detail="Past their deadline" onClick={el => onNavigate('Tasks', el)}/>
        </div>
        <div className={`cy-strip cy-rise ${autoAssign ? '' : 'is-off'}`}>
          <button type="button" className="cy-switch cy-mono" role="switch" aria-checked={autoAssign === true} disabled={autoAssign === null} onClick={() => void toggleAuto()}><span className="cy-knob" aria-hidden="true"/>AUTO-ASSIGN · {autoAssign ? 'ON' : 'OFF'}</button>
          <div className="cy-bar" aria-hidden="true"><i style={{ width: `${weekShare}%` }}/></div>
          <span className="cy-mono cy-ink-2">{counts?.doneWeek ?? 0} DONE THIS WEEK</span>
        </div>
      </div>

      <Card className="cy-rise cy-today"><TodayPanel db={db} onNavigate={onNavigate}/></Card>
    </section>

    <section className="cy-row cy-r3">
      <Card className="cy-rise">
        <div className="cy-card-h"><div><h2>Priority tasks</h2><p>Ordered by priority, then deadline</p></div><button type="button" className="cy-chip" onClick={event => onNavigate('Tasks', event.currentTarget)}>OPEN QUEUE <ArrowUpRight size={13}/></button></div>
        {tasks.length ? <div className="cy-pills">{tasks.map(task => {
          const overdue = task.deadline && new Date(task.deadline + 'T23:59:59') < new Date(now)
          const today = task.deadline === localDate(now)
          return <button type="button" className="cy-pill" key={task.id} onClick={() => onNavigate('Tasks')}>
            <span className={`cy-ic cy-t-${TONE_BY_PRIORITY[Math.min(5, Math.max(0, task.priority))]}`}>P{task.priority}</span>
            <span className="cy-pill-text"><b>{task.title}</b><small>{task.project_name ?? 'No project'} · {task.status.replaceAll('_', ' ')}</small></span>
            <span className={`cy-tag ${overdue ? 'cy-ink-coral' : today ? 'cy-ink-coral' : ''}`}>{overdue ? 'OVERDUE' : today ? 'DUE TODAY' : task.deadline ? shortDate(task.deadline) : '—'}</span>
            <ChevronRight size={16} aria-hidden="true"/>
          </button>
        })}</div> : <Empty text="No open tasks." action="Add a task" onClick={() => onNavigate('Tasks')}/>}
      </Card>

      <Card className="cy-rise">
        <div className="cy-card-h"><div><h2>Quick launch</h2><p>Open an account in its own profile</p></div><button type="button" className="cy-chip" onClick={event => onNavigate('Accounts', event.currentTarget)}>ALL <ArrowUpRight size={13}/></button></div>
        {seats.length ? <div className="cy-pills">{seats.slice(0, 3).map((seat, index) => {
          const state = seatState(seat)
          return <div className="cy-pill cy-launchable" key={seat.id}>
            <span className={`cy-ic ${state.free ? 'cy-t-teal' : 'cy-t-coral'}`}>{pad(index + 1)}</span>
            <span className="cy-pill-text"><b>{seat.name}</b><small>{seat.browser_name ?? 'No browser'} · {seat.profile_name ?? 'no profile'}</small></span>
            <span className={`cy-tag ${state.free ? 'cy-ink-teal' : 'cy-ink-coral'}`}>{state.label}</span>
            <button type="button" className={`cy-launch ${launching === seat.id ? 'is-busy' : ''}`} onClick={() => void launch(seat)} disabled={Boolean(launching)} aria-label={`Launch ${seat.name}`} title={state.free ? 'Launch' : 'Launch (this seat is limited)'}><ArrowUpRight size={15}/></button>
          </div>
        })}</div> : <Empty text="No Claude accounts yet." action="Add an account" onClick={() => onNavigate('Accounts')}/>}
      </Card>

      <Card className="cy-rise">
        <div className="cy-card-h"><div><h2>Coming up</h2><p>Deadlines and reminders</p></div><span className="cy-chip">{upcoming.length} ITEMS</span></div>
        {upcoming.length ? <div className="cy-pills">{upcoming.map(item => <button type="button" className="cy-pill" key={item.kind + item.id} onClick={() => onNavigate(item.kind === 'task' ? 'Tasks' : 'Reminders')}>
          <span className={`cy-ic ${item.kind === 'task' ? 'cy-t-violet' : 'cy-t-amber'}`}>{whenLabel(item)}</span>
          <span className="cy-pill-text"><b>{item.title}</b><small>{item.detail}</small></span>
          <span className={`cy-tag ${item.kind === 'task' ? 'cy-ink-violet' : 'cy-ink-amber'}`}>{item.kind === 'task' ? 'DEADLINE' : 'REMIND'}</span>
          <ChevronRight size={16} aria-hidden="true"/>
        </button>)}</div> : <Empty text="Nothing scheduled." action="Add a reminder" onClick={() => onNavigate('Reminders')}/>}
        <div className="cy-tex-line" aria-hidden="true"><GlitchTexture variant={2}/></div>
      </Card>
    </section>

    <footer className="cy-foot cy-mono"><span><span className="cy-dot" aria-hidden="true"/>ALL DATA STORED LOCALLY ON THIS DEVICE</span><span>LEVI COMMAND CENTER · v0.2</span></footer>
  </div>
}

const PIX = [1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1]

/** A neumorphic card with a soft light that follows the pointer. */
function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const card = ref.current; if (!card || motionOff()) return
    const box = card.getBoundingClientRect()
    card.style.setProperty('--mx', `${event.clientX - box.left}px`); card.style.setProperty('--my', `${event.clientY - box.top}px`)
  }
  return <article ref={ref} className={`cy-card ${className}`} onPointerMove={move}>{children}</article>
}

function Metric({ tone, label, value, detail, onClick }: { tone: string; label: string; value: number | undefined; detail: string; onClick: (el: HTMLElement) => void }) {
  return <button type="button" className={`cy-metric cy-m-${tone} cy-rise`} onClick={event => onClick(event.currentTarget)}>
    <strong>{value == null ? '—' : <AnimatedFromZero value={value}/>}</strong>
    <span className="cy-mono">{label}<ArrowUpRight size={13} aria-hidden="true"/></span>
    <span className="cy-metric-d">{detail}</span>
  </button>
}

/** Counts up from zero the first time, then rolls on changes. */
function AnimatedFromZero({ value }: { value: number }) {
  const [shown, setShown] = useState<number>(() => motionOff() ? value : 0)
  useEffect(() => { const frame = requestAnimationFrame(() => setShown(value)); return () => cancelAnimationFrame(frame) }, [value])
  return <span className="cy-num" aria-label={String(value)}><span aria-hidden="true"><AnimatedNumber value={shown}/></span></span>
}

function Empty({ text, action, onClick }: { text: string; action: string; onClick: () => void }) {
  return <div className="cy-empty"><p>{text}</p><button type="button" className="cy-chip" onClick={onClick}>{action.toUpperCase()} <ArrowUpRight size={13}/></button></div>
}

/** Black-and-white photocopy noise; its seed jitters now and then unless motion is off. */
function GlitchTexture({ variant = 1 }: { variant?: 1 | 2 }) {
  const id = `cy-noise-${variant}`
  const [seed, setSeed] = useState(variant === 1 ? 7 : 3)
  useEffect(() => {
    if (variant !== 1) return
    let burst = 0
    const timer = window.setInterval(() => {
      if (motionOff() || document.hidden) return
      let n = 0
      burst = window.setInterval(() => { setSeed(Math.floor(Math.random() * 100)); if (++n > 5) window.clearInterval(burst) }, 70)
    }, 5200)
    return () => { window.clearInterval(timer); window.clearInterval(burst) }
  }, [variant])
  return <svg preserveAspectRatio="none" aria-hidden="true">
    <filter id={id} x="0" y="0" width="100%" height="100%">
      <feTurbulence type={variant === 1 ? 'fractalNoise' : 'turbulence'} baseFrequency={variant === 1 ? '.045 .11' : '.02 .3'} numOctaves={variant === 1 ? 3 : 2} seed={seed}/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer>{(['R', 'G', 'B'] as const).map(c => { const Tag = `feFunc${c}` as 'feFuncR'; return <Tag key={c} type="discrete" tableValues={variant === 1 ? '0 0 1 1 1' : '0 1 1 1'}/> })}</feComponentTransfer>
    </filter>
    <rect width="100%" height="100%" filter={`url(#${id})`}/>
  </svg>
}

function sortKey(row: UpcomingRow) { return row.kind === 'task' ? new Date(row.at + 'T23:59:00').getTime() : fromSqlite(row.at).getTime() }
function localDate(now: number) { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function shortDate(date: string) { return new Date(date + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }).toUpperCase() }
function whenLabel(row: UpcomingRow) {
  if (row.kind === 'task') return shortDate(row.at).slice(0, 2)
  const at = fromSqlite(row.at)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}
function clockText(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
