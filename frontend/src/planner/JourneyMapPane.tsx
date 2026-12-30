import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'

import { useI18n } from '../i18n'
import { MapErrorBoundary } from '../ui/LazyRadarMap'
import { useColorScheme } from '../ui/useColorScheme'
import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'
import type { JourneyItem } from './journeyFormat'
import './planner.css'
import { journeyItemToMapLegs, routeBounds } from './routeGeoJson'

/** A new lazy component per attempt: React keeps a rejected one rejected. */
const loadJourneyMap = () =>
  lazy(async () => ({ default: (await import('../map/JourneyMap')).JourneyMap }))

function MapLoadFailed({ silent, onShown }: {
  /** Without a journey: the message speaks of its stops. */
  silent: boolean
  onShown: () => void
}) {
  const { t } = useI18n()
  useEffect(onShown, [onShown])
  if (silent) return null
  return <p className="planner-message" role="status">{t('mapFailed')}</p>
}

/**
 * The map of the open journey, while the planner is shown. Stays mounted without a
 * journey, so that "Hide map" is remembered; it then renders nothing, or the map alone.
 */
export function JourneyMapPane({ item, active, keep = false, onRemovedWithFocus }: {
  item: JourneyItem | null
  active: boolean
  /** A map that was shown stays while there is no journey, instead of being built anew for the next. */
  keep?: boolean
  /** The pane goes away while the focus is in it. Must keep its identity between renders. */
  onRemovedWithFocus?(): void
}) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const scheme = useColorScheme()
  const [mapHidden, setMapHidden] = useState(false)
  const [attempt, setAttempt] = useState(() => ({
    id: 0, JourneyMap: loadJourneyMap(), failed: null as { item: JourneyItem | null } | null,
  }))
  const [kept, setKept] = useState(false)
  // Stable per journey: a new array would move the camera and retry a failed map.
  const legs = useMemo(() => (item ? journeyItemToMapLegs(item) : []), [item])

  const retry = () => setAttempt(({ id }) => ({ id: id + 1, JourneyMap: loadJourneyMap(), failed: null }))
  // Another journey after a failed load gets another try.
  if (attempt.failed && item && attempt.failed.item !== item) retry()

  // The clean-up runs while the pane is still on the page, and so still knows about the focus.
  const paneRef = useCallback((pane: HTMLDivElement) => () => {
    if (pane.contains(document.activeElement)) onRemovedWithFocus?.()
  }, [onRemovedWithFocus])

  const located = routeBounds(legs) !== null
  const keeps = keep && (item ? located : kept)
  if (kept !== keeps) setKept(keeps)
  if (!located && !keeps) return null
  const { JourneyMap } = attempt

  const toggle = () => {
    if (attempt.failed) retry()
    setMapHidden(!mapHidden)
  }

  return (
    <div ref={paneRef} className="planner-map-pane" data-hidden={mapHidden || undefined}>
      <button type="button" className="planner-choice planner-map-toggle" onClick={toggle}>
        {t(mapHidden ? 'showMap' : 'hideMap')}
      </button>
      {active && !mapHidden && (
        <MapErrorBoundary
          key={attempt.id}
          fallback={<MapLoadFailed silent={item === null} onShown={() => setAttempt((current) => (
            // Unchanged once recorded: this callback is new on every render.
            current.failed ? current : { ...current, failed: { item } }
          ))} />}
        >
          <Suspense fallback={<div className="planner-map" />}>
            <JourneyMap legs={legs} reducedMotion={reducedMotion} scheme={scheme} />
          </Suspense>
        </MapErrorBoundary>
      )}
    </div>
  )
}
