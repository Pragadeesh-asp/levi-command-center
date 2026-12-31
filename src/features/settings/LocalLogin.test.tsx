import { fireEvent, render, screen } from '@testing-library/react'
import { pbkdf2Sync, webcrypto } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { LocalLogin } from './LocalLogin'

it('keeps an existing installation accessible until a local profile is created', () => {
  render(<LocalLogin><div>Workspace</div></LocalLogin>)
  screen.getByText('Workspace')
})

it('does not mount the workspace before a valid desktop sign-in', async () => {
  vi.stubGlobal('crypto', webcrypto)
  try {
    const name = 'Test owner', salt = 'test-only', password = 'local test profile'
    const verifier = pbkdf2Sync(password, salt, 600000, 32, 'sha256').toString('base64')
    localStorage.setItem('levi.local.owner.1', JSON.stringify({name, salt, verifier}))
    render(<LocalLogin><div>Workspace</div></LocalLogin>)
    const submit = (value: string) => {
      fireEvent.change(screen.getByLabelText('Profile name'), {target:{value:name}})
      fireEvent.change(screen.getByLabelText('Password'), {target:{value}})
      fireEvent.click(screen.getByRole('button', {name:'Sign in'}))
    }
    submit('incorrect test profile')
    await screen.findByText('Incorrect name or password.', {}, {timeout:12000})
    expect(screen.queryByText('Workspace')).toBeNull()
    submit(password)
    await screen.findByText('Workspace', {}, {timeout:12000})
  } finally { vi.unstubAllGlobals() }
})
