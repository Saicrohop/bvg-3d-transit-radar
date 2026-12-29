import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'

import { useI18n } from '../i18n'
import { MapErrorBoundary } from '../ui/LazyRadarMap'
import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'
import { withMissedConnections, type JourneyItem } from './journeyFormat'
import { missedText } from './journeyText'
import './planner.css'
import { journeyItemToMapLegs, routeBounds } from './routeGeoJson'
import { StopTimeline } from './StopTimeline'
import type { JourneySearchResponse } from './types'

/** A new lazy component per attempt: React keeps a rejected one rejected. */
const loadJourneyMap = () =>
  lazy(async () => ({ default: (await import('../map/JourneyMap')).JourneyMap }))

function MapLoadFailed({ onShown }: { onShown: () => void }) {
  const { t } = useI18n()
  useEffect(onShown, [onShown])
  return <p className="planner-message" role="status">{t('mapFailed')}</p>
}

/**
 * The chosen journey: its stops and, while the planner is shown, its map. Stays
 * mounted without a journey so that "Hide map" is remembered.
 */
export function JourneyDetail({ item, next = null, alternatives = null, active, children }: {
  item: JourneyItem | null
  /** What to take if `item` is missed, when the search found something. */
  next?: JourneyItem | null
  /** The search with what to take after a missed connection, which comes later. */
  alternatives?: JourneySearchResponse | null
  active: boolean
  /** The other actions on the journey, beside "Hide map". */
  children?: ReactNode
}) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const [mapHidden, setMapHidden] = useState(false)
  const [attempt, setAttempt] = useState(() => ({
    id: 0, JourneyMap: loadJourneyMap(), failedFor: null as JourneyItem | null,
  }))
  // Stable per journey: a new array would move the camera and retry a failed map.
  const legs = useMemo(() => (item ? journeyItemToMapLegs(item) : []), [item])

  const retry = () => setAttempt(({ id }) => ({ id: id + 1, JourneyMap: loadJourneyMap(), failedFor: null }))
  // Another journey after a failed load gets another try.
  if (attempt.failedFor && attempt.failedFor !== item) retry()

  const hasRoute = routeBounds(legs) !== null
  const { JourneyMap } = attempt

  const toggle = () => {
    if (attempt.failedFor) retry()
    setMapHidden(!mapHidden)
  }

  return (
    <div className="planner-journey">
      <div className="planner-journey-actions">
        {children}
        {hasRoute && (
          <button type="button" className="planner-choice" onClick={toggle}>
            {t(mapHidden ? 'showMap' : 'hideMap')}
          </button>
        )}
      </div>
      {hasRoute && active && !mapHidden && (
        <MapErrorBoundary
          key={attempt.id}
          fallback={<MapLoadFailed onShown={() => setAttempt((current) => (
            // Unchanged once recorded: this callback is new on every render.
            current.failedFor === item ? current : { ...current, failedFor: item }
          ))} />}
        >
          {/* The room of the map, so that the stops below do not move when it loads. */}
          <Suspense fallback={<div className="planner-map" />}>
            <JourneyMap legs={legs} reducedMotion={reducedMotion} />
          </Suspense>
        </MapErrorBoundary>
      )}
      {item ? (
        <div className="planner-journey-stops">
          {next && <p className="planner-missed">{missedText(item, next, t)}</p>}
          {/* Only the stops: the map stays as it is when the alternatives arrive. */}
          <StopTimeline item={withMissedConnections(item, alternatives)} />
        </div>
      ) : (
        <p className="planner-message">{t('chooseJourney')}</p>
      )}
    </div>
  )
}
