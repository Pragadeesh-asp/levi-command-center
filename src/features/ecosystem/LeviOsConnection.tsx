import { useEffect, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Sunrise } from 'lucide-react'
import { errorMessage } from '../../lib/database'
import { getLeviOsToday, LEVI_OS_CHANGED, todaySummary, type LeviOsToday } from './today'

/** Settings card: paste the connect code from LEVI Leveling, or disconnect. */
export function LeviOsConnection() {
  const [today, setToday] = useState<LeviOsToday | null>(null)
  const [connected, setConnected] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void getLeviOsToday().then(value => { setToday(value); setConnected(value !== null) })
      .catch(cause => { setConnected(true); setError(errorMessage(cause)) })
  }, [])

  async function connect(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      setToday(await invoke<LeviOsToday>('connect_levi_os', { code })); setConnected(true); setCode('')
      window.dispatchEvent(new Event(LEVI_OS_CHANGED))
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }
  async function disconnect() {
    setBusy(true); setError('')
    try { await invoke('disconnect_levi_os'); setToday(null); setConnected(false); window.dispatchEvent(new Event(LEVI_OS_CHANGED)) }
    catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  return <section className="panel settings-card">
    <div className="settings-card-title"><span className="settings-icon"><Sunrise size={17}/></span><div><h2>LEVI Leveling today</h2><p>Missions, habits and side quests on Overview. Read-only.</p></div></div>
    {connected
      ? <><p>{today ? `Connected. Today: ${todaySummary(today)}.` : 'Connected, but today could not be read.'}</p>
        <button type="button" className="button-secondary settings-action" disabled={busy} onClick={() => void disconnect()}>Disconnect</button></>
      : <form onSubmit={event => void connect(event)}>
        <label className="settings-control">Connect code
          <input type="password" autoComplete="off" value={code} onChange={event => setCode(event.target.value)} placeholder="levi1.…" disabled={busy}/>
        </label>
        <button type="submit" className="button-secondary settings-action" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Connect'}</button>
        <small>Create it in LEVI Leveling: Settings, Connected apps. It is kept in Windows Credential Manager.</small>
      </form>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </section>
}
