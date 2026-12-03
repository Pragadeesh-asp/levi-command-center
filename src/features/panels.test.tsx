import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testDatabase } from '../test/database'
import { SeatMeter } from './accounts/SeatMeter'
import { TodayPanel } from './ecosystem/TodayPanel'
import { todaySummary, type LeviOsToday } from './ecosystem/today'
import { PreferencesSections } from './settings/PreferencesSections'
import { ConfirmHost } from './shell/ConfirmHost'

const invoke = vi.hoisted(() => vi.fn())
const dialog = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/plugin-dialog', () => dialog)

const today: LeviOsToday = {
  date: '2026-12-03', level: 4, total_xp: 2570,
  missions: [{ title: 'Write tests', status: 'completed', priority: 'high' }, { title: 'Ship it', status: 'planned', priority: 'normal' }],
  habits: [{ name: 'Stretch', done: false }], side_quests: [{ title: 'Play a scale', xp: 30 }],
}
beforeEach(() => { invoke.mockReset(); invoke.mockResolvedValue(null); dialog.open.mockReset(); dialog.save.mockReset() })

describe('today across apps', () => {
  it('puts work that is due next to LEVI Leveling missions and habits', async () => {
    invoke.mockResolvedValue(today)
    const { db, exec } = testDatabase()
    exec(`INSERT INTO tasks(id,title,status,priority,deadline) VALUES ('a','Late work','ready',2,date('now','localtime','-1 day')),
      ('b','Today work','ready',2,date('now','localtime')),('c','Next week','ready',2,date('now','localtime','+7 day')),('d','In flight','in_progress',2,NULL)`)
    render(<TodayPanel db={db} onNavigate={vi.fn()}/>)
    for (const text of ['Late work', 'Today work', 'In flight', 'Ship it', 'Stretch', 'Play a scale', 'Level 4 · 2,570 XP']) await screen.findByText(text)
    expect(screen.queryByText('Next week')).toBeNull()
    expect(screen.getAllByText('overdue')).toHaveLength(1)
  })
  it('offers to connect when LEVI Leveling is not connected', async () => {
    const onNavigate = vi.fn()
    render(<TodayPanel db={testDatabase().db} onNavigate={onNavigate}/>)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect LEVI Leveling' }))
    expect(onNavigate).toHaveBeenCalledWith('Settings')
  })
  it('summarises what is left', () => {
    expect(todaySummary(today)).toBe('1 of 2 missions done · 0 of 1 habits done · 1 side quest open')
    expect(todaySummary({ ...today, missions: [], habits: [], side_quests: [] })).toBe('no missions planned')
  })
})

describe('seat meter', () => {
  it('reads the reset time as UTC and shows how long is left', async () => {
    const { db, exec } = testDatabase()
    exec(`PRAGMA foreign_keys=OFF; INSERT INTO accounts(id,name,status,browser_profile_id) VALUES ('a','Claude A','waiting','p'),('b','Claude B','idle','p2');
      INSERT INTO usage_limit_events(id,account_id,exact_message,detected_at,reset_at,reset_status) VALUES ('e','a','limit',datetime('now','-1 hour'),datetime('now','+2 hours'),'confirmed');`)
    render(<SeatMeter db={db}/>)
    await screen.findByText('1 of 2 free')
    expect(screen.getByText(/Limited · resets in (2h 00m|1h 59m)/)).toBeTruthy()
  })
})

describe('settings: data', () => {
  const summary = { path: 'C:/b.db', bytes: 4096, schemaVersion: 10, projects: 2, tasks: 7, accounts: 3 }
  it('stages a restore only after the confirmation', async () => {
    dialog.open.mockResolvedValue('C:/b.db')
    invoke.mockImplementation(async (command: string) => command === 'inspect_backup' ? summary : command === 'backups_folder' ? 'C:/backups' : command === 'levi_os_today' ? null : false)
    render(<><ConfirmHost/><PreferencesSections sections={['Overview']}/></>)
    await userEvent.click(screen.getByRole('button', { name: /Restore from a backup/ }))
    await screen.findByText(/2 projects, 7 tasks, 3 accounts/)
    expect(invoke).not.toHaveBeenCalledWith('stage_database_restore', expect.anything())
    await userEvent.click(screen.getByRole('button', { name: 'Restore on restart' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('stage_database_restore', { path: 'C:/b.db' }))
    await screen.findByRole('button', { name: 'Restart now' })
  })
  it('reports a failed export', async () => {
    dialog.save.mockResolvedValue('C:/out.db')
    invoke.mockImplementation(async (command: string) => { if (command === 'export_database') throw 'Disk is full'; return command === 'backups_folder' ? '' : command === 'levi_os_today' ? null : false })
    render(<PreferencesSections sections={['Overview']}/>)
    await userEvent.click(screen.getByRole('button', { name: /Export a backup/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Disk is full')
  })
})
