import type { ReactNode, Ref } from 'react'

import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { withMissedConnections, type JourneyItem } from './journeyFormat'
import { missedText } from './journeyText'
import './planner.css'
import { StopTimeline } from './StopTimeline'
import type { JourneySearchResponse } from './types'

/** What an open card shows: the start, the stops, what to take if it is missed, and the other actions. */
export function JourneyDetail({ item, next = null, lastInTime = null, alternatives = [], onStart, startRef, actions }: {
  item: JourneyItem
  /** What to take if `item` is missed, when the search found something. */
  next?: JourneyItem | null
  /** The time to arrive by, when nothing was found that leaves after `item` and does. */
  lastInTime?: string | null
  /** The searches with what to take after a missed connection, which come later. */
  alternatives?: JourneySearchResponse[]
  /** Absent when the journey can no longer be followed. */
  onStart?: () => void
  startRef?: Ref<HTMLButtonElement>
  actions?: ReactNode
}) {
  const { t, locale } = useI18n()
  return (
    <>
      {/* First: below the stops of a long journey it would be out of sight. */}
      {onStart && (
        <button ref={startRef} type="button" className="planner-submit" onClick={onStart}>
          <Icon name="play" />
          {t('startTrip')}
        </button>
      )}
      <StopTimeline item={withMissedConnections(item, alternatives)} />
      {next ? <p className="planner-missed">{missedText(item, next, t, locale)}</p>
        : lastInTime && <p className="planner-missed">{t('lastInTime', { time: lastInTime })}</p>}
      {actions}
    </>
  )
}
