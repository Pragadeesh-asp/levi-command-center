import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'

const PROPOSAL_MARKER = 'LEVI_ACTION_PROPOSAL'

/** Reply text as it streams in for one request. The saved message replaces it when
 * the request settles; a text-protocol action proposal is never shown raw. */
export function useStreamingReply(requestId: string | null): string {
  const [stream, setStream] = useState<{ id: string; text: string } | null>(null)
  useEffect(() => {
    if (!requestId) return
    let active = true
    const unlisten = listen<{ requestId: string; delta: string }>('ai-stream', event => {
      if (!active || event.payload.requestId !== requestId) return
      setStream(current => ({ id: requestId, text: (current?.id === requestId ? current.text : '') + event.payload.delta }))
    })
    return () => { active = false; void unlisten.then(stop => stop()) }
  }, [requestId])
  if (!requestId || stream?.id !== requestId) return ''
  const cut = stream.text.indexOf(PROPOSAL_MARKER)
  return (cut >= 0 ? stream.text.slice(0, cut) : stream.text).trimStart()
}
