import { CreditMeter } from './CreditMeter'
import { exhausted, readCredits, routeKey } from './credits'
import { invoke } from '@tauri-apps/api/core'
import { atLimit } from './websiteReadings'
import { AutomaticUsage } from './AutomaticUsage'
import { WebsiteUsage } from './WebsiteUsage'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Check, ExternalLink, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { errorMessage } from '../../lib/database'
import { openInSpace, openLeviBrowser } from '../ecosystem/ecosystem'
import { changePrompts, clock, getPrompts, openPrompt, timeLeft, type Prompt, type PromptBoard } from './prompts'

const destinations: Record<string,string> = {
  Claude:'https://claude.ai/new', ChatGPT:'https://chatgpt.com/', Gemini:'https://gemini.google.com/app',
  Copilot:'https://copilot.microsoft.com/', Perplexity:'https://www.perplexity.ai/', Grok:'https://grok.com/',
  DeepSeek:'https://chat.deepseek.com/', Mistral:'https://chat.mistral.ai/'
}
const USAGE_PAGE = 'https://claude.ai/settings/usage'

/**
 * Prompts for later. Opening one fills it in, in LEVI Browser, or copies it and opens Claude in
 * the default browser. The person always presses Send.
 */
export function PromptsPage() {
  const [provider,setProvider] = useState('Claude')
  const [board, setBoard] = useState<PromptBoard | null>(null)
  const [text, setText] = useState('')
  const [space, setSpace] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(() => getPrompts().then(setBoard).catch(e => setError(errorMessage(e))), [])
  useEffect(() => {
    void load()
    // LEVI Browser may change the list too.
    const timer = window.setInterval(() => void load(), 3000)
    return () => window.clearInterval(timer)
  }, [load])

  async function run(work: () => Promise<PromptBoard | void>) {
    setError(''); setNotice('')
    try { const next = await work(); if (next) setBoard(next); return true } catch (e) { setError(errorMessage(e)); return false }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim()) { input.current?.focus(); return }
    const saved = await run(() => changePrompts(editing ? { action: 'edit', id: editing, text, spaceId: space || null } : { action: 'add', text, spaceId: space || null }))
    if (saved) { setText(''); setEditing(null); input.current?.focus() }
  }
  function edit(prompt: Prompt) { setEditing(prompt.id); setText(prompt.text); setSpace(prompt.spaceId ?? ''); input.current?.focus() }

  if (!board) return <div className="feature-page prompts-page">{error ? <div className="inline-error" role="alert">{error}</div> : <div className="database-loading">Opening prompts…</div>}</div>

  const { browser, limits, usage } = board
  const spaces = browser.launchable ? browser.spaces : []
  const open = board.prompts.filter(prompt => prompt.state !== 'sent'), sent = board.prompts.filter(prompt => prompt.state === 'sent')
  const spaceName = (id: string | null) => id ? browser.spaces.find(item => item.id === id)?.name ?? 'Another Space' : 'Any Space'
  const openOne = (prompt: Prompt) => run(async () => {
    // Re-read when opening. A cached panel must never move a pinned prompt.
    const skipEmpty = !prompt.spaceId && spaces.length && localStorage.getItem(routeKey)==='1'
    const credits = skipEmpty ? await readCredits() : []
    const available=spaces.filter(s=>!exhausted(credits,provider,s.id))
    if(!available.length && spaces.length) throw Error('All Spaces report zero credits. Refresh the credit menu or choose a specific Space.')
    if(prompt.spaceId && !available.some(s=>s.id===prompt.spaceId))throw Error('Choose an available Space first.')
    if(provider!=='Claude'){
      const location = prompt.spaceId ? available.find(s=>s.id===prompt.spaceId) : available.find(s=>!atLimit(provider,s.id))
      if((!location && spaces.length) || atLimit(provider,location?.id ?? '')) {
        throw Error('Your saved ' + provider + ' limit is reached. Check the reading or choose another Space.')
      }
      await navigator.clipboard.writeText(prompt.text)
      if(location) await openInSpace(location.id,destinations[provider])
      else await invoke('open_provider',{provider})
      setNotice('Copied to clipboard. Review and paste in ' + provider + ', then press Send.')
      return changePrompts({action:'state',id:prompt.id,state:'opened'})
    }
    const where = prompt.spaceId ?? available.find(s=>!limits.some(limit=>limit.spaceId===s.id))?.id ?? null
    if(!where && spaces.length) throw Error('All available Claude Spaces are at their limit. Check the reset times.')
    if (!where) await navigator.clipboard.writeText(prompt.text)
    const opened = await openPrompt(prompt.id, where)
    setNotice(opened === 'levi-browser' ? `LEVI Browser fills in the prompt in ${spaceName(where)}. Read it there and press Send.` : 'The prompt is copied and Claude is opening. Press Ctrl+V there, then Send.')
    return getPrompts()
  })
  const next = open.find(prompt => prompt.state === 'waiting')
  const spaceRows = browser.spaces.filter(item => limits.some(limit => limit.spaceId === item.id) || usage.some(row => row.spaceId === item.id))

  function row(prompt: Prompt, at: number, all: number) {
    const short = prompt.text.replace(/\s+/g, ' ').slice(0, 40)
    const colour = browser.spaces.find(item => item.id === prompt.spaceId)?.accent
    return <li className="prompt-card panel" key={prompt.id}>
      <p>{prompt.text}</p>
      <div className="prompt-foot">
        <span className="prompt-space"><i style={{ background: colour }} aria-hidden="true"/>{spaceName(prompt.spaceId)}{prompt.state === 'opened' && ' · opened, not sent yet'}</span>
        <div>
          {prompt.state === 'sent'
            ? <button type="button" className="button-secondary" onClick={() => void run(() => changePrompts({ action: 'state', id: prompt.id, state: 'waiting' }))} aria-label={`Use again: ${short}`}><RotateCcw size={14}/> Use again</button>
            : <>
              <button type="button" className="button-secondary" disabled={at === 0} onClick={() => void run(() => changePrompts({ action: 'move', id: prompt.id, up: true }))} aria-label={`Move up: ${short}`}><ArrowUp size={14}/></button>
              <button type="button" className="button-secondary" disabled={at === all - 1} onClick={() => void run(() => changePrompts({ action: 'move', id: prompt.id, up: false }))} aria-label={`Move down: ${short}`}><ArrowDown size={14}/></button>
              <button type="button" className="button-secondary" onClick={() => edit(prompt)} aria-label={`Edit: ${short}`}><Pencil size={14}/> Edit</button>
            </>}
          <button type="button" className="button-secondary" onClick={() => void run(() => changePrompts({ action: 'remove', id: prompt.id }))} aria-label={`Delete: ${short}`}><Trash2 size={14}/> Delete</button>
          {prompt.state === 'opened' && <button type="button" className="button-secondary" onClick={() => void run(() => changePrompts({ action: 'state', id: prompt.id, state: 'sent' }))} aria-label={`Mark as sent: ${short}`}><Check size={14}/> Sent</button>}
          {prompt.state !== 'sent' && <button type="button" className="button-primary" onClick={() => void openOne(prompt)} aria-label={`Open: ${short}`}><ExternalLink size={14}/> {prompt.state === 'opened' ? 'Open again' : 'Open'}</button>}
        </div>
      </div>
    </li>
  }

  return <div className="feature-page prompts-page">
    <div className="feature-header"><div><h1>Prompts</h1><p>Choose a destination. You review each prompt and press Send yourself.</p></div>
      <label className="settings-control" htmlFor="prompt-destination">Destination
        <select id="prompt-destination" aria-label="Destination" value={provider} onChange={event=>{setProvider(event.target.value); setNotice(''); setError('')}}>
          {Object.keys(destinations).map(name=><option key={name}>{name}</option>)}
        </select>
        {provider!=='Claude' && <small>Open copies the prompt to your clipboard. Paste it in the selected chat.</small>}
      </label>
      {next && <button type="button" className="button-primary" onClick={() => void openOne(next)}><ExternalLink size={15}/> Open next prompt</button>}</div>
    {(error || board.problem) && <div className="inline-error" role="alert">{error || board.problem}</div>}{notice && <div className="inline-notice" role="status">{notice}</div>}

    <CreditMeter provider={provider} spaces={spaces}/>
    <AutomaticUsage provider={provider} spaces={spaces}/>
    {provider !== 'Claude' ? <WebsiteUsage key={provider} provider={provider} spaces={spaces}/> :
    <section className="panel prompts-limits" aria-label="Claude limits">
      <h2>Claude limits</h2>
      {browser.launchable ? <>
        {spaceRows.length ? spaceRows.map(item => {
          const limit = limits.find(entry => entry.spaceId === item.id), meters = usage.find(entry => entry.spaceId === item.id)?.meters ?? []
          return <div className="prompts-limit" key={item.id}><strong>{item.name}</strong>
            <span className={limit ? 'is-reached' : ''}>{limit ? limit.resetAtUnix ? `Limit reached. Ready again at ${clock(limit.resetAtUnix)}, in ${timeLeft(limit.resetAtUnix)}.` : `Limit reached: “${limit.message}”` : 'No limit reached.'}</span>
            {meters.map(meter => <label key={meter.name}>{meter.name}: {meter.used}% used{meter.resetAtUnix ? `, starts again ${clock(meter.resetAtUnix)}` : ''}<progress max={100} value={meter.used}/></label>)}
          </div>
        }) : <p>No limit seen. LEVI Browser looks at open claude.ai tabs and shows here when Claude is ready again.</p>}
        <div className="prompts-check">{spaces.map(item => <button type="button" className="button-secondary" key={item.id} onClick={() => void run(async () => { await openInSpace(item.id, USAGE_PAGE); setNotice(`LEVI Browser opens Claude’s usage page in ${item.name}.`) })}>Check {item.name}</button>)}</div>
      </> : <><p>Prompts work without LEVI Browser: LEVI copies the prompt and opens Claude in your default browser. LEVI Browser can also fill it in and show when a limit ends.</p>
        {browser.problem && <p>{browser.problem}</p>}</>}
    </section>}

    <form className="panel prompts-form" onSubmit={event => void submit(event)}>
      <label htmlFor="prompt-text">{editing ? 'Edit prompt' : 'New prompt'}</label>
      <textarea id="prompt-text" ref={input} rows={4} maxLength={20000} value={text} onChange={event => setText(event.target.value)} placeholder="Write a prompt for later"
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }}/>
      <div className="prompt-foot">
        {spaces.length > 0 ? <label>Space <select value={space} onChange={event => setSpace(event.target.value)}><option value="">Any Space</option>{browser.spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <span/>}
        <div>{editing && <button type="button" className="button-secondary" onClick={() => { setEditing(null); setText('') }}>Cancel</button>}<button type="submit" className="button-primary"><Plus size={15}/> {editing ? 'Save changes' : 'Add to list'}</button></div>
      </div>
    </form>

    {open.length ? <ol className="prompt-list">{open.map((prompt, at) => row(prompt, at, open.length))}</ol>
      : <div className="empty-feature"><strong>No prompts are waiting</strong><p>Write the next thing you want to ask {provider}. It stays here until you open it.</p></div>}
    {sent.length > 0 && <details className="prompts-sent"><summary>Sent: {sent.length}</summary><ol className="prompt-list">{sent.map(prompt => row(prompt, 0, 1))}</ol>
      <button type="button" className="button-secondary" onClick={() => void run(() => changePrompts({ action: 'clear-sent' }))}>Clear sent prompts</button></details>}
    {browser.launchable && <p className="prompts-shared">LEVI Browser shows this same list under Tools. <button type="button" className="text-button" onClick={() => void run(async () => { await openLeviBrowser() })}>Open LEVI Browser</button></p>}
  </div>
}
