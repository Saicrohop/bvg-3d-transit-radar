import { lineColor, readableTextColor } from './modes'
import './planner.css'
import type { TransitMode } from './types'

export function LineChip({ name, mode, color }: { name: string; mode: TransitMode; color: string | null }) {
  const fill = lineColor(mode, name, color)
  return (
    <span className="planner-chip" style={{ backgroundColor: fill, color: readableTextColor(fill) }}>
      {name}
    </span>
  )
}
