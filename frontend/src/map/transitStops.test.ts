import { describe, expect, it, vi } from 'vitest'
import { UNKNOWN_TRANSIT_COLOR } from '../ui/berlinTransitColors'
import {
  buildTransitStopsUrl,
  createTransitStopsFeatureCollection,
  fetchTransitStopsForBounds,
  getVisibleTransitStopModesForZoom,
  parseTransitStopsResponse,
  TRANSIT_MODE_SYMBOL_LAYER,
  TRANSIT_STATION_LAYER,
  TRANSIT_STATION_SYMBOL_LAYER,
  TRANSIT_STOP_LAYER,
  type TransitStop,
} from './transitStops'

const validStops = [
  {
    stop_id: 'station-1',
    name: 'Alexanderplatz',
    location_type: 1,
    lat: 52.5219,
    lon: 13.4132,
    modes: ['s_bahn', 'u_bahn'],
  },
  {
    stop_id: 'stop-1',
    name: null,
    location_type: 0,
    lat: 52.5221,
    lon: 13.4134,
    modes: ['bus'],
  },
]

const viewport = { west: 13.2, south: 52.3, east: 13.6, north: 52.7 }
const viewportBbox = [viewport.west, viewport.south, viewport.east, viewport.north]

describe('transit stop map data', () => {
  it('builds a bounded API request with stable coordinate precision', () => {
    expect(buildTransitStopsUrl(viewport, 'http://127.0.0.1:8000')).toBe(
      'http://127.0.0.1:8000/api/stops?bbox=13.2%2C52.3%2C13.6%2C52.7&limit=500',
    )
  })

  it.each([
    { ...viewport, west: 13.6, east: 13.2 },
    { ...viewport, east: 19 },
    { ...viewport, north: Number.NaN },
  ])('skips invalid or too-wide viewports: %o', bounds => {
    expect(buildTransitStopsUrl(bounds, 'http://127.0.0.1:8000')).toBeNull()
  })

  it('accepts valid stop and station features and rejects malformed payloads atomically', () => {
    const validResponse = { bbox: viewportBbox, stops: validStops }
    const parsed = parseTransitStopsResponse(validResponse, viewport)
    expect(parsed).toHaveLength(2)
    expect(parsed?.[0]).toMatchObject({ stop_id: 'station-1', location_type: 1, modes: ['u_bahn', 's_bahn'] })
    expect(parseTransitStopsResponse({ ...validResponse, stops: [{ ...validStops[0], lon: Infinity }] }, viewport)).toBeNull()
    expect(parseTransitStopsResponse({ ...validResponse, stops: [{ ...validStops[0] }, { ...validStops[0] }] }, viewport)).toBeNull()
    expect(parseTransitStopsResponse({ ...validResponse, stops: 'not-an-array' }, viewport)).toBeNull()
    expect(parseTransitStopsResponse({ stops: validStops }, viewport)).toBeNull()
    expect(parseTransitStopsResponse({ ...validResponse, bbox: [13.3, 52.3, 13.6, 52.7] }, viewport)).toBeNull()
  })

  it('rejects a stop outside a requested tile even when the response bbox matches', () => {
    const response = { bbox: viewportBbox, stops: [{ ...validStops[1], lon: 13.7 }] }

    expect(parseTransitStopsResponse(response, viewport)).toBeNull()
  })

  it('preserves WGS84 coordinate order and produces distinct station and stop badges', () => {
    const stops = parseTransitStopsResponse({ bbox: viewportBbox, stops: validStops }, viewport) as readonly TransitStop[]
    const collection = createTransitStopsFeatureCollection(stops)
    expect(collection.features).toHaveLength(2)
    expect(collection.features[0]).toMatchObject({
      id: 'station-1',
      geometry: { type: 'Point', coordinates: [13.4132, 52.5219] },
      properties: { location_type: 1, marker_text: 'SU', name: 'Alexanderplatz', primary_mode: 's_bahn' },
    })
    expect(collection.features[1]).toMatchObject({
      id: 'stop-1',
      geometry: { type: 'Point', coordinates: [13.4134, 52.5221] },
      properties: { location_type: 0, marker_text: 'B', name: null, primary_mode: 'bus' },
    })
  })

  it('gives Bus priority over Tram on a shared stop badge', () => {
    const stop = { ...validStops[1], modes: ['tram', 'bus'] }
    const parsed = parseTransitStopsResponse({ bbox: viewportBbox, stops: [stop] }, viewport) as readonly TransitStop[]
    const [feature] = createTransitStopsFeatureCollection(parsed).features

    expect(feature.properties).toMatchObject({ marker_text: 'BT', primary_mode: 'bus' })
  })

  it('keeps valid stops with no mode visible at the close zoom as neutral markers', () => {
    const stopWithoutMode = { ...validStops[1], modes: [] }
    const parsed = parseTransitStopsResponse({ bbox: viewportBbox, stops: [stopWithoutMode] }, viewport) as readonly TransitStop[]
    const feature = createTransitStopsFeatureCollection(parsed).features[0]
    const stationOpacity = (TRANSIT_STATION_LAYER.paint?.['circle-opacity'] ?? []) as unknown[]
    const stopOpacity = (TRANSIT_STOP_LAYER.paint?.['circle-opacity'] ?? []) as unknown[]
    const finalStationVisibility = JSON.stringify(stationOpacity[8])
    const finalStopVisibility = JSON.stringify(stopOpacity[8])

    expect(feature.properties).toMatchObject({ primary_mode: null, marker_text: '', marker_color: UNKNOWN_TRANSIT_COLOR })
    expect(finalStationVisibility).toContain('null')
    expect(finalStopVisibility).toContain('null')
  })

  it('reveals rail stations first, defers dense bus stops, and avoids overlapping stop labels', () => {
    const stationVisibility = TRANSIT_STATION_LAYER.paint?.['circle-opacity'] as unknown[]
    const stopVisibility = TRANSIT_STOP_LAYER.paint?.['circle-opacity'] as unknown[]

    expect(TRANSIT_STATION_LAYER.minzoom).toBe(10.5)
    expect(TRANSIT_STOP_LAYER.minzoom).toBe(13)
    expect(stationVisibility[0]).toBe('step')
    expect(stationVisibility[1]).toEqual(['zoom'])
    expect(stopVisibility[0]).toBe('step')
    expect(stopVisibility[1]).toEqual(['zoom'])
    expect(stationVisibility[3]).toBe(11.3)
    expect(stationVisibility[5]).toBe(14.4)
    expect(stationVisibility[7]).toBe(15.2)
    expect(stopVisibility[3]).toBe(13.6)
    expect(stopVisibility[5]).toBe(14.6)
    expect(stopVisibility[7]).toBe(15.4)
    expect(JSON.stringify(stopVisibility[6])).toContain('tram')
    expect(JSON.stringify(stopVisibility[6])).not.toContain('bus')
    expect(JSON.stringify(stopVisibility[8])).toContain('bus')

    const visibilityExpressions = [
      TRANSIT_STATION_LAYER.paint?.['circle-opacity'],
      TRANSIT_STATION_SYMBOL_LAYER.paint?.['text-opacity'],
      TRANSIT_STOP_LAYER.paint?.['circle-opacity'],
      TRANSIT_MODE_SYMBOL_LAYER.paint?.['text-opacity'],
    ]
    for (const expression of visibilityExpressions) {
      const step = expression as unknown[]
      expect(step[0]).toBe('step')
      expect(step[1]).toEqual(['zoom'])
      const zoomStops: number[] = []
      for (let index = 3; index < step.length; index += 2) {
        expect(typeof step[index]).toBe('number')
        zoomStops.push(step[index] as number)
      }
      for (let index = 1; index < zoomStops.length; index += 1) {
        expect(zoomStops[index]).toBeGreaterThan(zoomStops[index - 1])
      }
    }
    expect(TRANSIT_STATION_SYMBOL_LAYER.layout?.['text-allow-overlap']).toBe(false)
    expect(TRANSIT_STATION_SYMBOL_LAYER.layout?.['text-ignore-placement']).toBe(false)
    expect(TRANSIT_MODE_SYMBOL_LAYER.layout?.['text-allow-overlap']).toBe(false)
    expect(TRANSIT_MODE_SYMBOL_LAYER.layout?.['text-ignore-placement']).toBe(false)
    expect(JSON.stringify(TRANSIT_STATION_LAYER.paint?.['circle-radius'])).toContain('s_bahn')
    expect(JSON.stringify(TRANSIT_STATION_LAYER.paint?.['circle-radius'])).toContain('u_bahn')
  })

  it('subdivides saturated viewports and deduplicates stops on tile boundaries', async () => {
    const saturatedStations = Array.from({ length: 500 }, (_, index) => ({
      ...validStops[0],
      stop_id: `station-overflow-${index}`,
    }))
    const sharedBoundaryStation = { ...validStops[0], stop_id: 'shared-station', lon: 13.4, lat: 52.5 }
    const childStops = [
      [sharedBoundaryStation, { ...validStops[1], stop_id: 'platform-1', lon: 13.3, lat: 52.4 }],
      [sharedBoundaryStation, { ...validStops[1], stop_id: 'platform-2', lon: 13.5, lat: 52.4 }],
      [{ ...validStops[1], stop_id: 'platform-3', lon: 13.3, lat: 52.6 }],
      [{ ...validStops[0], stop_id: 'station-2', lon: 13.5, lat: 52.6 }],
    ]
    let requestIndex = 0
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const index = requestIndex++
      const requestUrl = new URL(String(input))
      const bbox = requestUrl.searchParams.get('bbox')?.split(',').map(Number)
      const stops = index === 0 ? saturatedStations : childStops[index - 1]
      return {
        ok: true,
        json: async () => ({ bbox, stops }),
      } as Response
    })

    const stops = await fetchTransitStopsForBounds(
      viewport,
      'http://127.0.0.1:8000',
      new AbortController().signal,
      fetcher,
    )

    expect(fetcher).toHaveBeenCalledTimes(5)
    expect(stops?.map(stop => stop.stop_id).sort()).toEqual([
      'platform-1', 'platform-2', 'platform-3', 'shared-station', 'station-2',
    ])
  })

  it('limits stop mode queries by zoom so overview viewports avoid fetching hidden bus/tram stops', () => {
    expect(getVisibleTransitStopModesForZoom(9.5)).toBe('none')
    expect(getVisibleTransitStopModesForZoom(10.8)).toEqual(['s_bahn'])
    expect(getVisibleTransitStopModesForZoom(12.6)).toEqual(['s_bahn', 'u_bahn', 'regional'])
    expect(getVisibleTransitStopModesForZoom(14.4)).toBe('all')
    expect(buildTransitStopsUrl(viewport, 'http://127.0.0.1:8000', ['s_bahn', 'u_bahn'])).toBe(
      'http://127.0.0.1:8000/api/stops?bbox=13.2%2C52.3%2C13.6%2C52.7&limit=500&modes=s_bahn%2Cu_bahn',
    )
  })
})
