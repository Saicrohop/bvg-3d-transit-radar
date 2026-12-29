import { lazy, Suspense, useEffect, useMemo, useState } from 'react'

import { useI18n } from '../i18n'
import { MapErrorBoundary } from '../ui/LazyRadarMap'
import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'
import type { JourneyItem } from './journeyFormat'
import './planner.css'
import { journeyItemToMapLegs, routeBounds } from './routeGeoJson'
import { StopTimeline } from './StopTimeline'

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
export function JourneyDetail({ item, active }: { item: JourneyItem | null; active: boolean }) {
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

  if (!item) return <p className="planner-message">{t('chooseJourney')}</p>

  const hasRoute = routeBounds(legs) !== null
  const { JourneyMap } = attempt

  const toggle = () => {
    if (attempt.failedFor) retry()
    setMapHidden(!mapHidden)
  }

  return (
    <div className="planner-journey">
      {hasRoute && (
        <button type="button" className="planner-choice planner-map-toggle" onClick={toggle}>
          {t(mapHidden ? 'showMap' : 'hideMap')}
        </button>
      )}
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
      <StopTimeline item={item} />
    </div>
  )
}
