import { useI18n } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { lineLabel } from './journeyText'
import { lineColor, readableTextColor } from './modes'
import './planner.css'
import { ribbonOf } from './ribbon'

/** The journey drawn in time. Only for the eye: the card says the same in text. */
export function JourneyRibbon({ item, white = false }: {
  item: JourneyItem
  /** For a ground that already has the colour of the line. */
  white?: boolean
}) {
  const { t } = useI18n()
  const parts = ribbonOf(item)
  // With many lines the blocks have to give up their smallest width.
  const crowded = parts.filter((part) => part.kind === 'ride').length > 4

  return (
    <span className="planner-ribbon" aria-hidden="true" data-crowded={crowded || undefined}>
      {parts.map((part, index) => {
        const flex = `${part.seconds} 1 0px`
        if (part.kind !== 'ride') {
          return <span key={index} className={`planner-ribbon-${part.kind}`} style={{ flex }} />
        }
        const fill = white ? '#ffffff' : lineColor(part.mode, part.shortName, part.color)
        return (
          <span
            key={index}
            className="planner-ribbon-ride"
            data-shape={part.mode === 's_bahn' ? 'round' : 'square'}
            style={{ flex, backgroundColor: fill, color: readableTextColor(fill) }}
          >
            <span>{lineLabel(part.shortName, part.mode, t)}</span>
          </span>
        )
      })}
    </span>
  )
}
