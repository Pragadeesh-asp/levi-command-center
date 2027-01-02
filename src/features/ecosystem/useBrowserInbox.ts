import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { errorMessage } from '../../lib/database'

export const inboxKey='levi.inbox.automatic'
export const changed='levi:inbox-mode'
let inFlight:Promise<number>|undefined

export function importInbox() {
  if(!inFlight) inFlight=invoke<number>('import_browser_tasks').then(count=>{
    if(count>0)window.dispatchEvent(new Event('levi:browser-import'))
    return count
  }).finally(()=>{inFlight=undefined})
  return inFlight
}

export function useBrowserInbox(ready:boolean,notify:(message:string)=>void) {
  useEffect(()=>{
    if(!ready)return
    let stopped=false, busy=false, failed=false, timer:number|undefined
    const enabled=()=>!stopped && localStorage.getItem(inboxKey)==='1'
    async function refresh(){
      if(!enabled()||busy||document.hidden)return
      busy=true
      try{
        const n=await importInbox()
        if(n>0 && enabled())notify('Added '+n+' browser '+(n===1?'link':'links')+' to the backlog.')
        failed=false
      }catch(error){
        if(!failed && enabled())notify('Browser import failed. '+errorMessage(error))
        failed=true
      }finally{busy=false}
    }
    function sync(){
      window.clearInterval(timer)
      if(enabled()){
        void refresh()
        timer=window.setInterval(refresh,15000)
      }
    }
    sync()
    window.addEventListener(changed,sync)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{stopped=true;window.clearInterval(timer);window.removeEventListener(changed,sync);document.removeEventListener('visibilitychange',refresh)}
  },[ready,notify])
}
