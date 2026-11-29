import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import {
  buildSelectedRoutePathUrl,
  fetchSelectedRoutePath,
  installSelectedRoutePathOverlay,
  parseSelectedRoutePathResponse,
  SELECTED_ROUTE_PATH_LAYER,
  SELECTED_ROUTE_PATH_SOURCE,
  type SelectedRoutePathResponse,
} from './transitRoutePath'

const routePath: SelectedRoutePathResponse = {
  route_id: 'route-s41',
  route_short_name: 'S41',
  vehicle_category: 's_bahn',
  shapes: [{
    shape_id: 'shape-s41',
    trip_count: 12,
    geojson: { type: 'LineString', coordinates: [[13.35, 52.5], [13.4, 52.52], [13.45, 52.54]] },
  }],
}

describe('selected route path', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds a read-only route path URL for the selected route ID', () => {
    expect(buildSelectedRoutePathUrl('route-s41', 'http://127.0.0.1:8001')).toBe(
      'http://127.0.0.1:8001/api/routes/route-s41/path',
    )
    expect(buildSelectedRoutePathUrl('', 'http://127.0.0.1:8001')).toBeNull()
    expect(buildSelectedRoutePathUrl('..', 'http://127.0.0.1:8001')).toBeNull()
    expect(buildSelectedRoutePathUrl('.', 'http://127.0.0.1:8001')).toBeNull()
    expect(buildSelectedRoutePathUrl('route.1', 'http://127.0.0.1:8001')).toBe(
      'http://127.0.0.1:8001/api/routes/route.1/path',
    )
    expect(buildSelectedRoutePathUrl('route-s41', 'file:///tmp/map')).toBeNull()
  })

  it('creates colored GeoJSON lines only for the requested route', () => {
    const collection = parseSelectedRoutePathResponse(routePath, 'route-s41')

    expect(collection).not.toBeNull()
    expect(collection?.features).toHaveLength(1)
    expect(collection?.features[0].geometry.coordinates).toEqual(routePath.shapes[0].geojson.coordinates)
    expect(collection?.features[0].properties).toMatchObject({
      route_id: 'route-s41', shape_id: 'shape-s41', trip_count: 12, route_color: '#ad5937',
    })
    expect(parseSelectedRoutePathResponse(routePath, 'route-u8')).toBeNull()
  })

  it('rejects malformed shape coordinates instead of drawing a partial or invalid path', () => {
    expect(parseSelectedRoutePathResponse({
      ...routePath,
      shapes: [{
        ...routePath.shapes[0],
        geojson: { type: 'LineString', coordinates: [[13.4, 52.5], [181, 52.6]] },
      }],
    }, 'route-s41')).toBeNull()
  })

  it('colors the line by route data and makes it visible above the basemap', () => {
    expect(SELECTED_ROUTE_PATH_LAYER.paint?.['line-color']).toEqual(['get', 'route_color'])
    expect(SELECTED_ROUTE_PATH_LAYER.paint?.['line-width']).toBeTruthy()
  })

  it('installs the selected route as a colored MapLibre GeoJSON line', async () => {
    const source = { setData: vi.fn() }
    const mapMock = {
      addSource: vi.fn(),
      addLayer: vi.fn(),
      getSource: vi.fn(() => source),
      removeSource: vi.fn(),
    }
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      json: async () => routePath,
    }) as Response)
    vi.stubGlobal('fetch', fetcher as typeof fetch)
    const onUnavailable = vi.fn()
    const onAvailable = vi.fn()
    const loaded = new Promise<void>(resolve => onAvailable.mockImplementation(resolve))
    const overlay = installSelectedRoutePathOverlay(
      mapMock as unknown as MapLibreMap,
      'route-s41',
      'http://127.0.0.1:8001',
      { onUnavailable, onAvailable },
    )

    await loaded
    expect(mapMock.addSource).toHaveBeenCalledWith(SELECTED_ROUTE_PATH_SOURCE, expect.objectContaining({ type: 'geojson' }))
    expect(mapMock.addLayer).toHaveBeenCalledWith(SELECTED_ROUTE_PATH_LAYER, undefined)
    expect(String(fetcher.mock.calls[0][0])).toBe('http://127.0.0.1:8001/api/routes/route-s41/path')
    expect(source.setData).toHaveBeenLastCalledWith(expect.objectContaining({
      features: [expect.objectContaining({ properties: expect.objectContaining({ route_color: '#ad5937' }) })],
    }))
    expect(onUnavailable).not.toHaveBeenCalled()
    overlay.dispose()
  })

  it('reports a successful response with no shapes as empty geometry, not as a rendered path', async () => {
    const source = { setData: vi.fn() }
    const mapMock = {
      addSource: vi.fn(), addLayer: vi.fn(), getSource: vi.fn(() => source), removeSource: vi.fn(),
    }
    const onEmpty = vi.fn()
    const onAvailable = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ ...routePath, shapes: [] }),
    }) as Response))
    const overlay = installSelectedRoutePathOverlay(
      mapMock as unknown as MapLibreMap,
      'route-s41',
      'http://127.0.0.1:8001',
      { onEmpty, onAvailable },
    )

    await new Promise(resolve => setTimeout(resolve, 0))
    expect(onEmpty).toHaveBeenCalledTimes(1)
    expect(onAvailable).not.toHaveBeenCalled()
    expect(source.setData).toHaveBeenLastCalledWith(expect.objectContaining({ features: [] }))
    overlay.dispose()
  })

  it('retries the same selected route after its previous request failed', async () => {
    let attempts = 0
    const source = { setData: vi.fn() }
    const mapMock = {
      addSource: vi.fn(), addLayer: vi.fn(), getSource: vi.fn(() => source), removeSource: vi.fn(),
    }
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => {
      attempts += 1
      return attempts === 1
        ? { ok: false, json: async () => ({}) } as Response
        : { ok: true, json: async () => routePath } as Response
    })
    vi.stubGlobal('fetch', fetcher as typeof fetch)
    const onUnavailable = vi.fn()
    const onAvailable = vi.fn()
    const failed = new Promise<void>(resolve => onUnavailable.mockImplementationOnce(resolve))
    const recovered = new Promise<void>(resolve => onAvailable.mockImplementationOnce(resolve))
    const overlay = installSelectedRoutePathOverlay(
      mapMock as unknown as MapLibreMap,
      'route-s41',
      'http://127.0.0.1:8001',
      { onUnavailable, onAvailable },
    )

    await failed
    const retry = overlay.retry
    expect(retry).toEqual(expect.any(Function))
    retry()
    await recovered

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(source.setData).toHaveBeenLastCalledWith(expect.objectContaining({ features: [expect.any(Object)] }))
    overlay.dispose()
  })

  it('reports dot-only route IDs as unsupported without requesting a normalized path', () => {
    const source = { setData: vi.fn() }
    const mapMock = {
      addSource: vi.fn(), addLayer: vi.fn(), getSource: vi.fn(() => source), removeSource: vi.fn(),
    }
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const onUnsupported = vi.fn()
    const overlay = installSelectedRoutePathOverlay(
      mapMock as unknown as MapLibreMap,
      '..',
      'http://127.0.0.1:8001',
      { onUnsupported },
    )

    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(fetcher).not.toHaveBeenCalled()
    overlay.retry()
    expect(fetcher).not.toHaveBeenCalled()
    overlay.dispose()
  })

  it('combines the route geometries for several selected lines in one GeoJSON source', async () => {
    const u2Path: SelectedRoutePathResponse = {
      route_id: 'route-u2',
      route_short_name: 'U2',
      vehicle_category: 'u_bahn',
      shapes: [{
        shape_id: 'shape-u2',
        trip_count: 8,
        geojson: { type: 'LineString', coordinates: [[13.1, 52.4], [13.2, 52.45]] },
      }],
    }
    const source = { setData: vi.fn() }
    const mapMock = {
      addSource: vi.fn(), addLayer: vi.fn(), getSource: vi.fn(() => source), removeSource: vi.fn(),
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => ({
      ok: true,
      json: async () => new URL(String(input)).pathname.includes('route-u2') ? u2Path : routePath,
    }) as Response)
    vi.stubGlobal('fetch', fetcher as typeof fetch)
    const onAvailable = vi.fn()
    const loaded = new Promise<void>(resolve => onAvailable.mockImplementation(resolve))
    const overlay = installSelectedRoutePathOverlay(
      mapMock as unknown as MapLibreMap,
      null,
      'http://127.0.0.1:8001',
      { onAvailable },
    )

    overlay.setRoutes(['route-s41', 'route-u2'])
    await loaded

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(source.setData.mock.lastCall?.[0].features.map((feature: { properties: { route_id: string } }) => feature.properties.route_id))
      .toEqual(['route-s41', 'route-u2'])
    overlay.dispose()
  })

  it('does not accept a result after its request was aborted', async () => {
    const controller = new AbortController()
    const fetcher = vi.fn(async () => ({
      ok: true,
      json: async () => routePath,
    }) as Response)
    controller.abort()

    await expect(fetchSelectedRoutePath('route-s41', 'http://127.0.0.1:8001', controller.signal, fetcher)).resolves.toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
