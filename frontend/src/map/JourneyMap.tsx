import { useEffect, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'

import { useI18n } from '../i18n'
import { buildRouteGeoJson, routeBounds, type MapLeg } from '../planner/routeGeoJson'
import { useInitialMapActivation } from '../ui/usePageVisibility'
import { BERLIN_CENTER, DARK_CARTO_STYLE_URL, LIGHT_CARTO_STYLE_URL } from './mapStyle'

const SOURCE = 'journey-route'
const CAMERA_PADDING = { top: 48, right: 32, bottom: 48, left: 32 }
/** Zoom for a route whose located stops all share one position (bounds of zero size). */
const SINGLE_POINT_ZOOM = 15
const CAMERA_CHANGE_MS = 600

type Scheme = 'light' | 'dark'

/** The base map of a scheme, its ground colour and the colour of the marks that show on it. */
const SCHEMES: Record<Scheme, { style: string; ground: string; mark: string }> = {
  light: { style: LIGHT_CARTO_STYLE_URL, ground: '#ffffff', mark: '#17181c' },
  dark: { style: DARK_CARTO_STYLE_URL, ground: '#0E0E0E', mark: '#ffffff' },
}

function frame(map: maplibregl.Map, legs: MapLeg[], duration: number) {
  const bounds = routeBounds(legs)
  if (!bounds) return
  const [[west, south], [east, north]] = bounds
  if (west === east && south === north) map.jumpTo({ center: bounds[0], zoom: SINGLE_POINT_ZOOM })
  else map.fitBounds(bounds, { padding: CAMERA_PADDING, duration })
}

/** Straight segments between scheduled stops, dots where one walks, no position of the person. */
function drawRoute(map: maplibregl.Map, legs: MapLeg[], scheme: Scheme) {
  const { ground, mark } = SCHEMES[scheme]
  map.addSource(SOURCE, { type: 'geojson', data: buildRouteGeoJson(legs) })
  // The outline first, wider, so that it shows as a casing on both sides of the line.
  for (const [id, property, width] of [['journey-route-outline', 'outline', 9], ['journey-route-lines', 'color', 5]] as const) {
    map.addLayer({
      id,
      type: 'line',
      source: SOURCE,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'role'], 'walk']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', property], 'line-width': width },
    })
  }
  map.addLayer({
    id: 'journey-route-walk',
    type: 'line',
    source: SOURCE,
    filter: ['==', ['get', 'role'], 'walk'],
    layout: { 'line-cap': 'round' },
    // Round caps on dashes without a length: a row of dots.
    paint: { 'line-color': mark, 'line-width': 4, 'line-dasharray': [0, 1.75] },
  })
  map.addLayer({
    id: 'journey-route-stops',
    type: 'circle',
    source: SOURCE,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['match', ['get', 'role'], ['origin', 'destination'], 7, 'transfer', 6, 3.5],
      // Stops on the way are filled like the ground; the others are white.
      'circle-color': ['match', ['get', 'role'], 'stop', ground, '#ffffff'],
      'circle-stroke-color': mark,
      'circle-stroke-width': ['match', ['get', 'role'], 'stop', 1.5, 2],
    },
  })
}

type Live = {
  map: maplibregl.Map
  /** The scheme of the base map that is shown or loading. */
  scheme: Scheme
  /** The route is on the current base map. */
  drawn: boolean
  /** The route has been framed once; from then on only other legs or another size move the camera. */
  framed: boolean
  /** The person moved the camera since then. */
  moved: boolean
  fail: () => void
}

export function JourneyMap({ legs, reducedMotion, scheme }: {
  /** None between two journeys: the map stays as it is, without a route. */
  legs: MapLeg[]
  reducedMotion: boolean
  scheme: Scheme
}) {
  const { t } = useI18n()
  const activated = useInitialMapActivation()
  // A failure belongs to the legs and the scheme shown when it happened: others get a new try.
  const [failure, setFailure] = useState<{ legs: MapLeg[]; scheme: Scheme } | null>(null)
  if (failure && failure.scheme !== scheme) setFailure(null)
  // Only another journey is a reason for a new try, not the time without one.
  const failed = failure?.scheme === scheme && (failure.legs === legs || legs.length === 0)
  const container = useRef<HTMLDivElement | null>(null)
  const live = useRef<Live | null>(null)
  const latest = useRef({ legs, reducedMotion, scheme })
  latest.current = { legs, reducedMotion, scheme }

  useEffect(() => {
    if (!container.current || failed || !activated) return
    let disposed = false
    let created: maplibregl.Map | null = null
    const dispose = () => {
      if (disposed) return
      disposed = true
      live.current = null
      created?.remove()
    }
    const fail = () => {
      if (disposed) return
      dispose()
      setFailure({ legs: latest.current.legs, scheme: latest.current.scheme })
    }
    try {
      const { scheme } = latest.current
      const map = new maplibregl.Map({
        container: container.current, style: SCHEMES[scheme].style, center: BERLIN_CENTER, zoom: 10,
        pitch: 0, maxPitch: 0, touchPitch: false, dragRotate: false, pixelRatio: 1,
        attributionControl: { compact: false },
      })
      created = map
      const state: Live = { map, scheme, drawn: false, framed: false, moved: false, fail }
      live.current = state
      map.touchZoomRotate?.disableRotation()
      map.keyboard?.disableRotation()
      map.on('webglcontextlost', fail)
      // Before the style there is nothing to draw on; later errors are basemap tiles and the like.
      map.on('error', () => { if (!state.drawn) fail() })
      map.on('movestart', (event) => { if (event.originalEvent) state.moved = true })
      // The map follows the size of its container but keeps its centre and zoom, which may cut the route off.
      map.on('resize', () => { if (state.framed && !state.moved) frame(map, latest.current.legs, 0) })
      // Not 'load': the route does not have to wait for the basemap tiles. Fires for the first
      // base map and again for each later one, which comes without our source and layers.
      map.on('style.load', () => {
        if (disposed || state.drawn) return
        try {
          drawRoute(map, latest.current.legs, state.scheme)
          // Drawing can report an 'error' synchronously, which already removed the map.
          if (disposed) return
          if (!state.framed) frame(map, latest.current.legs, 0)
          state.framed = true
          state.drawn = true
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
    const state = live.current
    if (!state || state.scheme === scheme) return
    state.scheme = scheme
    state.drawn = false
    try {
      // Without a diff the new base map always drops our layers and fires 'style.load'.
      state.map.setStyle(SCHEMES[scheme].style, { diff: false })
    } catch {
      state.fail()
    }
  }, [scheme])

  useEffect(() => {
    const state = live.current
    if (!state?.framed) return
    // No source while another base map loads: 'style.load' then draws the newest legs.
    state.map.getSource<GeoJSONSource>(SOURCE)?.setData(buildRouteGeoJson(legs))
    state.moved = false
    frame(state.map, legs, latest.current.reducedMotion ? 0 : CAMERA_CHANGE_MS)
  }, [legs])

  // The message speaks of the stops of a journey.
  if (failed && legs.length === 0) return null
  if (failed) return <p className="planner-message" role="status">{t('mapFailed')}</p>
  return <div ref={container} className="planner-map" role="group" aria-label={t('journeyMapLabel')} />
}
