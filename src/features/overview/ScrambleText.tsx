import { useEffect, useState } from 'react'
import { motionOff } from './motion'

const GLYPHS = '▚▞▓▒░/<>_#01'

/** Text that decodes from glitch symbols into place when it changes. The full text is
 *  always available to screen readers; only the visible letters animate. */
export function ScrambleText({ text }: { text: string }) {
  const [shown, setShown] = useState(() => motionOff() ? text : scrambled(text, 0))
  useEffect(() => {
    let frame = 0
    const total = motionOff() ? 0 : 18
    const timer = window.setInterval(() => {
      frame++
      setShown(frame >= total ? text : scrambled(text, Math.floor(text.length * frame / total)))
      if (frame >= total) window.clearInterval(timer)
    }, 28)
    return () => window.clearInterval(timer)
  }, [text])
  return <span className="cy-scramble" aria-label={text}><span aria-hidden="true">{shown}</span></span>
}

function scrambled(text: string, settled: number) {
  return text.slice(0, settled) + [...text.slice(settled)].map(c => c === ' ' ? ' ' : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join('')
}
