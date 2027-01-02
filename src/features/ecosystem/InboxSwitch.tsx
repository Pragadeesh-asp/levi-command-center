import { useState } from 'react'
import { inboxKey,changed } from './useBrowserInbox'
export function InboxSwitch() {
  const [on,setOn]=useState(()=>localStorage.getItem(inboxKey)==='1')
  return <label className="inbox-switch"><input type="checkbox" checked={on} onChange={e=>{
    setOn(e.target.checked)
    localStorage.setItem(inboxKey,e.target.checked?'1':'0')
    window.dispatchEvent(new Event(changed))
  }}/> Automatically add links sent from Browser to the backlog while Command Center is open</label>
}
