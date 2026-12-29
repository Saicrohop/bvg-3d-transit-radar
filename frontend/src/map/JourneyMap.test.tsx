// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  listeners: new Map<string, () => void>(),
  source: { setData: vi.fn() },
  construct: vi.fn(), addSource: vi.fn(), addLayer: vi.fn(), addControl: vi.fn(),
  fitBounds: vi.fn(), jumpTo: vi.fn(), remove: vi.fn(), geolocate: vi.fn(),
}))
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor(options: Record<string, unknown>) { runtime.construct(); runtime.options.push(options) }
    on(event: string, callback: () => void) { runtime.listeners.set(event, callback); return this }
    getSource() { return runtime.source }
    addSource = runtime.addSource
    addLayer = runtime.addLayer
    addControl = runtime.addControl
    fitBounds = runtime.fitBounds
    jumpTo = runtime.jumpTo
    remove = runtime.remove
  },
  GeolocateControl: class { constructor() { runtime.geolocate() } },
} }))

import { I18nProvider } from '../i18n'
import { buildRouteGeoJson, routeBounds, type MapLeg } from '../planner/routeGeoJson'
import type { PathStop } from '../planner/types'
import { JourneyMap } from './JourneyMap'
import { DARK_CARTO_STYLE_URL } from './mapStyle'

const FAILED = 'The map could not be loaded. The stops are still listed.'
const stop = (stop_id: string, lat: number, lon: number): PathStop => ({
  stop_id, stop_name: stop_id, arrival_time: '08:00:00', departure_time: '08:00:00', lat, lon,
})
const leg = (...path: PathStop[]): MapLeg => ({ mode: 'u_bahn', shortName: 'U2', color: '#ff3300', path })
const LEGS = [leg(stop('a', 52.5, 13.35), stop('b', 52.52, 13.41))]
const OTHER = [leg(stop('c', 52.51, 13.33), stop('d', 52.53, 13.45))]

const view = (legs: MapLeg[], reducedMotion = false) => (
  <I18nProvider locale="en"><JourneyMap legs={legs} reducedMotion={reducedMotion} /></I18nProvider>
)
const emit = (event: string) => act(() => runtime.listeners.get(event)?.())

beforeEach(() => {
  vi.resetAllMocks()
  runtime.options = []
  runtime.listeners.clear()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('JourneyMap (mocked renderer)', () => {
  it('creates a flat, low-cost map with attribution and no location control', () => {
    render(view(LEGS))

    expect(runtime.options).toHaveLength(1)
    expect(runtime.options[0]).toMatchObject({
      style: DARK_CARTO_STYLE_URL, pixelRatio: 1, pitch: 0, maxPitch: 0, touchPitch: false,
      dragRotate: false, attributionControl: { compact: false },
    })
    expect(runtime.geolocate).not.toHaveBeenCalled()
    expect(screen.getByRole('group', { name: 'Map of the journey' })).toBeTruthy()
  })

  it('draws one GeoJSON source with coloured lines, dotted walks and stop circles, framed to the route', () => {
    render(view(LEGS))
    emit('style.load')

    expect(runtime.addSource).toHaveBeenCalledExactlyOnceWith(
      'journey-route', { type: 'geojson', data: buildRouteGeoJson(LEGS) },
    )
    const layers = runtime.addLayer.mock.calls.map(([layer]) => layer)
    expect(layers.map((layer) => layer.type)).toEqual(['line', 'line', 'circle'])
    expect(layers.every((layer) => layer.source === 'journey-route')).toBe(true)
    expect(layers[0].paint).toEqual({ 'line-color': ['get', 'color'], 'line-width': 5 })
    expect(layers[1].filter).toEqual(['==', ['get', 'role'], 'walk'])
    // Round caps on dashes without a length are dots.
    expect(layers[1].layout['line-cap']).toBe('round')
    expect(layers[1].paint['line-dasharray'][0]).toBe(0)
    expect(layers[2].paint['circle-radius'])
      .toEqual(['match', ['get', 'role'], ['origin', 'destination'], 7, 'transfer', 6, 3.5])
    expect(runtime.fitBounds).toHaveBeenCalledExactlyOnceWith(routeBounds(LEGS), {
      padding: { top: 48, right: 32, bottom: 48, left: 32 }, duration: 0,
    })
  })

  it('uses zoom 15 when every located stop shares one position', () => {
    render(view([leg(stop('a', 52.5, 13.35), stop('b', 52.5, 13.35))]))
    emit('style.load')

    expect(runtime.jumpTo).toHaveBeenCalledExactlyOnceWith({ center: [13.35, 52.5], zoom: 15 })
    expect(runtime.fitBounds).not.toHaveBeenCalled()
  })

  it.each([[false, 600], [true, 0]])(
    'replaces the data on the same map when the legs change (reduced motion %s)',
    (reducedMotion, duration) => {
      const rendered = render(view(LEGS, reducedMotion))
      emit('style.load')
      rendered.rerender(view(OTHER, reducedMotion))

      expect(runtime.construct).toHaveBeenCalledTimes(1)
      expect(runtime.source.setData).toHaveBeenLastCalledWith(buildRouteGeoJson(OTHER))
      expect(runtime.fitBounds).toHaveBeenLastCalledWith(routeBounds(OTHER), expect.objectContaining({ duration }))
    },
  )

  it('draws the newest legs when they changed while the style was loading', () => {
    const rendered = render(view(LEGS))
    rendered.rerender(view(OTHER))
    emit('style.load')

    expect(runtime.addSource.mock.calls[0][1].data).toEqual(buildRouteGeoJson(OTHER))
  })

  it('removes the map once on unmount', () => {
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.unmount()

    expect(runtime.remove).toHaveBeenCalledTimes(1)
  })

  it('keeps the map when a tile fails after the route is drawn', () => {
    render(view(LEGS))
    emit('style.load')
    emit('error')

    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.remove).not.toHaveBeenCalled()
  })

  it.each([
    ['the style never loads', () => emit('error')],
    ['the graphics context is lost', () => { emit('style.load'); emit('webglcontextlost') }],
    ['drawing fails', () => {
      runtime.addSource.mockImplementationOnce(() => { throw new Error('draw') })
      emit('style.load')
    }],
  ])('reports a failure when %s, without retrying by itself', (_, fail) => {
    const rendered = render(view(LEGS))
    fail()
    rendered.rerender(view(LEGS))

    expect(screen.getByRole('status').textContent).toBe(FAILED)
    expect(runtime.remove).toHaveBeenCalledTimes(1)
    expect(runtime.construct).toHaveBeenCalledTimes(1)
  })

  it('reports an initialization error, then tries again for other legs', () => {
    runtime.construct.mockImplementationOnce(() => { throw new Error('WebGL') })
    const rendered = render(view(LEGS))
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    rendered.rerender(view(OTHER))

    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('waits for a visible page before creating the map', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    render(view(LEGS))
    expect(runtime.construct).not.toHaveBeenCalled()

    visibility.mockReturnValue('visible')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })

    expect(runtime.construct).toHaveBeenCalledTimes(1)
  })
})
