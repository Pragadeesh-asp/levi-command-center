import { useEffect, useState } from 'react'
import { motionOff } from './motion'

const CX = 115, CY = 112, TICKS = 48

/** A 240° neumorphic gauge: the share of Claude seats that are free right now. */
export function SeatDial({ free, total }: { free: number; total: number }) {
  const share = total ? free / total : 0
  // Start at zero so the marker sweeps in; with motion off it is placed directly.
  const [angle, setAngle] = useState(() => motionOff() ? -120 + 240 * share : -120)
  useEffect(() => { const frame = requestAnimationFrame(() => setAngle(-120 + 240 * share)); return () => cancelAnimationFrame(frame) }, [share])
  const label = total ? `${free} of ${total} Claude seats free` : 'No Claude accounts yet'
  return <div className="cy-dial" role="img" aria-label={label}>
    <svg viewBox="0 0 230 160" aria-hidden="true">
      {Array.from({ length: TICKS + 1 }, (_, i) => {
        const t = i / TICKS, a = (-210 + 240 * t) * Math.PI / 180, long = i % 6 === 0, r1 = long ? 70 : 74
        const on = total > 0 && free > 0 && t <= share + 1e-9
        return <line key={i} x1={CX + r1 * Math.cos(a)} y1={CY + r1 * Math.sin(a)} x2={CX + 84 * Math.cos(a)} y2={CY + 84 * Math.sin(a)}
          className={on ? (t < share / 2 ? 'cy-tick-teal' : 'cy-tick-blue') : 'cy-tick-off'} strokeWidth={long ? 2.4 : 1.4} strokeLinecap="round"/>
      })}
      <circle className="cy-dial-knob" cx={CX} cy={CY} r="50"/>
      <text x={CX} y="118" textAnchor="middle" className="cy-dial-num">{total ? free : '–'}<tspan className="cy-dial-of">/{total}</tspan></text>
      <text x={CX} y="140" textAnchor="middle" className="cy-dial-cap">FREE</text>
      <g className="cy-needle" style={{ transform: `rotate(${angle}deg)` }}><circle cx={CX} cy={CY - 62} r="7" className="cy-dial-marker"/></g>
    </svg>
  </div>
}
