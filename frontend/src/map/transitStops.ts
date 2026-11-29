import type { FeatureCollection, Point } from 'geojson'
import type {
  CircleLayerSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  SymbolLayerSpecification,
} from 'maplibre-gl'
import { READ_API_BASE_URL } from '../config'
import { VEHICLE_CATEGORIES, type VehicleCategory } from '../realtime/vehiclePositions'
import { getBerlinTransitLineColor, UNKNOWN_TRANSIT_COLOR } from '../ui/berlinTransitColors'

export type TransitStop = Readonly<{
  stop_id: string
  name: string | null
  location_type: 0 | 1
  lat: number
  lon: number
  modes: readonly VehicleCategory[]
}>

export type TransitStopBounds = Readonly<{
  west: number
  south: number
  east: number
  north: number
}>

type TransitStopProperties = Readonly<{
  stop_id: string
  name: string | null
  location_type: 0 | 1
  modes: readonly VehicleCategory[]
  primary_mode: VehicleCategory | null
  marker_text: string
  marker_color: string
}>

type TransitStopsFeatureCollection = FeatureCollection<Point, TransitStopProperties>

export const TRANSIT_STOP_SOURCE = 'transit-stops'
export const TRANSIT_STATION_LAYER_ID = 'transit-station-icons'
export const TRANSIT_STOP_LAYER_ID = 'transit-stop-icons'
export const TRANSIT_MODE_SYMBOL_LAYER_ID = 'transit-stop-mode-symbols'
export const TRANSIT_STATION_NAME_LAYER_ID = 'transit-station-name-labels'
export const TRANSIT_STOPS_REQUEST_LIMIT = 500
export const MAX_TRANSIT_STOPS_BBOX_SPAN_DEGREES = 5
export const MAX_TRANSIT_STOP_TILE_DEPTH = 2

const EMPTY_TRANSIT_STOPS: TransitStopsFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
}

const TRANSIT_MODE_BADGES: Readonly<Record<VehicleCategory, string>> = {
  u_bahn: 'U',
  s_bahn: 'S',
  bus: 'B',
  tram: 'T',
  regional: 'R',
}

const TRANSIT_MODE_ORDER: readonly VehicleCategory[] = [
  's_bahn',
  'u_bahn',
  'bus',
  'tram',
  'regional',
]

const MULTI_MODE_COLOR = '#8866d8'
const TRANSIT_ICON_FONT = [
  'Montserrat Medium',
  'Open Sans Bold',
  'Noto Sans Regular',
]

type CircleOpacity = NonNullable<CircleLayerSpecification['paint']>['circle-opacity']

function createModeVisibilityExpression(
  uBahnZoom: number,
  busZoom: number,
  tramZoom: number,
): CircleOpacity {
  const modesVisible = (modes: readonly VehicleCategory[], includeUnknown = false) => [
    'case',
    ['in', ['get', 'primary_mode'], ['literal', [...modes]]],
    0.97,
    ...(includeUnknown ? [['==', ['get', 'primary_mode'], null], 0.97] as const : []),
    0,
  ] as const

  const unsortedThresholds: { zoom: number; modes: readonly VehicleCategory[] }[] = [
    { zoom: uBahnZoom, modes: ['u_bahn', 'regional'] },
    { zoom: busZoom, modes: ['bus'] },
    { zoom: tramZoom, modes: ['tram'] },
  ]
  const thresholds = unsortedThresholds.sort((left, right) => left.zoom - right.zoom)

  const grouped: { zoom: number; modes: VehicleCategory[] }[] = []
  for (const threshold of thresholds) {
    const previous = grouped.at(-1)
    if (previous && previous.zoom === threshold.zoom) {
      previous.modes.push(...threshold.modes)
    } else {
      grouped.push({ zoom: threshold.zoom, modes: [...threshold.modes] })
    }
  }

  const visibleModes: VehicleCategory[] = ['s_bahn']
  const steps: unknown[] = ['step', ['zoom'], modesVisible(visibleModes)]
  grouped.forEach((group, index) => {
    for (const mode of group.modes) {
      if (!visibleModes.includes(mode)) visibleModes.push(mode)
    }
    const isFinalStep = index === grouped.length - 1
    steps.push(group.zoom, modesVisible(visibleModes, isFinalStep))
  })
  return steps as unknown as CircleOpacity
}

export const TRANSIT_STATION_LAYER: CircleLayerSpecification = {
  id: TRANSIT_STATION_LAYER_ID,
  type: 'circle',
  source: TRANSIT_STOP_SOURCE,
  filter: ['==', ['get', 'location_type'], 1],
  minzoom: 10.5,
  paint: {
    'circle-radius': ['match', ['get', 'primary_mode'], 's_bahn', 10, 'u_bahn', 9, 'regional', 8, 'bus', 7, 'tram', 6, 6],
    'circle-color': ['get', 'marker_color'],
    'circle-stroke-color': '#f7f4ff',
    'circle-stroke-width': 2.2,
    'circle-opacity': createModeVisibilityExpression(11.3, 14.4, 15.2),
  },
}

export const TRANSIT_STOP_LAYER: CircleLayerSpecification = {
  id: TRANSIT_STOP_LAYER_ID,
  type: 'circle',
  source: TRANSIT_STOP_SOURCE,
  filter: ['==', ['get', 'location_type'], 0],
  minzoom: 13,
  paint: {
    'circle-radius': ['match', ['get', 'primary_mode'], 's_bahn', 7, 'u_bahn', 6.5, 'regional', 6, 'bus', 5.5, 'tram', 4.5, 4.5],
    'circle-color': ['get', 'marker_color'],
    'circle-stroke-color': '#111827',
    'circle-stroke-width': 1.5,
    'circle-opacity': createModeVisibilityExpression(13.6, 15.4, 14.6),
  },
}

export const TRANSIT_STATION_SYMBOL_LAYER_ID = 'transit-station-mode-symbols'

export const TRANSIT_STATION_SYMBOL_LAYER: SymbolLayerSpecification = {
  id: TRANSIT_STATION_SYMBOL_LAYER_ID,
  type: 'symbol',
  source: TRANSIT_STOP_SOURCE,
  filter: ['all', ['==', ['get', 'location_type'], 1], ['!=', ['get', 'marker_text'], '']],
  minzoom: 10.5,
  layout: {
    'text-field': ['get', 'marker_text'],
    'text-font': TRANSIT_ICON_FONT,
    'text-size': ['match', ['get', 'primary_mode'], 's_bahn', 9, 'u_bahn', 8.5, 'regional', 8, 'bus', 7.5, 'tram', 7, 7],
    'text-allow-overlap': false,
    'text-ignore-placement': false,
  },
  paint: {
    'text-color': '#ffffff',
    'text-halo-color': '#111827',
    'text-halo-width': 0.5,
    'text-opacity': createModeVisibilityExpression(11.3, 14.4, 15.2),
  },
}

export const TRANSIT_MODE_SYMBOL_LAYER: SymbolLayerSpecification = {
  id: TRANSIT_MODE_SYMBOL_LAYER_ID,
  type: 'symbol',
  source: TRANSIT_STOP_SOURCE,
  filter: ['all', ['==', ['get', 'location_type'], 0], ['!=', ['get', 'marker_text'], '']],
  minzoom: 14,
  layout: {
    'text-field': ['get', 'marker_text'],
    'text-font': TRANSIT_ICON_FONT,
    'text-size': ['match', ['get', 'primary_mode'], 's_bahn', 7.5, 'u_bahn', 7, 'regional', 6.5, 'bus', 6.5, 'tram', 6, 6],
    'text-allow-overlap': false,
    'text-ignore-placement': false,
  },
  paint: {
    'text-color': '#ffffff',
    'text-halo-color': '#111827',
    'text-halo-width': 0.5,
    'text-opacity': createModeVisibilityExpression(13.6, 15.8, 15),
  },
}

export const TRANSIT_STATION_NAME_LAYER: SymbolLayerSpecification = {
  id: TRANSIT_STATION_NAME_LAYER_ID,
  type: 'symbol',
  source: TRANSIT_STOP_SOURCE,
  filter: ['all', ['==', ['get', 'location_type'], 1], ['!=', ['get', 'name'], null]],
  minzoom: 15,
  layout: {
    'text-field': ['get', 'name'],
    'text-font': TRANSIT_ICON_FONT,
    'text-size': 10,
    'text-anchor': 'top',
    'text-offset': [0, 1.35],
    'text-max-width': 14,
    'text-optional': true,
  },
  paint: {
    'text-color': '#f4f6ff',
    'text-halo-color': '#090c17',
    'text-halo-width': 1.25,
  },
}

export function getVisibleTransitStopModesForZoom(
  zoom: number,
): readonly VehicleCategory[] | 'all' | 'none' {
  if (!Number.isFinite(zoom)) return 'all'
  if (zoom < 10.5) return 'none'
  if (zoom < 11.3) return ['s_bahn']
  if (zoom < 14.4) return ['s_bahn', 'u_bahn', 'regional']
  return 'all'
}

export function buildTransitStopsUrl(
  bounds: TransitStopBounds | null | undefined,
  apiBaseUrl: string,
  modes?: readonly VehicleCategory[],
): string | null {
  if (!isValidTransitStopBounds(bounds)) return null

  try {
    const base = new URL(apiBaseUrl)
    if (base.protocol !== 'http:' && base.protocol !== 'https:') return null
    if (base.username || base.password || base.search || base.hash) return null
    const basePath = base.pathname.replace(/\/+$/, '')
    const url = new URL(`${basePath}/api/stops`, base.origin)
    url.searchParams.set('bbox', [bounds.west, bounds.south, bounds.east, bounds.north]
      .map(formatCoordinate)
      .join(','))
    url.searchParams.set('limit', String(TRANSIT_STOPS_REQUEST_LIMIT))
    if (modes && modes.length > 0) {
      url.searchParams.set('modes', modes.join(','))
    }
    return url.toString()
  } catch {
    return null
  }
}

export function parseTransitStopsResponse(
  value: unknown,
  requestedBounds: TransitStopBounds,
): readonly TransitStop[] | null {
  if (!isRecord(value) || !isMatchingResponseBounds(value.bbox, requestedBounds) || !Array.isArray(value.stops)) {
    return null
  }

  const seenIds = new Set<string>()
  const stops: TransitStop[] = []
  for (const candidate of value.stops) {
    if (!isRecord(candidate)) return null
    const {
      stop_id: stopId,
      name,
      location_type: locationType,
      lat,
      lon,
      modes,
    } = candidate
    if (
      typeof stopId !== 'string' || stopId.trim().length === 0 || seenIds.has(stopId) ||
      (name !== null && typeof name !== 'string') ||
      (locationType !== 0 && locationType !== 1) ||
      !isFiniteCoordinate(lon, -180, 180) || !isFiniteCoordinate(lat, -90, 90) ||
      !Array.isArray(modes) || !modes.every(isVehicleCategory)
    ) {
      return null
    }
    if (!isCoordinateWithinBounds(lon, lat, requestedBounds)) return null

    seenIds.add(stopId)
    const normalizedModes = VEHICLE_CATEGORIES.filter(mode => modes.includes(mode))
    stops.push({
      stop_id: stopId,
      name,
      location_type: locationType,
      lat,
      lon,
      modes: normalizedModes,
    })
  }
  return stops
}

export async function fetchTransitStopsForBounds(
  bounds: TransitStopBounds,
  apiBaseUrl: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  modes?: readonly VehicleCategory[],
): Promise<readonly TransitStop[] | null> {
  let queryCount = 0
  const maxQueries = (4 ** (MAX_TRANSIT_STOP_TILE_DEPTH + 1) - 1) / 3

  const fetchTile = async (
    tileBounds: TransitStopBounds,
    depth: number,
  ): Promise<readonly TransitStop[] | null> => {
    if (signal.aborted || queryCount >= maxQueries) return null
    const requestUrl = buildTransitStopsUrl(tileBounds, apiBaseUrl, modes)
    if (requestUrl === null) return null
    queryCount += 1

    let response: Response
    try {
      response = await fetcher(requestUrl, {
        signal,
        headers: { Accept: 'application/json' },
      })
    } catch {
      return null
    }
    if (!response.ok || signal.aborted) return null

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return null
    }
    if (signal.aborted) return null

    const stops = parseTransitStopsResponse(payload, tileBounds)
    if (stops === null) return null
    if (stops.length < TRANSIT_STOPS_REQUEST_LIMIT) return stops
    if (depth >= MAX_TRANSIT_STOP_TILE_DEPTH) return null

    const childResults = await Promise.all(
      splitTransitStopBounds(tileBounds).map(child => fetchTile(child, depth + 1)),
    )
    if (childResults.some(result => result === null)) return null

    const uniqueStops = new Map<string, TransitStop>()
    for (const result of childResults) {
      for (const stop of result ?? []) uniqueStops.set(stop.stop_id, stop)
    }
    return [...uniqueStops.values()]
  }

  if (!isValidTransitStopBounds(bounds)) return null
  return fetchTile(bounds, 0)
}

export function createTransitStopsFeatureCollection(
  stops: readonly TransitStop[],
): TransitStopsFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: stops.map(stop => ({
      type: 'Feature',
      id: stop.stop_id,
      geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
      properties: {
        stop_id: stop.stop_id,
        name: stop.name,
        location_type: stop.location_type,
        modes: stop.modes,
        primary_mode: getTransitPrimaryMode(stop.modes),
        marker_text: getTransitModeBadge(stop.modes),
        marker_color: getTransitModeColor(stop.modes),
      },
    })),
  }
}

export function installTransitStopsOverlay(
  map: MapLibreMap,
  apiBaseUrl = READ_API_BASE_URL,
  onUnavailable?: () => void,
  onAvailable?: () => void,
  beforeLayerId?: string,
): () => void {
  const addedLayers: string[] = []
  let sourceAdded = false
  try {
    map.addSource(TRANSIT_STOP_SOURCE, {
      type: 'geojson',
      data: EMPTY_TRANSIT_STOPS,
    })
    sourceAdded = true
    for (const layer of [
      TRANSIT_STATION_LAYER,
      TRANSIT_STATION_SYMBOL_LAYER,
      TRANSIT_STOP_LAYER,
      TRANSIT_MODE_SYMBOL_LAYER,
      TRANSIT_STATION_NAME_LAYER,
    ]) {
      if (beforeLayerId !== undefined) map.addLayer(layer, beforeLayerId)
      else map.addLayer(layer)
      addedLayers.push(layer.id)
    }
  } catch (error) {
    for (const layerId of addedLayers.reverse()) {
      try { map.removeLayer(layerId) } catch { /* map may already be tearing down */ }
    }
    if (sourceAdded) {
      try { map.removeSource(TRANSIT_STOP_SOURCE) } catch { /* map may already be tearing down */ }
    }
    throw error
  }

  let disposed = false
  let requestController: AbortController | null = null

  const updateStopsForViewport = () => {
    if (disposed) return
    requestController?.abort()
    requestController = null

    const visibleBounds = map.getBounds()
    const bounds: TransitStopBounds = {
      west: visibleBounds.getWest(),
      south: visibleBounds.getSouth(),
      east: visibleBounds.getEast(),
      north: visibleBounds.getNorth(),
    }
    const source = map.getSource(TRANSIT_STOP_SOURCE) as GeoJSONSource | undefined
    const visibleModes = typeof map.getZoom === 'function'
      ? getVisibleTransitStopModesForZoom(map.getZoom())
      : 'all'
    if (visibleModes === 'none') {
      source?.setData(EMPTY_TRANSIT_STOPS)
      onAvailable?.()
      return
    }
    const modeFilter = visibleModes === 'all' ? undefined : visibleModes
    const requestUrl = buildTransitStopsUrl(bounds, apiBaseUrl, modeFilter)
    if (!requestUrl) {
      source?.setData(EMPTY_TRANSIT_STOPS)
      onAvailable?.()
      return
    }

    const controller = new AbortController()
    requestController = controller
    void fetchTransitStopsForBounds(bounds, apiBaseUrl, controller.signal, fetch, modeFilter)
      .then(stops => {
        if (disposed || controller.signal.aborted || requestController !== controller) return
        if (stops === null) {
          source?.setData(EMPTY_TRANSIT_STOPS)
          onUnavailable?.()
          return
        }
        source?.setData(createTransitStopsFeatureCollection(stops))
        onAvailable?.()
      })
      .catch(() => {
        if (!disposed && !controller.signal.aborted && requestController === controller) {
          source?.setData(EMPTY_TRANSIT_STOPS)
          onUnavailable?.()
        }
      })
  }

  map.on('moveend', updateStopsForViewport)
  updateStopsForViewport()

  return () => {
    if (disposed) return
    disposed = true
    requestController?.abort()
    requestController = null
    map.off('moveend', updateStopsForViewport)
  }
}

function getTransitPrimaryMode(modes: readonly VehicleCategory[]): VehicleCategory | null {
  return TRANSIT_MODE_ORDER.find(mode => modes.includes(mode)) ?? null
}

function getTransitModeBadge(modes: readonly VehicleCategory[]): string {
  if (modes.length === 0) return ''
  const orderedModes = TRANSIT_MODE_ORDER.filter(mode => modes.includes(mode))
  if (orderedModes.length > 2) return `${TRANSIT_MODE_BADGES[orderedModes[0]]}+`
  return orderedModes.map(mode => TRANSIT_MODE_BADGES[mode]).join('')
}

function getTransitModeColor(modes: readonly VehicleCategory[]): string {
  if (modes.length === 0) return UNKNOWN_TRANSIT_COLOR
  if (modes.length > 1) return MULTI_MODE_COLOR
  return getBerlinTransitLineColor(null, modes[0])
}

function isMatchingResponseBounds(
  value: unknown,
  requestedBounds: TransitStopBounds,
): boolean {
  if (!Array.isArray(value) || value.length !== 4 || !isValidTransitStopBounds(requestedBounds)) return false
  const expected = [
    requestedBounds.west,
    requestedBounds.south,
    requestedBounds.east,
    requestedBounds.north,
  ].map(coordinate => Number(formatCoordinate(coordinate)))
  return value.every((coordinate, index) =>
    isFiniteCoordinate(coordinate, index % 2 === 0 ? -180 : -90, index % 2 === 0 ? 180 : 90) &&
    Math.abs(coordinate - expected[index]) <= 0.000005,
  )
}

function splitTransitStopBounds(bounds: TransitStopBounds): readonly TransitStopBounds[] {
  const middleLongitude = (bounds.west + bounds.east) / 2
  const middleLatitude = (bounds.south + bounds.north) / 2
  return [
    { west: bounds.west, south: bounds.south, east: middleLongitude, north: middleLatitude },
    { west: middleLongitude, south: bounds.south, east: bounds.east, north: middleLatitude },
    { west: bounds.west, south: middleLatitude, east: middleLongitude, north: bounds.north },
    { west: middleLongitude, south: middleLatitude, east: bounds.east, north: bounds.north },
  ]
}

function isCoordinateWithinBounds(
  longitude: number,
  latitude: number,
  requestedBounds: TransitStopBounds,
): boolean {
  const west = Number(formatCoordinate(requestedBounds.west))
  const south = Number(formatCoordinate(requestedBounds.south))
  const east = Number(formatCoordinate(requestedBounds.east))
  const north = Number(formatCoordinate(requestedBounds.north))
  return longitude >= west && longitude <= east && latitude >= south && latitude <= north
}

function isValidTransitStopBounds(
  bounds: TransitStopBounds | null | undefined,
): bounds is TransitStopBounds {
  if (bounds === null || bounds === undefined) return false
  const { west, south, east, north } = bounds
  return (
    isFiniteCoordinate(west, -180, 180) &&
    isFiniteCoordinate(east, -180, 180) &&
    isFiniteCoordinate(south, -90, 90) &&
    isFiniteCoordinate(north, -90, 90) &&
    west < east && south < north &&
    east - west <= MAX_TRANSIT_STOPS_BBOX_SPAN_DEGREES &&
    north - south <= MAX_TRANSIT_STOPS_BBOX_SPAN_DEGREES
  )
}

function isFiniteCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isVehicleCategory(value: unknown): value is VehicleCategory {
  return typeof value === 'string' && VEHICLE_CATEGORIES.includes(value as VehicleCategory)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatCoordinate(value: number): string {
  return Number(value.toFixed(5)).toString()
}
