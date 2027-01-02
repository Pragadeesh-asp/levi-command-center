import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Network } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { getDatabase, errorMessage } from '../../lib/database'
import { getEcosystem, openLeviOs, openLeviBrowser, openVault, saveLeviOs, type EcosystemStatus } from './ecosystem'
import './ecosystem.css'
import { importInbox } from './useBrowserInbox'
import { InboxSwitch } from './InboxSwitch'

/** Settings card that connects Command Center with LEVI Browser and LEVI Leveling. */
export function EcosystemSettings() {
  const [status, setStatus] = useState<EcosystemStatus | null>(null)
  const [url, setUrl] = useState('')
  const [space, setSpace] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const apply = useCallback((next: EcosystemStatus) => { setStatus(next); setUrl(next.leviOsUrl ?? ''); setSpace(next.leviOsSpace ?? '') }, [])
  useEffect(() => { void getEcosystem().then(apply).catch(cause => setError(errorMessage(cause))) }, [apply])

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('')
    try { apply(await saveLeviOs(url, space)); setMessage('Saved.') } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  async function openNow() {
    if (!status) return
    setBusy(true); setError(''); setMessage('')
    try { const result = await openLeviOs(status); setMessage(`Asked LEVI Browser to open ${result.host} in ${result.spaceName}.`) } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  const [vaultLink,setVaultLink] = useState('')
  async function sendLink(event: FormEvent) {
    event.preventDefault()
    setError(''); setBusy(true)
    try {
      await invoke('send_to_vault', {url:vaultLink})
      setVaultLink('')
      setMessage('Queued for review in Vault → Capture → Browser inbox.')
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  const [usage, setUsage] = useState<{provider:string,model:string,tokens:number|null,reported:number,calls:number}[]>([])
  async function refreshUsage() {
    try {
      const db = await getDatabase()
      setUsage(await db.select(`SELECT coalesce(m.provider,'Unknown') provider, coalesce(m.model,'Unknown') model,
        sum(r.total_tokens) tokens,count(r.total_tokens) reported,count(*) calls
        FROM ai_requests r JOIN ai_messages m ON m.id=r.assistant_message_id
        WHERE r.status='completed' GROUP BY m.provider,m.model ORDER BY tokens DESC`))
      setMessage('AI Command usage refreshed. Unreported usage is excluded.')
    } catch (cause) { setError(errorMessage(cause)) }
  }
  async function importTasks() {
    setBusy(true)
    try { const n = await importInbox(); setMessage(n ? 'Added ' + n + ' browser links to the backlog.' : 'No new links waiting.') }
    catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  const browser = status?.browser
  const dirty = Boolean(status) && (url !== (status?.leviOsUrl ?? '') || space !== (status?.leviOsSpace ?? ''))

  return <section className="panel settings-card ecosystem-card">
    <div className="settings-card-title"><span className="settings-icon"><Network size={17}/></span><div><h2>LEVI ecosystem</h2><p>Connect Command Center with LEVI Browser, Vault and Leveling.</p></div></div>
    <div className="ecosystem-browser" aria-live="polite">
      <strong>LEVI Browser</strong>
      {!browser ? <span>Checking…</span> : browser.launchable
        ? <span>{browser.version || 'Installed'} · {browser.spaces.length} Space{browser.spaces.length === 1 ? '' : 's'}</span>
        : <span className="ecosystem-problem">{browser.problem}</span>}
    </div>
    <div className="ecosystem-actions">
      <button type="button" className="button-secondary" disabled={!browser?.launchable} onClick={()=>void openLeviBrowser().catch(e=>setError(errorMessage(e)))}>Open LEVI Browser</button>
      <button type="button" className="button-secondary" disabled={!status?.vaultInstalled} onClick={()=>void openVault().catch(e=>setError(errorMessage(e)))}>Open LEVI Vault</button>
    </div>
    <form className="ecosystem-form" onSubmit={sendLink}>
      <label className="settings-control">Send a link to LEVI Vault
        <input type="url" placeholder="https://example.org/" required maxLength={2048} value={vaultLink} onChange={e=>setVaultLink(e.target.value)}/>
      </label>
      <button className="button-secondary" disabled={busy || !vaultLink.trim()}>Add to Vault inbox</button>
      <small>The full URL, including query parameters, is stored locally until reviewed.</small>
    </form>
    <form className="ecosystem-form" onSubmit={event => void save(event)}>
      <label className="settings-control" htmlFor="levi-os-url">LEVI Leveling address
        <input id="levi-os-url" type="url" inputMode="url" placeholder="https://your-levi-os.example.app" value={url} onChange={event => setUrl(event.target.value)} disabled={busy}/>
      </label>
      <label className="settings-control" htmlFor="levi-os-space">Space that opens LEVI Leveling
        <select id="levi-os-space" value={space} onChange={event => setSpace(event.target.value)} disabled={busy || !browser?.spaces.length}>
          <option value="">{browser?.spaces.length ? 'Choose a Space' : 'No Spaces found'}</option>
          {browser?.spaces.map(item => <option key={item.id} value={item.id}>{item.avatar} · {item.name}</option>)}
        </select>
      </label>
      <div className="ecosystem-actions">
        <button type="submit" className="button-secondary" disabled={busy || !dirty}>Save</button>
        <button type="button" className="button-secondary" disabled={busy || dirty || !status?.leviOsUrl || !status?.leviOsSpace || !browser?.launchable} onClick={() => void openNow()}>Open LEVI Leveling</button>
      </div>
    </form>
    <small>Use https, or http://localhost while developing. LEVI Leveling keeps its own sign-in inside that Space.</small>
    <div className="ecosystem-actions">
      <button className="button-secondary" disabled={busy} onClick={importTasks}>Import browser tasks</button>
      <button className="button-secondary" onClick={refreshUsage}>AI usage by provider</button>
    </div>
    <InboxSwitch/>
    {usage.map(row => <small key={row.provider + ':' + row.model}>{row.provider} · {row.model} · {row.tokens?.toLocaleString() ?? 'Unknown'} tokens · {row.reported}/{row.calls} calls reported</small>)}
    {message && <small role="status">{message}</small>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </section>
}
