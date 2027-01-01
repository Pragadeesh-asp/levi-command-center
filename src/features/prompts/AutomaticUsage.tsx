import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { errorMessage } from '../../lib/database'

type Count = { spaceId:string; provider:string; day:string; input:number; output:number; turns:number }
function today() {
  const t = new Date()
  return [t.getFullYear(),String(t.getMonth()+1).padStart(2,'0'),String(t.getDate()).padStart(2,'0')].join('-')
}

export function AutomaticUsage({provider,spaces}:{provider:string;spaces:{id:string;name:string}[]}) {
  const [rows,setRows] = useState<Count[]>([])
  const [all,setAll] = useState(false)
  const [error,setError] = useState('')
  useEffect(()=>{
    let stopped=false, busy=false
    async function refresh(){
      if(busy || document.hidden) return
      busy=true
      try {
        const next=await invoke<Count[]>('ai_website_counts')
        if(!stopped){setRows(Array.isArray(next)?next:[]); setError('')}
      } catch(e) {if(!stopped)setError(errorMessage(e))}
      finally {busy=false}
    }
    void refresh()
    const timer=window.setInterval(refresh,5000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{stopped=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[])
  const day=today()
  const selected=rows.filter(r=>r.provider===provider && (all || r.day===day))
  const summaries=spaces.map(space=>{
    const counts=selected.filter(r=>r.spaceId===space.id)
    const sum=(key:'input'|'output'|'turns')=>counts.reduce((n,r)=>n+r[key],0)
    return {...space,input:sum('input'),output:sum('output'),turns:sum('turns')}
  }).filter(item=>item.turns>0)
  return <section className="panel prompts-limits" aria-label="Automatic website usage">
    <div className="prompts-check">
      <h2>{provider} · estimated tokens</h2>
      <button type="button" className="button-secondary" onClick={()=>setAll(!all)}>{all?'Show today':'Show last 30 days'}</button>
    </div>
    {error?<p role="alert">{error}</p>:summaries.length?summaries.map(item=>
      <div key={item.id} className="prompts-limit">
        <strong>{item.name} · ≈ {(item.input+item.output).toLocaleString()} tokens</strong>
        <span>{item.input.toLocaleString()} input · {item.output.toLocaleString()} output · {item.turns} {item.turns===1?'prompt':'prompts'}</span>
      </div>):<p>No sends observed {all?'in the last 30 days':'today'} in this browser.</p>}
    <small>LEVI Browser 0.4.1 estimates new chat text on this PC. Private windows are excluded. Unrecognized layouts may miss replies. API totals and account limits are separate.</small>
  </section>
}
