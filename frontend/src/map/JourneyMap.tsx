import { useEffect, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'

import { useI18n } from '../i18n'
import { buildRouteGeoJson, routeBounds, type MapLeg } from '../planner/routeGeoJson'
import { useInitialMapActivation } from '../ui/usePageVisibility'
import { BERLIN_CENTER, DARK_CARTO_STYLE_URL } from './mapStyle'

const SOURCE = 'journey-route'
const CAMERA_PADDING = { top: 48, right: 32, bottom: 48, left: 32 }
/** Zoom for a route whose located stops all share one position (bounds of zero size). */
const SINGLE_POINT_ZOOM = 15
const CAMERA_CHANGE_MS = 600

function frame(map: maplibregl.Map, legs: MapLeg[], duration: number) {
  const bounds = routeBounds(legs)
  if (!bounds) return
  const [[west, south], [east, north]] = bounds
  if (west === east && south === north) map.jumpTo({ center: bounds[0], zoom: SINGLE_POINT_ZOOM })
  else map.fitBounds(bounds, { padding: CAMERA_PADDING, duration })
}

/** Same layers as the app's RouteMap: straight segments between scheduled stops, dots where one walks, no user location. */
function drawRoute(map: maplibregl.Map, legs: MapLeg[]) {
  map.addSource(SOURCE, { type: 'geojson', data: buildRouteGeoJson(legs) })
  map.addLayer({
    id: 'journey-route-lines',
    type: 'line',
    source: SOURCE,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'role'], 'walk']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 5 },
  })
  map.addLayer({
    id: 'journey-route-walk',
    type: 'line',
    source: SOURCE,
    filter: ['==', ['get', 'role'], 'walk'],
    layout: { 'line-cap': 'round' },
    // Round caps on dashes without a length: a row of dots.
    paint: { 'line-color': '#FFFFFF', 'line-width': 4, 'line-dasharray': [0, 1.75] },
  })
  map.addLayer({
    id: 'journey-route-stops',
    type: 'circle',
    source: SOURCE,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['match', ['get', 'role'], ['origin', 'destination'], 7, 'transfer', 6, 3.5],
      'circle-color': ['match', ['get', 'role'], 'stop', '#0E0E0E', '#FFFFFF'],
      'circle-stroke-color': '#FFFFFF',
      'circle-stroke-width': ['match', ['get', 'role'], 'stop', 1.5, 2],
    },
  })
  frame(map, legs, 0)
}

export function JourneyMap({ legs, reducedMotion }: { legs: MapLeg[]; reducedMotion: boolean }) {
  const { t } = useI18n()
  const activated = useInitialMapActivation()
  // A failure belongs to the legs shown when it happened, so other legs get a new try.
  const [failedLegs, setFailedLegs] = useState<MapLeg[] | null>(null)
  const failed = failedLegs === legs
  const container = useRef<HTMLDivElement | null>(null)
  /** The map once the route is on it. */
  const drawn = useRef<maplibregl.Map | null>(null)
  const latest = useRef({ legs, reducedMotion })
  latest.current = { legs, reducedMotion }

  useEffect(() => {
    if (!container.current || failed || !activated) return
    let disposed = false
    let created: maplibregl.Map | null = null
    const dispose = () => {
      if (disposed) return
      disposed = true
      drawn.current = null
      created?.remove()
    }
    const fail = () => {
      if (disposed) return
      dispose()
      setFailedLegs(latest.current.legs)
    }
    try {
      const map = new maplibregl.Map({
        container: container.current, style: DARK_CARTO_STYLE_URL, center: BERLIN_CENTER, zoom: 10,
        pitch: 0, maxPitch: 0, touchPitch: false, dragRotate: false, pixelRatio: 1,
        attributionControl: { compact: false },
      })
      created = map
      map.touchZoomRotate?.disableRotation()
      map.keyboard?.disableRotation()
      map.on('webglcontextlost', fail)
      // Before the style there is nothing to draw on; later errors are basemap tiles and the like.
      map.on('error', () => { if (!drawn.current) fail() })
      // Not 'load': the route does not have to wait for the basemap tiles.
      map.on('style.load', () => {
        if (disposed || drawn.current) return
        try {
          drawRoute(map, latest.current.legs)
          // drawRoute can report an 'error' synchronously, which already removed the map.
          if (!disposed) drawn.current = map
        } catch {
          fail()
        }
      })
    } catch {
      fail()
    }
    return dispose
  }, [activated, failed])

  useEffect(() => {
    const map = drawn.current
    if (!map) return
    map.getSource<GeoJSONSource>(SOURCE)?.setData(buildRouteGeoJson(legs))
    frame(map, legs, latest.current.reducedMotion ? 0 : CAMERA_CHANGE_MS)
  }, [legs])

  if (failed) return <p className="planner-message" role="status">{t('mapFailed')}</p>
  return <div ref={container} className="planner-map" role="group" aria-label={t('journeyMapLabel')} />
}
