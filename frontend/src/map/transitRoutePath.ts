import type { FeatureCollection, LineString } from 'geojson'
import type { GeoJSONSource, LineLayerSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { VEHICLE_CATEGORIES, type VehicleCategory } from '../realtime/vehiclePositions'
import { getBerlinTransitLineColor } from '../ui/berlinTransitColors'
import { READ_API_BASE_URL } from '../config'
import { MAX_SELECTED_ROUTE_DIRECTIONS } from './mapTypes'

export type SelectedRoutePathResponse = Readonly<{
  route_id: string
  route_short_name: string | null
  vehicle_category: VehicleCategory | null
  shapes: readonly Readonly<{
    shape_id: string
    trip_count: number
    geojson: Readonly<{
      type: 'LineString'
      coordinates: readonly (readonly [number, number])[]
    }>
  }>[]
}>

type SelectedRoutePathProperties = Readonly<{
  route_id: string
  shape_id: string
  trip_count: number
  route_color: string
}>

type SelectedRoutePathCollection = FeatureCollection<LineString, SelectedRoutePathProperties>

type SelectedRoutePathOverlayOptions = Readonly<{
  onUnavailable?: () => void
  onAvailable?: () => void
  onEmpty?: () => void
  onLoading?: () => void
  onUnsupported?: () => void
  beforeLayerId?: string
}>

type SelectedRoutePathOverlayHandle = Readonly<{
  setRoute: (routeId: string | null) => void
  setRoutes: (routeIds: readonly string[]) => void
  retry: () => void
  dispose: () => void
}>

export const SELECTED_ROUTE_PATH_SOURCE = 'selected-route-path'
export const SELECTED_ROUTE_PATH_LAYER_ID = 'selected-route-path-line'

const EMPTY_ROUTE_PATH: SelectedRoutePathCollection = {
  type: 'FeatureCollection',
  features: [],
}

export const SELECTED_ROUTE_PATH_LAYER: LineLayerSpecification = {
  id: SELECTED_ROUTE_PATH_LAYER_ID,
  type: 'line',
  source: SELECTED_ROUTE_PATH_SOURCE,
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: {
    'line-color': ['get', 'route_color'],
    'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 7],
    'line-opacity': 0.96,
    'line-blur': 0.25,
  },
}

export function buildSelectedRoutePathUrl(routeId: string, apiBaseUrl: string): string | null {
  if (!isSafeRoutePathId(routeId)) return null
  try {
    const base = new URL(apiBaseUrl)
    if ((base.protocol !== 'http:' && base.protocol !== 'https:') || base.username || base.password || base.search || base.hash) {
      return null
    }
    const basePath = base.pathname.replace(/\/+$/, '')
    return new URL(`${basePath}/api/routes/${encodeURIComponent(routeId)}/path`, base.origin).toString()
  } catch {
    return null
  }
}

export function parseSelectedRoutePathResponse(
  value: unknown,
  requestedRouteId: string,
): SelectedRoutePathCollection | null {
  if (!isRecord(value) || value.route_id !== requestedRouteId || typeof value.route_short_name !== 'string' && value.route_short_name !== null) {
    return null
  }
  const category = value.vehicle_category
  if (category !== null && !isVehicleCategory(category)) return null
  if (!Array.isArray(value.shapes)) return null

  const color = getBerlinTransitLineColor(value.route_short_name, category)
  const features: SelectedRoutePathCollection['features'] = []
  for (const candidate of value.shapes) {
    if (!isRecord(candidate) || typeof candidate.shape_id !== 'string' || candidate.shape_id.trim().length === 0 ||
        !Number.isSafeInteger(candidate.trip_count) || (candidate.trip_count as number) < 0 ||
        !isRecord(candidate.geojson) || candidate.geojson.type !== 'LineString' ||
        !Array.isArray(candidate.geojson.coordinates) || candidate.geojson.coordinates.length < 2) {
      return null
    }
    const coordinates: [number, number][] = []
    for (const coordinate of candidate.geojson.coordinates) {
      if (!Array.isArray(coordinate) || coordinate.length !== 2 ||
          !isFiniteCoordinate(coordinate[0], -180, 180) || !isFiniteCoordinate(coordinate[1], -90, 90)) {
        return null
      }
      coordinates.push([coordinate[0], coordinate[1]])
    }
    features.push({
      type: 'Feature',
      id: `${requestedRouteId}:${candidate.shape_id}`,
      geometry: { type: 'LineString', coordinates },
      properties: {
        route_id: requestedRouteId,
        shape_id: candidate.shape_id,
        trip_count: candidate.trip_count as number,
        route_color: color,
      },
    })
  }
  return { type: 'FeatureCollection', features }
}

export async function fetchSelectedRoutePath(
  routeId: string,
  apiBaseUrl: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<SelectedRoutePathCollection | null> {
  if (signal.aborted) return null
  const url = buildSelectedRoutePathUrl(routeId, apiBaseUrl)
  if (url === null) return null
  try {
    const response = await fetcher(url, { signal, headers: { Accept: 'application/json' } })
    if (!response.ok || signal.aborted) return null
    const payload: unknown = await response.json()
    if (signal.aborted) return null
    return parseSelectedRoutePathResponse(payload, routeId)
  } catch {
    return null
  }
}

export function installSelectedRoutePathOverlay(
  map: MapLibreMap,
  initialRouteIds: string | readonly string[] | null,
  apiBaseUrl = READ_API_BASE_URL,
  options: SelectedRoutePathOverlayOptions = {},
): SelectedRoutePathOverlayHandle {
  const { onUnavailable, onAvailable, onEmpty, onLoading, onUnsupported, beforeLayerId } = options
  map.addSource(SELECTED_ROUTE_PATH_SOURCE, { type: 'geojson', data: EMPTY_ROUTE_PATH })
  try {
    map.addLayer(SELECTED_ROUTE_PATH_LAYER, beforeLayerId)
  } catch (error) {
    try { map.removeSource(SELECTED_ROUTE_PATH_SOURCE) } catch { /* map may be tearing down */ }
    throw error
  }

  let disposed = false
  let selectedRouteIds: string[] = []
  const requests = new Map<string, AbortController>()
  const pathCache = new Map<string, SelectedRoutePathCollection>()
  const failedRoutes = new Set<string>()
  const source = () => map.getSource(SELECTED_ROUTE_PATH_SOURCE) as GeoJSONSource | undefined

  const updateSource = () => {
    const features = selectedRouteIds.flatMap(routeId => pathCache.get(routeId)?.features ?? [])
    try {
      source()?.setData({ type: 'FeatureCollection', features })
    } catch {
      onUnavailable?.()
    }
  }

  const notifyStatus = () => {
    if (selectedRouteIds.length === 0) {
      onAvailable?.()
      return
    }
    if (selectedRouteIds.length > MAX_SELECTED_ROUTE_DIRECTIONS || selectedRouteIds.some(routeId => !isSafeRoutePathId(routeId))) {
      onUnsupported?.()
      return
    }
    if (requests.size > 0) {
      onLoading?.()
      return
    }
    if (selectedRouteIds.some(routeId => failedRoutes.has(routeId))) {
      onUnavailable?.()
      return
    }
    if (selectedRouteIds.some(routeId => pathCache.get(routeId)?.features.length === 0)) {
      onEmpty?.()
      return
    }
    onAvailable?.()
  }

  const requestRoutePath = (routeId: string) => {
    const controller = new AbortController()
    requests.set(routeId, controller)
    void fetchSelectedRoutePath(routeId, apiBaseUrl, controller.signal)
      .then(collection => {
        if (disposed || controller.signal.aborted || requests.get(routeId) !== controller) return
        requests.delete(routeId)
        if (collection === null) {
          failedRoutes.add(routeId)
        } else {
          pathCache.set(routeId, collection)
          failedRoutes.delete(routeId)
        }
        updateSource()
        notifyStatus()
      })
      .catch(() => {
        if (disposed || controller.signal.aborted || requests.get(routeId) !== controller) return
        requests.delete(routeId)
        failedRoutes.add(routeId)
        updateSource()
        notifyStatus()
      })
  }

  const setRoutes = (routeIds: readonly string[]) => {
    if (disposed) return
    const nextRouteIds = [...new Set(routeIds)]
    if (nextRouteIds.length === selectedRouteIds.length &&
        nextRouteIds.every((routeId, index) => routeId === selectedRouteIds[index])) return

    selectedRouteIds = nextRouteIds
    const selectedRouteIdSet = new Set(nextRouteIds)
    for (const [routeId, controller] of requests) {
      if (!selectedRouteIdSet.has(routeId)) {
        controller.abort()
        requests.delete(routeId)
        failedRoutes.delete(routeId)
      }
    }
    updateSource()
    if (nextRouteIds.length > MAX_SELECTED_ROUTE_DIRECTIONS || nextRouteIds.some(routeId => !isSafeRoutePathId(routeId))) {
      for (const controller of requests.values()) controller.abort()
      requests.clear()
      updateSource()
      onUnsupported?.()
      return
    }
    for (const routeId of nextRouteIds) {
      if (!pathCache.has(routeId) && !failedRoutes.has(routeId) && !requests.has(routeId)) {
        requestRoutePath(routeId)
      }
    }
    notifyStatus()
  }

  const setRoute = (routeId: string | null) => {
    setRoutes(routeId === null ? [] : [routeId])
  }

  const retry = () => {
    if (disposed || selectedRouteIds.length === 0 ||
        selectedRouteIds.length > MAX_SELECTED_ROUTE_DIRECTIONS ||
        selectedRouteIds.some(routeId => !isSafeRoutePathId(routeId))) return
    const retryIds = selectedRouteIds.filter(routeId => failedRoutes.has(routeId) || !pathCache.has(routeId))
    for (const routeId of retryIds) {
      failedRoutes.delete(routeId)
      const activeRequest = requests.get(routeId)
      activeRequest?.abort()
      requests.delete(routeId)
      requestRoutePath(routeId)
    }
    notifyStatus()
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const controller of requests.values()) controller.abort()
    requests.clear()
  }

  setRoutes(typeof initialRouteIds === 'string' ? [initialRouteIds] : initialRouteIds ?? [])
  return { setRoute, setRoutes, retry, dispose }
}

const ROUTE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

function isSafeRoutePathId(routeId: string): boolean {
  return routeId !== '.' && routeId !== '..' && ROUTE_ID_PATTERN.test(routeId)
}

function isVehicleCategory(value: unknown): value is VehicleCategory {
  return typeof value === 'string' && VEHICLE_CATEGORIES.includes(value as VehicleCategory)
}

function isFiniteCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
