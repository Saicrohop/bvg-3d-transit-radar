// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { useEffect } from 'react'

const mocks = vi.hoisted(() => ({
  realtime: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), map: vi.fn(),
  useRealMap: false,
  /** Renderers in the order they were created (+) and removed (-). */
  renderers: [] as string[],
}))
vi.mock('./realtime/useEstimatedVehiclePositions', () => ({
  useEstimatedVehiclePositions: (url: string) => {
    useEffect(() => {
      mocks.connect(url)
      return () => { mocks.disconnect(url) }
    }, [url])
    return mocks.realtime(url)
  },
}))
vi.mock('./ui/LazyRadarMap', async importOriginal => {
  const actual = await importOriginal<typeof import('./ui/LazyRadarMap')>()
  return {
    ...actual,
    LazyRadarMap: (props: Parameters<typeof actual.LazyRadarMap>[0]) => {
      mocks.map(props)
      return mocks.useRealMap
        ? <actual.LazyRadarMap {...props} />
        : <output data-testid="map-trips">{props.vehicles.map(v => v.trip_id).join(',')}</output>
    },
  }
})
// Like the real maps, the fake renderers are created and removed in an effect.
function useFakeRenderer(name: string) {
  useEffect(() => {
    mocks.renderers.push(`+${name}`)
    return () => { mocks.renderers.push(`-${name}`) }
  }, [name])
}
vi.mock('./map/MapLibreLite', () => ({ MapLibreLite: () => { useFakeRenderer('lite'); return null } }))
vi.mock('./map/RadarMap', () => ({ RadarMap: () => { useFakeRenderer('3d'); return null } }))
vi.mock('./map/JourneyMap', () => ({ JourneyMap: () => { useFakeRenderer('journey'); return null } }))

import App from './App'
import { locatedJourneyFixture } from './planner/testFixtures'
import type { JourneySearchResponse, Station, StationListResponse } from './planner/types'
import type { SnapshotFreshnessReason, SnapshotFreshnessStatus } from './realtime/connectionPolicy'
import type { EstimatedVehiclePosition } from './realtime/vehiclePositions'

const vehicle = {
  type: 'vehicle_position' as const,
  source: 'trip_update_interpolation' as const,
  is_estimated: true as const,
  position_status: 'estimated_from_trip_update' as const,
  timing_source: 'schedule_only' as const,
  delay_seconds: null,
  feed_timestamp: '2026-09-11T08:00:00Z',
  observed_at: '2026-09-11T08:00:02Z',
  trip_update_timestamp: null,
  service_date: '2026-09-11',
  vehicle_category: 's_bahn' as const,
  entity_id: 'entity-42',
  trip_id: 'trip-42',
  route_id: 'route-7',
  route_short_name: 'S41',
  shape_id: 'shape-42',
  previous_stop_id: 'stop-A',
  next_stop_id: 'stop-B',
  estimated_next_arrival: '2026-09-11T08:03:00Z',
  longitude: 13.405,
  latitude: 52.52,
  bearing_degrees: 91.5,
  speed_mps: 8.2,
}
const bus = { ...vehicle, trip_id: 'trip-bus', route_id: 'route-bus', route_short_name: '100', vehicle_category: 'bus' as const }

function feed(
  vehicles: readonly EstimatedVehiclePosition[] = [vehicle],
  connectionStatus = 'open',
  dataStatus: SnapshotFreshnessStatus = 'fresh',
  dataStatusReason: SnapshotFreshnessReason = 'recent_snapshot',
) {
  return {
    connectionStatus, vehicles, rejectedMessages: 0, dataStatus, dataStatusReason,
    snapshot: {
      type: 'vehicle_position_snapshot', schema_version: 1,
      cycle_id: 'test-cycle', feed_timestamp: vehicle.feed_timestamp,
      observed_at: vehicle.observed_at, positions: vehicles,
      statistics: { trip_updates_received: vehicles.length + 3, positions_estimated: vehicles.length, positions_suppressed: 3 },
    },
  }
}

const station = (station_id: string, name: string): Station => ({
  station_id, name, child_stop_ids: [], lines: [{ short_name: 'U2', mode: 'u_bahn', color: null }],
})
const stationList: StationListResponse = {
  snapshot: locatedJourneyFixture.snapshot,
  stations: [station('de:alex', 'S+U Alexanderplatz Bhf (Berlin)'), station('de:nollen', 'U Nollendorfplatz (Berlin)')],
}
const punctuality = {
  date: '2026-10-19',
  most_punctual: [],
  least_punctual: [],
  totals: { routes: 0, route_categories: 0, samples: 0, on_time: 0, late: 0 },
}
/** Answers a journey search; replaced by the tests that hold the answer back. */
const answerJourneys = vi.fn<() => Promise<JourneySearchResponse>>()
const requests = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(path))

beforeEach(() => {
  mocks.realtime.mockReset().mockReturnValue(feed())
  mocks.connect.mockClear()
  mocks.disconnect.mockClear()
  mocks.map.mockClear()
  mocks.useRealMap = false
  mocks.renderers.length = 0
  answerJourneys.mockReset().mockResolvedValue(locatedJourneyFixture)
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn() })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => {
      if (url.endsWith('/api/planner/stations')) return stationList
      if (url.endsWith('/api/planner/journeys')) return answerJourneys()
      return punctuality
    },
  })))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const openArea = (name: 'Plan a journey' | 'Live radar') => fireEvent.click(screen.getByRole('button', { name }))
const radar = () => screen.getByRole('region', { name: 'Live radar' })
/** The site opens on the planner, so the radar's own tests open the radar first. */
function renderRadar() {
  const view = render(<App />)
  openArea('Live radar')
  return view
}

describe('Site areas', () => {
  const journeyCard = () => screen.findByRole('button', { name: /^U2, S\+U Alexanderplatz/ })
  const navigation = () => screen.getByRole('navigation', { name: 'Site areas' })
  const settle = () => act(async () => { await vi.dynamicImportSettled() })

  async function searchJourney() {
    // A moment inside the fixture's schedule; only the clock is fake.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-03T07:00:00Z') })
    render(<App />)
    await settle()
    for (const [field, name] of [['From', 'U Nollendorfplatz (Berlin)'], ['To', 'S+U Alexanderplatz Bhf (Berlin)']]) {
      const input = screen.getByRole('combobox', { name: field })
      fireEvent.click(input)
      fireEvent.change(input, { target: { value: name } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Find journeys' }))
  }

  it('opens on the planner without a live connection or a map', async () => {
    mocks.useRealMap = true
    render(<App />)
    await settle()

    expect(screen.getByRole('combobox', { name: 'From' })).toBeTruthy()
    expect(mocks.realtime).not.toHaveBeenCalled()
    expect(mocks.map).not.toHaveBeenCalled()
    expect(mocks.renderers).toEqual([])
    expect(document.querySelector('.orbital-shell')).toBeNull()
  })

  it('connects once, and keeps the radar with its choices while the planner is shown', () => {
    mocks.realtime.mockReturnValue(feed([vehicle, bus]))
    renderRadar()
    expect(mocks.connect).toHaveBeenCalledOnce()
    const shell = radar()
    fireEvent.click(screen.getByRole('button', { name: 'Ônibus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vista 3D' }))

    openArea('Plan a journey')
    expect(shell.isConnected).toBe(true)
    expect(shell.hidden).toBe(true)
    expect(mocks.map.mock.lastCall?.[0].mode).toBe('off')

    openArea('Live radar')
    expect(radar()).toBe(shell)
    expect(shell.hidden).toBe(false)
    expect(mocks.map.mock.lastCall?.[0]).toMatchObject({ mode: '3d', vehicles: [bus] })
    expect(screen.getByRole('button', { name: 'Vista 3D' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Ônibus' }).getAttribute('aria-pressed')).toBe('true')

    openArea('Plan a journey')
    openArea('Live radar')
    expect(mocks.connect).toHaveBeenCalledOnce()
    expect(mocks.disconnect).not.toHaveBeenCalled()
  })

  it('removes one map before it creates the next, in both directions', async () => {
    mocks.useRealMap = true
    await searchJourney()
    fireEvent.click(await journeyCard())
    await settle()
    expect(mocks.renderers).toEqual(['+journey'])

    // The first time, the radar's map is still loading when the areas change.
    openArea('Live radar')
    expect(mocks.renderers).toEqual(['+journey', '-journey'])
    await settle()
    expect(mocks.renderers).toEqual(['+journey', '-journey', '+lite'])

    // From here on both maps are loaded, so each change happens in one commit.
    mocks.renderers.length = 0
    openArea('Plan a journey')
    expect(mocks.renderers).toEqual(['-lite', '+journey'])
    openArea('Live radar')
    expect(mocks.renderers).toEqual(['-lite', '+journey', '-journey', '+lite'])

    fireEvent.click(screen.getByRole('button', { name: 'Vista 3D' }))
    await settle()
    mocks.renderers.length = 0
    openArea('Plan a journey')
    openArea('Live radar')
    expect(mocks.renderers).toEqual(['-3d', '+journey', '-journey', '+3d'])
  })

  it('keeps a running search across areas without asking again', async () => {
    let answer!: (response: JourneySearchResponse) => void
    answerJourneys.mockReturnValue(new Promise(resolve => { answer = resolve }))
    await searchJourney()
    await settle()

    openArea('Live radar')
    openArea('Plan a journey')
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeTruthy()
    openArea('Live radar')
    await act(async () => answer(locatedJourneyFixture))
    openArea('Plan a journey')

    expect(await journeyCard()).toBeTruthy()
    expect(requests('/api/planner/journeys')).toHaveLength(1)
    expect(vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/journeys'))?.[1]?.signal?.aborted).toBe(false)
    expect(requests('/api/planner/stations')).toHaveLength(1)
  })

  it('has one main and one visible h1, marks the area, and hides the other from keyboard and screen readers', () => {
    render(<App />)
    const [plan, live] = [screen.getByRole('button', { name: 'Plan a journey' }), screen.getByRole('button', { name: 'Live radar' })]
    const expectStructure = () => {
      expect(document.querySelectorAll('main')).toHaveLength(1)
      expect(document.querySelectorAll('h1')).toHaveLength(1)
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('BERLIN / PULSE')
      expect(navigation().contains(plan) && navigation().contains(live)).toBe(true)
    }
    expectStructure()
    expect([plan, live].map(button => button.getAttribute('aria-current'))).toEqual(['page', null])

    fireEvent.click(live)
    expectStructure()
    expect([plan, live].map(button => button.getAttribute('aria-current'))).toEqual([null, 'page'])
    expect(document.querySelector<HTMLElement>('.planner-view')?.hidden).toBe(true)
    expect(screen.queryByRole('combobox', { name: 'From' })).toBeNull()

    live.focus()
    fireEvent.click(plan)
    expectStructure()
    expect(document.querySelector<HTMLElement>('.planner-view')?.hidden).toBe(false)
    // Everything the radar has, live regions included, is under the hidden section.
    const shell = document.querySelector<HTMLElement>('.orbital-shell')
    expect(shell?.hidden).toBe(true)
    expect(screen.getAllByRole('status').some(status => shell?.contains(status))).toBe(false)
    expect(shell?.contains(document.activeElement)).toBe(false)
  })

  it('neither stores the area nor puts it in the address', () => {
    const href = location.href
    renderRadar()
    openArea('Plan a journey')
    expect(location.href).toBe(href)
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('names the areas in the chosen language', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Deutsch' }))
    expect(document.documentElement.lang).toBe('de')
    expect(screen.getByRole('navigation', { name: 'Bereiche der Website' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Verbindung planen' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: 'Live-Radar' })).toBeTruthy()
  })
})

describe('Orbital production radar', () => {
  it.each([['?map=off', 'off'], ['?map=3d', 'lite']])('honors map-off startup but never enables 3D from a URL (%s)', (query, mode) => {
    window.history.replaceState(null, '', `/${query}`)
    render(<App />)
    expect(screen.getByRole('combobox', { name: 'From' })).toBeTruthy()
    openArea('Live radar')
    expect(mocks.map.mock.lastCall?.[0].mode).toBe(mode)
  })
  it('renders the approved Orbital shell with accepted snapshot totals and real map data', () => {
    renderRadar()
    expect(screen.getByRole('heading', { name: 'BERLIN / PULSE' })).toBeTruthy()
    expect(screen.getByText('WebSocket conectado')).toBeTruthy()
    expect(screen.getByTestId('snapshot-count').textContent).toBe('1')
    expect(screen.getByTestId('map-trips').textContent).toBe('trip-42')
    expect(screen.getByText('Estimativa por TripUpdate · não é GPS')).toBeTruthy()
    expect(screen.queryByText(/dados simulados/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /calibração/i })).toBeNull()
  })

  it('keeps transport and snapshot freshness distinct and updates the footer for the active map mode', () => {
    mocks.realtime.mockReturnValue(feed([vehicle], 'open', 'stale', 'old_snapshot'))
    renderRadar()

    expect(screen.getByText('WebSocket conectado')).toBeTruthy()
    expect(screen.getByTestId('header-data-status').textContent).toContain('Dados antigos')
    expect(screen.getByRole('contentinfo').textContent).toContain('2D Lite')
    expect(screen.getByRole('contentinfo').textContent).not.toContain('Cartografia 3D')

    fireEvent.click(screen.getByRole('button', { name: 'Vista 3D' }))
    expect(screen.getByRole('contentinfo').textContent).toContain('3D')
    expect(screen.getByRole('contentinfo').textContent).not.toContain('2D Lite')
  })

  it('defaults to Lite and preserves filters across explicit 3D and panel-only choices', () => {
    mocks.realtime.mockReturnValue(feed([vehicle, bus]))
    renderRadar()
    expect(screen.getByRole('button', { name: 'Mapa Lite' }).getAttribute('aria-pressed')).toBe('true')
    expect(mocks.map.mock.lastCall?.[0].mode).toBe('lite')
    fireEvent.click(screen.getByRole('button', { name: 'Ônibus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vista 3D' }))
    expect(mocks.map.mock.lastCall?.[0].mode).toBe('3d')
    expect(mocks.map.mock.lastCall?.[0].vehicles).toEqual([bus])
    fireEvent.click(screen.getByRole('button', { name: 'Somente painéis' }))
    expect(mocks.map.mock.lastCall?.[0].mode).toBe('off')
    expect(screen.getByTestId('snapshot-count').textContent).toBe('2')
    expect(screen.getByRole('button', { name: 'Ônibus' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('filters only accepted vehicles by category and line without mutating snapshot totals', () => {
    mocks.realtime.mockReturnValue(feed([vehicle, bus]))
    renderRadar()
    fireEvent.click(screen.getByRole('button', { name: 'Ônibus' }))
    expect(screen.getByTestId('map-trips').textContent).toBe('trip-bus')
    expect(screen.getByTestId('snapshot-count').textContent).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: 'Todos' }))
    fireEvent.change(screen.getByRole('searchbox', { name: /Search line, destination or trip/ }), { target: { value: 'S41' } })
    expect(screen.getByTestId('map-trips').textContent).toBe('trip-42')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'not-a-line' } })
    expect(screen.getByTestId('map-trips').textContent).toBe('')
    expect(screen.getByText('No trip matches the search and filters.')).toBeTruthy()
  })

  it('inspects and locates a real trip then removes its details with the next authoritative snapshot', () => {
    const view = renderRadar()
    fireEvent.click(screen.getByRole('button', { name: /Selecionar linha S41 do mapa/ }))
    expect(screen.getByTestId('inspector-trip').textContent).toBe('trip-42')
    expect(screen.getByText('stop-B').closest('details[data-technical]')).not.toBeNull()
    expect(screen.getByText('no live delay data')).toBeTruthy()
    expect(screen.queryByText('0 s')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Show on map/ }))
    expect(mocks.map.mock.lastCall?.[0].cameraTarget).toMatchObject({ longitude: 13.405, latitude: 52.52 })
    mocks.realtime.mockReturnValue(feed([]))
    view.rerender(<App />)
    expect(screen.getByTestId('map-trips').textContent).toBe('')
    expect(screen.queryByText('stop-B')).toBeNull()
    expect(screen.getByText('Select a line or a vehicle on the map.')).toBeTruthy()
  })

  it('names the stops of a vehicle from the planner station list', async () => {
    const served = stationList.stations[0]
    served.child_stop_ids = ['stop-B']
    try {
      renderRadar()
      fireEvent.click(screen.getByRole('button', { name: /Selecionar linha S41 do mapa/ }))
      await vi.waitFor(() => expect(screen.getByTestId('next-stop').textContent).toBe(served.name))
      expect(screen.getByTestId('previous-stop').textContent).toBe('Stop name unavailable')
      expect(requests('/api/planner/stations')).toHaveLength(1)
    } finally {
      served.child_stop_ids = []
    }
  })

  it('distinguishes waiting, valid empty, rejected input and disconnected retained data', () => {
    mocks.realtime.mockReturnValue({ connectionStatus: 'open', vehicles: [], snapshot: null, rejectedMessages: 0, dataStatus: 'awaiting', dataStatusReason: 'awaiting_snapshot' })
    const view = renderRadar()
    expect(screen.getByText('Aguardando o primeiro snapshot válido.')).toBeTruthy()
    expect(screen.getByTestId('snapshot-count').textContent).toBe('—')
    mocks.realtime.mockReturnValue(feed([]))
    view.rerender(<App />)
    expect(screen.getByText('Snapshot válido sem posições estimadas.')).toBeTruthy()
    mocks.realtime.mockReturnValue({ ...feed([vehicle], 'reconnecting', 'stale', 'no_recent_snapshot'), rejectedMessages: 2 })
    view.rerender(<App />)
    expect(screen.getByTestId('map-trips').textContent).toBe('trip-42')
    expect(screen.getByText(/Último snapshot preservado; reconectando automaticamente/)).toBeTruthy()
    expect(screen.getByText(/2 mensagens rejeitadas/)).toBeTruthy()
    expect(screen.getByTestId('data-status').textContent).toBe('Dados antigos')
    expect(screen.getByText('test-cycle')).toBeTruthy()
  })

  it('separates transport reconnection from stale snapshot status', () => {
    mocks.realtime.mockReturnValue(feed([vehicle], 'reconnecting', 'stale', 'old_snapshot'))
    renderRadar()
    expect(screen.getByText('Reconectando ao WebSocket')).toBeTruthy()
    expect(screen.getByTestId('data-status').textContent).toContain('Dados antigos')
    expect(screen.getByText(/não são dados ativos/)).toBeTruthy()
    expect(screen.getByTestId('snapshot-count').textContent).toBe('1')
  })

  it('conditionally describes configured smoothing without changing authoritative stale snapshot panels', () => {
    const accepted = feed([vehicle], 'open', 'stale', 'old_snapshot')
    mocks.realtime.mockReturnValue(accepted)
    renderRadar()
    fireEvent.click(screen.getByRole('button', { name: /Selecionar linha S41 do mapa/ }))
    const caption = screen.getByLabelText('Estado do mapa')
    const telemetry = screen.getByRole('region', { name: 'Telemetria do snapshot' })
    const originalTelemetry = telemetry.textContent

    expect(caption.textContent).toContain('Suavização configurada')
    expect(caption.textContent).toContain('até 15 s entre snapshots aceitos, só com mapa disponível')
    expect(caption.textContent).toContain('atualidade do snapshot inalterada')
    expect(caption.textContent).toContain('1 estimativas · não GPS')

    function expectSourcePanelsUnchanged() {
      expect(screen.getByTestId('header-data-status').textContent).toBe('Dados antigos')
      expect(screen.getByTestId('data-status').textContent).toBe('Dados antigos')
      expect(telemetry.getAttribute('data-status-reason')).toBe('old_snapshot')
      expect(telemetry.textContent).toBe(originalTelemetry)
      expect(telemetry.textContent).toContain(vehicle.feed_timestamp)
      expect(telemetry.textContent).toContain(vehicle.observed_at)
      expect(screen.getByTestId('snapshot-count').textContent).toBe('1')
      expect(screen.getByTestId('inspector-trip').textContent).toBe(vehicle.trip_id)
      expect(screen.getByText('52.52000 / 13.40500')).toBeTruthy()
      expect(mocks.map.mock.lastCall?.[0].vehicles).toEqual(accepted.vehicles)
    }

    expectSourcePanelsUnchanged()
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    expect(caption.textContent).toContain('Sem interpolação visual · posições do snapshot aceito')
    expect(caption.textContent).not.toContain('até 15 s')
    expectSourcePanelsUnchanged()
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    expect(caption.textContent).toContain('Suavização configurada')
    expect(caption.textContent).toContain('só com mapa disponível')
    expectSourcePanelsUnchanged()
    fireEvent.click(screen.getByRole('button', { name: 'Somente painéis' }))
    expect(caption.textContent).not.toMatch(/suavização|interpolação/i)
    expectSourcePanelsUnchanged()
  })

  it('provides reversible camera and panel controls while explicit motion choices override the system', () => {
    let reduced = false
    let notify = () => {}
    vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener: (_: string, listener: () => void) => { notify = listener }, removeEventListener: vi.fn() }))
    renderRadar()
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(false)
    act(() => { reduced = true; notify() })
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(true)
    act(() => { reduced = false; notify() })
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Mapa Lite' }))
    expect(mocks.map.mock.lastCall?.[0].viewMode).toBe('2d')
    fireEvent.click(screen.getByRole('button', { name: 'Vista 3D' }))
    expect(mocks.map.mock.lastCall?.[0].viewMode).toBe('3d')
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar painéis' }))
    expect(screen.queryByRole('complementary', { name: 'Rede de transporte' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Telemetria do snapshot' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Pontualidade diária por linha' })).toBeNull()
    expect(screen.getByTestId('map-trips').textContent).toBe('trip-42')
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar painéis' }))
    expect(screen.getByRole('region', { name: 'Telemetria do snapshot' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Pontualidade diária por linha' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(false)
    act(() => { reduced = true; notify() })
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(false)
    expect((screen.getByRole('button', { name: 'Reduzir movimento' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    act(() => { reduced = false; notify() })
    expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(true)
    expect(screen.getByRole('button', { name: 'Reduzir movimento' }).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Orbital reduced-motion CSS selectors (CPU only)', () => {
  const appCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'App.css'), 'utf8')
  let style: HTMLStyleElement

  beforeEach(() => {
    style = document.createElement('style')
    style.textContent = appCss
    document.head.appendChild(style)
  })
  afterEach(() => { style.remove() })

  function osSuppressors() {
    const mediaRules = Array.from(style.sheet!.cssRules).filter(
      (rule): rule is CSSMediaRule => rule.type === CSSRule.MEDIA_RULE &&
        (rule as CSSMediaRule).conditionText === '(prefers-reduced-motion: reduce)',
    )
    expect(mediaRules.length).toBeGreaterThan(0)
    const rules = mediaRules.flatMap(media => Array.from(media.cssRules)).filter(
      (rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE,
    )
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      for (const property of ['animation', 'transition']) {
        expect(rule.style.getPropertyValue(property)).toBe('none')
        expect(rule.style.getPropertyPriority(property)).toBe('important')
      }
    }
    return rules
  }

  function matchingSuppressors(host: Element, pseudo: string) {
    // Evaluate real CSSOM selectors in the OS-reduced branch, not jsdom's
    // computed styles (which neither evaluate media nor render pseudo-elements).
    // For a pseudo-element, match its originating host after separating ::before/after.
    return osSuppressors().flatMap(rule => rule.selectorText.split(',')).filter(selector => {
      const suffix = selector.trim().match(/::(?:before|after)$/)?.[0] ?? ''
      return suffix === pseudo && host.matches(selector.trim().slice(0, suffix ? -suffix.length : undefined))
    })
  }

  function systemReducedMotion() {
    const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }
    vi.stubGlobal('matchMedia', vi.fn(() => media))
    return media
  }

  it.each(['', '::before', '::after'])('exempts explicit full app elements%s from every OS suppressor while the OS stays reduced', pseudo => {
    const media = systemReducedMotion()
    renderRadar()
    const control = screen.getByRole('button', { name: 'Reduzir movimento' })
    expect(control.title).toContain('interface e do mapa')
    fireEvent.click(control)
    const shell = radar()
    expect(shell.getAttribute('data-reduced-motion')).toBe('false')
    expect(control.getAttribute('aria-pressed')).toBe('false')
    expect(media.matches).toBe(true)
    for (const host of [shell, ...shell.querySelectorAll('*')]) {
      expect(matchingSuppressors(host, pseudo), `${host.tagName}.${host.className}${pseudo}`).toEqual([])
    }
  })

  it.each(['', '::before', '::after'])('retains OS suppression for system-default and explicitly reduced controls%s', pseudo => {
    systemReducedMotion()
    renderRadar()
    const control = screen.getByRole('button', { name: 'Reduzir movimento' })
    const shell = radar()
    for (const explicit of [false, true]) {
      if (explicit) { fireEvent.click(control); fireEvent.click(control) }
      expect(shell.getAttribute('data-reduced-motion')).toBe('true')
      expect(mocks.map.mock.lastCall?.[0].reducedMotion).toBe(true)
      for (const host of [shell, ...shell.querySelectorAll('*')]) {
        expect(matchingSuppressors(host, pseudo).length, `${host.tagName}.${host.className}${pseudo}`).toBeGreaterThan(0)
      }
    }
  })

  it.each(['', '::before', '::after'])('preserves default OS reduction outside an opted-in app and for unspecified app motion%s', pseudo => {
    systemReducedMotion()
    render(<><App /><div className="orbital-shell"><button>Unspecified motion</button></div><button>Outside app</button></>)
    openArea('Live radar')
    fireEvent.click(screen.getByRole('button', { name: 'Reduzir movimento' }))
    for (const name of ['Unspecified motion', 'Outside app']) {
      expect(matchingSuppressors(screen.getByRole('button', { name }), pseudo).length).toBeGreaterThan(0)
    }
  })
})

describe('Site layout (CPU only: parsed rules, nothing is painted)', () => {
  const appCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'App.css'), 'utf8')
  let style: HTMLStyleElement

  beforeEach(() => {
    style = document.createElement('style')
    style.textContent = appCss
    document.head.appendChild(style)
  })
  afterEach(() => { style.remove() })

  /** Every declaration of a property on rules that match the element, with its media query. */
  function declared(element: Element, property: string) {
    const found: { media: string | null; value: string }[] = []
    const collect = (rules: CSSRuleList, media: string | null) => {
      for (const rule of Array.from(rules)) {
        if (rule.type === CSSRule.MEDIA_RULE) collect((rule as CSSMediaRule).cssRules, (rule as CSSMediaRule).conditionText)
        else if (rule.type === CSSRule.STYLE_RULE && element.matches((rule as CSSStyleRule).selectorText)) {
          const value = (rule as CSSStyleRule).style.getPropertyValue(property)
          if (value) found.push({ media, value })
        }
      }
    }
    collect(style.sheet!.cssRules, null)
    return found
  }

  it('bounds the planner to the screen at every width and lets only the narrow radar grow', () => {
    render(<App />)
    const site = document.querySelector('.site')!
    expect(declared(site, 'height')).toEqual([{ media: null, value: '100dvh' }])
    expect(appCss).toMatch(/\.site \{[^}]*height: 100vh;\s*height: 100dvh;/)
    expect(declared(screen.getByRole('main'), 'min-height')).toEqual([{ media: null, value: '0px' }])

    openArea('Live radar')
    expect(declared(site, 'height')).toEqual([
      { media: null, value: '100dvh' },
      { media: '(max-width: 900px)', value: 'auto' },
    ])
    // The shell takes what the header leaves instead of a whole screen.
    expect(declared(radar(), 'height')).toEqual([])
    expect(declared(radar(), 'min-height').some(({ value }) => /vh/.test(value))).toBe(false)
  })

  it("keeps the radar's map-control offsets away from the journey map", () => {
    const { container } = render(<>
      <div className="orbital-shell"><div className="maplibregl-ctrl-bottom-right" /></div>
      <div className="planner-map"><div className="maplibregl-ctrl-bottom-right" /></div>
    </>)
    const [inRadar, inPlanner] = container.querySelectorAll('.maplibregl-ctrl-bottom-right')
    expect(declared(inRadar, 'right').length).toBeGreaterThan(0)
    for (const property of ['right', 'bottom']) expect(declared(inPlanner, property)).toEqual([])
  })
})
