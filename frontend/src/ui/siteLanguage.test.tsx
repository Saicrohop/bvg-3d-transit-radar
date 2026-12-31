// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type PathCallbacks = Record<'onUnavailable' | 'onEmpty' | 'onLoading' | 'onUnsupported', () => void>

const runtime = vi.hoisted(() => ({
  realtime: vi.fn(),
  listeners: new Map<string, () => void>(),
  construct: vi.fn(),
  setLight: vi.fn(),
  installPath: vi.fn(),
  installStops: vi.fn(),
}))

// The maps are the real wrappers around fake libraries: no WebGL is ever requested.
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor() { runtime.construct() }
    on(event: string, listener: () => void) { runtime.listeners.set(event, listener); return this }
    addControl() {}
    addSource() {}
    addLayer() {}
    getSource() { return { setData() {} } }
    getLayer() { return undefined }
    getStyle() { return { layers: [] } }
    setPaintProperty() {}
    setLight = runtime.setLight
    getZoom() { return 12 }
    getBounds() { return { getWest: () => 13, getEast: () => 14, getSouth: () => 52, getNorth: () => 53 } }
    easeTo() {}
    fitBounds() {}
    remove() {}
  },
  NavigationControl: class {},
} }))
vi.mock('@deck.gl/mapbox', () => ({ MapboxOverlay: class { setProps() {} } }))
vi.mock('../map/transitRoutePath', () => ({ installSelectedRoutePathOverlay: runtime.installPath }))
vi.mock('../map/transitStops', () => ({ installTransitStopsOverlay: runtime.installStops }))
vi.mock('../realtime/useEstimatedVehiclePositions', () => ({ useEstimatedVehiclePositions: runtime.realtime }))

import App from '../App'
import { I18nProvider, type Locale } from '../i18n'
import { MapLibreLite } from '../map/MapLibreLite'
import { RadarMap } from '../map/RadarMap'
import { boardFixture, boardRowFixture, locatedJourneyFixture, twoLegSuggestionFixture } from '../planner/testFixtures'
import type { Station } from '../planner/types'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { MapErrorBoundary } from './LazyRadarMap'

const LOCALES: Locale[] = ['en', 'de', 'pt']

const JARGON = /snapshot|tripupdate|websocket|\bglbs?\b|\bdeck\b|gtfs|\butc\b|rollup|wgs84|json|telemetr/i
/** Ids of the schedule data, as the fixtures have them. */
const GTFS_ID = /\bde:\w|\b(u2-1|s1-2|308887037|17514_400)\b/
const PORTUGUESE = /Carregando|Linha|Parada|Viagem|Ônibus|Atraso|Mapa|Dados/
const ENGLISH = /\b(Loading|Lines?|Stops?|Trips?|Delay|Map|Data|Journeys?|Estimated|Selected|Vehicles?|Connected|Punctuality|Copy|Calendar|Later|Leaves|Platform|Save|Walk|End|Take|Get off|Where to|Start journey|Hide|Show)\b/i

const savedJourney = JSON.stringify({
  version: 1,
  nextId: 2,
  stations: [],
  journeys: [{
    id: 1,
    name: 'Nollendorfplatz → Alexanderplatz',
    origin: { stationId: 'de:nollen', name: 'Nollendorfplatz' },
    destination: { stationId: 'de:alex', name: 'Alexanderplatz' },
    lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
    time: '08:02',
    days: [1, 2, 3, 4, 5],
  }],
})

/** Everything a passenger can read or hear, without the technical details. */
function readable(root: Element = document.body): string[] {
  const copy = root.cloneNode(true) as Element
  copy.querySelectorAll('details[data-technical]').forEach(element => element.remove())
  const texts: string[] = []
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? '')
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const name of ['aria-label', 'title', 'placeholder', 'alt', 'aria-description']) {
      const value = element.getAttribute(name)
      if (value) texts.push(value)
    }
  }
  return texts.filter(text => text.trim() !== '')
}

function expectPlainLanguage(locale: Locale, root?: Element) {
  const texts = readable(root)
  expect(texts.length).toBeGreaterThan(0)
  expect(texts.filter(text => JARGON.test(text))).toEqual([])
  expect(texts.filter(text => GTFS_ID.test(text))).toEqual([])
  expect(texts.filter(text => /\{\w+\}/.test(text))).toEqual([])
  if (locale !== 'pt') expect(texts.filter(text => PORTUGUESE.test(text))).toEqual([])
  if (locale !== 'en') expect(texts.filter(text => ENGLISH.test(text))).toEqual([])
}

const station = (station_id: string, name: string): Station => ({
  station_id, name, child_stop_ids: [], lines: [{ short_name: 'U2', mode: 'u_bahn', color: null }],
})
const stations = [station('de:alex', 'Alexanderplatz'), station('de:nollen', 'Nollendorfplatz')]
const rankEntry = (over: Record<string, unknown>) => ({
  position: 1, route_id: '17514_400', route_short_name: 'S41', vehicle_category: 's_bahn',
  samples: 1200, on_time_ratio: 0.915, mean_delay_seconds: 16.5, ...over,
})
const punctuality = {
  date: '2026-10-19',
  most_punctual: [rankEntry({})],
  least_punctual: [rankEntry({ route_id: '17515_700', route_short_name: null, vehicle_category: 'bus', mean_delay_seconds: 90 })],
  totals: { routes: 2, route_categories: 2, samples: 2400, on_time: 2000, late: 400 },
}

/** Two modes, more than 12 rows, and a line without a name, headsign or platform. */
const departures = {
  ...boardFixture,
  within_the_hour: false,
  rows: [
    ...Array.from({ length: 13 }, (_, index) => ({
      ...boardRowFixture, stop_id: `de:nollen:${index}`,
      departures: ['11:12:00', '11:40:00', '28:10:00'].map((departure_time) => ({ ...boardRowFixture.departures[0], departure_time })),
    })),
    { ...boardRowFixture, route_short_name: null, route_mode: 'bus', route_color: null, headsign: null, platform_code: null },
  ],
}

const vehicles = [
  createEstimatedVehiclePosition({ trip_headsign: 'Westkreuz', delay_seconds: 125 }),
  createEstimatedVehiclePosition({ trip_id: 'trip-2', trip_headsign: 'Westkreuz' }),
  createEstimatedVehiclePosition({
    trip_id: 'trip-3', route_id: '17514_400', route_short_name: null, trip_headsign: null, direction_id: 1, vehicle_category: 'bus',
  }),
  createEstimatedVehiclePosition({ trip_id: 'trip-4', route_id: 'route-9', route_short_name: 'X9', vehicle_category: null }),
]
const received = {
  vehicles, rejectedMessages: 0,
  snapshot: {
    type: 'vehicle_position_snapshot', schema_version: 1, cycle_id: 'cycle-1',
    feed_timestamp: '2026-09-11T08:00:00Z', observed_at: '2026-09-11T08:00:02Z', positions: vehicles,
    statistics: { trip_updates_received: 7, positions_estimated: 4, positions_suppressed: 3 },
  },
}

type RadarState = { name: string; feed: Record<string, unknown>; selectTrip: boolean; says: Record<Locale, string[]> }
const RADAR_STATES: RadarState[] = [
  {
    name: 'no data and no connection', selectTrip: false,
    feed: { connectionStatus: 'error', vehicles: [], snapshot: null, rejectedMessages: 0, dataStatus: 'awaiting', dataStatusReason: 'awaiting_snapshot' },
    says: {
      en: ['Connection failed', 'No live data right now. You can still plan a journey with scheduled times.'],
      de: ['Live-Verbindung fehlgeschlagen', 'Zurzeit gibt es keine Live-Daten. Du kannst trotzdem eine Verbindung mit Fahrplanzeiten planen.'],
      pt: ['Falha na conexão', 'Sem dados ao vivo no momento. Você ainda pode planejar uma viagem com os horários programados.'],
    },
  },
  {
    name: 'recent data with a chosen trip', selectTrip: true,
    feed: { ...received, connectionStatus: 'open', dataStatus: 'fresh', dataStatusReason: 'recent_snapshot' },
    says: {
      en: ['Connected', 'Up to date', 'about 2 min late', 'Live data from 11 Sept, 10:00 (Berlin time)'],
      de: ['Verbunden', 'Aktuell', 'etwa 2 Min. verspätet', 'Live-Daten vom 11. Sept., 10:00 Uhr (Berliner Zeit)'],
      pt: ['Conectado', 'Atualizado', 'cerca de 2 min de atraso', 'Dados ao vivo de 11 de set., 10:00 (horário de Berlim)'],
    },
  },
  {
    name: 'old data', selectTrip: false,
    feed: { ...received, connectionStatus: 'open', dataStatus: 'stale', dataStatusReason: 'old_snapshot' },
    says: {
      en: ['Out of date', 'These are the last positions received, not current ones.', 'The live data received is already old.'],
      de: ['Veraltet', 'Das sind die zuletzt empfangenen Positionen, nicht die aktuellen.', 'Die empfangenen Live-Daten sind schon alt.'],
      pt: ['Desatualizado', 'Estas são as últimas posições recebidas, não as atuais.', 'Os dados ao vivo recebidos já são antigos.'],
    },
  },
  {
    name: 'reconnecting with rejected messages', selectTrip: false,
    feed: { ...received, connectionStatus: 'reconnecting', dataStatus: 'stale', dataStatusReason: 'no_recent_snapshot', rejectedMessages: 2 },
    says: {
      en: ['Reconnecting…', 'reconnecting automatically', 'Some live data could not be read and was ignored.'],
      de: ['Verbindung wird wiederhergestellt…', 'wird automatisch wiederhergestellt', 'Einige Live-Daten waren nicht lesbar und wurden ignoriert.'],
      pt: ['Reconectando…', 'a reconexão é automática', 'Alguns dados ao vivo não puderam ser lidos e foram ignorados.'],
    },
  },
]

beforeEach(() => {
  runtime.listeners.clear()
  runtime.realtime.mockReset().mockReturnValue(RADAR_STATES[0].feed)
  runtime.construct.mockReset()
  runtime.setLight.mockReset()
  runtime.installStops.mockReset().mockReturnValue(() => {})
  runtime.installPath.mockReset().mockReturnValue({ setRoutes() {}, dispose() {}, retry() {} })
  // Only the clock is fake: a moment inside the schedule of the fixture.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-03T07:00:00Z') })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => {
      if (url.endsWith('/api/planner/stations')) return { snapshot: locatedJourneyFixture.snapshot, stations }
      if (url.endsWith('/api/planner/departures')) return departures
      if (url.endsWith('/api/planner/journeys')) return { ...locatedJourneyFixture, transfer_suggestion: twoLegSuggestionFixture }
      return punctuality
    },
  })))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await vi.dynamicImportSettled() })
async function renderSite(locale: Locale, favorites: string | null = null) {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'berlin-pulse-locale' ? locale : favorites), setItem: vi.fn(),
  })
  render(<App />)
  await settle()
  expect(document.documentElement.lang).toBe(locale)
}
const radar = () => document.querySelector<HTMLElement>('.orbital-shell')!

describe.each(LOCALES)('the whole site in %s', locale => {
  it('speaks plainly at home, with a result and its details, and during a trip', async () => {
    const say = (words: Record<Locale, string>) => words[locale]
    const press = (words: Record<Locale, string>) => fireEvent.click(screen.getByRole('button', { name: say(words) }))
    const startTrip = { en: 'Start journey', de: 'Fahrt starten', pt: 'Iniciar viagem' }
    const endTrip = { en: 'End', de: 'Beenden', pt: 'Encerrar' }

    await renderSite(locale, savedJourney)
    // The next departure of the saved journey, which the site asks for by itself.
    await waitFor(() => expect(document.querySelector('.planner-favorite .planner-ribbon')).not.toBeNull())
    expectPlainLanguage(locale)

    for (const [index, name] of ['Nollendorfplatz', 'Alexanderplatz'].entries()) {
      const input = screen.getAllByRole('combobox')[index]
      fireEvent.click(input)
      expectPlainLanguage(locale)
      fireEvent.change(input, { target: { value: name } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    fireEvent.click(document.querySelector('button[type=submit]')!)
    await waitFor(() => expect(document.querySelectorAll('.planner-card')).toHaveLength(2))
    // The second card is the suggestion with a transfer, which has the longest detail.
    for (const card of document.querySelectorAll('.planner-card')) {
      fireEvent.click(card)
      await settle()
      expect(document.querySelector('.planner-timeline')).not.toBeNull()
      expectPlainLanguage(locale)
    }
    const transfer = { en: 'Transfer at Potsdamer Platz', de: 'Umstieg in Potsdamer Platz', pt: 'Troca em Potsdamer Platz' }
    expect(screen.getByText(transfer[locale])).toBeTruthy()
    const scheduled = { en: 'Scheduled times', de: 'Fahrplanzeiten', pt: 'Horários programados' }
    expect(screen.getByText(scheduled[locale])).toBeTruthy()

    press({ en: 'Later', de: 'Später', pt: 'Mais tarde' })
    // jsdom has no clipboard, so this is the message of a failed copy.
    press({ en: 'Copy', de: 'Kopieren', pt: 'Copiar' })
    await settle()
    expectPlainLanguage(locale)
    press({ en: 'Save journey', de: 'Strecke speichern', pt: 'Salvar trajeto' })
    expectPlainLanguage(locale)

    // The U2 leaves at 08:02 and arrives at 08:06, the S1 runs from 08:12 to 08:20.
    const titles: string[] = []
    for (const time of ['07:00', '07:05', '07:09', '07:21']) {
      // Back before the arrival, so that the journey can still be started.
      vi.setSystemTime(new Date('2026-11-03T07:00:00Z'))
      if (!screen.queryByRole('button', { name: say(startTrip) })) break
      const start = screen.getByRole('button', { name: say(startTrip) })
      vi.setSystemTime(new Date(`2026-11-03T${time}:00Z`))
      fireEvent.click(start)
      await settle()
      titles.push(document.querySelector('.planner-trip-title')!.textContent!)
      expectPlainLanguage(locale)
      press(endTrip)
    }
    // To board, on the way, at the change and at the end.
    expect(new Set(titles).size).toBe(4)
  })

  it('speaks plainly on the board of a stop', async () => {
    await renderSite(locale)
    const input = screen.getAllByRole('combobox')[2]
    fireEvent.click(input)
    fireEvent.change(input, { target: { value: 'Nollendorfplatz' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    // While it waits, and then with its rows.
    expectPlainLanguage(locale)
    await waitFor(() => expect(document.querySelectorAll('.planner-board-row')).toHaveLength(12))
    expectPlainLanguage(locale)
    fireEvent.click(screen.getByRole('button', { name: { en: 'Show all', de: 'Alle anzeigen', pt: 'Mostrar todas' }[locale] }))
    fireEvent.click(document.querySelector('.planner-when')!)
    expect(document.querySelectorAll('.planner-board-row')).toHaveLength(14)
    expectPlainLanguage(locale)
  })

  it.each(RADAR_STATES)('speaks plainly in the radar: $name', async ({ feed, selectTrip, says }) => {
    runtime.realtime.mockReturnValue(feed)
    await renderSite(locale)
    fireEvent.click(document.querySelectorAll('.site-nav button')[1])
    await settle()
    expect(radar().querySelector('.radar-map')).not.toBeNull()
    fireEvent.click(radar().querySelector('.punctuality-summary')!)
    await waitFor(() => expect(within(radar()).getAllByRole('table')).toHaveLength(2))
    if (selectTrip) {
      for (const row of radar().querySelectorAll('.route-row')) fireEvent.click(row)
      // Chosen again last, so that the late S41 is the inspected trip.
      const late = [...radar().querySelectorAll('.route-row')].find(row => row.textContent?.includes('S41'))!
      fireEvent.click(late)
      fireEvent.click(late)
      expect(radar().querySelector('.trip-inspector h2')?.textContent).toBe('S41')
      expect(radar().querySelectorAll('.selected-direction-chip')).toHaveLength(3)
    }

    expectPlainLanguage(locale)
    const text = readable(radar()).join('\n')
    for (const expected of says[locale]) expect(text).toContain(expected)
    // Raw identifiers belong in the technical details, which exist and stay closed.
    expect(text).not.toMatch(/1751[45]_[47]00|trip-|cycle-1/)
    const technical = radar().querySelectorAll<HTMLDetailsElement>('details[data-technical]')
    expect(technical.length).toBeGreaterThan(0)
    expect([...technical].some(details => details.open)).toBe(false)

    const notice = { en: 'Estimated positions, not GPS', de: 'Geschätzte Positionen, kein GPS', pt: 'Posições estimadas, não GPS' }
    const shown = within(radar()).getByText(notice[locale])
    expect(shown.closest('details, [hidden]')).toBeNull()
  })

  it.each([
    ['2D', MapLibreLite], ['3D', RadarMap],
  ] as const)('speaks plainly in every message of the %s map', (_, RadarRenderer) => {
    const inLanguage = (children: ReactNode) => <I18nProvider locale={locale}>{children}</I18nProvider>
    runtime.setLight.mockImplementation(() => { throw new Error('synthetic style failure') })
    const view = render(inLanguage(<RadarRenderer vehicles={vehicles} />))
    act(() => runtime.listeners.get('load')?.())
    const callbacks = runtime.installPath.mock.lastCall![3] as PathCallbacks
    act(() => { runtime.listeners.get('error')?.(); runtime.installStops.mock.lastCall![2]() })
    const seen = new Set<string>()
    for (const event of ['onLoading', 'onEmpty', 'onUnsupported', 'onUnavailable'] as const) {
      act(() => callbacks[event]())
      expectPlainLanguage(locale, view.container)
      for (const notice of screen.getAllByRole('status')) seen.add(notice.textContent ?? '')
    }
    // Four route messages, the missing parts and the missing stops; the 3D map adds its city style.
    expect(seen.size).toBe(RadarRenderer === RadarMap ? 7 : 6)
    expect(screen.getByRole('button').textContent).toBe({ en: 'Try again', de: 'Erneut versuchen', pt: 'Tentar de novo' }[locale])
    act(() => runtime.listeners.get('webglcontextlost')?.())
    expect(screen.getByRole('alert').textContent)
      .toContain({ en: 'graphics problem', de: 'Grafikproblem', pt: 'problema gráfico' }[locale])
    expectPlainLanguage(locale, view.container)
    view.unmount()

    runtime.installPath.mockImplementation(() => { throw new Error('synthetic layer failure') })
    const second = render(inLanguage(<RadarRenderer vehicles={vehicles} />))
    act(() => runtime.listeners.get('load')?.())
    expect(second.container.textContent)
      .toContain({ en: 'could not be drawn', de: 'nicht gezeichnet', pt: 'desenhar os percursos' }[locale])
    expectPlainLanguage(locale, second.container)
  })

  it('speaks plainly when a map cannot start or its code cannot be loaded', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    runtime.construct.mockImplementation(() => { throw new Error('synthetic start failure') })
    const Broken = () => { throw new Error('synthetic chunk failure') }
    render(
      <I18nProvider locale={locale}>
        <MapLibreLite vehicles={[]} />
        <MapErrorBoundary><Broken /></MapErrorBoundary>
      </I18nProvider>,
    )
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual({
      en: [
        'The map could not be started. Choose “No map” at the top; the panels keep working.',
        'The map is not available right now. The panels keep working. Choose “2D map” or “No map” at the top.',
      ],
      de: [
        'Die Karte konnte nicht gestartet werden. Wähle oben „Ohne Karte“; die Infobereiche funktionieren weiter.',
        'Die Karte ist zurzeit nicht verfügbar. Die Infobereiche funktionieren weiter. Wähle oben „2D-Karte“ oder „Ohne Karte“.',
      ],
      pt: [
        'Não foi possível iniciar o mapa. Escolha “Sem mapa” no topo; os painéis continuam funcionando.',
        'O mapa não está disponível no momento. Os painéis continuam funcionando. Escolha “Mapa 2D” ou “Sem mapa” no topo.',
      ],
    }[locale])
    expectPlainLanguage(locale)
  })
})

it('describes the page itself without naming only one of the two areas', () => {
  const page = new DOMParser().parseFromString(readFileSync(resolve(process.cwd(), 'index.html'), 'utf8'), 'text/html')
  expect(page.title).toBe('Berlin Pulse')
  const description = page.querySelector('meta[name=description]')?.getAttribute('content') ?? ''
  expect(description).toMatch(/plan/i)
  expect(description).toMatch(/estimated/i)
})
