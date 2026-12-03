import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testDatabase } from '../../test/database'
import { savePreferences, DEFAULT_PREFERENCES } from '../settings/preferences'
import { CommandPalette } from './CommandPalette'
import { confirmAction } from './confirm'
import { ConfirmHost } from './ConfirmHost'
import { NotificationBell } from './NotificationBell'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
beforeEach(() => { invoke.mockReset(); invoke.mockResolvedValue([]) })

const TASKS = `INSERT INTO tasks(id,title,status,priority,deadline) VALUES
  ('late','Pay the invoice','ready',2,date('now','localtime','-1 day')),
  ('today','Due today','ready',2,date('now','localtime')),
  ('done','Old win','completed',2,date('now','localtime','-3 day'));`

describe('confirmation sheet', () => {
  it('resolves true on confirm and false on Escape', async () => {
    render(<ConfirmHost/>)
    const first = confirmAction({ title: 'Archive it?', message: 'History is kept.', confirmLabel: 'Archive' })
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }))
    expect(await first).toBe(true)
    const second = confirmAction({ title: 'Again?', message: 'x', confirmLabel: 'Archive' })
    await screen.findByText('Again?')
    await userEvent.keyboard('{Escape}')
    expect(await second).toBe(false)
  })
})

describe('command palette', () => {
  const sections = [{ label: 'Tasks', group: 'WORK' }, { label: 'Settings', group: 'INSIGHT' }]
  const open = (onNavigate = vi.fn(), onClose = vi.fn()) => {
    const { db, exec } = testDatabase(); exec(TASKS)
    render(<><ConfirmHost/><CommandPalette db={db} sections={sections} onClose={onClose} onNavigate={onNavigate} onOpenJarvis={vi.fn()} onToast={vi.fn()}/></>)
    return { onNavigate, onClose, input: screen.getByRole('textbox', { name: 'Search' }) }
  }
  it('jumps to a section with the keyboard', async () => {
    const { input, onNavigate, onClose } = open()
    await userEvent.type(input, 'sett{Enter}')
    expect(onNavigate).toHaveBeenCalledWith('Settings')
    expect(onClose).toHaveBeenCalled()
  })
  it('finds a task in the database and archives it only after confirming', async () => {
    const { input } = open()
    await userEvent.type(input, 'invoice')
    await screen.findByText('Pay the invoice')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(invoke).not.toHaveBeenCalledWith('archive_task', expect.anything())
    await userEvent.click(await screen.findByRole('button', { name: 'Archive task' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('archive_task', { taskId: 'late' }))
  })
  it('says so when nothing matches', async () => {
    const { input } = open()
    await userEvent.type(input, 'zzz')
    expect(screen.getByText(/Nothing matches/)).toBeTruthy()
  })
})

describe('notification bell', () => {
  it('counts overdue work but not work due today, and opens the right section', async () => {
    const { db, exec } = testDatabase(); exec(TASKS)
    const onNavigate = vi.fn()
    render(<NotificationBell db={db} onNavigate={onNavigate}/>)
    await userEvent.click(await screen.findByRole('button', { name: '1 things need you' }))
    const panel = screen.getByRole('dialog', { name: 'Notifications' })
    expect(within(panel).queryByText('Due today')).toBeNull()
    await userEvent.click(within(panel).getByText('Pay the invoice'))
    expect(onNavigate).toHaveBeenCalledWith('Tasks')
  })
  it('shows a limit notice from LEVI Browser and hides categories turned off in Settings', async () => {
    invoke.mockImplementation(async (command: string) => command === 'usage_limit_signals' ? [{ spaceId: 'a', spaceName: 'Work Space', message: 'Usage limit reached', seenAtUnix: 1 }] : [])
    const { db } = testDatabase()
    render(<NotificationBell db={db} onNavigate={vi.fn()}/>)
    await userEvent.click(await screen.findByRole('button', { name: '1 things need you' }))
    expect(screen.getByText('Work Space')).toBeTruthy()
    savePreferences({ ...DEFAULT_PREFERENCES, bell: { ...DEFAULT_PREFERENCES.bell, signal: false } })
    await screen.findByRole('button', { name: 'Nothing needs you' })
  })
})
