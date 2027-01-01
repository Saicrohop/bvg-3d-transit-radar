// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  listeners: new Map<string, (event: object) => void>(),
  source: { setData: vi.fn() },
  /** A new base map is loading; until then the map has no source of ours. */
  loading: false,
  construct: vi.fn(), addSource: vi.fn(), addLayer: vi.fn(), addControl: vi.fn(),
  fitBounds: vi.fn(), jumpTo: vi.fn(), remove: vi.fn(), geolocate: vi.fn(), setStyle: vi.fn(),
}))
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor(options: Record<string, unknown>) { runtime.construct(); runtime.options.push(options) }
    on(event: string, callback: (event: object) => void) { runtime.listeners.set(event, callback); return this }
    getSource() { return runtime.loading ? undefined : runtime.source }
    addSource = runtime.addSource
    addLayer = runtime.addLayer
    addControl = runtime.addControl
    fitBounds = runtime.fitBounds
    jumpTo = runtime.jumpTo
    remove = runtime.remove
    setStyle(...args: unknown[]) { runtime.loading = true; runtime.setStyle(...args) }
  },
  GeolocateControl: class { constructor() { runtime.geolocate() } },
} }))

import { I18nProvider } from '../i18n'
import { buildRouteGeoJson, routeBounds, type MapLeg } from '../planner/routeGeoJson'
import type { PathStop } from '../planner/types'
import { JourneyMap } from './JourneyMap'
import { DARK_CARTO_STYLE_URL, LIGHT_CARTO_STYLE_URL } from './mapStyle'

const FAILED = 'The map could not be loaded. The stops are still listed.'
const stop = (stop_id: string, lat: number, lon: number): PathStop => ({
  stop_id, stop_name: stop_id, arrival_time: '08:00:00', departure_time: '08:00:00', lat, lon,
})
const leg = (...path: PathStop[]): MapLeg => ({ mode: 'u_bahn', shortName: 'U2', color: '#ff3300', path, shape: null })
const LEGS = [leg(stop('a', 52.5, 13.35), stop('b', 52.52, 13.41))]
const OTHER = [leg(stop('c', 52.51, 13.33), stop('d', 52.53, 13.45))]

const view = (legs: MapLeg[], reducedMotion = false, scheme: 'light' | 'dark' = 'dark') => (
  <I18nProvider locale="en"><JourneyMap legs={legs} reducedMotion={reducedMotion} scheme={scheme} /></I18nProvider>
)
const emit = (event: string, data: object = {}) => act(() => {
  if (event === 'style.load') runtime.loading = false
  runtime.listeners.get(event)?.(data)
})

beforeEach(() => {
  vi.resetAllMocks()
  runtime.options = []
  runtime.listeners.clear()
  runtime.loading = false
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

  it.each([['light', LIGHT_CARTO_STYLE_URL], ['dark', DARK_CARTO_STYLE_URL]] as const)(
    'starts with the %s base map in that scheme',
    (scheme, url) => {
      render(view(LEGS, false, scheme))

      expect(runtime.options[0].style).toBe(url)
      expect(runtime.setStyle).not.toHaveBeenCalled()
    },
  )

  it('draws one GeoJSON source with coloured lines, dotted walks and stop circles, framed to the route', () => {
    render(view(LEGS))
    emit('style.load')

    expect(runtime.addSource).toHaveBeenCalledExactlyOnceWith(
      'journey-route', { type: 'geojson', data: buildRouteGeoJson(LEGS) },
    )
    const layers = runtime.addLayer.mock.calls.map(([layer]) => layer)
    expect(layers.map((layer) => [layer.id, layer.type])).toEqual([
      ['journey-route-outline', 'line'], ['journey-route-lines', 'line'],
      ['journey-route-walk', 'line'], ['journey-route-stops', 'circle'],
    ])
    expect(layers.every((layer) => layer.source === 'journey-route')).toBe(true)
    expect(layers[0].paint).toEqual({ 'line-color': ['get', 'outline'], 'line-width': 9 })
    expect(layers[1].paint).toEqual({ 'line-color': ['get', 'color'], 'line-width': 5 })
    expect(layers[0].filter).toEqual(layers[1].filter)
    expect(layers[2].filter).toEqual(['==', ['get', 'role'], 'walk'])
    // Round caps on dashes without a length are dots.
    expect(layers[2].layout['line-cap']).toBe('round')
    expect(layers[2].paint['line-dasharray'][0]).toBe(0)
    expect(layers[3].paint['circle-radius'])
      .toEqual(['match', ['get', 'role'], ['origin', 'destination'], 7, 'transfer', 6, 3.5])
    expect(runtime.fitBounds).toHaveBeenCalledExactlyOnceWith(routeBounds(LEGS), {
      padding: { top: 48, right: 32, bottom: 48, left: 32 }, duration: 0,
    })
  })

  it.each([['light', '#17181c', '#ffffff'], ['dark', '#ffffff', '#0E0E0E']] as const)(
    'marks walks and stops to show on the %s base map',
    (scheme, mark, ground) => {
      render(view(LEGS, false, scheme))
      emit('style.load')

      const [, , walk, stops] = runtime.addLayer.mock.calls.map(([layer]) => layer)
      expect(walk.paint['line-color']).toBe(mark)
      expect(stops.paint['circle-stroke-color']).toBe(mark)
      expect(stops.paint['circle-color']).toEqual(['match', ['get', 'role'], 'stop', ground, '#ffffff'])
    },
  )

  it('changes the base map on the same map and draws the route again where the camera is', () => {
    const rendered = render(view(LEGS, false, 'light'))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'dark'))
    rendered.rerender(view(LEGS, false, 'dark'))

    expect(runtime.setStyle).toHaveBeenCalledExactlyOnceWith(DARK_CARTO_STYLE_URL, { diff: false })
    emit('style.load')

    expect(runtime.construct).toHaveBeenCalledTimes(1)
    expect(runtime.addSource).toHaveBeenCalledTimes(2)
    expect(runtime.addLayer).toHaveBeenCalledTimes(8)
    expect(runtime.addLayer.mock.calls[6][0].paint['line-color']).toBe('#ffffff')
    expect(runtime.fitBounds).toHaveBeenCalledTimes(1)
  })

  it('draws a journey picked while the new base map loads, and frames it', () => {
    const rendered = render(view(LEGS, false, 'light'))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'dark'))
    rendered.rerender(view(OTHER, false, 'dark'))

    expect(runtime.fitBounds).toHaveBeenLastCalledWith(routeBounds(OTHER), expect.anything())
    emit('style.load')

    expect(runtime.addSource.mock.calls[1][1].data).toEqual(buildRouteGeoJson(OTHER))
    expect(runtime.fitBounds).toHaveBeenCalledTimes(2)
  })

  it('draws once, in the last scheme, when it changes twice before the first load', () => {
    const rendered = render(view(LEGS, false, 'light'))
    rendered.rerender(view(LEGS, false, 'dark'))
    rendered.rerender(view(LEGS, false, 'light'))

    expect(runtime.setStyle).toHaveBeenLastCalledWith(LIGHT_CARTO_STYLE_URL, { diff: false })
    emit('style.load')

    expect(runtime.addSource).toHaveBeenCalledTimes(1)
    expect(runtime.addLayer.mock.calls[2][0].paint['line-color']).toBe('#17181c')
    expect(runtime.fitBounds).toHaveBeenCalledTimes(1)
  })

  it('reports a failure when the new base map fails to load', () => {
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'light'))
    emit('error')

    expect(screen.getByRole('status').textContent).toBe(FAILED)
    expect(runtime.remove).toHaveBeenCalledTimes(1)
  })

  it('reports a failure when the base map cannot be changed', () => {
    runtime.setStyle.mockImplementationOnce(() => { throw new Error('style') })
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'light'))

    expect(screen.getByRole('status').textContent).toBe(FAILED)
  })

  it('keeps the map when a tile fails after the route is drawn again', () => {
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'light'))
    emit('style.load')
    emit('error')

    expect(screen.queryByText(FAILED)).toBeNull()
  })

  it('leaves nothing behind when unmounted while the base map changes', () => {
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'light'))
    rendered.unmount()
    emit('style.load')

    expect(runtime.remove).toHaveBeenCalledTimes(1)
    expect(runtime.addSource).toHaveBeenCalledTimes(1)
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

  it('frames the route again when the room of the map changes, unless the person moved the map', () => {
    const rendered = render(view(LEGS))
    emit('resize')
    expect(runtime.fitBounds).not.toHaveBeenCalled()
    emit('style.load')
    runtime.fitBounds.mockClear()

    emit('movestart')
    emit('resize')
    expect(runtime.fitBounds).toHaveBeenCalledExactlyOnceWith(routeBounds(LEGS), expect.objectContaining({ duration: 0 }))

    emit('movestart', { originalEvent: new Event('mousedown') })
    emit('resize')
    expect(runtime.fitBounds).toHaveBeenCalledTimes(1)

    // Another journey is framed, and from then on followed again.
    rendered.rerender(view(OTHER))
    emit('resize')
    expect(runtime.fitBounds).toHaveBeenCalledTimes(3)
    expect(runtime.construct).toHaveBeenCalledTimes(1)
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

  it('gets a new try in the other scheme after a failed change of the base map', () => {
    runtime.setStyle.mockImplementationOnce(() => { throw new Error('style') })
    const rendered = render(view(LEGS))
    emit('style.load')
    rendered.rerender(view(LEGS, false, 'light'))
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    rendered.rerender(view(LEGS, false, 'dark'))

    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
    expect(runtime.options[1].style).toBe(DARK_CARTO_STYLE_URL)
  })

  it('does not touch a map that drawing has removed', () => {
    runtime.addSource.mockImplementationOnce(() => runtime.listeners.get('error')?.({}))
    render(view(LEGS))
    emit('style.load')

    expect(screen.getByRole('status').textContent).toBe(FAILED)
    expect(runtime.fitBounds).not.toHaveBeenCalled()
  })

  it('reports an initialization error, then tries again for other legs', () => {
    runtime.construct.mockImplementationOnce(() => { throw new Error('WebGL') })
    const rendered = render(view(LEGS))
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    rendered.rerender(view(OTHER))

    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('starts no new map for no journey after a failure, and says nothing then', () => {
    const { rerender } = render(view(LEGS))
    emit('style.load')
    emit('webglcontextlost')
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    rerender(view([]))
    expect(screen.queryByRole('status')).toBeNull()
    expect(runtime.construct).toHaveBeenCalledOnce()

    rerender(view(OTHER))
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('takes the route away without moving the camera, and flies to the next one', () => {
    const { rerender } = render(view(LEGS))
    emit('style.load')
    runtime.fitBounds.mockClear()

    rerender(view([]))
    expect(runtime.source.setData).toHaveBeenLastCalledWith(buildRouteGeoJson([]))
    expect(runtime.fitBounds).not.toHaveBeenCalled()
    expect(runtime.jumpTo).not.toHaveBeenCalled()

    rerender(view(OTHER))
    expect(runtime.fitBounds).toHaveBeenCalledExactlyOnceWith(routeBounds(OTHER), expect.objectContaining({ duration: 600 }))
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
