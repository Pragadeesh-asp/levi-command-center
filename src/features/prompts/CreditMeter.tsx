import { Coins } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errorMessage } from '../../lib/database'

import { type Credit, readCredits, remaining, freshFor, routeKey } from './credits'
export function CreditMeter({provider,spaces}:{provider:string; spaces:{id:string;name:string}[]}) {
  const [now,setNow]=useState(Date.now)
  const [rows,setRows]=useState<Credit[]>([])
  const [error,setError]=useState('')
  const [route,setRoute]=useState(()=>localStorage.getItem(routeKey)==='1')
  useEffect(()=>{
    let disposed=false, pending=false
    async function update() {
      if(document.hidden || pending)return
      pending=true
      try {
        const next=await readCredits()
        if(!disposed){setRows(next);setNow(Date.now());setError('')}
      }catch(e){if(!disposed)setError(errorMessage(e))}
      finally{pending=false}
    }
    void update()
    const interval=window.setInterval(update,5000)
    document.addEventListener('visibilitychange',update)
    return ()=>{disposed=true;window.clearInterval(interval);document.removeEventListener('visibilitychange',update)}
  },[])
  const readings=spaces.flatMap(s=>{
    const row=rows.find(r=>r.spaceId===s.id&&r.provider===provider)
    return row?[{...row,name:s.name}]:[]
  })
  return <section className="panel prompts-limits credit-panel" aria-label="Browser credit readings">
    <div className="credit-head"><h2><Coins size={18}/> {provider} credits</h2>
    <label title="Applies to Any Space prompts for every destination. A reading expires for routing after 15 minutes."><input type="checkbox" checked={route} onChange={e=>{
      localStorage.setItem(routeKey,e.target.checked?'1':'0');setRoute(e.target.checked)
    }}/> Skip empty Spaces for new prompts</label></div>
    {error?<p role="alert">{error}</p>:!readings.length?<p>No reading yet. Open the service’s credit menu in LEVI Browser. Some plans never display credits.</p>:readings.map(r=>{
      const left=remaining(r)
      const stale=now-r.seenAt>=freshFor
      const low=!stale && left!==null && (left===0 || r.total!==null && left/r.total<=0.1)
      const format=(n:number)=>n.toLocaleString(undefined,{maximumFractionDigits:6})
      return <div className="credit-row" key={r.spaceId}>
        <strong>{r.name}</strong>
        {left!==null&&r.total!==null?<progress max={r.total} value={left} aria-label={r.name+' credits remaining'}/>:<span/>}
        <b>{format(r.value)}{r.total!==null?' of '+format(r.total):''} {r.kind}</b>
        <small>{stale?'Earlier reading · ':low?(left===0?'Empty · ':'Low · '):''}{new Date(r.seenAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small>
      </div>
    })}
    {route&&<small>Only “Any Space” skips a zero balance seen within 15 minutes. A named Space stays selected.</small>}
  </section>
}
