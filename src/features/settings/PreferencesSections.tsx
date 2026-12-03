import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { Bell, DatabaseBackup, Palette, Power } from 'lucide-react'
import { LeviOsConnection } from '../ecosystem/LeviOsConnection'
import { confirmAction } from '../shell/confirm'
import { errorMessage } from '../../lib/database'
import { ACCENTS, BELL_CATEGORIES, loadPreferences, savePreferences, type Preferences } from './preferences'

interface BackupSummary { path: string; bytes: number; schemaVersion: number | null; projects: number; tasks: number; accounts: number }

const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`
const describe = (s: BackupSummary) => `${s.projects} projects, ${s.tasks} tasks, ${s.accounts} accounts (${kb(s.bytes)})`

/** Appearance, startup, data backup/restore and notification preferences. */
export function PreferencesSections({ sections }: { sections: string[] }) {
  const [prefs, setPrefs] = useState<Preferences>(() => loadPreferences(sections))
  const [launchAtLogin, setLaunchAtLogin] = useState<boolean | null>(null)
  const [pendingRestore, setPendingRestore] = useState(false)
  const [backupsFolder, setBackupsFolder] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void invoke<boolean>('get_launch_at_login').then(setLaunchAtLogin).catch(() => setLaunchAtLogin(false))
    void invoke<boolean>('database_restore_pending').then(setPendingRestore).catch(() => undefined)
    void invoke<string>('backups_folder').then(setBackupsFolder).catch(() => undefined)
  }, [])

  const update = (next: Preferences) => { setPrefs(next); savePreferences(next) }
  const report = (tone: 'ok' | 'error', text: string) => setMessage({ tone, text })

  async function toggleLaunch(enabled: boolean) {
    try { setLaunchAtLogin(await invoke<boolean>('set_launch_at_login', { enabled })); report('ok', enabled ? 'Command Center will open when you sign in to Windows.' : 'Command Center will no longer open at sign-in.') }
    catch (error) { report('error', errorMessage(error)) }
  }

  async function exportData() {
    const stamp = new Date().toISOString().slice(0, 10)
    const path = await save({ title: 'Export Command Center data', defaultPath: `levi-command-center-${stamp}.db`, filters: [{ name: 'LEVI backup', extensions: ['db'] }] })
    if (!path) return
    setBusy(true)
    try { report('ok', `Exported and verified: ${describe(await invoke<BackupSummary>('export_database', { path }))}.`) }
    catch (error) { report('error', errorMessage(error)) }
    finally { setBusy(false) }
  }

  async function restoreData() {
    const path = await open({ title: 'Restore Command Center data', multiple: false, directory: false, filters: [{ name: 'LEVI backup', extensions: ['db'] }] })
    if (!path || Array.isArray(path)) return
    setBusy(true)
    try {
      const summary = await invoke<BackupSummary>('inspect_backup', { path })
      const ok = await confirmAction({
        title: 'Restore this backup?',
        message: `It contains ${describe(summary)}. Everything you changed since it was made is replaced. Your current data is kept as a pre-restore copy in the backups folder. The restore happens when Command Center restarts.`,
        confirmLabel: 'Restore on restart',
      })
      if (!ok) return
      await invoke('stage_database_restore', { path })
      setPendingRestore(true)
      report('ok', 'The backup is checked and staged. Restart Command Center to finish the restore.')
    } catch (error) { report('error', errorMessage(error)) }
    finally { setBusy(false) }
  }

  async function cancelRestore() {
    try { await invoke('cancel_database_restore'); setPendingRestore(false); report('ok', 'The staged restore was cancelled. Nothing changed.') }
    catch (error) { report('error', errorMessage(error)) }
  }

  return <>
    <LeviOsConnection/>
    <section className="panel settings-card">
      <div className="settings-card-title"><span className="settings-icon"><Palette size={17}/></span><div><h2>Appearance</h2><p>Carbon surfaces with your accent. Saved on this computer.</p></div></div>
      <div className="settings-accent-row" role="radiogroup" aria-label="Accent colour">
        {ACCENTS.map(accent => <button key={accent.id} type="button" role="radio" aria-checked={prefs.accent === accent.id}
          className={`settings-accent ${prefs.accent === accent.id ? 'is-selected' : ''}`} onClick={() => update({ ...prefs, accent: accent.id })}>
          <i style={{ background: accent.base }}/>{accent.label}
        </button>)}
      </div>
      <label className="settings-toggle"><input type="checkbox" checked={prefs.reduceMotion} onChange={event => update({ ...prefs, reduceMotion: event.target.checked })}/> Reduce motion (no page transitions or animations)</label>
    </section>

    <section className="panel settings-card">
      <div className="settings-card-title"><span className="settings-icon"><Power size={17}/></span><div><h2>Startup</h2><p>How Command Center opens.</p></div></div>
      <label className="settings-toggle"><input type="checkbox" disabled={launchAtLogin === null} checked={launchAtLogin === true} onChange={event => void toggleLaunch(event.target.checked)}/> Open when I sign in to Windows</label>
      <label className="settings-control">Open on
        <select value={prefs.startSection} onChange={event => update({ ...prefs, startSection: event.target.value })}>
          {sections.map(section => <option key={section} value={section}>{section}</option>)}
        </select>
      </label>
    </section>

    <section className="panel settings-card">
      <div className="settings-card-title"><span className="settings-icon"><DatabaseBackup size={17}/></span><div><h2>Data</h2><p>Projects, tasks, accounts, reminders and history.</p></div></div>
      <div className="settings-button-row">
        <button type="button" className="button-secondary" disabled={busy} onClick={() => void exportData()}>Export a backup…</button>
        <button type="button" className="button-secondary" disabled={busy || pendingRestore} onClick={() => void restoreData()}>Restore from a backup…</button>
      </div>
      {pendingRestore && <div className="settings-pending" role="status">
        A restore is staged. <button type="button" className="button-primary" onClick={() => void invoke('restart_app')}>Restart now</button>
        <button type="button" className="button-secondary" onClick={() => void cancelRestore()}>Cancel restore</button>
      </div>}
      <small>Automatic: a verified daily backup (14 kept) and one before every database upgrade{backupsFolder ? `, in ${backupsFolder}` : ''}.</small>
    </section>

    <section className="panel settings-card">
      <div className="settings-card-title"><span className="settings-icon"><Bell size={17}/></span><div><h2>Notifications</h2><p>What the bell counts and lists.</p></div></div>
      {BELL_CATEGORIES.map(category => <label key={category.id} className="settings-toggle">
        <input type="checkbox" checked={prefs.bell[category.id]} onChange={event => update({ ...prefs, bell: { ...prefs.bell, [category.id]: event.target.checked } })}/> {category.label}
      </label>)}
    </section>

    {message && <p className={`settings-message ${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}
  </>
}
