// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import { DepartureBoard } from './DepartureBoard'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import { PlanView } from './PlanView'
import { boardFixture, boardRowFixture } from './testFixtures'
import type { BoardRow, DepartureBoardResponse, Station, StationListResponse, TransitMode } from './types'

const mapModules = vi.hoisted(() => vi.fn())
vi.mock('../map/JourneyMap', () => { mapModules('JourneyMap'); return { JourneyMap: () => null } })
vi.mock('maplibre-gl', () => { mapModules('maplibre-gl'); return { default: {} } })

// 08:00 in Berlin.
const NOW = new Date('2026-11-03T07:00:00Z')
const at = (time: string, day = '2026-11-03') => new Date(`${day}T${time}+01:00`)

const station = (station_id: string, name: string, more: Partial<Station> = {}): Station => ({
  station_id, name, child_stop_ids: [], lines: [], ...more,
})
const ALEX = station('de:alex', 'S+U Alexanderplatz Bhf (Berlin)', { other_station_ids: ['de:memhard'] })
const ZOO = station('de:zoo', 'S+U Zoologischer Garten Bhf (Berlin)')
const list = (stations = [ALEX, ZOO], snapshot = {}): StationListResponse => ({
  snapshot: { ...boardFixture.snapshot, ...snapshot }, stations,
})

type Leaves = string | [time: string, serviceDate: string]
const row = (leaves: Leaves[], change: Partial<BoardRow> = {}): BoardRow => ({
  ...boardRowFixture,
  stop_id: 'de:alex::1',
  stop_name: ALEX.name,
  ...change,
  departures: leaves.map((one, index) => {
    const [time, service_date] = typeof one === 'string' ? [one, '2026-11-03'] : one
    return { service_date, departure_time: `${time}:00`, trip_id: `${change.headsign ?? ''}-${index}` }
  }),
})
const board = (rows: BoardRow[], change: Partial<DepartureBoardResponse> = {}): DepartureBoardResponse => (
  { ...boardFixture, ...change, rows }
)
/** One row per minute from 08:10 on. */
const many = (count: number, mode: TransitMode = 'bus', name = 'Bus') => Array.from({ length: count }, (_, index) => (
  row([`08:${10 + index}`], { route_mode: mode, headsign: `${name} ${index + 1}` })
))
const failure = (code = 'network_unavailable') => new PlannerApiError(code, 'no', 0)

type Ask = PlannerClient['getDepartures']
type Props = ComponentProps<typeof DepartureBoard>

function deferred() {
  let resolve!: (value: DepartureBoardResponse) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<DepartureBoardResponse>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const settle = () => wait(0)

/** Opens a board that gets these answers, the last one again and again. */
async function open(answers: (DepartureBoardResponse | Error | Promise<DepartureBoardResponse>)[], { locale = 'en' as Locale, ...changes }: Partial<Props> & { locale?: Locale } = {}) {
  const ask = vi.fn<Ask>()
  for (const [index, answer] of answers.entries()) {
    const give = async () => {
      if (answer instanceof Error) throw answer
      return answer
    }
    if (index === answers.length - 1) ask.mockImplementation(give)
    else ask.mockImplementationOnce(give)
  }
  let props: Props = {
    client: { getDepartures: ask },
    station: ALEX,
    stations: { list: list(), error: null, reload: vi.fn() },
    starred: new Set<string>(),
    starFailures: 0,
    onToggleStar: vi.fn(),
    coverage: { min: '2026-10-15', max: '2026-12-12' },
    coverageEnd: '12 December 2026',
    active: true,
    now: new Date(),
    onHome: vi.fn(),
    onSearchFrom: vi.fn(),
    ...changes,
  }
  let language = locale
  const view = () => <I18nProvider key={language} locale={language}><DepartureBoard {...props} /></I18nProvider>
  const rendered = render(view())
  await settle()
  const update = async (next: Partial<Props>) => {
    props = { ...props, ...next }
    rendered.rerender(view())
    await settle()
  }
  return {
    ask,
    props,
    update,
    /** The clock of the screen, together with that of the system. */
    tick: async (now: Date) => {
      await wait(now.getTime() - Date.now())
      await update({ now })
    },
  }
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
/** The button that says for when the board is, and opens the choice. */
const time = () => document.querySelector<HTMLButtonElement>('.planner-when')!
const openTime = () => fireEvent.click(time())
const title = () => screen.getByRole('heading', { level: 2 })
const rows = () => screen.queryAllByRole('listitem')
/** What a screen reader says of each row. */
const spoken = () => rows().map((one) => one.querySelector('.planner-sr-only')!.textContent)
const part = (name: string, index = 0) => rows()[index].querySelector(`.planner-board-${name}`)?.textContent
const headsigns = () => rows().map((_, index) => part('to', index))
const later = (index = 0) => [...rows()[index].querySelectorAll('.planner-board-later > span')].map((one) => one.textContent)
const status = () => screen.getByRole('status').textContent
const alert = () => screen.queryByRole('alert')?.textContent
const bodies = (ask: ReturnType<typeof vi.fn<Ask>>) => ask.mock.calls.map(([body]) => body)

const UNAVAILABLE = 'The journey planner is not running. Start it on this computer; it takes about a minute to get ready.'
const SLOW = 'Still searching. Remote stops can take a little longer.'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a row', () => {
  it('shows the line, where it goes, the platform and three departures, the next one apart', async () => {
    await open([board([row(['08:02', '08:12', '08:22'], { headsign: 'S+U Pankow (Berlin)' })])])

    expect(rows()).toHaveLength(1)
    expect(rows()[0].querySelector('.planner-chip')?.textContent).toBe('U2')
    expect(part('to')).toBe('Pankow')
    expect(part('facts')).toBe('Platform 4')
    expect(part('next')).toBe('in 2 min')
    expect(later()).toEqual(['in 12 min', 'in 22 min'])
  })

  it('is one sentence for a screen reader, which hears nothing twice', async () => {
    await open([board([row(['08:02', '08:12', '08:22'], { headsign: 'S+U Pankow (Berlin)' })])])

    expect(spoken()).toEqual(['U2, Pankow, Platform 4, departs in 2 minutes, scheduled time, in 12 min, in 22 min'])
    for (const child of rows()[0].children) {
      expect(child.matches('.planner-sr-only') || child.getAttribute('aria-hidden') === 'true').toBe(true)
    }
    expect(within(rows()[0]).queryAllByRole('button')).toEqual([])
  })

  it('names a stop that has another name than the station', async () => {
    await open([board([
      row(['08:02'], { stop_id: 'de:memhard::2', stop_name: 'S+U Alexanderplatz Bhf/Memhardstr. (Berlin)' }),
      row(['08:03'], { stop_id: 'de:memhard::3', stop_name: 'S+U Alexanderplatz Bhf/Memhardstr. (Berlin)', platform_code: null }),
      row(['08:04'], { platform_code: null }),
    ])])

    expect(part('facts')).toBe('Platform 4, from S+U Alexanderplatz Bhf/Memhardstr.')
    expect(part('facts', 1)).toBe('from S+U Alexanderplatz Bhf/Memhardstr.')
    expect(rows()[2].querySelector('.planner-board-facts')).toBeNull()
    expect(spoken()[0]).toContain('Platform 4, from S+U Alexanderplatz Bhf/Memhardstr., departs in 2 minutes')
  })

  it('shows only the line without a headsign, and the mode without a name of the line', async () => {
    await open([board([
      row(['08:02'], { headsign: null, platform_code: null }),
      row(['08:03'], { route_short_name: null, route_mode: 'ferry', route_color: null, headsign: 'Kladow' }),
    ])])

    expect(part('to')).toBeUndefined()
    expect(spoken()).toEqual([
      'U2, departs in 2 minutes, scheduled time',
      'Ferry, Kladow, Platform 4, departs in 3 minutes, scheduled time',
    ])
  })

  it.each([
    ['en', ['now', 'in 60 min', '09:01'], 'departs now, scheduled time, in 60 min, 09:01'],
    ['de', ['jetzt', 'in 60 min', '09:01'], 'Abfahrt jetzt, laut Fahrplan, in 60 min, 09:01'],
    ['pt', ['agora', 'em 60 min', '09:01'], 'parte agora, horário programado, em 60 min, 09:01'],
  ] as const)('counts down for an hour and then shows the time (%s)', async (locale, [next, ...others], sentence) => {
    await open([board([row(['08:00', '09:00', '09:01'], { headsign: 'Pankow' })])], { locale })

    expect(part('next')).toBe(next)
    expect(later()).toEqual(others)
    expect(spoken()[0]).toContain(sentence)
  })

  it('names the day of a time that is not today, once', async () => {
    vi.setSystemTime(at('23:30:00'))
    await open([board([
      row(['23:40', '24:20', '24:50']),
      row([['04:12', '2026-11-04'], ['04:32', '2026-11-04'], ['28:52', '2026-11-04']], { headsign: 'Zoo' }),
    ])])

    // Within the hour nobody asks for the day.
    expect([part('next'), ...later()]).toEqual(['in 10 min', 'in 50 min', 'Tomorrow, 00:50'])
    expect(rows()[1].querySelector('.planner-board-next')?.firstChild?.textContent).toBe('04:12')
    expect(part('day', 1)).toBe('Tomorrow')
    expect(later(1)).toEqual(['04:32', 'Thu 5 Nov, 04:52'])
    expect(spoken()[1]).toBe('U2, Zoo, Platform 4, Tomorrow, 04:12, 04:32, Thu 5 Nov, 04:52')
  })

  /** A board for tomorrow at 08:00. */
  async function openTomorrow(answer: DepartureBoardResponse) {
    await open([board([]), answer])
    openTime()
    click('Other time')
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await wait(500)
    expect(time().textContent).toBe('Tomorrow, 08:00')
  }

  it('does not repeat the day that was chosen, and names each other one', async () => {
    await openTomorrow(board([
      row([['08:04', '2026-11-04'], ['08:14', '2026-11-04'], ['24:10', '2026-11-04']]),
      row([['25:10', '2026-11-04']], { headsign: 'Zoo' }),
    ]))

    expect([part('next'), ...later()]).toEqual(['08:04', '08:14', 'Thu 5 Nov, 00:10'])
    expect([part('day'), part('day', 1)]).toEqual([undefined, 'Thu 5 Nov'])
    expect(spoken()).toEqual([
      'U2, Pankow, Platform 4, 08:04, 08:14, Thu 5 Nov, 00:10', 'U2, Zoo, Platform 4, Thu 5 Nov, 01:10',
    ])
    expect(status()).toBe(spoken()[0])
  })

  it.each([
    ['11:12', 'The next departure is at 11:12.'],
    ['24:12', 'The next departure is at 00:12 (Thu 5 Nov).'],
  ])('names the day of the next one at %s only when it is not the chosen one', async (departure, text) => {
    await openTomorrow(board([row([[departure, '2026-11-04']])], { within_the_hour: false }))
    expect(status()).toBe(text)
    expect(screen.getAllByText(text)).toHaveLength(2)
  })

  it('gives equal lines to equal places from two platforms a row each', async () => {
    const errors = vi.spyOn(console, 'error')
    await open([board([row(['08:02']), row(['08:02'], { stop_id: 'de:alex::2', platform_code: '5' })])])

    expect([part('facts'), part('facts', 1)]).toEqual(['Platform 4', 'Platform 5'])
    expect(errors).not.toHaveBeenCalled()
  })
})

describe('the head of the board', () => {
  it('has the focus on the short name of the station, and its star', async () => {
    const { props, update } = await open([board([row(['08:02'])])])

    expect(title().textContent).toBe('Alexanderplatz')
    expect(document.activeElement).toBe(title())
    const star = button('Show Alexanderplatz first in the list')
    expect(star.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(star)
    expect(props.onToggleStar).toHaveBeenCalledExactlyOnceWith('de:alex')

    await update({ starred: new Set(['de:alex']), starFailures: 1 })
    expect(star.getAttribute('aria-pressed')).toBe('true')
    expect(alert()).toBe('This could not be saved on this device.')
  })

  it('gives the ways out to its caller', async () => {
    const { props } = await open([board([row(['08:02'])])])

    click('Home')
    expect(props.onHome).toHaveBeenCalledOnce()
    click('Find a journey from here')
    expect(props.onSearchFrom).toHaveBeenCalledExactlyOnceWith(ALEX)
  })

  it('offers "Now" and "Other time", and asks for the chosen one', async () => {
    const { ask } = await open([board([row(['08:02'])]), board([row(['08:05', '09:30'])])])
    // Nothing is chosen here to leave at, so it does not say "Leave now" as the search does.
    expect(time().textContent).toBe('Now')
    openTime()
    expect(screen.queryByRole('button', { name: 'Arrive by' })).toBeNull()

    click('Other time')
    fireEvent.change(screen.getByRole('combobox', { name: 'Hour' }), { target: { value: '09' } })
    expect(rows()).toEqual([])
    expect(status()).toBe('Searching…')
    await wait(500)

    expect(bodies(ask).map((body) => body.departure_after)).toEqual(['08:00:00', '09:00:00'])
    expect(rows()).toHaveLength(1)
  })

  it('hides nothing of a chosen time, and says what has left', async () => {
    await open([board([row(['08:02'])]), board([row(['07:30', '08:10'], { headsign: 'Pankow' })])])
    openTime()
    click('Other time')
    await wait(500)

    expect(part('next')).toBe('07:30')
    expect(part('facts')).toBe('Platform 4, departed (scheduled)')
    expect(later()).toEqual(['in 10 min'])
    expect(spoken()).toEqual(['U2, Pankow, Platform 4, 07:30, departed (scheduled), in 10 min'])
  })

  it('returns to "Now" when a reloaded schedule no longer covers the chosen day', async () => {
    const { update, ask, props } = await open([board([row(['08:02'])])])
    openTime()
    click('Other time')
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await wait(500)
    expect(button('Tomorrow, 08:00')).toBeTruthy()

    await update({ coverage: { min: '2026-10-15', max: '2026-11-03' }, stations: { ...props.stations, list: list() } })
    await wait(500)

    expect(time().textContent).toBe('Now')
    expect(bodies(ask).map((body) => body.service_date)).toEqual(['2026-11-03', '2026-11-04', '2026-11-03'])
  })
})

describe('waiting', () => {
  it('says that it searches, after 5 seconds that it may take a while, and leaves the rest usable', async () => {
    const slow = deferred()
    const { props } = await open([slow.promise])

    expect(status()).toBe('Searching…')
    expect(screen.getByRole('status').className).toBe('planner-message')
    await wait(4_999)
    expect(status()).toBe('Searching…')
    await wait(1)
    expect(status()).toBe(SLOW)
    // A planner that warms up may take more than a minute.
    await wait(120_000)
    expect(status()).toBe(SLOW)
    expect(alert()).toBeUndefined()

    click('Home')
    click('Show Alexanderplatz first in the list')
    expect(props.onHome).toHaveBeenCalledOnce()
    expect(props.onToggleStar).toHaveBeenCalledOnce()
    openTime()
    expect(button('Other time').disabled).toBe(false)

    await act(async () => slow.resolve(board([row(['08:05'])])))
    expect(rows()).toHaveLength(1)
    expect(status()).not.toContain('earching')
  })

  it('counts the 5 seconds anew for another time', async () => {
    await open([new Promise(() => {})])
    await wait(4_000)
    openTime()
    click('Other time')
    await wait(4_000)
    expect(status()).toBe('Searching…')
    await wait(1_000)
    expect(status()).toBe(SLOW)
  })

  it('never says that there are none when all have left and the next answer is late', async () => {
    const late = deferred()
    const { tick } = await open([board([row(['08:02'])]), late.promise])

    await tick(at('08:03:00'))
    expect(rows()).toEqual([])
    expect(screen.getByText('Searching…')).toBeTruthy()
    // A refresh: seen, but not announced.
    expect(status()).not.toContain('Searching…')
    await wait(5_000)
    expect(screen.getByText(SLOW)).toBeTruthy()
    expect(screen.queryByText('No departures found.')).toBeNull()

    await act(async () => late.reject(failure()))
    expect(alert()).toBe(UNAVAILABLE)
    expect(screen.queryByText(SLOW)).toBeNull()
    expect(screen.queryByText('No departures found.')).toBeNull()
  })
})

describe('without a departure within the hour', () => {
  it.each([
    ['en', 'The next departure is at 11:12.', 'The next departure is at 04:12 (Wed 4 Nov).', 'No departures found.'],
    ['de', 'Die nächste Abfahrt ist um 11:12.', 'Die nächste Abfahrt ist um 04:12 (Mi., 4. Nov.).', 'Keine Abfahrten gefunden.'],
    ['pt', 'A próxima partida é às 11:12.', 'A próxima partida é às 04:12 (qua., 4 de nov.).', 'Nenhuma partida encontrada.'],
  ] as const)('says when the next one is, or that there is none (%s)', async (locale, today, tomorrow, none) => {
    const within_the_hour = false
    const message = (text: string) => screen.queryAllByText(text, { selector: 'p.planner-message:not([role])' })
    await open([board([row(['11:12']), row(['11:40'])], { within_the_hour })], { locale })
    expect(message(today)).toHaveLength(1)
    expect(message(none)).toEqual([])
    cleanup()

    await open([board([row([['04:12', '2026-11-04']])], { within_the_hour })], { locale })
    expect(message(tomorrow)).toHaveLength(1)
    cleanup()

    await open([board([], { within_the_hour })], { locale })
    expect(message(none)).toHaveLength(1)
    expect(status()).toBe(none)
  })

  it('takes the first one that has not left, and says nothing once there is none', async () => {
    const { tick } = await open([
      board([row(['08:02']), row(['11:40'], { headsign: 'Zoo' })], { within_the_hour: false }), new Promise(() => {}),
    ])
    await tick(at('08:03:00'))
    expect(screen.getByText('The next departure is at 11:40.', { selector: 'p:not([role])' })).toBeTruthy()

    await tick(at('11:41:00'))
    expect(screen.queryByText(/^The next departure/, { selector: 'p:not([role])' })).toBeNull()
  })

  it('does not say it when there is one within the hour', async () => {
    await open([board([row(['08:02'])])])
    expect(screen.queryByText(/^The next departure/)).toBeNull()
  })
})

describe('the filter', () => {
  const mixed = [
    row(['08:02'], { route_mode: 'bus', headsign: 'A' }),
    row(['08:03'], { headsign: 'B' }),
    row(['08:04'], { route_mode: 'bus', headsign: 'C' }),
    row(['08:05'], { route_mode: 'regional', headsign: 'D' }),
  ]
  const pressed = () => screen.getAllByRole('button', { pressed: true }).map((one) => one.textContent)

  it('has a button for all and for each mode there is, and shows only that one', async () => {
    await open([board(mixed)])
    const filter = screen.getByRole('group', { name: 'Alexanderplatz' })
    expect([...filter.children].map((one) => one.textContent)).toEqual(['All', 'U-Bahn', 'Bus', 'Regional train'])
    expect(pressed()).toEqual(['All'])

    click('Bus')
    expect(pressed()).toEqual(['Bus'])
    expect(headsigns()).toEqual(['A', 'C'])
    click('All')
    expect(headsigns()).toEqual(['A', 'B', 'C', 'D'])
  })

  it('is not there for one mode', async () => {
    await open([board([mixed[0], mixed[2]])])
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bus' })).toBeNull()
  })

  it('returns to all when the chosen mode disappears, and stays there', async () => {
    const buses = (time: string) => row([time], { route_mode: 'bus', headsign: 'A' })
    const others = [row(['08:30'], { headsign: 'B' }), row(['08:31'], { route_mode: 'tram', headsign: 'C' })]
    const { tick } = await open([board([buses('08:02'), ...others]), board(others), board([buses('08:40'), ...others])])
    button('Bus').focus()
    click('Bus')

    await tick(at('08:03:00'))
    expect(headsigns()).toEqual(['B', 'C'])
    expect(pressed()).toEqual(['All'])
    // The pressed button is gone, and the focus must not be lost with it.
    expect(document.activeElement).toBe(title())

    await tick(at('08:31:00'))
    expect(button('Bus').getAttribute('aria-pressed')).toBe('false')
    expect(pressed()).toEqual(['All'])
  })

  it('keeps the mode for another time that has it too', async () => {
    await open([board(mixed)])
    click('Bus')
    openTime()
    click('Other time')
    await wait(500)
    expect(headsigns()).toEqual(['A', 'C'])
  })
})

describe('long boards', () => {
  it('shows 12 rows and then all, with the focus on the first new one', async () => {
    await open([board(many(15))])
    expect(rows()).toHaveLength(12)
    // A press with the mouse must not give the focus to a row.
    expect(document.querySelectorAll('.planner-board-row[tabindex]')).toHaveLength(0)
    button('Show all').focus()

    click('Show all')
    expect([...document.querySelectorAll('.planner-board-row[tabindex]')]).toEqual([rows()[12]])

    expect(rows()).toHaveLength(15)
    expect(document.activeElement).toBe(rows()[12])
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull()
  })

  it('has no button for 12 rows', async () => {
    await open([board(many(12))])
    expect(rows()).toHaveLength(12)
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull()
  })

  it('opens each filter on its own', async () => {
    await open([board([...many(14), ...many(13, 'tram', 'Tram')])])
    click('Bus')
    click('Show all')
    expect(rows()).toHaveLength(14)
    click('Tram')
    expect(rows()).toHaveLength(12)
    click('All')
    expect(rows()).toHaveLength(12)
    click('Bus')
    expect(rows()).toHaveLength(14)
  })

  it.each([
    ['de', 'Alle anzeigen', 'Alle'], ['pt', 'Mostrar todas', 'Todos'],
  ] as const)('says it in %s', async (locale, showAll, all) => {
    await open([board([...many(14), ...many(1, 'tram', 'Tram')])], { locale })
    expect(button(showAll)).toBeTruthy()
    expect(button(all)).toBeTruthy()
  })
})

describe('a refresh', () => {
  it('keeps the filter, the open rows and the focus, and announces nothing new', async () => {
    const first = [row(['08:02'], { headsign: 'gone' }), ...many(15)]
    const { tick, ask } = await open([board(first), board(many(15))])
    const focused = button('Show all')
    fireEvent.click(focused)
    const kept = rows()[12]
    expect(document.activeElement).toBe(kept)
    // What the first board had to say is over.
    await wait(5_000)
    expect(status()).toBe('')
    const changes = vi.fn()
    const observer = new MutationObserver(changes)
    observer.observe(screen.getByRole('status'), { childList: true, characterData: true, subtree: true })

    await tick(at('08:03:00'))

    expect(ask).toHaveBeenCalledTimes(2)
    expect(rows()).toHaveLength(15)
    expect(rows()[11]).toBe(kept)
    expect(document.activeElement).toBe(kept)
    expect(status()).toBe('')
    expect(changes).not.toHaveBeenCalled()
    observer.disconnect()
  })

  it('moves the focus of a row that has left to the title', async () => {
    const { tick } = await open([board([row(['08:02'], { headsign: 'gone' }), ...many(13)]), board(many(11))])
    click('Show all')
    expect(document.activeElement).toBe(rows()[12])

    await tick(at('08:03:00'))

    expect(document.activeElement).toBe(title())
  })

  it('leaves out what has left before the answer comes', async () => {
    const { tick } = await open([board([row(['08:02', '08:12'], { headsign: 'A' }), row(['08:10'], { headsign: 'B' })]), new Promise(() => {})])
    await tick(at('08:03:00'))

    expect(headsigns()).toEqual(['B', 'A'])
    expect(part('next', 1)).toBe('in 9 min')
  })
})

describe('what is announced', () => {
  it('is taken away again, so that a departure that has left is nowhere on the page', async () => {
    const first = board([row(['08:02'], { headsign: 'Pankow' }), row(['08:20'], { headsign: 'Zoo' })])
    const { tick } = await open([first, new Promise(() => {})])
    expect(status()).toContain('Pankow')
    await wait(5_000)
    expect(status()).toBe('')

    await tick(at('08:03:00'))
    expect(document.body.textContent).toContain('Zoo')
    expect(document.body.textContent).not.toContain('Pankow')
    expect(document.body.textContent).not.toContain('2 minutes')
  })

  it.each([
    [board([row(['11:12'])], { within_the_hour: false }), 'The next departure is at 11:12.'],
    [board([]), 'No departures found.'],
  ])('is never read twice: the text that is seen waits until it is over', async (answer, text) => {
    await open([answer])
    const read = () => screen.getAllByText(text).filter((one) => !one.closest('[aria-hidden="true"]'))
    expect(screen.getAllByText(text)).toHaveLength(2)
    expect(read()).toEqual([screen.getByRole('status')])

    await wait(5_000)
    expect(read()).toHaveLength(1)
    expect(read()[0].className).toBe('planner-message')
  })

  it.each([
    [board([row(['08:02'], { headsign: 'Pankow' }), row(['08:04'])]), 'U2, Pankow, Platform 4, departs in 2 minutes, scheduled time'],
    [board([row(['11:12'])], { within_the_hour: false }), 'The next departure is at 11:12.'],
    [board([]), 'No departures found.'],
  ])('is the first board, in a region that was there before', async (answer, text) => {
    const slow = deferred()
    await open([slow.promise])
    const region = screen.getByRole('status')

    await act(async () => slow.resolve(answer))

    expect(screen.getByRole('status')).toBe(region)
    expect(region.textContent).toBe(text)
    expect(region.classList.contains('planner-sr-only')).toBe(true)
  })

  it('is a failure, and the result of "Try again"', async () => {
    await open([failure(), board([row(['08:02'], { headsign: 'Pankow' })])])
    expect(alert()).toBe(UNAVAILABLE)
    expect(status()).toBe('')

    click('Try again')
    expect(status()).toBe('Searching…')
    await settle()
    expect(status()).toBe('U2, Pankow, Platform 4, departs in 2 minutes, scheduled time')
  })

  it('is only the failure when "Try again" fails, also beside the rows that are kept', async () => {
    const { tick } = await open([board([row(['08:02']), row(['08:20'], { headsign: 'Zoo' })]), failure()])
    await tick(at('08:03:00'))

    click('Try again')
    await settle()

    expect(headsigns()).toEqual(['Zoo'])
    expect(alert()).toBe(UNAVAILABLE)
    expect(status()).toBe('')
  })
})

describe('failures', () => {
  it.each([
    ['network_unavailable', UNAVAILABLE],
    ['request_failed', 'The planner could not answer this search. Try again.'],
    ['snapshot_unavailable', 'No schedule is available. It needs an update before you can search.'],
    ['unsupported_frequency_service', 'This service has no fixed timetable and cannot be planned here.'],
    ['service_date_out_of_coverage', 'The schedule available runs until 12 December 2026. It needs an update before you can search this date.'],
  ])('offers to try again after every one (%s)', async (code, message) => {
    const { ask } = await open([failure(code), board([row(['08:02'])])])
    expect(alert()).toBe(message)
    expect(screen.queryByText('No departures found.')).toBeNull()

    click('Try again')
    await settle()

    expect(ask).toHaveBeenCalledTimes(2)
    expect(rows()).toHaveLength(1)
    expect(alert()).toBeUndefined()
  })

  it('keeps the button and its focus while it tries, and gives the focus to the title when it goes', async () => {
    const [second, third] = [deferred(), deferred()]
    const { ask } = await open([failure(), second.promise, third.promise])
    const again = button('Try again')
    again.focus()

    click('Try again')
    expect(alert()).toBeUndefined()
    expect(button('Try again')).toBe(again)
    expect(again.getAttribute('aria-disabled')).toBe('true')
    click('Try again')
    await act(async () => second.reject(failure()))
    expect(ask).toHaveBeenCalledTimes(2)
    expect(alert()).toBe(UNAVAILABLE)
    expect(document.activeElement).toBe(again)
    expect(again.getAttribute('aria-disabled')).toBeNull()

    click('Try again')
    await act(async () => third.resolve(board([row(['08:05'])])))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(document.activeElement).toBe(title())
  })

  it('keeps the rows below the message when a refresh fails, until the next one works', async () => {
    const left = board([row(['08:02'], { headsign: 'gone' }), row(['08:20'], { headsign: 'Zoo' })])
    const { tick } = await open([left, failure(), board([row(['08:20'], { headsign: 'Zoo' })])])
    await tick(at('08:03:00'))

    expect(alert()).toBe(UNAVAILABLE)
    expect(headsigns()).toEqual(['Zoo'])
    const problem = document.querySelector('.planner-problem')!
    expect(problem.compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    button('Try again').focus()
    await tick(at('08:04:00'))
    expect(alert()).toBeUndefined()
    expect(document.activeElement).toBe(title())
  })
})

describe('a station that is gone', () => {
  it.each([
    ['en', 'This station is no longer in the schedule.', 'Home'],
    ['de', 'Diese Haltestelle ist nicht mehr im Fahrplan.', 'Start'],
    ['pt', 'Esta estação não está mais na tabela de horários.', 'Início'],
  ] as const)('is said, and only the way home remains (%s)', async (locale, message, home) => {
    const { update, props, ask } = await open([board([row(['08:02'])])], { locale })
    document.querySelector<HTMLElement>('.planner-when')!.focus()

    await update({ stations: { ...props.stations, list: list([ZOO], { schedule_hash: 'ffffffff' }) } })

    expect(alert()).toBe(message)
    expect(title().textContent).toBe('Alexanderplatz')
    expect(document.activeElement).toBe(title())
    expect(rows()).toEqual([])
    expect(screen.getAllByRole('button').map((one) => one.textContent)).toEqual([home])
    await wait(600_000)
    expect(ask).toHaveBeenCalledOnce()
  })

  it('goes on with the station that it was joined to', async () => {
    const { update, props, ask } = await open([board([row(['08:02'])])])
    const joined = station('de:new', 'S+U Alexanderplatz (Berlin)', { other_station_ids: ['de:alex'] })

    await update({ stations: { ...props.stations, list: list([joined, ZOO]) } })

    expect(bodies(ask).map((body) => body.station_id)).toEqual(['de:alex', 'de:new'])
    expect(alert()).toBeUndefined()
    click('Find a journey from here')
    expect(props.onSearchFrom).toHaveBeenCalledExactlyOnceWith(joined)
  })
})

// In this file no journey is ever searched for, so a map could only come from the board.
it('loads no map for the home page and the board', async () => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ version: 1, nextId: 1, journeys: [], stations: ['de:alex'] }) })
  const client = {
    planStationJourneys: vi.fn(), planAlternatives: vi.fn(), getDepartures: vi.fn<Ask>().mockResolvedValue(board([row(['08:02'])])),
  }
  render(<PlanView client={client} stations={{ list: list(), error: null, reload: vi.fn() }} active />)
  click('Alexanderplatz')
  await settle()
  await act(async () => { await vi.dynamicImportSettled() })

  expect(rows()).toHaveLength(1)
  expect(document.querySelector('.planner-map-pane')).toBeNull()
  expect(mapModules).not.toHaveBeenCalled()
})
