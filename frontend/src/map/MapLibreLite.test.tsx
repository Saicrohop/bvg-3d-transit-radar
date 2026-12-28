// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { I18nProvider } from '../i18n'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { urbanContextStyleFixture } from '../test/urbanContextStyleFixture'

const mapStyles = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8')

const runtime = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  listeners: new Map<string, (...args: never[]) => void>(),
  source: { setData: vi.fn() },
  stopSource: { setData: vi.fn() },
  bounds: { west: 13.2, south: 52.3, east: 13.6, north: 52.7 },
  addSource: vi.fn(), addLayer: vi.fn(), remove: vi.fn(), easeTo: vi.fn(),
  construct: vi.fn(), addControl: vi.fn(), off: vi.fn(),
  query: vi.fn(), setPaintProperty: vi.fn(),
}))
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor(options: Record<string, unknown>) { runtime.construct(); runtime.options.push(options) }
    addControl = runtime.addControl
    addSource = runtime.addSource
    addLayer = runtime.addLayer
    getStyle() { return urbanContextStyleFixture }
    getLayer(id: string) { return runtime.addLayer.mock.calls.find(([layer]) => layer.id === id)?.[0] }
    setPaintProperty = runtime.setPaintProperty
    getSource(sourceId?: string) { return sourceId === 'transit-stops' ? runtime.stopSource : runtime.source }
    getBounds() { return {
      getWest: () => runtime.bounds.west,
      getSouth: () => runtime.bounds.south,
      getEast: () => runtime.bounds.east,
      getNorth: () => runtime.bounds.north,
    } }
    on(event: string, callback: (...args: never[]) => void) { runtime.listeners.set(event, callback); return this }
    off = runtime.off
    remove = runtime.remove
    easeTo = runtime.easeTo
    queryRenderedFeatures = runtime.query
  }, NavigationControl: class {},
} }))
// A runtime import of Deck in Lite would fail this test before rendering.
vi.mock('@deck.gl/mapbox', () => { throw new Error('Deck must not load in Lite') })
import { MapLibreLite } from './MapLibreLite'
import { LanguageSelector } from '../ui/LanguageSelector'

const vehicle = createEstimatedVehiclePosition()
beforeEach(() => {
  runtime.options = []
  runtime.listeners.clear()
  runtime.bounds = { west: 13.2, south: 52.3, east: 13.6, north: 52.7 }
  vi.resetAllMocks()
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const bbox = new URL(input).searchParams.get('bbox')?.split(',').map(Number)
    return { ok: true, json: async () => ({ bbox, stops: [] }) }
  }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('MapLibre Lite lifecycle (mocked renderer)', () => {
  it('slides the existing GeoJSON vehicle source for 15 seconds and clears missing trips immediately', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const view = render(<MapLibreLite vehicles={[vehicle]} />)
    act(() => runtime.listeners.get('load')?.())
    const moved = { ...vehicle, longitude: vehicle.longitude + 0.01 }
    view.rerender(<MapLibreLite vehicles={[moved]} />)
    const longitude = () => runtime.source.setData.mock.lastCall?.[0].features[0]?.geometry.coordinates[0]
    expect(longitude()).toBe(vehicle.longitude)
    act(() => vi.advanceTimersByTime(15_000 / 2))
    expect(longitude()).toBeCloseTo((vehicle.longitude + moved.longitude) / 2)
    act(() => vi.advanceTimersByTime(15_000 / 2))
    expect(longitude()).toBe(moved.longitude)
    expect(runtime.construct).toHaveBeenCalledTimes(1)
    view.rerender(<MapLibreLite vehicles={[]} />)
    expect(runtime.source.setData.mock.lastCall?.[0].features).toEqual([])
    view.unmount()
  })

  it('changes the language without creating the map again or sending it new data', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    render(<I18nProvider locale="en"><LanguageSelector /><MapLibreLite vehicles={[vehicle]} selectedRouteId={vehicle.route_id} /></I18nProvider>)
    act(() => runtime.listeners.get('load')?.())
    act(() => runtime.listeners.get('error')?.())
    const element = screen.getByLabelText('Map of Berlin with estimated vehicle positions')
    const activity = () => [
      runtime.construct, runtime.remove, runtime.addSource, runtime.addLayer, runtime.addControl, runtime.easeTo,
      runtime.source.setData, runtime.setPaintProperty, vi.mocked(fetch),
    ].map(mock => mock.mock.calls.length)
    const before = activity()
    expect(before[0]).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: 'Deutsch' }))

    expect(screen.getByLabelText('Karte von Berlin mit geschätzten Fahrzeugpositionen')).toBe(element)
    expect(screen.getByText('Einige Teile der Karte wurden nicht geladen. Die Seitenleisten funktionieren weiter.')).toBeTruthy()
    expect(activity()).toEqual(before)
  })

  it('applies urban-context paint only at load and keeps Lite free of extrusions', () => {
    const view = render(<MapLibreLite vehicles={[vehicle]} />)
    act(() => runtime.listeners.get('load')?.())
    expect(runtime.setPaintProperty).toHaveBeenCalledWith('landcover', 'fill-color', expect.any(Array))
    expect(runtime.setPaintProperty).toHaveBeenCalledWith('water', 'fill-color', '#174b63')
    expect(runtime.addLayer.mock.calls.some(([layer]) => layer.type === 'fill-extrusion')).toBe(false)
    const paintCalls = runtime.setPaintProperty.mock.calls.length
    view.rerender(<MapLibreLite vehicles={[]} />)
    expect(runtime.setPaintProperty).toHaveBeenCalledTimes(paintCalls)
    view.unmount()
  })

  it('retains vehicles and the map if optional urban styling fails', () => {
    runtime.setPaintProperty.mockImplementationOnce(() => { throw new Error('synthetic styling failure') })
    const view = render(<MapLibreLite vehicles={[vehicle]} />)
    act(() => runtime.listeners.get('load')?.())
    expect(screen.getByText(/Some parts of the map did not load/)).toBeTruthy()
    expect(runtime.addSource.mock.calls.some(([id]) => id === 'estimated-vehicles-lite')).toBe(true)
    expect(runtime.remove).not.toHaveBeenCalled()
    view.unmount()
  })

  it('waits when a late adapter mounts hidden and preserves context-loss failure across visibility changes', () => {
    let visibility: DocumentVisibilityState = 'hidden'
    const getter = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    try {
      const view = render(<MapLibreLite vehicles={[vehicle]} />)
      expect(runtime.options).toHaveLength(0)
      act(() => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')) })
      expect(runtime.options).toHaveLength(1)
      act(() => runtime.listeners.get('load')?.())
      act(() => runtime.listeners.get('webglcontextlost')?.())
      expect(runtime.remove).toHaveBeenCalledTimes(1)
      act(() => { visibility = 'hidden'; document.dispatchEvent(new Event('visibilitychange')) })
      act(() => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')) })
      expect(runtime.options).toHaveLength(1)
      expect(screen.getByRole('alert').textContent).toContain('graphics problem')
      view.unmount()
      expect(runtime.remove).toHaveBeenCalledTimes(1)
    } finally {
      cleanup()
      getter.mockRestore()
    }
  })
  it.each(['construct', 'addControl'] as const)('contains early %s failure without leaking or retrying', operation => {
    runtime[operation].mockImplementationOnce(() => { throw new Error(`${operation} failed`) })
    const shellAction = vi.fn()
    const shell = (vehicles = [vehicle]) => <>
      <button onClick={shellAction}>Shell action</button>
      <MapLibreLite vehicles={vehicles} />
    </>
    const view = render(shell())
    expect(screen.getByRole('alert').textContent).toContain('Choose “No map”')
    expect(screen.queryByLabelText('Map of Berlin with estimated vehicle positions')).toBeNull()
    act(() => screen.getByRole('button', { name: 'Shell action' }).click())
    expect(shellAction).toHaveBeenCalledTimes(1)
    expect(runtime.remove).toHaveBeenCalledTimes(operation === 'construct' ? 0 : 1)
    view.rerender(shell([]))
    view.unmount()
    expect(runtime.construct).toHaveBeenCalledTimes(1)
    expect(runtime.addSource).not.toHaveBeenCalled()
    expect(runtime.remove).toHaveBeenCalledTimes(operation === 'construct' ? 0 : 1)
  })

  it.each(['addSource', 'addLayer', 'easeTo'] as const)(
    'contains asynchronous %s initialization failure and immediately retires the renderer',
    operation => {
      if (operation === 'addLayer') {
        runtime.addLayer.mockImplementation(layer => {
          if (layer.id === 'estimated-vehicles-lite-points') throw new Error('vehicle layer failed')
        })
      } else {
        runtime[operation].mockImplementationOnce(() => { throw new Error(`${operation} failed`) })
      }
      const select = vi.fn(), shellAction = vi.fn()
      const target = { longitude: 13.4, latitude: 52.5, requestId: 1 }
      const shell = (vehicles = [vehicle], requestId = 1) => <>
        <button onClick={shellAction}>Shell action</button>
        <MapLibreLite vehicles={vehicles} cameraTarget={{ ...target, requestId }} onVehicleSelect={select} />
      </>
      const view = render(shell())
      expect(() => act(() => {
        runtime.listeners.get('load')?.()
        // Disposal must happen in the callback, not wait for React cleanup.
        expect(runtime.remove).toHaveBeenCalledTimes(1)
      })).not.toThrow()
      expect(screen.getByRole('alert').textContent).toContain('Choose “No map”')
      expect(screen.queryByLabelText('Map of Berlin with estimated vehicle positions')).toBeNull()
      act(() => screen.getByRole('button', { name: 'Shell action' }).click())
      expect(shellAction).toHaveBeenCalledTimes(1)
      const initializationCalls = [runtime.addSource.mock.calls.length, runtime.addLayer.mock.calls.length, runtime.easeTo.mock.calls.length]

      view.rerender(shell([], 2))
      expect(runtime.source.setData).not.toHaveBeenCalled()
      act(() => {
        runtime.listeners.get('load')?.()
        runtime.listeners.get('click')?.(...[{ point: { x: 1, y: 2 } }] as never[])
        runtime.listeners.get('error')?.()
        runtime.listeners.get('webglcontextlost')?.()
      })
      expect([runtime.addSource.mock.calls.length, runtime.addLayer.mock.calls.length, runtime.easeTo.mock.calls.length]).toEqual(initializationCalls)
      expect(runtime.query).not.toHaveBeenCalled()
      expect(select).not.toHaveBeenCalled()
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.getByRole('alert').textContent).not.toContain('graphics problem')
      expect(runtime.options).toHaveLength(1)
      view.unmount()
      expect(runtime.remove).toHaveBeenCalledTimes(1)
    },
  )

  it('uses the latest pick callback and camera target but never reissues the same target for a snapshot update', () => {
    const select = vi.fn(), nextSelect = vi.fn()
    const target = { longitude: 13.4, latitude: 52.5, requestId: 1 }
    const view = render(<MapLibreLite vehicles={[vehicle]} onVehicleSelect={select} cameraTarget={target} />)
    act(() => runtime.listeners.get('load')?.())
    expect(runtime.easeTo).toHaveBeenCalledTimes(1)
    expect(runtime.easeTo.mock.lastCall?.[0]).toMatchObject({ center: [13.4, 52.5], pitch: 0 })
    runtime.query.mockReturnValue([{ properties: { trip_id: vehicle.trip_id } }])
    act(() => runtime.listeners.get('click')?.(...[{ point: { x: 1, y: 2 } }] as never[]))
    expect(select).toHaveBeenCalledWith(vehicle.trip_id)
    view.rerender(<MapLibreLite vehicles={[vehicle]} onVehicleSelect={nextSelect} cameraTarget={{ ...target }} />)
    act(() => runtime.listeners.get('click')?.(...[{ point: { x: 1, y: 2 } }] as never[]))
    expect(nextSelect).toHaveBeenCalledWith(vehicle.trip_id)
    expect(runtime.easeTo).toHaveBeenCalledTimes(1)
    view.rerender(<MapLibreLite vehicles={[]} cameraTarget={{ ...target, requestId: 2 }} reducedMotion />)
    expect(runtime.easeTo.mock.lastCall?.[0].duration).toBe(0)
    act(() => runtime.listeners.get('click')?.(...[{ point: { x: 1, y: 2 } }] as never[]))
    expect(nextSelect).toHaveBeenCalledTimes(1)
  })

  it('warns on resource failure and stops the map after context loss without losing the shell', () => {
    render(<MapLibreLite vehicles={[vehicle]} />)
    act(() => runtime.listeners.get('error')?.())
    expect(screen.getByRole('status').textContent).toContain('parts of the map')
    expect(runtime.remove).not.toHaveBeenCalled()
    act(() => runtime.listeners.get('webglcontextlost')?.())
    expect(screen.getByRole('alert').textContent).toContain('graphics problem')
    expect(runtime.remove).toHaveBeenCalledTimes(1)
    act(() => runtime.listeners.get('load')?.())
    expect(runtime.addSource).not.toHaveBeenCalled()
  })

  it('starts top-down at capped pixel ratio, applies latest authoritative data after load and releases resources', () => {
    const view = render(<MapLibreLite vehicles={[vehicle]} />)
    expect(runtime.options[0]).toMatchObject({ pitch: 0, maxPitch: 0, touchPitch: false, pixelRatio: 1 })
    const next = { ...vehicle, trip_id: 'new' }
    view.rerender(<MapLibreLite vehicles={[next]} />)
    act(() => runtime.listeners.get('load')?.())
    const vehicleSource = runtime.addSource.mock.calls.find(([id]) => id === 'estimated-vehicles-lite')
    expect(vehicleSource?.[1].data.features[0].id).toBe('new')
    const vehicleLayer = runtime.addLayer.mock.calls.find(([layer]) => layer.id === 'estimated-vehicles-lite-points')
    expect(vehicleLayer?.[0].type).toBe('circle')
    expect(runtime.addLayer.mock.calls.every(([layer]) => layer.type !== 'fill-extrusion')).toBe(true)
    view.rerender(<MapLibreLite vehicles={[]} />)
    expect(runtime.source.setData.mock.lastCall?.[0].features).toEqual([])
    expect(runtime.options).toHaveLength(1)
    const sourceCallCount = runtime.addSource.mock.calls.length
    view.unmount()
    expect(runtime.remove).toHaveBeenCalledTimes(1)
    act(() => runtime.listeners.get('load')?.())
    expect(runtime.addSource).toHaveBeenCalledTimes(sourceCallCount)
  })

  it('shows several selected routes and loads all of their paths in Lite', async () => {
    const bus100 = createEstimatedVehiclePosition({ trip_id: 'bus100', route_id: 'route-100', route_short_name: '100', vehicle_category: 'bus' })
    const u2 = createEstimatedVehiclePosition({ trip_id: 'u2', route_id: 'route-u2', route_short_name: 'U2', vehicle_category: 'u_bahn' })
    const other = createEstimatedVehiclePosition({ trip_id: 's41', route_id: 'route-s41', route_short_name: 'S41' })
    const pathFor = (routeId: string, routeShortName: string, category: string) => ({
      route_id: routeId,
      route_short_name: routeShortName,
      vehicle_category: category,
      shapes: [{ shape_id: `shape-${routeShortName}`, trip_count: 1, geojson: { type: 'LineString', coordinates: [[13.4, 52.5], [13.41, 52.51]] } }],
    })
    const fetcher = vi.fn(async (input: string) => {
      const url = new URL(input)
      if (url.pathname.endsWith('/path')) {
        if (url.pathname.includes('route-100')) return { ok: true, json: async () => pathFor('route-100', '100', 'bus') }
        return { ok: true, json: async () => pathFor('route-u2', 'U2', 'u_bahn') }
      }
      const bbox = url.searchParams.get('bbox')?.split(',').map(Number)
      return { ok: true, json: async () => ({ bbox, stops: [] }) }
    })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<MapLibreLite vehicles={[bus100, u2, other]} selectedRouteIds={['route-100', 'route-u2']} />)
    act(() => runtime.listeners.get('load')?.())

    const vehicleData = runtime.addSource.mock.calls.find(([id]) => id === 'estimated-vehicles-lite')?.[1].data
    expect(vehicleData.features.map((feature: { properties: { is_highlighted: boolean } }) => feature.properties.is_highlighted))
      .toEqual([true, true, false])
    await waitFor(() => expect(fetcher.mock.calls.filter(([input]) => new URL(input).pathname.endsWith('/path'))).toHaveLength(2))
    expect(runtime.source.setData.mock.lastCall?.[0].features.map((feature: { properties: { route_id: string } }) => feature.properties.route_id))
      .toEqual(['route-100', 'route-u2'])
    view.unmount()
  })

  it('fetches viewport stops and draws station, stop, and mode-badge layers', async () => {
    const fetchStops = vi.fn(async (input: string, _init?: RequestInit) => {
      const bbox = new URL(input).searchParams.get('bbox')?.split(',').map(Number)
      return {
        ok: true,
        json: async () => ({
          bbox,
          stops: [
            { stop_id: 'station-1', name: 'Alexanderplatz', location_type: 1, lat: 52.5219, lon: 13.4132, modes: ['s_bahn', 'u_bahn'] },
            { stop_id: 'stop-1', name: 'S+U Alexanderplatz', location_type: 0, lat: 52.5221, lon: 13.4134, modes: ['bus'] },
          ],
        }),
      }
    })
    vi.stubGlobal('fetch', fetchStops)

    const view = render(<MapLibreLite vehicles={[]} />)
    act(() => runtime.listeners.get('load')?.())

    await waitFor(() => expect(fetchStops).toHaveBeenCalledTimes(1))
    const requestUrl = new URL(fetchStops.mock.calls[0][0] as string)
    expect(requestUrl.pathname).toBe('/api/stops')
    expect(requestUrl.searchParams.get('bbox')).toBe('13.2,52.3,13.6,52.7')
    expect(requestUrl.searchParams.get('limit')).toBe('500')
    expect(runtime.addSource).toHaveBeenCalledWith('transit-stops', expect.objectContaining({ type: 'geojson' }))
    expect(runtime.addLayer.mock.calls.map(([layer]) => layer)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'transit-station-icons', type: 'circle' }),
      expect.objectContaining({ id: 'transit-stop-icons', type: 'circle' }),
      expect.objectContaining({ id: 'transit-station-mode-symbols', type: 'symbol' }),
      expect.objectContaining({ id: 'transit-stop-mode-symbols', type: 'symbol' }),
    ]))
    const transitStopLayerCalls = runtime.addLayer.mock.calls.filter(([layer]) =>
      ['transit-station-icons', 'transit-station-mode-symbols', 'transit-stop-icons', 'transit-stop-mode-symbols', 'transit-station-name-labels'].includes(layer.id),
    )
    expect(transitStopLayerCalls).toHaveLength(5)
    expect(transitStopLayerCalls.every(([, beforeLayerId]) => beforeLayerId === 'estimated-vehicles-lite-points')).toBe(true)
    await waitFor(() => expect(runtime.stopSource.setData).toHaveBeenCalled())
    const data = runtime.stopSource.setData.mock.lastCall?.[0]
    expect(data.features).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'station-1', properties: expect.objectContaining({ marker_text: 'SU' }) }),
      expect.objectContaining({ id: 'stop-1', properties: expect.objectContaining({ marker_text: 'B' }) }),
    ]))

    const firstSignal = fetchStops.mock.calls[0][1]?.signal
    runtime.bounds = { west: 13.25, south: 52.35, east: 13.55, north: 52.65 }
    act(() => runtime.listeners.get('moveend')?.())
    await waitFor(() => expect(fetchStops).toHaveBeenCalledTimes(2))
    expect(firstSignal?.aborted).toBe(true)
    const secondRequest = new URL(fetchStops.mock.calls[1][0] as string)
    expect(secondRequest.searchParams.get('bbox')).toBe('13.25,52.35,13.55,52.65')
    const secondSignal = fetchStops.mock.calls[1][1]?.signal
    view.unmount()
    expect(secondSignal?.aborted).toBe(true)
    expect(runtime.off).toHaveBeenCalledWith('moveend', expect.any(Function))
  })

  it('clears stale viewport icons on failure and removes the warning after recovery', async () => {
    let callIndex = 0
    const fetchStops = vi.fn(async (input: string, _init?: RequestInit) => {
      const bbox = new URL(input).searchParams.get('bbox')?.split(',').map(Number)
      callIndex += 1
      if (callIndex === 2) return { ok: false, json: async () => ({}) }
      return {
        ok: true,
        json: async () => ({
          bbox,
          stops: [{ stop_id: `station-${callIndex}`, name: 'Station', location_type: 1, lat: 52.52, lon: 13.4, modes: ['s_bahn'] }],
        }),
      }
    })
    vi.stubGlobal('fetch', fetchStops)
    const view = render(<MapLibreLite vehicles={[]} />)
    act(() => runtime.listeners.get('load')?.())

    await waitFor(() => expect(runtime.stopSource.setData.mock.lastCall?.[0].features).toHaveLength(1))
    runtime.bounds = { west: 13.25, south: 52.35, east: 13.55, north: 52.65 }
    act(() => runtime.listeners.get('moveend')?.())
    await waitFor(() => expect(screen.getByText(/Stations and stops cannot be shown/)).toBeTruthy())
    expect(runtime.stopSource.setData.mock.lastCall?.[0].features).toEqual([])

    runtime.bounds = { west: 13.3, south: 52.4, east: 13.5, north: 52.6 }
    act(() => runtime.listeners.get('moveend')?.())
    await waitFor(() => expect(fetchStops).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(runtime.stopSource.setData.mock.lastCall?.[0].features).toHaveLength(1))
    expect(screen.queryByText(/Stations and stops cannot be shown/)).toBeNull()
    view.unmount()
  })

  it('clears the previous route error while the newly selected route is loading', async () => {
    let pathCalls = 0
    let resolveSecondPath: (response: Response) => void = () => {}
    const secondPath = {
      route_id: 'route-u8',
      route_short_name: 'U8',
      vehicle_category: 'u_bahn',
      shapes: [{ shape_id: 'shape-u8', trip_count: 1, geojson: { type: 'LineString', coordinates: [[13.4, 52.5], [13.41, 52.51]] } }],
    }
    const request = vi.fn((input: string): Promise<Response> => {
      const url = new URL(input)
      if (url.pathname.endsWith('/path')) {
        pathCalls += 1
        if (pathCalls === 1) return Promise.resolve({ ok: false, json: async () => ({}) } as Response)
        return new Promise(resolve => { resolveSecondPath = resolve })
      }
      const bbox = url.searchParams.get('bbox')?.split(',').map(Number)
      return Promise.resolve({ ok: true, json: async () => ({ bbox, stops: [] }) } as Response)
    })
    vi.stubGlobal('fetch', request)
    const view = render(<MapLibreLite vehicles={[]} selectedRouteId="route-s41" />)
    act(() => runtime.listeners.get('load')?.())
    await waitFor(() => expect(screen.getByText(/The route of one or more selected lines is not available/)).toBeTruthy())

    view.rerender(<MapLibreLite vehicles={[]} selectedRouteId="route-u8" />)
    await waitFor(() => expect(pathCalls).toBe(2))
    expect(screen.queryByText(/The route of one or more selected lines is not available/)).toBeNull()
    expect(screen.getByText(/Loading the routes of the selected lines/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    resolveSecondPath({ ok: true, json: async () => secondPath } as Response)
    await waitFor(() => expect(screen.queryByText(/Loading the routes of the selected lines/)).toBeNull())
    expect(runtime.source.setData.mock.lastCall?.[0].features[0].properties.route_color).toBe('#224f86')
    view.unmount()
  })

  it('shows an explicit no-geometry state for a route with an empty shape list', async () => {
    const routeWithoutShapes = {
      route_id: 'route-s41', route_short_name: 'S41', vehicle_category: 's_bahn', shapes: [],
    }
    const request = vi.fn(async (input: string) => {
      const url = new URL(input)
      if (url.pathname.endsWith('/path')) return { ok: true, json: async () => routeWithoutShapes }
      const bbox = url.searchParams.get('bbox')?.split(',').map(Number)
      return { ok: true, json: async () => ({ bbox, stops: [] }) }
    })
    vi.stubGlobal('fetch', request)
    const view = render(<MapLibreLite vehicles={[]} selectedRouteId="route-s41" />)
    act(() => runtime.listeners.get('load')?.())

    await waitFor(() => expect(screen.getByText(/No route is known for one or more selected lines/)).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(runtime.source.setData.mock.lastCall?.[0].features).toEqual([])
    view.unmount()
  })

  it('does not offer retry when the route overlay could not be installed', () => {
    runtime.addSource.mockImplementation((sourceId: string) => {
      if (sourceId === 'selected-route-path') throw new Error('route source failed')
    })
    const view = render(<MapLibreLite vehicles={[]} selectedRouteId="route-s41" />)
    act(() => runtime.listeners.get('load')?.())

    expect(screen.getByText(/The routes could not be drawn/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    view.unmount()
  })

  it('lets the user retry a failed selected route path in place', async () => {
    let pathCalls = 0
    const selectedPath = {
      route_id: 'route-s41',
      route_short_name: 'S41',
      vehicle_category: 's_bahn',
      shapes: [{ shape_id: 'shape-s41', trip_count: 1, geojson: { type: 'LineString', coordinates: [[13.4, 52.5], [13.41, 52.51]] } }],
    }
    const request = vi.fn(async (input: string) => {
      const url = new URL(input)
      if (url.pathname.endsWith('/path')) {
        pathCalls += 1
        return pathCalls === 1
          ? { ok: false, json: async () => ({}) }
          : { ok: true, json: async () => selectedPath }
      }
      const bbox = url.searchParams.get('bbox')?.split(',').map(Number)
      return { ok: true, json: async () => ({ bbox, stops: [] }) }
    })
    vi.stubGlobal('fetch', request)
    const view = render(<MapLibreLite vehicles={[]} selectedRouteId="route-s41" />)
    act(() => runtime.listeners.get('load')?.())

    await waitFor(() => expect(screen.getByText(/The route of one or more selected lines is not available/)).toBeTruthy())
    const retryButton = screen.getByRole('button', { name: 'Try again' })
    expect(retryButton.classList.contains('map-resource-retry')).toBe(true)
    expect(mapStyles).toMatch(/\.map-resource-warning\s*\{[^}]*pointer-events:\s*none/)
    expect(mapStyles).toMatch(/\.map-resource-warning\s+\.map-resource-retry\s*\{[^}]*pointer-events:\s*auto/)
    fireEvent.click(retryButton)
    await waitFor(() => expect(screen.queryByText(/The route of one or more selected lines is not available/)).toBeNull())

    expect(pathCalls).toBe(2)
    expect(runtime.source.setData.mock.lastCall?.[0].features[0].properties.route_color).toBe('#ad5937')
    view.unmount()
  })

  it('keeps a general map resource warning when transit stops later recover', async () => {
    const request = vi.fn(async (input: string) => {
      const bbox = new URL(input).searchParams.get('bbox')?.split(',').map(Number)
      return { ok: true, json: async () => ({ bbox, stops: [] }) }
    })
    vi.stubGlobal('fetch', request)
    const view = render(<MapLibreLite vehicles={[]} />)
    act(() => runtime.listeners.get('load')?.())
    act(() => runtime.listeners.get('error')?.())

    await waitFor(() => expect(runtime.stopSource.setData).toHaveBeenCalled())
    expect(screen.getByText(/Some parts of the map did not load/)).toBeTruthy()
    expect(screen.queryByText(/Stations and stops cannot be shown/)).toBeNull()
    view.unmount()
  })

  it('stacks simultaneous stop and route failures in one warning container', async () => {
    const request = vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    vi.stubGlobal('fetch', request)
    const view = render(<MapLibreLite vehicles={[]} selectedRouteId="route-s41" />)
    act(() => runtime.listeners.get('load')?.())

    await waitFor(() => expect(screen.getByText(/Stations and stops cannot be shown/)).toBeTruthy())
    const stopWarning = screen.getByText(/Stations and stops cannot be shown/)
    const routeWarning = screen.getByText(/The route of one or more selected lines is not available/)
    const notices = stopWarning.closest('.map-resource-notices')
    expect(notices).not.toBeNull()
    expect(routeWarning.closest('.map-resource-notices')).toBe(notices)
    expect(mapStyles).toMatch(/\.map-resource-notices\s*\{[^}]*display:\s*grid/)
    view.unmount()
  })
})
