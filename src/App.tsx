import { Suspense, lazy, useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { loadPreferences } from './features/settings/preferences'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { OverviewPage } from './features/overview/OverviewPage'
// Page styles load up front, in their original order, so the lazily loaded pages
// never re-order the cascade ahead of the theme sheets below.
import './features/accounts/accounts.css'
import './features/browsers/browsers.css'
import './features/workforce/workforce.css'
import './features/reminders/reminders.css'
import './features/workforce/handoff-center.css'
import './features/intelligence/voice-glow-input.css'
import './features/intelligence/intelligence.css'
import './features/insights/insights.css'
import './features/prompts/prompts.css'
import type Database from '@tauri-apps/plugin-sql'
import { Activity, AlertCircle, BarChart3, Bell, Bot, CalendarDays, ChevronLeft, FolderKanban, Globe2, History, LayoutDashboard, ListOrdered, ListTodo, Menu, MessageSquareText, Search, Settings, Square, Users, UsersRound, Volume2, Workflow, X, type LucideIcon } from 'lucide-react'
import { ThoughtLine, type ThoughtLineStatus } from './features/intelligence/ThoughtLine'
import { ComposerActionMenu } from './features/intelligence/ComposerActionMenu'
import { useReducedMotion } from './lib/useReducedMotion'
import { PromptBar } from './features/intelligence/PromptBar'
import { useStreamingReply } from './features/intelligence/useStreamingReply'
import { AppSwitcher } from './features/ecosystem/AppSwitcher'
import { usageLabel, type MessageUsage } from './features/intelligence/usage'
import { errorMessage, getDatabase } from './lib/database'
import { BottomSheet, type SheetSize } from './features/shell/BottomSheet'
import { ConfirmHost } from './features/shell/ConfirmHost'
import { NotificationBell } from './features/shell/NotificationBell'
import { CommandPalette } from './features/shell/CommandPalette'
import { navigateWithTransition, useIndicator } from './features/shell/motion'
import './phase2.css'
import './App.css'
import './levi-theme.css'
import './global-assistant.css'
import './effects.css'
import './desktop-overhaul.css'
import './levi-carbon.css'
import './levi-nav.css'
import './levi-cyber.css'
import './metal.css'
import { useBrowserInbox } from './features/ecosystem/useBrowserInbox'

const MarkdownMessage = lazy(() => import('./features/intelligence/MarkdownMessage'))
// Each page loads the first time it is opened, keeping the start-up bundle small.
const AccountsPage = lazy(() => import('./features/accounts/AccountsPage').then(module => ({ default: module.AccountsPage })))
const BrowserProfilesPage = lazy(() => import('./features/browsers/BrowserProfilesPage').then(module => ({ default: module.BrowserProfilesPage })))
const ProjectsPage = lazy(() => import('./features/workforce/ProjectsPage').then(module => ({ default: module.ProjectsPage })))
const TasksPage = lazy(() => import('./features/workforce/TasksPage').then(module => ({ default: module.TasksPage })))
const WorkforceCenter = lazy(() => import('./features/workforce/WorkforceCenter').then(module => ({ default: module.WorkforceCenter })))
const RemindersPage = lazy(() => import('./features/reminders/RemindersPage').then(module => ({ default: module.RemindersPage })))
const CheckpointCenter = lazy(() => import('./features/workforce/CheckpointCenter').then(module => ({ default: module.CheckpointCenter })))
const HandoffCenter = lazy(() => import('./features/workforce/HandoffCenter').then(module => ({ default: module.HandoffCenter })))
const IntelligenceCenter = lazy(() => import('./features/intelligence/IntelligenceCenter').then(module => ({ default: module.IntelligenceCenter })))
const PromptsPage = lazy(() => import('./features/prompts/PromptsPage').then(module => ({ default: module.PromptsPage })))
const ActivityPage = lazy(() => import('./features/insights/ActivityPage').then(module => ({ default: module.ActivityPage })))
const AnalyticsPage = lazy(() => import('./features/insights/AnalyticsPage').then(module => ({ default: module.AnalyticsPage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then(module => ({ default: module.SettingsPage })))
type AssistantSlot = 'primary' | 'secondary'
interface AssistantConfig { slot: AssistantSlot; provider: string; baseUrl: string; model: string; hasApiKey: boolean }
interface AssistantConversation { id: string; title: string; updatedAt: string }
interface AssistantMessage extends MessageUsage { id: string; role: string; responseKind: string; requestStatus: string | null; content: string; provider: string | null; model: string | null; createdAt: string }
interface AssistantProposal { assistantMessageId: string; status: string }

const navGroups: { title: string; icon: LucideIcon; items: { label: string; icon: LucideIcon; disabled?: boolean }[] }[] = [
  { title: 'WORK', icon: LayoutDashboard, items: [
    { label: 'Overview', icon: LayoutDashboard }, { label: 'Projects', icon: FolderKanban }, { label: 'Tasks', icon: ListTodo },
  ] },
  { title: 'AI', icon: Bot, items: [
    { label: 'AI Command', icon: MessageSquareText }, { label: 'Prompts', icon: ListOrdered }, { label: 'AI Workforce', icon: UsersRound }, { label: 'Checkpoint Center', icon: History },
    { label: 'Handoff Center', icon: Workflow },
  ] },
  { title: 'ACCOUNTS', icon: Users, items: [{ label: 'Accounts', icon: Users }, { label: 'Browser Profiles', icon: Globe2 }] },
  { title: 'TIME', icon: CalendarDays, items: [{ label: 'Reminders', icon: Bell }] },
  { title: 'INSIGHT', icon: Activity, items: [
    { label: 'Activity', icon: Activity }, { label: 'Analytics', icon: BarChart3 }, { label: 'Settings', icon: Settings },
  ] },
]
function App() {
  const [active, setActive] = useState(() => loadPreferences(navGroups.flatMap(group => group.items.filter(item => !item.disabled).map(item => item.label))).startSection)
  const [db, setDb] = useState<Database | null>(null)
  const [dbError, setDbError] = useState('')
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [toast, setToast] = useState('')
  useBrowserInbox(!!db,setToast)
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 3500); return () => window.clearTimeout(timer) }, [toast])
  const [assistantSize, setAssistantSize] = useState<SheetSize>('half')
  const activeRef = useRef('Overview')
  const swipe = useRef<{ x: number; y: number; edge: boolean } | null>(null)
  const wheel = useRef({ dx: 0, until: 0 })
  const [voiceName, setVoiceName] = useState(() => localStorage.getItem('levi.voice.name') ?? '')
  const [speechRate, setSpeechRate] = useState(() => Number(localStorage.getItem('levi.voice.rate') ?? '1'))
  useEffect(() => { localStorage.setItem('levi.voice.name', voiceName) }, [voiceName])
  useEffect(() => { localStorage.setItem('levi.voice.rate', String(speechRate)) }, [speechRate])
  // oxlint-disable-next-line react/set-state-in-effect -- Connect to the persisted SQLite workspace at startup.
  useEffect(() => { void getDatabase().then(async db => { try { await invoke('sync_levi_spaces') } catch (error) { console.warn('Space sync failed',error) } setDb(db) }).catch(e => setDbError(errorMessage(e))) }, [])
  // Reminders and auto-assignment now run in the Rust core; pass its events on to the pages that listen.
  useEffect(() => {
    let disposed = false
    const unlisteners: (() => void)[] = []
    const relay = (event: string, name: string) => void listen(event, message => window.dispatchEvent(new CustomEvent(name, { detail: message.payload })))
      .then(stop => { if (disposed) stop(); else unlisteners.push(stop) }).catch(() => undefined)
    relay('queue-assignment', 'levi:queue-assignment')
    relay('queue-error', 'levi:queue-error')
    return () => { disposed = true; unlisteners.forEach(stop => stop()) }
  }, [])
  const pinned = useWideWindow()
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(value => !value)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'l' && !event.repeat) {
        event.preventDefault()
        setAssistantOpen(value => !value)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') { setSidebarOpen(false); setAssistantOpen(false) } }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  /* Navigation: every move to another section is recorded, so Back (Alt+Left, the mouse
     back button or a swipe from the left edge) returns along the same path. */
  const goTo = (label: string, from?: HTMLElement | null) => {
    setSidebarOpen(false)
    const previous = activeRef.current
    if (previous === label) return
    activeRef.current = label
    navigateWithTransition(() => { setHistory(stack => [...stack.slice(-29), previous]); setActive(label) }, from)
  }
  const back = () => {
    setSidebarOpen(false)
    if (!history.length) return
    const previous = history[history.length - 1]
    activeRef.current = previous
    setHistory(history.slice(0, -1))
    setActive(previous)
  }
  const groupIndex = Math.max(0, navGroups.findIndex(navGroup => navGroup.items.some(item => item.label === active)))
  const group = navGroups[groupIndex]
  const tabIndex = group.items.findIndex(item => item.label === active)
  const moveTab = (step: number) => {
    const next = group.items[tabIndex + step]
    if (next && !next.disabled) goTo(next.label)
  }
  // Re-registered on each render so the shortcuts always see the current section and history.
  useEffect(() => {
    const onNavigate = (event: Event) => goTo((event as CustomEvent<string>).detail)
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.shiftKey && /^[1-5]$/.test(event.key)) { event.preventDefault(); goTo(navGroups[Number(event.key) - 1].items[0].label); return }
      if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); back(); return }
      if (event.ctrlKey && event.key === 'Tab') { event.preventDefault(); moveTab(event.shiftKey ? -1 : 1); return }
      if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'm') { event.preventDefault(); setSidebarOpen(value => !value) }
    }
    const onMouse = (event: MouseEvent) => { if (event.button === 3) { event.preventDefault(); back() } }
    window.addEventListener('navigate', onNavigate)
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => { window.removeEventListener('navigate', onNavigate); window.removeEventListener('keydown', onKey); window.removeEventListener('mouseup', onMouse) }
  })

  /* Gestures. Touch or pen: swipe sideways to change tab, swipe in from the left edge to go back.
     Touchpad: a two-finger sideways swipe changes tab, unless the pointer is over something that scrolls sideways. */
  function scrollsSideways(target: EventTarget | null) {
    for (let node = target instanceof Element ? target : null; node && node !== document.body; node = node.parentElement) {
      if (node.matches('input, textarea, select, [contenteditable="true"]')) return true
      if (node.scrollWidth > node.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(node).overflowX)) return true
    }
    return false
  }
  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse') return
    swipe.current = { x: event.clientX, y: event.clientY, edge: event.clientX - event.currentTarget.getBoundingClientRect().left < 28 }
  }
  function pointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = swipe.current
    swipe.current = null
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.6) return
    if (start.edge && dx > 0) { if (history.length) back(); else setSidebarOpen(true); return }
    if (!scrollsSideways(event.target)) moveTab(dx < 0 ? 1 : -1)
  }
  function wheelSwipe(event: ReactWheelEvent<HTMLDivElement>) {
    if (Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.5 || scrollsSideways(event.target)) return
    const now = performance.now()
    if (now < wheel.current.until) return
    wheel.current.dx += event.deltaX
    if (Math.abs(wheel.current.dx) > 160) { moveTab(wheel.current.dx > 0 ? 1 : -1); wheel.current = { dx: 0, until: now + 600 } }
  }

  const GroupIcon = group.icon
  const topTabsRow = useRef<HTMLDivElement>(null)
  const tabBarRow = useRef<HTMLElement>(null)
  const topIndicator = useIndicator(topTabsRow, active)
  const barIndicator = useIndicator(tabBarRow, groupIndex)
  return <div className={`app-shell levi-nav-shell ${pinned ? 'cy-pinned' : sidebarOpen ? 'sidebar-open' : ''}`}>
    {sidebarOpen && !pinned && <button type="button" className="sidebar-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}/>}
    <aside className={`sidebar levi-drawer ${pinned ? 'cy-side-pinned' : ''}`} aria-label="All sections" aria-hidden={pinned ? undefined : !sidebarOpen} inert={pinned ? undefined : !sidebarOpen}>
      <div className="cy-brand"><b>levi.</b><span className="cy-mono">COMMAND<br/>CENTER</span>{!pinned && <button type="button" className="levi-drawer-close" onClick={() => setSidebarOpen(false)} aria-label="Close all sections"><X size={18}/></button>}</div>
      <nav className="cy-groups" aria-label="Sections">
        {navGroups.map((navGroup, index) => <div className={`cy-group cy-g${index + 1}`} key={navGroup.title}><div className="cy-group-h cy-mono"><i>{String(index + 1).padStart(2, '0')}</i>{navGroup.title}<kbd>Alt+{index + 1}</kbd></div>{navGroup.items.map(({label, icon: Icon}) => <button type="button" key={label} className={`cy-nav ${active === label ? 'is-on' : ''}`} aria-current={active === label ? 'page' : undefined} onClick={() => goTo(label)}><span className="cy-ti"><Icon size={16}/></span>{label}</button>)}</div>)}
      </nav>
      <div className="cy-status cy-mono"><span><span className="cy-dot"/>LOCAL · ONLINE</span><span>v0.3.0 · DATA ON THIS PC</span></div>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <button type="button" className="navigation-toggle" aria-label={sidebarOpen ? 'Close all sections' : 'Open all sections'} title="All sections (Ctrl+M)" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(value => !value)}>{sidebarOpen ? <X size={19}/> : <Menu size={19}/>}</button>
        {history.length > 0 && <button type="button" className="levi-back" onClick={back} aria-label={`Back to ${history[history.length - 1]}`} title={`Back to ${history[history.length - 1]} (Alt+Left)`}><ChevronLeft size={18}/></button>}
        <nav className="breadcrumb levi-crumbs cy-cell cy-mono" aria-label="You are here"><button type="button" onClick={() => goTo(group.items[0].label)}><GroupIcon size={14}/>LEVI / {group.title}</button><span>/</span><strong>{active.toUpperCase()}</strong></nav><TopClock/>
        <div className="top-actions"><button type="button" className="searchbox palette-trigger" onClick={() => setPaletteOpen(true)} aria-label="Search or jump (Ctrl+K)"><Search size={15}/><span>Search or jump to…</span><kbd>Ctrl K</kbd></button><AppSwitcher /><NotificationBell db={db} onNavigate={goTo}/><button type="button" className={`levi-jarvis-button ${assistantOpen ? 'is-open' : ''}`} onClick={() => setAssistantOpen(value => !value)} aria-expanded={assistantOpen} aria-controls="global-assistant-panel" title="JARVIS (Alt+Shift+L)"><Bot size={16}/><span>JARVIS</span><kbd>Alt⇧L</kbd></button></div>
      </header>
      {group.items.length > 1 && <div ref={topTabsRow} className="levi-toptabs" role="tablist" aria-label={`${group.title} sections`}><span className="tab-indicator" style={topIndicator} aria-hidden="true"/>{group.items.map(({label, icon: Icon, disabled}) => <button key={label} type="button" role="tab" aria-selected={active === label} disabled={disabled} className={active === label ? 'is-on' : ''} onClick={() => goTo(label)}><Icon size={14}/>{label}</button>)}</div>}
      <div className="workspace-scroll" onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={() => { swipe.current = null }} onWheel={wheelSwipe}>
      {dbError ? <div className="database-error"><AlertCircle size={18}/><div><strong>Local database could not be opened</strong><span>{dbError}</span></div></div> : !db ? <div className="database-loading">Opening local workspace…</div> : <Suspense fallback={<div className="database-loading">Opening {active}…</div>}>{active === 'Overview' ? <OverviewPage db={db} onNavigate={goTo}/> : active === 'AI Workforce' ? <WorkforceCenter db={db}/> : active === 'Accounts' ? <AccountsPage db={db}/> : active === 'Browser Profiles' ? <BrowserProfilesPage db={db}/> : active === 'Projects' ? <ProjectsPage db={db}/> : active === 'Tasks' ? <TasksPage db={db}/> : active === 'Checkpoint Center' ? <CheckpointCenter db={db}/> : active === 'Handoff Center' ? <HandoffCenter db={db}/> : active === 'AI Command' ? <IntelligenceCenter db={db}/> : active === 'Settings' ? <SettingsPage voiceName={voiceName} speechRate={speechRate} onVoiceChange={setVoiceName} onSpeechRateChange={setSpeechRate} onOpenAiSettings={() => goTo('AI Command')} sections={navGroups.flatMap(group => group.items.filter(item => !item.disabled).map(item => item.label))}/> : active === 'Prompts' ? <PromptsPage/> : active === 'Reminders' ? <RemindersPage db={db}/> : active === 'Activity' ? <ActivityPage db={db}/> : active === 'Analytics' ? <AnalyticsPage db={db}/> : <div className="content"><div className="future-page"><span className="eyebrow">PLANNED CAPABILITY</span><h1>{active}</h1><p>This area is reserved for a later roadmap phase. No simulated data or functionality is shown here.</p></div></div>}</Suspense>}
      </div>
      <nav ref={tabBarRow} className="levi-tabbar" aria-label="Groups"><span className="tab-indicator" style={barIndicator} aria-hidden="true"/>{navGroups.map((navGroup, index) => { const Icon = navGroup.icon; return <button key={navGroup.title} type="button" className={index === groupIndex ? 'is-on' : ''} aria-current={index === groupIndex ? 'page' : undefined} onClick={() => goTo(navGroup.items[0].label)} title={`${navGroup.title} (Alt+${index + 1})`}><Icon size={18}/><span>{navGroup.title}</span></button> })}</nav>
    </main>
    <GlobalAssistant activeSection={active} open={assistantOpen} size={assistantSize} onSizeChange={setAssistantSize} onOpenChange={setAssistantOpen} onOpenFull={() => { setAssistantOpen(false); goTo('AI Command') }} voiceName={voiceName} speechRate={speechRate}/>
    <ConfirmHost/>
    {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} db={db} sections={navGroups.flatMap(navGroup => navGroup.items.filter(item => !item.disabled).map(item => ({ label: item.label, group: navGroup.title })))} onNavigate={goTo} onOpenJarvis={() => setAssistantOpen(true)} onToast={setToast}/>}
    {toast && <div className="levi-shell-toast" role="status">{toast}</div>}
  </div>
}

/** True while the window is wide enough to keep the sidebar pinned open. */
function useWideWindow() {
  const query = '(min-width: 1100px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setWide(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return wide
}

function TopClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(timer) }, [])
  return <time className="cy-cell cy-mono cy-clock" dateTime={now.toISOString()}>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
}

function GlobalAssistant({ activeSection, open, size, onSizeChange, onOpenChange, onOpenFull, voiceName, speechRate }: { activeSection: string; open: boolean; size: SheetSize; onSizeChange: (size: SheetSize) => void; onOpenChange: (open: boolean) => void; onOpenFull: () => void; voiceName: string; speechRate: number }) {
  const [configs, setConfigs] = useState<Partial<Record<AssistantSlot, AssistantConfig>>>({})
  const [conversationId, setConversationId] = useState('')
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [proposals, setProposals] = useState<AssistantProposal[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [, setResponseSequence] = useState(0)
  const [thought, setThought] = useState<{status:ThoughtLineStatus;startedAt:number;finishedAt?:number;activity:string;assistantMessageId?:string}|null>(null)
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null)
  const cancelRequestedRef = useRef(false)
  const reducedMotion = useReducedMotion()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [speaking, setSpeaking] = useState(false)

  const refreshConversation = useCallback(async (id: string): Promise<AssistantProposal[]> => {
    const [rows, actions] = await Promise.all([
      invoke<AssistantMessage[]>('get_ai_messages', { conversationId: id }),
      invoke<AssistantProposal[]>('get_ai_action_proposals', { conversationId: id }),
    ])
    setMessages(rows.slice(-12))
    setProposals(actions)
    return actions
  }, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.all([
      invoke<AssistantConfig>('get_ai_config'),
      invoke<AssistantConfig>('get_ai_secondary_config'),
      invoke<AssistantConversation[]>('list_ai_conversations'),
    ]).then(async ([primary, secondary, conversations]) => {
      if (cancelled) return
      setConfigs({ primary, secondary })
      let conversation = conversations[0]
      if (!conversation) conversation = await invoke<AssistantConversation>('create_ai_conversation')
      if (cancelled) return
      setConversationId(conversation.id)
      await refreshConversation(conversation.id)
    }).catch(value => { if (!cancelled) setError(errorMessage(value)) })
    return () => { cancelled = true }
  }, [open, refreshConversation])

  useEffect(() => {
    if (!open || !('speechSynthesis' in window)) return
    const update = () => setVoices(window.speechSynthesis.getVoices())
    update()
    window.speechSynthesis.addEventListener('voiceschanged', update)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', update)
  }, [open])

  useEffect(() => () => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }, [])

  async function sendMessage(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!conversationId || !text || busy) return
    const config = configs.primary
    if (!config?.hasApiKey || !config.model) { setError('Configure this provider profile in AI Command before sending.'); return }
    const startedAt=Date.now()
    const requestId=crypto.randomUUID()
    cancelRequestedRef.current=false
    setThought({status:'working',startedAt,activity:'Processing your question'})
    setActiveRequestId(requestId)
    setBusy(true); setError(''); setNotice('')
    try {
      const contextualText = `Current Command Center section: ${activeSection}. Use this only as interface context; workspace facts must come from LEVI's saved records.\n\n${text}`
      const response = await invoke<AssistantMessage>('send_ai_message', { input: { conversationId, message: contextualText, requestId, providerSlot: 'primary' } })
      setDraft('')
      const updatedProposals = await refreshConversation(conversationId)
      if (response.responseKind === 'error') {
        setError(response.content)
        const status:ThoughtLineStatus=cancelRequestedRef.current?'cancelled':response.content.includes('stopped at its output-token limit')?'incomplete':response.requestStatus==='outcome_unknown'?'unknown':'error'
        setThought({status,startedAt,finishedAt:Date.now(),activity:response.content,assistantMessageId:response.id})
      }
      else {
        setResponseSequence(value => value + 1)
        setThought({status:'complete',startedAt,finishedAt:Date.now(),activity:'The provider returned a complete response and LEVI saved it.',assistantMessageId:response.id})
        const proposalPending = updatedProposals.some(proposal => proposal.assistantMessageId === response.id && proposal.status === 'proposed')
        setNotice(proposalPending ? 'LEVI prepared an action proposal. Review and approve it in AI Command; nothing was executed here.' : 'Response saved to this local conversation.')
      }
    } catch (value) { setError(errorMessage(value)); await refreshConversation(conversationId).catch(() => undefined); setThought({status:'unknown',startedAt,finishedAt:Date.now(),activity:'The request command failed before LEVI could confirm its final provider outcome.'}) }
    finally { cancelRequestedRef.current=false; setBusy(false); setActiveRequestId(null) }
  }

  async function stopGeneration() {
    if (!activeRequestId) return
    setNotice('Stop requested. LEVI will report the provider outcome when the request settles.')
    try { await invoke('cancel_ai_request', { requestId: activeRequestId }); cancelRequestedRef.current=true }
    catch (value) { setError(errorMessage(value)) }
  }

  function speak(message: AssistantMessage) {
    if (!('speechSynthesis' in window)) { setError('Windows speech synthesis is unavailable in this WebView.'); return }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(message.content)
    const voice = voices.find(item => item.name === voiceName)
    if (voice) utterance.voice = voice
    utterance.rate = speechRate
    utterance.onstart = () => { setSpeaking(true); setNotice('Speaking with a local Windows voice. Audio is not sent by this playback control.') }
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => { setSpeaking(false); setError('Speech playback failed or was interrupted.') }
    window.speechSynthesis.speak(utterance)
  }

  const config = configs.primary
  function draftPrompt(prompt: string) {
    setDraft(prompt)
    requestAnimationFrame(() => document.getElementById('global-assistant-input')?.focus())
  }
  const streamed = useStreamingReply(busy ? activeRequestId : null)
  const status = busy ? 'Working' : speaking ? 'Speaking with a local Windows voice' : config?.hasApiKey ? `${config.provider} · ${config.model || 'no model selected'}` : 'Set up a provider in AI Command'
  return <BottomSheet open={open} onClose={() => onOpenChange(false)} size={size} onSizeChange={onSizeChange} id="global-assistant-panel" className="jarvis-sheet"
    title={<><Bot size={16}/>JARVIS</>}
    headerExtra={<span className="jarvis-status">{status} · {activeSection}</span>}
    footer={<form className="global-assistant-composer" onSubmit={event => void sendMessage(event)}>
      <PromptBar simple id="global-assistant-input" value={draft} onChange={setDraft} placeholder={`Ask about ${activeSection.toLowerCase()} or anything in your workspace…`} disabled={busy} busy={busy} canSend={Boolean(!busy&&draft.trim()&&config?.hasApiKey&&config.model)} model={config?.model??''} onStop={()=>void stopGeneration()} helper="Enter to send · Shift+Enter for a new line"><ComposerActionMenu onDraftPrompt={draftPrompt}/></PromptBar>
    </form>}>
    <div className="global-assistant-messages" aria-live="polite">
      {!conversationId && !error && <p className="global-assistant-empty">Loading your saved conversation…</p>}
      {messages.map(message => <article key={message.id} className={`global-assistant-message ${message.role}`}>
        <div className="global-assistant-message-meta"><span>{message.role === 'user' ? 'You' : message.responseKind === 'live_ai' ? 'JARVIS' : message.responseKind.replaceAll('_', ' ')}</span>{message.model && <small>{message.model}</small>}{usageLabel(message) && <small title="Reported by the provider">{usageLabel(message)}</small>}</div>
        {thought?.assistantMessageId===message.id&&<ThoughtLine status={thought.status} startedAt={thought.startedAt} finishedAt={thought.finishedAt} activity={thought.activity} reducedMotion={reducedMotion}/>}<Suspense fallback={<p>Rendering response…</p>}><MarkdownMessage content={message.content}/></Suspense>
        {message.role === 'assistant' && message.responseKind === 'live_ai' && <button type="button" className="global-assistant-speak" onClick={() => speak(message)}><Volume2 size={13}/> Read aloud</button>}
      </article>)}
      {busy&&thought?.status==='working'&&<ThoughtLine status={thought.status} startedAt={thought.startedAt} activity={thought.activity} reducedMotion={reducedMotion}/>}
      {busy&&streamed&&<article className="global-assistant-message assistant streaming-reply"><div className="global-assistant-message-meta"><span>JARVIS</span><small>Writing…</small></div><p className="streaming-reply-text">{streamed}</p></article>}
    </div>
    {(error || notice) && <div className={error ? 'global-assistant-error' : 'global-assistant-notice'} role={error ? 'alert' : 'status'}>{error || notice}</div>}
    {proposals.some(proposal => proposal.status === 'proposed') && <div className="global-assistant-approval"><strong>An action is waiting for your approval</strong><span>Review its exact details in AI Command before anything is created.</span><button type="button" className="button-primary" onClick={onOpenFull}>Review</button></div>}
    <div className="jarvis-footnote">{speaking && <button type="button" className="button-secondary" onClick={() => { window.speechSynthesis?.cancel(); setSpeaking(false) }}><Square size={12}/> Stop reading</button>}<button type="button" className="text-button" onClick={onOpenFull}>Open full AI Command</button><span>Text is sent only when you press Send. Read-aloud uses the local Windows voice.</span></div>
  </BottomSheet>
}

export default App
