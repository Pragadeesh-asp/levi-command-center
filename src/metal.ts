// Animate only visible surfaces in the current window. A recycled card can
// re-enter the viewport without restarting a timer for the whole dashboard.
const surfaces='.cy-card,.panel,.metric-card,.account-card,.profile-card,.browser-card,.task-card,.reminder-card,.handoff-card,.ai-chat-panel,.button-primary,.cy-chip-on'
export function watchSurfaces(root:HTMLElement) {
  if(!('IntersectionObserver' in window))return
  const visible=new Set<Element>()
  const paint=()=>visible.forEach(el=>el.classList.toggle('levi-flow-visible',!document.hidden))
  const view=new IntersectionObserver(entries=>{
    for(const e of entries) {
      if(e.isIntersecting && e.target.isConnected) visible.add(e.target)
      else {visible.delete(e.target);e.target.classList.remove('levi-flow-visible')}
    }
    paint()
  })
  function track(node:Node,add:boolean){
    if(!(node instanceof Element))return
    const one=(el:Element)=>{
      if(add)view.observe(el)
      else {view.unobserve(el);visible.delete(el);el.classList.remove('levi-flow-visible')}
    }
    if(node.matches(surfaces))one(node)
    node.querySelectorAll(surfaces).forEach(one)
  }
  track(root,true)
  const changes=new MutationObserver(records=>{
    for(const record of records){
      record.removedNodes.forEach(el=>track(el,false))
      record.addedNodes.forEach(el=>track(el,true))
    }
  })
  changes.observe(root,{childList:true,subtree:true})
  document.addEventListener('visibilitychange',paint)
  return ()=>{changes.disconnect();view.disconnect();document.removeEventListener('visibilitychange',paint)}
}
