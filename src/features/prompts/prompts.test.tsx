import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PromptsPage } from './PromptsPage'
import { localInput, timeLeft, type PromptBoard } from './prompts'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

const soon = Math.floor(Date.now() / 1000) + 7200
const alone: PromptBoard = { prompts: [{ id: 'aaaaaaaa-1', text: 'First question', spaceId: null, state: 'waiting', createdAtUnix: 1, changedAtUnix: 1 }], problem: null, limits: [], usage: [],
  browser: { registered: false, launchable: false, version: null, updatedAtUnix: null, spaces: [], problem: 'LEVI Browser hasn’t registered on this PC yet.' } }
const together: PromptBoard = { ...alone, limits: [{ spaceId: 'alpha', spaceName: 'Alpha', message: 'Limit reached', seenAtUnix: 1, resetAtUnix: soon }],
  usage: [{ spaceId: 'alpha', spaceName: 'Alpha', seenAtUnix: 1, meters: [{ name: 'Current session', used: 43, resetAtUnix: null }] }],
  browser: { registered: true, launchable: true, version: '0.3.0', updatedAtUnix: 1, problem: null, spaces: [{ id: 'alpha', name: 'Alpha', avatar: 'A', accent: '#ff0000' }, { id: 'beta', name: 'Beta', avatar: 'B', accent: '#00ff00' }] } }
let board = alone
beforeEach(() => {
  localStorage.clear()
  invoke.mockReset()
  invoke.mockImplementation(async (command: string, args?: { spaceId?: string | null }) => command === 'ai_website_counts' ? [{provider:'ChatGPT',spaceId:'beta',day:'2026-12-31',input:11,output:16,turns:1}] : command === 'open_prompt' ? args?.spaceId ? 'levi-browser' : 'default-browser' : board)
})

describe('prompts', () => {
  it('separates automatic site counts by provider and Space', async () => {
    board=together
    render(<PromptsPage/>)
    const user=userEvent.setup()
    await user.selectOptions(await screen.findByLabelText('Destination'),'ChatGPT')
    await user.click(screen.getByText('Show last 30 days'))
    await screen.findByText('Beta · ≈ 27 tokens')
    await user.selectOptions(screen.getByLabelText('Destination'),'Claude')
    expect(screen.queryByText('Beta · ≈ 27 tokens')).toBeNull()
  })
  it('works without LEVI Browser: copies the prompt and opens Claude', async () => {
    board = alone
    const user = userEvent.setup(), write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(<PromptsPage/>)
    await user.click(await screen.findByRole('button', { name: 'Open: First question' }))
    await screen.findByText(/The prompt is copied/)
    expect(write).toHaveBeenCalledWith('First question')
    expect(invoke).toHaveBeenCalledWith('open_prompt', { id: 'aaaaaaaa-1', spaceId: null })
    expect(screen.queryByRole('combobox',{name:'Space'})).toBeNull()
  })
  it('with LEVI Browser, sends a prompt for any Space to one without a limit', async () => {
    board = together
    render(<PromptsPage/>)
    await screen.findByText(/Limit reached\. Ready again at .* in 2h 00m|in 1h 59m/)
    screen.getByText(/Current session: 43% used/)
    await userEvent.click(screen.getByRole('button', { name: 'Open next prompt' }))
    await screen.findByText(/fills in the prompt in Beta/)
    expect(invoke).toHaveBeenCalledWith('open_prompt', { id: 'aaaaaaaa-1', spaceId: 'beta' })
  })
  it('opens Gemini in the selected browser without sending a prompt automatically', async () => {
    board = together
    const user = userEvent.setup(), copy = vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue()
    render(<PromptsPage/>)
    await user.selectOptions(await screen.findByRole('combobox',{name:'Destination'}),'Gemini')
    await user.click(screen.getByRole('button',{name:'Open next prompt'}))
    await screen.findByText(/paste in Gemini/)
    expect(copy).toHaveBeenCalledWith('First question')
    expect(invoke).toHaveBeenCalledWith('open_in_levi_browser',{spaceId:'alpha',url:'https://gemini.google.com/app',accountId:null})
    expect(invoke).not.toHaveBeenCalledWith('open_prompt',expect.anything())
  })
  it('keeps provider readings separate and skips a full Space for an unassigned prompt', async () => {
    board = together
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue()
    render(<PromptsPage/>)
    const pick = await screen.findByLabelText('Destination')
    await user.selectOptions(pick, 'ChatGPT')
    expect(screen.queryByText('Claude limits')).toBeNull()
    await user.type(screen.getByLabelText('Tokens used'),'500')
    await user.type(screen.getByLabelText('Limit (optional)'),'500')
    await user.click(screen.getByRole('button',{name:'Save reading'}))
    screen.getByText('500 of 500 tokens')
    await user.click(screen.getByRole('button',{name:'Open next prompt'}))
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith('open_in_levi_browser',{spaceId:'beta',url:'https://chatgpt.com/',accountId:null}))
    await user.selectOptions(pick, 'Grok')
    expect(screen.queryByText('500 of 500 tokens')).toBeNull()
    await user.selectOptions(pick, 'ChatGPT')
    await user.click(screen.getByRole('button',{name:'Clear reading'}))
    expect(screen.queryByText('500 of 500 tokens')).toBeNull()
  })
  it('adds and edits for a chosen Space', async () => {
    board = together
    render(<PromptsPage/>)
    const text = await screen.findByPlaceholderText('Write a prompt for later')
    fireEvent.change(text, { target: { value: 'Later' } })
    await userEvent.selectOptions(screen.getByRole('combobox',{name:'Space'}), 'beta')
    await userEvent.click(screen.getByRole('button', { name: 'Add to list' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('change_prompts', { input: { action: 'add', text: 'Later', spaceId: 'beta' } }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit: First question' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('change_prompts', { input: { action: 'edit', id: 'aaaaaaaa-1', text: 'First question', spaceId: null } }))
  })
  it('routes an Any Space prompt away from an observed zero and leaves pinned Spaces unchanged',async()=>{
    board=together
    const credit={provider:'ChatGPT',spaceId:'alpha',kind:'remaining',value:0,total:10,seenAt:Date.now()}
    const spaceCalls:string[]=[]
    invoke.mockImplementation(async (command:string,args?:{spaceId?:string})=>{
      if(command==='ai_website_credits')return [credit]
      if(command==='ai_website_counts')return []
      if(command==='open_in_levi_browser')spaceCalls.push(args?.spaceId??'')
      return board
    })
    render(<PromptsPage/>)
    const user=userEvent.setup()
    await user.selectOptions(await screen.findByLabelText('Destination'),'ChatGPT')
    await screen.findByText('0 of 10 remaining')
    const toggle=screen.getByRole('checkbox',{name:/Skip empty Spaces/})
    await user.click(toggle)
    await user.click(screen.getByRole('button',{name:'Open next prompt'}))
    await waitFor(()=>expect(spaceCalls).toEqual(['beta']))
    board={...together,prompts:[{...together.prompts[0],spaceId:'alpha'}]}
    await user.click(screen.getByRole('button',{name:'Open next prompt'}))
    await waitFor(()=>expect(spaceCalls).toEqual(['beta','beta']))
    await user.click(screen.getByRole('button',{name:'Open next prompt'}))
    await waitFor(()=>expect(spaceCalls).toEqual(['beta','beta','alpha']))
  })
  it('says how long is left', () => {
    expect([timeLeft(60, 0), timeLeft(7200 + 840, 0), timeLeft(90_000, 0)]).toEqual(['1m', '2h 14m', '1d 1h'])
    expect(new Date(localInput(soon)).getTime()).toBe(Math.floor(soon / 60) * 60_000)
  })
})
