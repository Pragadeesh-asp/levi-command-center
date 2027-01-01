import { useEffect, useState, type FormEvent } from 'react'
import { atLimit, key, read, type Reading } from './websiteReadings'
import { clock, localInput, timeLeft } from './prompts'

// Chat websites don't expose a reliable token API. Keep readings separate from
// API billing, and never retain a chat, response or clipboard text here.
export function WebsiteUsage({provider, spaces}: {
  provider: string
  spaces: { id: string; name: string }[]
}) {
  const rows = spaces.length ? spaces : [{ id: '', name: 'Default browser' }]
  const [chosen, setChosen] = useState(rows[0].id)
  const space = rows.find(row => row.id === chosen)?.id ?? rows[0].id
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  const current = read(provider, space)
  function update(value: Reading | null) {
    try {
      if (value) localStorage.setItem(key(provider, space), JSON.stringify(value))
      else localStorage.removeItem(key(provider, space))
      refresh(n => n + 1)
      setError('')
    } catch { setError('Could not save this reading on this PC.') }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const tokens = Number(data.get('tokens'))
    const limit = data.get('limit') ? Number(data.get('limit')) : null
    const reset = data.get('reset') ? Date.parse(String(data.get('reset'))) / 1000 : null
    if (!Number.isSafeInteger(tokens) || tokens < 0 ||
      (limit !== null && (!Number.isSafeInteger(limit) || limit <= 0)) ||
      (reset !== null && (!Number.isSafeInteger(reset) || reset * 1000 <= Date.now()))) {
      setError('Enter whole token counts and choose a future reset time.')
      return
    }
    update({tokens, limit, reset})
  }
  return <section className="panel prompts-limits" aria-label={provider + ' website usage'}>
    <h2>{provider} website usage</h2>
    <p>Optional account limit for routing. Manual readings stay separate from the estimates above. For API totals, use Settings → Ecosystem → AI usage by provider.</p>
    {rows.map(row => {
      const meter = read(provider, row.id)
      if (!meter) return null
      const expired = meter.reset !== null && meter.reset * 1000 <= now
      return <div className="prompts-limit" key={row.id}>
        <strong>{row.name}</strong>
        <span className={atLimit(provider, row.id, now) ? 'is-reached' : ''}>
          {expired && 'Previous period · '}{meter.tokens.toLocaleString()}
          {meter.limit !== null && ' of ' + meter.limit.toLocaleString()} tokens
          {!expired && meter.reset !== null && ' · resets at ' + clock(meter.reset) + ' in ' + timeLeft(meter.reset, now)}
        </span>
        {!expired && meter.limit !== null && <progress aria-label={row.name + ' token usage'} value={meter.tokens} max={meter.limit}/>}
      </div>
    })}
    <form className="prompts-check" key={space + ':' + revision} onSubmit={save}>
      {spaces.length > 0 && <label className="settings-control">Account Space
        <select value={space} onChange={e => {setChosen(e.target.value); setError('')}}>
          {rows.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <label className="settings-control">Tokens used<input name="tokens" type="number" min="0" required defaultValue={current?.tokens}/></label>
      <label className="settings-control">Limit (optional)<input name="limit" type="number" min="1" defaultValue={current?.limit ?? ''}/></label>
      <label className="settings-control">Reset (optional)<input name="reset" type="datetime-local" defaultValue={current?.reset && current.reset * 1000 > now ? localInput(current.reset) : ''}/></label>
      <button className="button-secondary" type="submit">Save reading</button>
      {current && <button className="button-secondary" type="button" onClick={() => update(null)}>Clear reading</button>}
    </form>
    {error && <p role="alert">{error}</p>}
  </section>
}
