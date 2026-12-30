import type { ReactNode } from 'react'

import { useI18n } from '../i18n'
import { withMissedConnections, type JourneyItem } from './journeyFormat'
import { missedText } from './journeyText'
import './planner.css'
import { StopTimeline } from './StopTimeline'
import type { JourneySearchResponse } from './types'

/** What an open card shows: the stops, what to take if the journey is missed, and the actions. */
export function JourneyDetail({ item, next = null, alternatives = null, actions }: {
  item: JourneyItem
  /** What to take if `item` is missed, when the search found something. */
  next?: JourneyItem | null
  /** The search with what to take after a missed connection, which comes later. */
  alternatives?: JourneySearchResponse | null
  actions?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <>
      <StopTimeline item={withMissedConnections(item, alternatives)} />
      {next && <p className="planner-missed">{missedText(item, next, t)}</p>}
      {actions}
    </>
  )
}
