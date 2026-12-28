// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nProvider } from '../i18n'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'

const mapProps = vi.hoisted(() => ({ latest: null as Record<string, unknown> | null, useRealMap: false }))
vi.mock('./LazyRadarMap', async importOriginal => {
  const actual = await importOriginal<typeof import('./LazyRadarMap')>()
  return {
    LazyRadarMap: (props: Parameters<typeof actual.LazyRadarMap>[0]) => {
      mapProps.latest = props
      return mapProps.useRealMap ? <actual.LazyRadarMap {...props} /> : null
    },
  }
})
vi.mock('../map/MapLibreLite', () => ({
  MapLibreLite: () => { throw new Error('CPU-only simulated Lite renderer failure') },
}))
vi.mock('../map/RadarMap', () => ({
  RadarMap: () => { throw new Error('CPU-only simulated 3D renderer failure') },
}))

import { LanguageSelector } from './LanguageSelector'
import { OrbitalRadar } from './OrbitalRadar'

beforeEach(() => {
  mapProps.useRealMap = false
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({
      date: '2026-10-19', most_punctual: [], least_punctual: [],
      totals: { routes: 0, route_categories: 0, samples: 0, on_time: 0, late: 0 },
    }),
  })))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function renderRadar(vehicles: ReturnType<typeof createEstimatedVehiclePosition>[]) {
  return render(
    <OrbitalRadar
      connectionStatus="open"
      vehicles={vehicles}
      snapshot={null}
      rejectedMessages={0}
      dataStatus="awaiting"
      dataStatusReason="awaiting_snapshot"
    />,
  )
}

function systemMotionPreference(initial: boolean) {
  let reduced = initial
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    get matches() { return reduced },
    addEventListener: (_event: string, listener: () => void) => { listeners.add(listener) },
    removeEventListener: (_event: string, listener: () => void) => { listeners.delete(listener) },
  })))
  return {
    change(value: boolean) {
      act(() => {
        reduced = value
        listeners.forEach(listener => listener())
      })
    },
  }
}

describe('OrbitalRadar motion preference', () => {
  it.each([false, true])('follows the system by default until a user chooses a motion preference (initially %s)', initial => {
    const system = systemMotionPreference(initial)
    renderRadar([])
    const control = screen.getByRole('button', { name: 'Reduce motion' }) as HTMLButtonElement

    expect(control.getAttribute('aria-pressed')).toBe(String(initial))
    expect(mapProps.latest?.reducedMotion).toBe(initial)
    expect(control.disabled).toBe(false)
    system.change(!initial)
    expect(control.getAttribute('aria-pressed')).toBe(String(!initial))
    expect(mapProps.latest?.reducedMotion).toBe(!initial)
    system.change(initial)
    expect(mapProps.latest?.reducedMotion).toBe(initial)
  })

  it('allows explicit full motion when the system defaults to reduced motion', () => {
    systemMotionPreference(true)
    renderRadar([])
    const control = screen.getByRole('button', { name: 'Reduce motion' }) as HTMLButtonElement

    expect(control.getAttribute('aria-pressed')).toBe('true')
    expect(control.textContent).toBe('Motion reduced')
    expect(mapProps.latest?.reducedMotion).toBe(true)
    expect(screen.getByRole('region', { name: 'Live radar' }).getAttribute('data-reduced-motion')).toBe('true')
    expect(control.disabled).toBe(false)

    fireEvent.click(control)

    expect(control.getAttribute('aria-pressed')).toBe('false')
    expect(control.textContent).toBe('Animations on')
    expect(mapProps.latest?.reducedMotion).toBe(false)
    expect(screen.getByRole('region', { name: 'Live radar' }).getAttribute('data-reduced-motion')).toBe('false')
  })

  it('keeps explicit full and reduced preferences across later system changes and map modes', () => {
    const system = systemMotionPreference(true)
    renderRadar([])
    const control = screen.getByRole('button', { name: 'Reduce motion' })

    fireEvent.click(control)
    for (const mode of ['3D map', 'No map', '2D map']) {
      fireEvent.click(screen.getByRole('button', { name: mode }))
      system.change(false)
      system.change(true)
      expect(control.getAttribute('aria-pressed')).toBe('false')
      expect(mapProps.latest?.reducedMotion).toBe(false)
    }

    fireEvent.click(control)
    system.change(false)
    expect(control.getAttribute('aria-pressed')).toBe('true')
    expect(mapProps.latest?.reducedMotion).toBe(true)
    system.change(true)
    expect(mapProps.latest?.reducedMotion).toBe(true)

    fireEvent.click(control)
    expect(control.getAttribute('aria-pressed')).toBe('false')
    expect(mapProps.latest?.reducedMotion).toBe(false)
  })

  it.each([false, true])('resets the session override to the current system preference on remount (%s)', initial => {
    const system = systemMotionPreference(initial)
    const view = renderRadar([])
    fireEvent.click(screen.getByRole('button', { name: 'Reduce motion' }))
    expect(mapProps.latest?.reducedMotion).toBe(!initial)
    system.change(!initial)
    system.change(initial)
    expect(mapProps.latest?.reducedMotion).toBe(!initial)

    view.unmount()
    renderRadar([])
    expect(screen.getByRole('button', { name: 'Reduce motion' }).getAttribute('aria-pressed')).toBe(String(initial))
    expect(mapProps.latest?.reducedMotion).toBe(initial)
    system.change(!initial)
    expect(mapProps.latest?.reducedMotion).toBe(!initial)
  })
})

describe('OrbitalRadar conditional map smoothing disclosure', () => {
  it.each(['2D map', '3D map'])('describes only a configured capability when the real lazy %s renderer fails', async mode => {
    systemMotionPreference(false)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mapProps.useRealMap = true
    renderRadar([])
    if (mode === '3D map') fireEvent.click(screen.getByRole('button', { name: mode }))

    expect((await screen.findByRole('alert')).textContent).toContain('The map is not available right now')
    const caption = screen.getByLabelText('Map status')
    expect(caption.textContent).toContain('While the map is available, vehicles glide')
    expect(caption.textContent).toContain('to each new estimate over up to 15 s')
    expect(caption.textContent).toContain('This does not make the data newer')
    expect(screen.getByRole('region', { name: 'Live radar' }).getAttribute('data-reduced-motion')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: 'Reduce motion' }))
    expect(caption.textContent).toContain('Vehicles jump straight to each new estimate.')
    expect(caption.textContent).not.toContain('While the map is available, vehicles glide')
    expect(screen.getByRole('alert').textContent).toContain('The map is not available right now')

    fireEvent.click(screen.getByRole('button', { name: 'No map' }))
    expect(caption.textContent).not.toMatch(/glide|jump/i)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('OrbitalRadar line, destination and trip search', () => {
  it('shows only the exact line when there is one, never mixed with partial identifiers', () => {
    const s4 = createEstimatedVehiclePosition({ route_short_name: 'S4', route_id: 'route-s4', trip_id: 'trip-s4-789' })
    const s41 = createEstimatedVehiclePosition({ route_short_name: 'S41', route_id: 'route-s41', trip_id: 'trip-s41-123' })
    const u8 = createEstimatedVehiclePosition({ route_short_name: 'U8', route_id: 'route-u8', trip_id: 'trip-u8-456' })
    renderRadar([s4, s41, u8])
    const search = screen.getByRole('searchbox', { name: /Search line, destination or trip/ })

    fireEvent.change(search, { target: { value: 'S4' } })
    expect(screen.getByRole('button', { name: /Select for the map: S4,/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Select for the map: S41/ })).toBeNull()
    expect(mapProps.latest?.vehicles).toEqual([s4])

    fireEvent.change(search, { target: { value: 's41' } })
    expect(screen.getByRole('button', { name: /Select for the map: S41,/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Select for the map: U8/ })).toBeNull()
  })

  it('does not offer partial matches when the exact line is hidden by a category filter', () => {
    const exact = createEstimatedVehiclePosition({ route_short_name: 'S4', route_id: 'route-s4', trip_id: 'trip-s4', vehicle_category: 's_bahn' })
    const partial = createEstimatedVehiclePosition({ route_short_name: 'S41', route_id: 'route-s41', trip_id: 'trip-s41', vehicle_category: 'bus' })
    renderRadar([exact, partial])
    fireEvent.click(screen.getByRole('button', { name: 'Bus' }))

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'S4' } })

    expect(mapProps.latest?.vehicles).toEqual([])
    expect(screen.queryByRole('button', { name: /Select for the map/ })).toBeNull()
  })

  it('says that nothing matches, and never stores or publishes the search text', () => {
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', storage)
    const logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const)
      .map(method => vi.spyOn(console, method).mockImplementation(() => {}))
    render(
      <OrbitalRadar
        connectionStatus="open" vehicles={[createEstimatedVehiclePosition()]} rejectedMessages={0}
        dataStatus="awaiting" dataStatusReason="awaiting_snapshot"
        snapshot={{
          type: 'vehicle_position_snapshot', schema_version: 1, cycle_id: 'c', feed_timestamp: null,
          observed_at: '2026-07-19T10:40:00Z', positions: [],
          statistics: { trip_updates_received: 0, positions_estimated: 0, positions_suppressed: 0 },
        }}
      />,
    )

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nowhere' } })

    expect(screen.getByText('No trip matches the search and filters.')).toBeTruthy()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(window.location.href).not.toContain('nowhere')
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })

  it('names the stops of the selected vehicle through the given lookup', () => {
    render(
      <OrbitalRadar
        connectionStatus="open" vehicles={[createEstimatedVehiclePosition()]} snapshot={null} rejectedMessages={0}
        dataStatus="awaiting" dataStatusReason="awaiting_snapshot"
        stopName={id => (id === 'stop-2' ? 'S+U Jungfernheide' : null)}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Select for the map: S41,/ }))

    expect(screen.getByTestId('next-stop').textContent).toBe('S+U Jungfernheide')
    expect(screen.getByTestId('previous-stop').textContent).toBe('Stop name unavailable')
  })

  it('focuses two selected route directions on the map after finding them separately', () => {
    const bus100Alexander = createEstimatedVehiclePosition({
      trip_id: 'trip-100-alexander', route_id: 'route-100', route_short_name: '100',
      vehicle_category: 'bus', trip_headsign: 'S+U Alexanderplatz', direction_id: 0,
    })
    const bus100Zoo = createEstimatedVehiclePosition({
      trip_id: 'trip-100-zoo', route_id: 'route-100', route_short_name: '100',
      vehicle_category: 'bus', trip_headsign: 'S+U Zoologischer Garten', direction_id: 1,
    })
    const u2Pankow = createEstimatedVehiclePosition({
      trip_id: 'trip-u2-pankow', route_id: 'route-u2', route_short_name: 'U2',
      vehicle_category: 'u_bahn', trip_headsign: 'Pankow', direction_id: 0,
    })
    renderRadar([bus100Alexander, bus100Zoo, u2Pankow])
    const search = screen.getByRole('searchbox', { name: /Search line, destination or trip/ })

    fireEvent.change(search, { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: /Select for the map: 100, S\+U Alexanderplatz/ }))
    expect(mapProps.latest).toMatchObject({
      vehicles: [expect.objectContaining({ trip_id: 'trip-100-alexander' })],
      selectedRouteIds: ['route-100'],
    })

    fireEvent.change(search, { target: { value: 'U2' } })
    fireEvent.click(screen.getByRole('button', { name: /Select for the map: U2, Pankow/ }))

    expect(mapProps.latest).toMatchObject({
      vehicles: [
        expect.objectContaining({ trip_id: 'trip-100-alexander' }),
        expect.objectContaining({ trip_id: 'trip-u2-pankow' }),
      ],
      selectedRouteIds: ['route-100', 'route-u2'],
    })
    const displayedVehicles = mapProps.latest?.vehicles as ReturnType<typeof createEstimatedVehiclePosition>[] | undefined
    expect(displayedVehicles?.some(vehicle => vehicle.trip_id === 'trip-100-zoo')).toBe(false)
    const selection = within(screen.getByRole('region', { name: 'Directions selected for the map' }))
    expect(selection.getByText('2 directions on the map')).toBeTruthy()
    expect(selection.getByRole('button', { name: 'Remove from the map: 100, S+U Alexanderplatz' })).toBeTruthy()
    expect(selection.getByRole('button', { name: 'Remove from the map: U2, Pankow' })).toBeTruthy()
  })

  it('uses the singular for one and the plural for the rest', () => {
    const trip = (trip_id: string, headsign: string) => createEstimatedVehiclePosition({ trip_id, trip_headsign: headsign })
    renderRadar([trip('a', 'Westkreuz'), trip('b', 'Westkreuz'), trip('c', 'Ostkreuz')])
    const rows = screen.getByRole('list', { name: 'Lines and directions with estimated positions' })
    expect(within(rows).getByText('1 estimated trip')).toBeTruthy()
    expect(within(rows).getByText('2 estimated trips')).toBeTruthy()
    expect(screen.getByText('3 trips found')).toBeTruthy()
    fireEvent.click(within(rows).getByRole('button', { name: /Ostkreuz/ }))
    expect(screen.getByText('1 direction on the map')).toBeTruthy()
    expect(screen.getByText('1 trip in the selection')).toBeTruthy()
    fireEvent.click(within(rows).getByRole('button', { name: /Westkreuz/ }))
    expect(screen.getByText('3 trips in the selection')).toBeTruthy()
  })

  it('translates a selection and its limit that were made in another language', () => {
    const vehicles = Array.from({ length: 9 }, (_, index) => createEstimatedVehiclePosition({
      trip_id: `trip-${index}`, route_id: `route-${index}`, route_short_name: `X${index}`, trip_headsign: null, direction_id: index % 2 === 0 ? 0 : 1,
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    render(
      <I18nProvider locale="en">
        <LanguageSelector />
        <OrbitalRadar connectionStatus="open" vehicles={vehicles} snapshot={null} rejectedMessages={0} dataStatus="awaiting" dataStatusReason="awaiting_snapshot" />
      </I18nProvider>,
    )
    for (const vehicle of vehicles) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`Select for the map: ${vehicle.route_short_name},`) }))
    }
    expect(screen.getByText('You can select up to 8 directions. Remove one to add another.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Deutsch' }))

    expect(screen.getByText('Du kannst bis zu 8 Richtungen auswählen. Entferne eine, um eine andere hinzuzufügen.')).toBeTruthy()
    const selection = within(screen.getByRole('region', { name: 'Für die Karte ausgewählte Richtungen' }))
    expect(selection.getByRole('button', { name: 'Von der Karte entfernen: X1, Ziel nicht verfügbar (Richtungscode 1)' })).toBeTruthy()
    expect(document.querySelector('.selected-directions')?.textContent).not.toMatch(/Destination|direction/)
  })

  it('says that a line has no name instead of showing its identifier', () => {
    renderRadar([createEstimatedVehiclePosition({ route_short_name: null, route_id: '17514_400', trip_headsign: 'Westkreuz' })])
    fireEvent.click(screen.getByRole('button', { name: 'Select for the map: Line name unavailable, Westkreuz' }))
    expect(screen.getByRole('heading', { name: 'Line name unavailable' })).toBeTruthy()
    for (const shown of screen.getAllByText(/17514_400/)) expect(shown.closest('details[data-technical]')).not.toBeNull()
  })

  it('allows multiple transport categories to remain visible together', () => {
    const bus = createEstimatedVehiclePosition({ route_short_name: '100', route_id: 'route-100', vehicle_category: 'bus' })
    const metro = createEstimatedVehiclePosition({ route_short_name: 'U2', route_id: 'route-u2', vehicle_category: 'u_bahn' })
    const rail = createEstimatedVehiclePosition({ route_short_name: 'S41', route_id: 'route-s41', vehicle_category: 's_bahn' })
    renderRadar([bus, metro, rail])

    const buses = screen.getByRole('button', { name: 'Bus' })
    const ubahn = screen.getByRole('button', { name: 'U-Bahn' })
    fireEvent.click(buses)
    fireEvent.click(ubahn)

    expect(buses.getAttribute('aria-pressed')).toBe('true')
    expect(ubahn.getAttribute('aria-pressed')).toBe('true')
    expect(mapProps.latest?.vehicles).toEqual([bus, metro])

    fireEvent.click(buses)
    expect(mapProps.latest?.vehicles).toEqual([metro])
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(mapProps.latest?.vehicles).toEqual([bus, metro, rail])
  })

  it('passes the focused route set to the map and marks every selected route direction', () => {
    const first = createEstimatedVehiclePosition({ route_short_name: 'S41', route_id: 'route-s41', trip_id: 'trip-1', trip_headsign: 'S+U Gesundbrunnen', direction_id: 0 })
    const second = createEstimatedVehiclePosition({ route_short_name: 'S41', route_id: 'route-s41', trip_id: 'trip-2', trip_headsign: 'S+U Gesundbrunnen', direction_id: 0 })
    renderRadar([first, second])

    fireEvent.click(screen.getByRole('button', { name: /Select for the map: S41, S\+U Gesundbrunnen/ }))

    expect(mapProps.latest).toMatchObject({ selectedRouteId: 'route-s41', selectedRouteIds: ['route-s41'] })
    const selectedRow = within(screen.getByRole('list', { name: 'Lines and directions with estimated positions' }))
      .getByRole('button', { name: 'Remove from the map: S41, S+U Gesundbrunnen' })
    expect(selectedRow.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('trip-direction').textContent).toContain('S+U Gesundbrunnen')
  })

  it('renders the daily most- and least-punctual line tables from the read API', async () => {
    const dailyResponse = {
      date: '2026-10-19',
      most_punctual: [{
        position: 1, route_id: 'route-s41', route_short_name: 'S41', vehicle_category: 's_bahn',
        samples: 80, on_time_ratio: 0.91, mean_delay_seconds: 16.5,
      }],
      least_punctual: [{
        position: 1, route_id: 'route-u8', route_short_name: 'U8', vehicle_category: 'u_bahn',
        samples: 60, on_time_ratio: 0.42, mean_delay_seconds: 72.25,
      }],
      totals: { routes: 2, route_categories: 2, samples: 140, on_time: 95, late: 45 },
    }
    const fetcher = vi.fn(async (_input: string) => ({
      ok: true,
      json: async () => dailyResponse,
    }))
    vi.stubGlobal('fetch', fetcher)
    renderRadar([])

    await screen.findByText('140 measurements')
    const summary = screen.getByText('Punctuality by line')
    expect(screen.queryByRole('table', { name: 'Most punctual lines' })).toBeNull()
    fireEvent.click(summary)
    const mostPunctualTable = await screen.findByRole('table', { name: 'Most punctual lines' })
    const leastPunctualTable = screen.getByRole('table', { name: 'Least punctual lines' })
    expect(mostPunctualTable.textContent).toContain('S41')
    expect(mostPunctualTable.textContent).toContain('91%')
    expect(mostPunctualTable.textContent).toContain('80')
    expect(leastPunctualTable.textContent).toContain('U8')
    expect(leastPunctualTable.textContent).toContain('42%')
    expect(screen.getByRole('region', { name: 'Daily punctuality by line' }).textContent).toContain('Oct 19, 2026')
    expect(mostPunctualTable.textContent).toContain('+16.5 sec')
    expect(screen.getByText(/up to 60 seconds late/)).toBeTruthy()
    expect([...mostPunctualTable.querySelectorAll('thead th')].every(header => header.getAttribute('scope') === 'col')).toBe(true)
    const requestUrl = new URL(fetcher.mock.calls[0][0])
    expect(requestUrl.pathname).toBe('/api/punctuality/daily')
    expect(requestUrl.searchParams.get('limit')).toBe('10')
    expect(requestUrl.searchParams.get('min_samples')).toBe('40')
  })

  it.each([
    ['de', '1.240 Messwerte', '91,5 %', '+16,5 Sek.', '19. Okt. 2026'],
    ['pt', '1.240 medições', '91,5%', '+16,5 s', '19 de out. de 2026'],
  ] as const)('writes numbers, percentages and dates of the rankings as usual in %s', async (locale, samples, ratio, delay, date) => {
    const entry = {
      position: 1, route_id: 'route-s41', route_short_name: 'S41', vehicle_category: 's_bahn',
      samples: 1240, on_time_ratio: 0.915, mean_delay_seconds: 16.5,
    }
    const fetcher = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        date: '2026-10-19', most_punctual: [entry], least_punctual: [],
        totals: { routes: 1, route_categories: 1, samples: 1240, on_time: 1140, late: 100 },
      }),
    }))
    vi.stubGlobal('fetch', fetcher)
    render(
      <I18nProvider locale={locale}>
        <OrbitalRadar connectionStatus="open" vehicles={[]} snapshot={null} rejectedMessages={0} dataStatus="awaiting" dataStatusReason="awaiting_snapshot" />
      </I18nProvider>,
    )
    fireEvent.click((await screen.findByText(samples)).closest('summary')!)
    const text = (await screen.findAllByRole('table'))[0].textContent?.replaceAll('\u00a0', ' ')
    expect(text).toContain(ratio)
    expect(text).toContain(delay)
    expect(screen.getAllByText(date).length).toBeGreaterThan(0)
  })

  it('keeps empty daily rankings collapsed until the user opens the punctuality drawer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        date: '2026-10-19', most_punctual: [], least_punctual: [],
        totals: { routes: 0, route_categories: 0, samples: 0, on_time: 0, late: 0 },
      }),
    })))
    renderRadar([])

    await screen.findByText('No figures yet')
    const title = screen.getByText('Punctuality by line')
    const summary = title.closest('summary')
    expect(summary?.textContent).toContain('No figures yet')
    expect(summary?.textContent).toContain('Oct 19, 2026')
    expect(screen.queryByRole('table', { name: 'Most punctual lines' })).toBeNull()

    fireEvent.click(summary!)
    expect(await screen.findByText('There are no punctuality figures for this date.')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Most punctual lines' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Least punctual lines' })).toBeNull()
    expect(document.querySelector('.punctuality-totals')).toBeNull()
  })

  it('marks malformed daily response data as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        date: '2026-02-30', most_punctual: [], least_punctual: [],
        totals: { routes: 0, route_categories: 0, samples: 0, on_time: 0, late: 0 },
      }),
    })))
    renderRadar([])

    const unavailable = await screen.findByText('Not available right now')
    fireEvent.click(unavailable.closest('summary')!)
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded')
    expect(screen.queryByRole('table', { name: 'Most punctual lines' })).toBeNull()
  })

  it('aborts an in-flight daily request when the table unmounts', async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      }),
    )
    vi.stubGlobal('fetch', fetcher)
    const { unmount } = renderRadar([])
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    const signal = fetcher.mock.calls[0][1]?.signal
    expect(signal?.aborted).toBe(false)

    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('retries a failed daily rankings request and recovers to the empty-data state', async () => {
    let attempts = 0
    const fetcher = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) return { ok: false, json: async () => ({}) }
      return {
        ok: true,
        json: async () => ({
          date: '2026-10-19', most_punctual: [], least_punctual: [],
          totals: { routes: 0, route_categories: 0, samples: 0, on_time: 0, late: 0 },
        }),
      }
    })
    vi.stubGlobal('fetch', fetcher)
    renderRadar([])

    const unavailable = await screen.findByText('Not available right now')
    fireEvent.click(unavailable.closest('summary')!)
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('No figures yet')
    const drawerTitle = screen.getByText('Punctuality by line')
    fireEvent.click(drawerTitle.closest('summary')!)
    expect(await screen.findByText('There are no punctuality figures for this date.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(attempts).toBe(2)
  })

  it('allows manual refresh after loading daily rankings and shows accurate empty threshold copy', async () => {
    let calls = 0
    const fetcher = vi.fn(async () => {
      calls += 1
      return {
        ok: true,
        json: async () => ({
          date: '2026-10-19',
          most_punctual: [],
          least_punctual: [],
          totals: { routes: 2, route_categories: 2, samples: 12, on_time: 10, late: 2 },
        }),
      }
    })
    vi.stubGlobal('fetch', fetcher)
    renderRadar([])

    await screen.findByText('Too few measurements')
    fireEvent.click(screen.getByText('Punctuality by line').closest('summary')!)

    const emptyCells = await screen.findAllByText('No line has enough measurements.')
    expect(emptyCells).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh daily punctuality' }))
    await waitFor(() => expect(calls).toBe(2))
  })
})
