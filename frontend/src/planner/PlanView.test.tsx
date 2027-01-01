// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import { PlanView } from './PlanView'
import { shortStopName } from './stopName'
import {
  boardFixture,
  directJourneyFixture,
  locatedJourneyFixture,
  transferWithPathFixture,
  twoLegSuggestionFixture,
} from './testFixtures'
import type { JourneySearchResponse, Station, StationJourneySearchRequest, StationListResponse } from './types'
import type { useStations } from './useStations'

// The map itself is covered by JourneyMap.test.tsx; no renderer is loaded here.
const journeyMap = vi.hoisted(() => ({ mounted: vi.fn(), legs: vi.fn() }))
vi.mock('../map/JourneyMap', () => ({
  JourneyMap: ({ legs }: { legs: unknown }) => {
    useEffect(() => journeyMap.mounted(), [])
    useEffect(() => journeyMap.legs(legs), [legs])
    return <div data-testid="journey-map" />
  },
}))

// 08:00 in Berlin (CET) on a day inside the fixture coverage 2026-10-15..2026-12-12.
const IN_COVERAGE_NOW = new Date('2026-11-03T07:00:00Z')
const NOTICE = 'A departure is scheduled, but we cannot confirm the service is running.'
const SCHEDULE_DATE = 'Schedule from 18 October 2026'
const UNAVAILABLE = 'The journey planner is not running. Start it on this computer; it takes about a minute to get ready.'
const FAILED = 'The planner could not answer this search. Try again.'
const SLOW = 'Still searching. Remote stops can take a little longer.'

const station = (station_id: string, name: string): Station => ({
  station_id, name, child_stop_ids: [], lines: [{ short_name: 'U2', mode: 'u_bahn', color: null }],
})
const NOLLENDORF = station('de:nollen', 'U Nollendorfplatz (Berlin)')
const ALEX = station('de:alex', 'S+U Alexanderplatz Bhf (Berlin)')
const ZOO = station('de:zoo', 'S+U Zoologischer Garten Bhf (Berlin)')

const stationList = (snapshot: Partial<StationListResponse['snapshot']> = {}): StationListResponse => ({
  snapshot: { ...directJourneyFixture.snapshot, ...snapshot },
  stations: [ALEX, NOLLENDORF, ZOO],
})

type Stations = ReturnType<typeof useStations>
type Plan = PlannerClient['planStationJourneys']

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup({ stations = {} as Partial<Stations>, locale = 'en' as Locale } = {}) {
  const client = {
    planStationJourneys: vi.fn<Plan>().mockResolvedValue(directJourneyFixture),
    planAlternatives: vi.fn<Plan>().mockResolvedValue(directJourneyFixture),
    getDepartures: vi.fn<PlannerClient['getDepartures']>().mockResolvedValue(boardFixture),
  }
  // The next departures of saved journeys, asked for at home, are kept apart from the person's searches.
  const automatic = vi.fn<Plan>().mockResolvedValue({ ...directJourneyFixture, direct_journeys: [] })
  const planner = {
    ...client,
    planStationJourneys: ((...args) => (
      screenName() === 'home' ? automatic(...args) : client.planStationJourneys(...args)
    )) as Plan,
  }
  const state: Stations = { list: stationList(), error: null, reload: vi.fn(), ...stations }
  const view = (next: Stations, active: boolean) => (
    <I18nProvider locale={locale}>
      <PlanView client={planner} stations={next} active={active} />
    </I18nProvider>
  )
  const rendered = render(view(state, true))
  return {
    client,
    automatic,
    reload: state.reload,
    update: (next: Partial<Stations>, active = true) => rendered.rerender(view({ ...state, ...next }, active)),
    ...rendered,
  }
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const find = () => button('Find journeys')
const click = (name: string | RegExp) => fireEvent.click(button(name))
const card = () => button(/^U2, \d/)
const cardOrNull = () => screen.queryByRole('button', { name: /^U2, \d/ })

/** What was searched for, in place of the form; null while the form is shown. */
const line = () => screen.queryByRole('button', { name: /^Change search: / })
function openForm() {
  const pressed = line()
  if (pressed) fireEvent.click(pressed)
}

function pick(field: 'From' | 'To', chosen: Station) {
  openForm()
  const input = screen.getByRole('combobox', { name: field })
  fireEvent.click(input)
  fireEvent.change(input, { target: { value: chosen.name } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

function chooseRoute(origin = NOLLENDORF, destination = ALEX) {
  pick('From', origin)
  pick('To', destination)
}

/** The button that says when to leave, and opens the choice. */
const when = () => document.querySelector<HTMLButtonElement>('.planner-when')!
function openWhen() {
  openForm()
  if (when().getAttribute('aria-expanded') === 'false') fireEvent.click(when())
}
function chooseOtherTime() {
  openWhen()
  click('Leave at')
}
/** On `day` as it is shown. */
function arriveBy(time: string, day = 'Today') {
  openWhen()
  click('Arrive by')
  fireEvent.click(screen.getByRole('radio', { name: day }))
  for (const [index, name] of ['Hour', 'Minute'].entries()) {
    fireEvent.change(screen.getByRole('combobox', { name }), { target: { value: time.split(':')[index] } })
  }
}
type Option = 'Fewer changes' | 'Without buses'
const isOn = (name: Option) => button(name).getAttribute('aria-pressed') === 'true'
/** Turns it on, or off again. */
function toggle(name: Option) {
  openForm()
  click(name)
}
const screenName = () => document.querySelector('.planner-view')?.getAttribute('data-screen')
const detail = () => screen.queryByRole('region', { name: 'Journey details' })
const outcome = () => document.querySelector<HTMLElement>('.planner-outcome')

const settle = () => act(async () => {})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function swap() {
  openForm()
  click('Swap origin and destination')
}

/** With the button of the first screen, also from the results. */
async function search() {
  if (!screen.queryByRole('button', { name: 'Find journeys' })) click('Home')
  fireEvent.click(find())
  await settle()
}

function expectNotice() {
  expect(screen.getByText(NOTICE)).toBeTruthy()
  expect(screen.getByText(SCHEDULE_DATE)).toBeTruthy()
}

// Node has its own `localStorage` global, which hides the one of jsdom.
let items: Map<string, string>
const setItem = vi.fn((key: string, value: string) => void items.set(key, value))

beforeEach(() => {
  items = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem })
  journeyMap.mounted.mockClear()
  journeyMap.legs.mockClear()
  vi.useFakeTimers()
  vi.setSystemTime(IN_COVERAGE_NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PlanView', () => {
  it('plans a station journey for "Now" in Berlin at the moment of searching', async () => {
    const { client } = setup()
    chooseRoute()
    // The clock moved on since the last tick of the screen.
    vi.setSystemTime(new Date('2026-11-03T07:07:12Z'))
    await search()

    expect(client.planStationJourneys).toHaveBeenCalledExactlyOnceWith(
      {
        origin_station_id: NOLLENDORF.station_id,
        destination_station_id: ALEX.station_id,
        service_date: '2026-11-03',
        departure_after: '08:07:00',
        direct_limit: 5,
        estimated_transfers: true,
      },
      expect.any(AbortSignal),
    )
    expect(card()).toBeTruthy()
  })

  it('sends the chosen day and time for "Leave at"', async () => {
    const { client } = setup()
    chooseRoute()
    chooseOtherTime()
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Hour' }), { target: { value: '17' } })
    await search()

    expect(client.planStationJourneys.mock.calls[0][0])
      .toMatchObject({ service_date: '2026-11-04', departure_after: '17:00:00' })
  })

  it('keeps search disabled until two different stations are chosen', () => {
    setup()
    expect(find().disabled).toBe(true)
    chooseRoute(NOLLENDORF, NOLLENDORF)
    expect(find().disabled).toBe(true)
    expect(screen.getByText('Choose two different stations.')).toBeTruthy()

    pick('To', ALEX)

    expect(find().disabled).toBe(false)
    expect(screen.queryByText('Choose two different stations.')).toBeNull()
  })

  it('keeps the notice and the schedule date visible before, after and on failure', async () => {
    const { client } = setup()
    expectNotice()
    chooseRoute()
    await search()
    expectNotice()

    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('internal_error', 'server text', 500))
    await search()

    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expectNotice()
  })

  it('shows the notice alone while the schedule is not loaded', () => {
    const { container } = setup({ stations: { list: null } })

    expect(screen.getByText(NOTICE)).toBeTruthy()
    expect(container.textContent).not.toContain('Schedule from')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('combobox', { name: 'From' }))
    expect(screen.getAllByRole('status').map((status) => status.textContent)).toContain('Loading stations…')
  })

  it('shows a station-list failure with a retry', () => {
    const { reload } = setup({ stations: { list: null, error: 'plannerUnavailable' } })

    expect(screen.getByRole('alert').textContent).toBe(UNAVAILABLE)
    click('Try again')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('shows a transfer suggestion, chooses it and lists its stops', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce({
      ...directJourneyFixture,
      direct_journeys: [],
      transfer_suggestion: (await import('./testFixtures')).twoLegSuggestionFixture,
    })
    chooseRoute()
    await search()

    click(/^U2, S1/)

    expect(screen.getByText('Transfer at Potsdamer Platz')).toBeTruthy()
  })

  it('opens the first journey found inside its card, with its stops and the button to save it', async () => {
    setup()
    expect(detail()).toBeNull()
    chooseRoute()
    await search()

    expect(card().getAttribute('aria-expanded')).toBe('true')
    expect(card().parentElement?.contains(detail())).toBe(true)
    expect(within(detail()!).getByText('Nollendorfplatz', { selector: '.planner-stop-name' })).toBeTruthy()
    expect(within(detail()!).getByRole('button', { name: 'Save journey' })).toBeTruthy()
  })

  it('opens the transfer suggestion without a direct journey, and nothing without either', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce({
      ...directJourneyFixture, direct_journeys: [], transfer_suggestion: twoLegSuggestionFixture,
    })
    chooseRoute()
    await search()
    expect(screen.getByText('Transfer at Potsdamer Platz')).toBeTruthy()

    client.planStationJourneys.mockResolvedValueOnce({ ...directJourneyFixture, direct_journeys: [] })
    await search()
    expect(detail()).toBeNull()
  })

  it('mounts the journey map only while the planner is shown, and remembers "Hide map"', async () => {
    const { client, update } = setup()
    client.planStationJourneys.mockResolvedValue(locatedJourneyFixture)
    chooseRoute()
    await search()
    fireEvent.click(card())
    await act(async () => { await vi.dynamicImportSettled() })
    const map = () => screen.queryByTestId('journey-map')
    expect(map()).toBeTruthy()

    update({}, false)
    expect(map()).toBeNull()
    update({}, true)
    expect(map()).toBeTruthy()

    click('Hide map')
    await search()
    fireEvent.click(card())
    expect(map()).toBeNull()
    expect(button('Show map')).toBeTruthy()
  })

  it('opens another card in place and gives its route to the same map', async () => {
    const { client } = setup()
    const [journey] = locatedJourneyFixture.direct_journeys
    client.planStationJourneys.mockResolvedValue({
      ...locatedJourneyFixture,
      direct_journeys: [journey, { ...journey, trip_id: 'later', departure_time: '08:12:00', arrival_time: '08:28:00' }],
    })
    client.planAlternatives.mockResolvedValue({ ...locatedJourneyFixture, other_ways: [twoLegSuggestionFixture] })
    chooseRoute()
    await search()
    await act(async () => { await vi.dynamicImportSettled() })
    const cards = () => screen.getAllByRole('button', { name: /^U2, / })
    const open = () => cards().map((one) => one.getAttribute('aria-expanded'))
    expect(open()).toEqual(['true', 'false', 'false'])
    expect(journeyMap.legs).toHaveBeenCalledOnce()

    // Pressed again, it stays open and the camera stays where the person moved it.
    fireEvent.click(cards()[0])
    expect(open()).toEqual(['true', 'false', 'false'])
    expect(journeyMap.legs).toHaveBeenCalledOnce()

    cards()[1].focus()
    fireEvent.click(cards()[1])
    expect(open()).toEqual(['false', 'true', 'false'])
    expect(cards()[1].parentElement?.contains(detail())).toBe(true)
    expect(document.activeElement).toBe(cards()[1])
    expect(journeyMap.legs).toHaveBeenCalledTimes(2)
    expect(journeyMap.mounted).toHaveBeenCalledOnce()

    // One of the other ways opens in place too.
    fireEvent.click(cards()[2])
    expect(open()).toEqual(['false', 'false', 'true'])
    expect(cards()[2].parentElement?.contains(detail())).toBe(true)
  })

  it('shows the journeys at once and adds the alternatives when they arrive', async () => {
    const { client } = setup()
    const found = {
      ...directJourneyFixture, direct_journeys: [], transfer_suggestion: twoLegSuggestionFixture,
    }
    const slow = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValue(found)
    client.planAlternatives.mockReturnValue(slow.promise)
    chooseRoute()
    await search()

    const [request, signal] = client.planStationJourneys.mock.calls[0]
    expect(client.planAlternatives).toHaveBeenCalledExactlyOnceWith(request, signal)
    expect(screen.queryByText(/^If you miss the/)).toBeNull()
    expect(screen.queryByText('Other ways, by other lines')).toBeNull()

    const [transfer] = twoLegSuggestionFixture.transfers
    slow.resolve({
      ...found,
      transfer_suggestion: { ...twoLegSuggestionFixture, transfers: [{ ...transfer, if_missed: null }] },
      other_ways: [{ ...twoLegSuggestionFixture, legs: twoLegSuggestionFixture.legs.map((leg) => ({ ...leg, trip_id: `other-${leg.trip_id}` })) }],
    })
    await settle()
    expect(screen.getByText(/^If you miss the .*no good connection found after it$/)).toBeTruthy()
    expect(screen.getByText('Other ways, by other lines')).toBeTruthy()
  })

  it('keeps the journeys when the alternatives fail, and does not ask for them without a journey', async () => {
    const { client } = setup()
    client.planAlternatives.mockRejectedValue(new PlannerApiError('request_failed', 'no', 422))
    chooseRoute()
    await search()
    expect(card()).toBeTruthy()
    expect(screen.queryByText(FAILED)).toBeNull()

    client.planAlternatives.mockClear()
    client.planStationJourneys.mockResolvedValue({ ...directJourneyFixture, direct_journeys: [], transfer_suggestion: null })
    await search()
    expect(client.planAlternatives).not.toHaveBeenCalled()
  })

  it('ignores alternatives of an earlier search', async () => {
    const { client } = setup()
    const slow = deferred<JourneySearchResponse>()
    client.planAlternatives.mockReturnValueOnce(slow.promise)
    chooseRoute()
    await search()
    await search()
    slow.resolve({ ...directJourneyFixture, other_ways: [twoLegSuggestionFixture] })
    await settle()
    expect(card()).toBeTruthy()
    expect(screen.queryByText('Other ways, by other lines')).toBeNull()
  })

  it('says what comes next if the open journey is missed, and nothing for the last one', async () => {
    const { client } = setup()
    const later = { ...twoLegSuggestionFixture, departure_time: '08:07:00', arrival_time: '08:25:00' }
    const found = {
      ...directJourneyFixture,
      direct_journeys: [],
      transfer_suggestion: twoLegSuggestionFixture,
      later_transfer_suggestions: [{ ...later, legs: later.legs.map((leg) => ({ ...leg, trip_id: `${leg.trip_id}-b` })) }],
    }
    client.planStationJourneys.mockResolvedValueOnce(found)
    client.planAlternatives.mockResolvedValueOnce(found)
    chooseRoute()
    await search()
    expect(screen.getByText('If you miss it: U2 + S1 at 08:07, arrives 08:25 (5 min later)')).toBeTruthy()

    click(/08:07 – 08:25/)

    expect(screen.queryByText(/If you miss it/)).toBeNull()
  })

  it('announces a slow search after 5 seconds and cancels it, ignoring the late answer', async () => {
    const { client } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    await search()
    expect(screen.getByText('Searching…')).toBeTruthy()
    await wait(4_999)
    expect(screen.queryByText(SLOW)).toBeNull()
    await wait(1)
    expect(screen.getByText(SLOW)).toBeTruthy()

    click('Cancel')

    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
    expect(find().disabled).toBe(false)
    expect(screen.queryByText(SLOW)).toBeNull()
    await act(async () => pending.resolve(directJourneyFixture))
    expect(cardOrNull()).toBeNull()
  })

  it.each([
    ['origin', () => pick('From', ZOO)],
    ['destination', () => pick('To', ZOO)],
    ['departure', chooseOtherTime],
    ['order', swap],
  ])('aborts a running search without an error when the %s changes', async (_, change) => {
    const { client } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    await search()

    change()
    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => pending.reject(new PlannerApiError('network_unavailable', 'aborted', 0)))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(button('Done').disabled).toBe(false)
  })

  it('clears the results when the stations are swapped, and searches the other way at once', async () => {
    const { client } = setup()
    chooseRoute()
    await search()
    openForm()
    const pressed = button('Swap origin and destination')
    pressed.focus()

    fireEvent.click(pressed)

    expect(cardOrNull()).toBeNull()
    expect(detail()).toBeNull()
    expect(screenName()).toBe('results')
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0]).toMatchObject({
      origin_station_id: ALEX.station_id,
      destination_station_id: NOLLENDORF.station_id,
    })
    await settle()
    expect(card()).toBeTruthy()
    expect(document.activeElement).toBe(pressed)
  })

  it('aborts a running search when it is unmounted', async () => {
    const { client, unmount } = setup()
    client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)
    chooseRoute()
    await search()

    unmount()

    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
  })

  it('is hidden while inactive but keeps the running search and its result', async () => {
    const { client, update, container } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    await search()

    update({}, false)
    expect(container.querySelector<HTMLElement>('.planner-view')?.hidden).toBe(true)
    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(false)
    await act(async () => pending.resolve(directJourneyFixture))
    update({}, true)

    expect(card()).toBeTruthy()
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
  })

  it.each([
    ['service_date_out_of_coverage', 'The schedule available runs until 12 December 2026. It needs an update before you can search this date.', false],
    ['unsupported_frequency_service', 'This service has no fixed timetable and cannot be planned here.', false],
    ['snapshot_unavailable', 'No schedule is available. It needs an update before you can search.', false],
    ['network_unavailable', UNAVAILABLE, true],
    ['internal_error', FAILED, true],
    ['invalid_response', FAILED, true],
    ['request_failed', FAILED, true],
    ['invalid_request', FAILED, true],
    ['something_new', FAILED, true],
  ])('maps the %s error to its message', async (code, message, retryable) => {
    const { client, reload } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError(code, 'server text', 500))
    chooseRoute()
    await search()

    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(screen.queryByText('server text')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(retryable)
    expect(reload).not.toHaveBeenCalled()
    if (!retryable) return

    click('Try again')
    await settle()

    expect(card()).toBeTruthy()
    expect(client.planStationJourneys.mock.calls[1][0]).toEqual(client.planStationJourneys.mock.calls[0][0])
  })

  it('reloads the station list when a station is not found', async () => {
    const { client, reload } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('stop_not_found', 'x', 404))
    chooseRoute()
    await search()

    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([
    ['another', 'ffffffff', 1],
    ['the same', directJourneyFixture.snapshot.schedule_hash, 0],
  ])('reloads the list for %s schedule hash', async (_, schedule_hash, calls) => {
    const { client, reload } = setup()
    client.planStationJourneys.mockResolvedValueOnce({
      ...directJourneyFixture,
      snapshot: { ...directJourneyFixture.snapshot, schedule_hash },
    })
    chooseRoute()
    await search()

    expect(reload).toHaveBeenCalledTimes(calls)
  })

  it('blocks searching when "Now" is outside the schedule, and offers a reload', () => {
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'))
    const { reload } = setup()
    chooseRoute()

    expect(screen.getByRole('alert').textContent)
      .toBe('The current time is outside the available schedule, which runs until 12 December 2026.')
    expect(find().disabled).toBe(true)
    click('Try again')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('returns to "Now" when a reloaded schedule no longer covers the chosen day', async () => {
    const { update } = setup()
    chooseRoute()
    chooseOtherTime()
    await search()

    update({ list: stationList({ calendar_max_date: '2026-11-30' }) })
    expect(when().textContent).toMatch(/^Today, /)
    expect(card()).toBeTruthy()

    update({ list: stationList({ calendar_min_date: '2026-11-10' }) })
    expect(when().textContent).toBe('Leave now')
    expect(cardOrNull()).toBeNull()
  })

  it('also aborts a running search for a day the reloaded schedule no longer covers', async () => {
    const { client, update } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    chooseOtherTime()
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await search()

    update({ list: stationList({ calendar_max_date: '2026-11-03' }) })
    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => pending.resolve(directJourneyFixture))

    expect(cardOrNull()).toBeNull()
    expect(find().disabled).toBe(false)
  })

  const star = (chosen: Station) => button(`Show ${shortStopName(chosen.name)} first in the list`)
  const listed = (field: 'From' | 'To') => {
    fireEvent.click(screen.getByRole('combobox', { name: field }))
    return within(screen.getByRole('listbox', { name: field }))
      .getAllByRole('option')
      .map((option) => option.getAttribute('aria-label'))
  }
  const stored = () => JSON.parse(localStorage.getItem('berlin-pulse-favorites') ?? 'null')?.stations

  it('saves a starred station and lists it first in both fields, keeping the results', async () => {
    const { client } = setup()
    chooseRoute(ZOO, ALEX)
    await search()
    fireEvent.click(card())
    openForm()

    fireEvent.click(star(ZOO))

    expect(stored()).toEqual([ZOO.station_id])
    expect(star(ZOO).getAttribute('aria-pressed')).toBe('true')
    expect(star(ALEX).getAttribute('aria-pressed')).toBe('false')
    expect(card().getAttribute('aria-expanded')).toBe('true')
    for (const field of ['From', 'To'] as const) {
      expect(listed(field)[0]).toBe('Zoologischer Garten, U2, saved station')
      fireEvent.keyDown(screen.getByRole('combobox', { name: field }), { key: 'Escape' })
    }

    fireEvent.click(star(ZOO))
    expect(stored()).toEqual([])
    expect(listed('From')[0]).toBe('Alexanderplatz, U2')
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
  })

  it('keeps the star of a stop that was joined to another station, and removes it from there', () => {
    items.set('berlin-pulse-favorites', JSON.stringify({
      version: 1, nextId: 1, journeys: [], stations: ['de:alex-tram', ZOO.station_id],
    }))
    const joined = { ...ALEX, other_station_ids: ['de:alex-tram'] }
    setup({ stations: { list: { ...stationList(), stations: [joined, NOLLENDORF, ZOO] } } })
    pick('From', joined)
    expect(star(joined).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(star(joined))

    expect(star(joined).getAttribute('aria-pressed')).toBe('false')
    expect(stored()).toEqual([ZOO.station_id])
  })

  it('does not stop a running search when a star is pressed', async () => {
    const { client } = setup()
    client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)
    chooseRoute()
    await search()
    openForm()

    fireEvent.click(star(ALEX))

    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(false)
    expect(screen.getByText('Searching…')).toBeTruthy()
  })

  it('says when a star could not be saved, until a later change is saved', () => {
    const message = 'This could not be saved on this device.'
    setup()
    chooseRoute()
    setItem.mockImplementationOnce(() => {
      throw new Error('blocked')
    })

    fireEvent.click(star(ALEX))

    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(star(ALEX).getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(star(ALEX))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(star(ALEX).getAttribute('aria-pressed')).toBe('true')
  })

  it('writes no station or time to the address, storage or console', async () => {
    const storage = () => ({ getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() })
    const local = storage()
    const session = storage()
    vi.stubGlobal('localStorage', local)
    vi.stubGlobal('sessionStorage', session)
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level))
    const href = location.href
    setup()
    chooseRoute()
    await search()
    fireEvent.click(card())

    expect(location.href).toBe(href)
    expect(local.setItem).not.toHaveBeenCalled()
    expect(session.setItem).not.toHaveBeenCalled()
    logs.forEach((log) => expect(log).not.toHaveBeenCalled())
  })
})

describe('PlanView: home and results', () => {
  const saveWork = () => items.set('berlin-pulse-favorites', JSON.stringify({
    version: 1,
    nextId: 2,
    stations: [],
    journeys: [{
      id: 1,
      name: 'Work',
      origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
      destination: { stationId: ALEX.station_id, name: ALEX.name },
      lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
      time: '08:02',
      days: [1, 2, 3, 4, 5],
    }],
  }))
  const title = () => screen.queryByRole('heading', { level: 2, name: 'Where to?' })
  const favorites = () => screen.queryByRole('heading', { level: 2, name: 'Your journeys' })
  const pane = () => document.querySelector('.planner-map-pane')
  const located = (client: ReturnType<typeof setup>['client']) =>
    client.planStationJourneys.mockResolvedValue(locatedJourneyFixture)
  const loadMap = () => act(async () => { await vi.dynamicImportSettled() })

  it('keeps the notice outside of all that scrolls, on both screens', async () => {
    setup()
    const footer = () => screen.getByText(NOTICE).closest('footer')!
    expect(footer().parentElement).toBe(document.querySelector('.planner-view'))
    chooseRoute()
    await search()

    expect(footer().parentElement).toBe(document.querySelector('.planner-view'))
    expect(document.querySelector('.planner-body')?.contains(card())).toBe(true)
  })

  it('keeps the journeys when "Now" is chosen again', async () => {
    setup()
    chooseRoute()
    await search()
    openWhen()

    click('Now')

    expect(card()).toBeTruthy()
    expect(when().getAttribute('aria-expanded')).toBe('false')
  })

  it('starts at home with the title, the form and the saved journeys, without a map', () => {
    saveWork()
    setup()

    expect(screenName()).toBe('home')
    expect(title()).toBeTruthy()
    expect(find()).toBeTruthy()
    expect(favorites()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull()
    expect(pane()).toBeNull()
    expectNotice()
  })

  it('shows the results as soon as a search starts, and the map only with a journey', async () => {
    saveWork()
    const { client } = setup()
    const answer = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(answer.promise)
    chooseRoute()
    const field = screen.getByRole('combobox', { name: 'From' })
    find().focus()
    await search()

    expect(screenName()).toBe('results')
    expect(title()).toBeNull()
    expect(favorites()).toBeNull()
    expect(pane()).toBeNull()
    expectNotice()
    expect(document.activeElement).toBe(line())
    // The same form, so nothing in it gets lost.
    openForm()
    expect(screen.getByRole('combobox', { name: 'From' })).toBe(field)

    await act(async () => answer.resolve(locatedJourneyFixture))
    expect(pane()).toBeTruthy()
    expectNotice()
  })

  it('does not leave home for a search that cannot start', () => {
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'))
    saveWork()
    setup()
    click('Find journeys for Work')

    expect(screenName()).toBe('home')
  })

  it.each([
    ['after an error', () => Promise.reject(new PlannerApiError('internal_error', 'x', 500))],
    ['without a journey', () => Promise.resolve({ ...directJourneyFixture, direct_journeys: [], transfer_suggestion: null })],
  ])('has nothing beside the panel %s', async (_, answer) => {
    const { client } = setup()
    client.planStationJourneys.mockImplementationOnce(answer)
    chooseRoute()
    await search()

    expect(screenName()).toBe('results')
    expect(pane()).toBeNull()
  })

  it('searches again when another station is chosen, on the same map without the old route', async () => {
    const { client } = setup()
    located(client)
    chooseRoute()
    await search()
    await loadMap()
    const [shown] = journeyMap.legs.mock.calls[0]
    expect(shown).toHaveLength(1)
    const answer = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(answer.promise)

    pick('To', ZOO)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0]).toMatchObject({ destination_station_id: ZOO.station_id })
    expect(cardOrNull()).toBeNull()
    expect(screenName()).toBe('results')
    expect(pane()).toBeTruthy()
    expect(journeyMap.legs).toHaveBeenLastCalledWith([])

    await act(async () => answer.resolve(locatedJourneyFixture))
    expect(journeyMap.legs.mock.lastCall![0]).toHaveLength(1)
    expect(journeyMap.mounted).toHaveBeenCalledOnce()
  })

  it.each([
    ['fails', () => Promise.reject(new PlannerApiError('internal_error', 'x', 500))],
    ['finds nothing', () => Promise.resolve({ ...directJourneyFixture, direct_journeys: [], transfer_suggestion: null })],
  ])('keeps the map without a route when a later search %s', async (_, answer) => {
    const { client } = setup()
    located(client)
    chooseRoute()
    await search()
    await loadMap()
    client.planStationJourneys.mockImplementationOnce(answer)

    pick('To', ZOO)
    await settle()

    expect(pane()).toBeTruthy()
    expect(journeyMap.legs).toHaveBeenLastCalledWith([])
    expect(journeyMap.mounted).toHaveBeenCalledOnce()
  })

  it('searches once for several changes of the time, a moment after the last one', async () => {
    const { client } = setup()
    chooseRoute()
    await search()

    chooseOtherTime()
    await wait(400)
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await wait(400)
    fireEvent.change(screen.getByRole('combobox', { name: 'Hour' }), { target: { value: '17' } })
    await wait(499)
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    expect(cardOrNull()).toBeNull()
    await wait(1)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0])
      .toMatchObject({ service_date: '2026-11-04', departure_after: '17:00:00' })
    // The choice stays open: more may be changed.
    expect(when().getAttribute('aria-expanded')).toBe('true')
    await wait(5_000)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the form is closed', () => click('Done'), 2],
    ['another station is chosen', () => pick('To', ZOO), 2],
    ['the person goes home', () => click('Home'), 1],
  ])('does not search a second time after a change of the time when %s', async (_, act_, times) => {
    const { client } = setup()
    chooseRoute()
    await search()
    chooseOtherTime()

    act_()
    await wait(2_000)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(times)
  })

  it('sends nothing for the same station twice, nor after it is unmounted', async () => {
    const { client, unmount } = setup()
    chooseRoute()
    await search()
    pick('To', NOLLENDORF)
    await wait(2_000)
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    expect(screen.getByText('Choose two different stations.')).toBeTruthy()

    pick('To', ALEX)
    chooseOtherTime()
    unmount()
    await wait(2_000)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
  })

  it('does not search by itself at home', async () => {
    const { client } = setup()
    chooseRoute()
    chooseOtherTime()
    await wait(2_000)

    expect(screenName()).toBe('home')
    expect(client.planStationJourneys).not.toHaveBeenCalled()
  })

  it('goes home with the fields kept, the search stopped and the focus on the title', async () => {
    const { client } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    await search()

    click('Home')

    expect(screenName()).toBe('home')
    expect(document.activeElement).toBe(title())
    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'From' }).value).toBe('Nollendorfplatz')
    expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'To' }).value).toBe('Alexanderplatz')
    await act(async () => pending.resolve(locatedJourneyFixture))
    expect(screenName()).toBe('home')
    expect(pane()).toBeNull()
  })

  it('leaves no journey or map at home after the results', async () => {
    const { client } = setup()
    located(client)
    chooseRoute()
    await search()

    click('Home')

    expect(cardOrNull()).toBeNull()
    expect(pane()).toBeNull()
    expectNotice()
  })

  it('remembers "Hide map" across journeys, home and a visit to the radar', async () => {
    const { client, update } = setup()
    located(client)
    chooseRoute()
    await search()
    click('Hide map')

    click('Home')
    await search()
    update({}, false)
    update({}, true)
    await act(async () => { await vi.dynamicImportSettled() })

    expect(screen.queryByTestId('journey-map')).toBeNull()
    expect(button('Show map')).toBeTruthy()
  })

  it.each([
    ['de', 'Wohin geht’s?', 'Jetzt losfahren', 'Verbindungen suchen', 'Start'],
    ['pt', 'Para onde vamos?', 'Sair agora', 'Buscar viagens', 'Início'],
  ] as const)('speaks %s', async (locale, where, leaveNow, findLabel, home) => {
    setup({ locale })
    expect(screen.getByRole('heading', { level: 2, name: where })).toBeTruthy()
    expect(when().textContent).toBe(leaveNow)
    screen.getAllByRole('combobox').slice(0, 2).forEach((input, index) => {
      fireEvent.click(input)
      fireEvent.change(input, { target: { value: [NOLLENDORF, ALEX][index].name } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    click(findLabel)
    await settle()

    expect(button(home)).toBeTruthy()
  })
})

describe('PlanView: the form in one line', () => {
  const form = () => document.querySelector<HTMLFormElement>('.planner-form')!
  const escape = (target: Element) => fireEvent.keyDown(target, { key: 'Escape' })

  it('takes the place of the form once a search starts, with the focus on it', async () => {
    setup()
    expect(line()).toBeNull()
    chooseRoute()
    find().focus()
    fireEvent.click(find())

    expect(line()!.textContent).toBe('Nollendorfplatz → AlexanderplatzLeave now')
    expect(line()!.getAttribute('aria-label')).toBe('Change search: Nollendorfplatz to Alexanderplatz, Leave now')
    expect(document.activeElement).toBe(line())
    expect(form().hidden).toBe(true)
    expect(screen.queryByRole('combobox', { name: 'From' })).toBeNull()
    await settle()
    expect(document.activeElement).toBe(line())
    expect(screen.queryByRole('button', { name: 'Find journeys' })).toBeNull()
  })

  it('opens the form with the focus on "Done", which closes it and searches nothing', async () => {
    const { client } = setup()
    chooseRoute()
    await search()
    openForm()

    expect(line()).toBeNull()
    expect(form().hidden).toBe(false)
    expect(document.activeElement).toBe(button('Done'))
    expect(card()).toBeTruthy()

    click('Done')
    expect(document.activeElement).toBe(line())
    expect(form().hidden).toBe(true)
    expect(card()).toBeTruthy()
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
  })

  it('brings the opened form into view, and last its buttons, which win in a low window', async () => {
    setup()
    chooseRoute()
    await search()
    const shown: unknown[] = []
    Element.prototype.scrollIntoView = function (options) { shown.push([this, options]) }
    try {
      openForm()
      expect(shown).toEqual([
        [form(), { block: 'nearest' }],
        [button('Done').parentElement, { block: 'nearest' }],
      ])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('stays open while stations and the time are changed, and then says the new ones', async () => {
    const { client } = setup()
    chooseRoute()
    await search()
    pick('To', ZOO)
    await settle()
    expect(line()).toBeNull()
    chooseOtherTime()
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await wait(500)
    expect(line()).toBeNull()
    expect(client.planStationJourneys).toHaveBeenCalledTimes(3)

    click('Done')
    expect(line()!.textContent).toBe('Nollendorfplatz → Zoologischer GartenTomorrow, 08:00')
    // The same words as on the button of the form.
    openForm()
    expect(when().textContent).toBe('Tomorrow, 08:00')
  })

  it('closes with Escape, after a list or a choice that is open', async () => {
    setup()
    chooseRoute()
    await search()
    openForm()
    const from = screen.getByRole('combobox', { name: 'From' })
    from.focus()
    fireEvent.click(from)
    escape(from)
    expect(from.getAttribute('aria-expanded')).toBe('false')
    expect(line()).toBeNull()
    openWhen()
    escape(when())
    expect(when().getAttribute('aria-expanded')).toBe('false')
    expect(line()).toBeNull()

    escape(when())
    expect(document.activeElement).toBe(line())
    openForm()
    escape(button('Done'))
    expect(line()).toBeTruthy()
  })

  it('closes when another journey is opened, which keeps the focus', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce({
      ...directJourneyFixture, transfer_suggestion: twoLegSuggestionFixture,
    })
    chooseRoute()
    await search()
    openForm()
    const other = button(/^U2, S1/)
    other.focus()
    fireEvent.click(other)

    expect(line()).toBeTruthy()
    expect(document.activeElement).toBe(button(/^U2, S1/))
  })

  it('stays open while something is wrong with the search, and while that is put right', async () => {
    setup()
    chooseRoute()
    await search()
    pick('To', NOLLENDORF)
    expect(screen.getByText('Choose two different stations.')).toBeTruthy()
    expect(button('Done').disabled).toBe(true)
    escape(screen.getByRole('combobox', { name: 'To' }))
    expect(line()).toBeNull()

    pick('To', ZOO)
    await settle()
    expect(line()).toBeNull()
    expect(button('Done').disabled).toBe(false)
  })

  it('opens by itself when "Now" leaves the schedule, to say so', async () => {
    const { update } = setup()
    chooseRoute()
    await search()
    update({ list: stationList({ calendar_max_date: '2026-11-02' }) })

    expect(line()).toBeNull()
    expect(form().hidden).toBe(false)
    expect(form().querySelector('[role="alert"]')).toBeTruthy()
  })

  it('says that it searches, at once and while it waits for the next change of the time', async () => {
    const { client } = setup()
    const answer = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(answer.promise)
    chooseRoute()
    fireEvent.click(find())
    expect(within(outcome()!).getByText('Searching…')).toBeTruthy()
    await act(async () => answer.resolve(directJourneyFixture))
    expect(within(outcome()!).queryByText('Searching…')).toBeNull()

    chooseOtherTime()
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    expect(within(outcome()!).getByText('Searching…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Find journeys' })).toBeNull()
  })

  it('offers the search again where the journeys would be once it was cancelled', async () => {
    const { client } = setup()
    client.planStationJourneys.mockReturnValueOnce(new Promise(() => {}))
    chooseRoute()
    fireEvent.click(find())
    await wait(5_000)
    click('Cancel')

    expect(outcome()!.contains(find())).toBe(true)
    await search()
    expect(card()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Find journeys' })).toBeNull()
  })

  it('leaves the results with the arrow, for the whole form at home', async () => {
    setup()
    chooseRoute()
    await search()
    click('Home')

    expect(screenName()).toBe('home')
    expect(line()).toBeNull()
    expect(form().hidden).toBe(false)
    expect(find().disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
  })

  it.each([
    ['de', 'Suche ändern: Nollendorfplatz nach Alexanderplatz, Jetzt losfahren', 'Verbindungen suchen', 'Fertig'],
    ['pt', 'Mudar a busca: de Nollendorfplatz para Alexanderplatz, Sair agora', 'Buscar viagens', 'Pronto'],
  ] as const)('speaks %s', async (locale, label, find, done) => {
    items.set('berlin-pulse-favorites', JSON.stringify({ version: 1, nextId: 2, stations: [], journeys: [] }))
    setup({ locale })
    for (const [index, chosen] of [NOLLENDORF, ALEX].entries()) {
      const input = screen.getAllByRole('combobox')[index]
      fireEvent.click(input)
      fireEvent.change(input, { target: { value: chosen.name } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    click(find)
    await settle()
    click(label)
    expect(button(done)).toBeTruthy()
  })
})

describe('PlanView: the end of a search', () => {
  const [journey] = directJourneyFixture.direct_journeys
  const answer = (...departures: string[]): JourneySearchResponse => ({
    ...directJourneyFixture,
    direct_journeys: departures.map((departure_time) => ({ ...journey, trip_id: departure_time, departure_time })),
  })
  const announced = () => outcome()!.querySelector('.planner-found')!
  /** Every text that the status region gets from now on. */
  function listen() {
    const said: (string | null)[] = []
    const region = announced()
    const observer = new MutationObserver(() => said.push(region.textContent))
    observer.observe(region, { childList: true, characterData: true, subtree: true })
    return said
  }
  const widths = (narrow: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
    matches: narrow && query === '(max-width: 859px)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  let scrolled: Element[]

  beforeEach(() => {
    scrolled = []
    Element.prototype.scrollIntoView = function (options) {
      if ((options as ScrollIntoViewOptions).behavior) scrolled.push(this)
    }
  })
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('says once how many journeys were found, in a region that was there before', async () => {
    const { client } = setup()
    const first = deferred<JourneySearchResponse>()
    const others = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(first.promise)
    client.planAlternatives.mockReturnValueOnce(others.promise)
    chooseRoute()
    await search()
    const region = announced()
    expect(region.getAttribute('role')).toBe('status')
    expect(region.textContent).toBe('')
    const said = listen()

    // The suggestion is shown too.
    const found = { ...answer('08:02:00', '08:12:00'), transfer_suggestion: twoLegSuggestionFixture }
    await act(async () => first.resolve(found))
    expect(said).toEqual(['3 trips found'])

    await act(async () => others.resolve({ ...found, other_ways: [twoLegSuggestionFixture] }))
    fireEvent.click(screen.getAllByRole('button', { name: /^U2, \d/ })[1])
    await settle()
    expect(said).toEqual(['3 trips found'])
    expect(announced()).toBe(region)
  })

  it('leaves what "Later" brings to its own message', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce(answer('08:02:00', '08:12:00'))
    chooseRoute()
    await search()
    const said = listen()
    client.planStationJourneys.mockResolvedValueOnce(answer('08:22:00'))
    client.planAlternatives.mockResolvedValueOnce(answer('08:22:00'))

    click('Later')
    await settle()

    expect(said).toEqual([])
    const statuses = screen.getAllByRole('status').map((status) => status.textContent)
    expect(statuses.filter((text) => text?.includes('found'))).toEqual(['2 trips found', '1 trip found'])
  })

  it('says it again for the same number after another search', async () => {
    setup()
    chooseRoute()
    await search()
    const said = listen()

    swap()
    await settle()

    expect(said.at(-1)).toBe('1 trip found')
    expect(said).toContain('')
  })

  it('says that none was found, and only there', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce(answer())
    chooseRoute()
    await search()

    expect(announced().textContent).toBe('0 trips found')
    expect(screen.getByText(/^No direct journey after/).closest('[role="status"]')).toBeNull()
  })

  it('leaves an error to its alert, and the name of the outcome without a count', async () => {
    const { client } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('internal_error', 'x', 500))
    chooseRoute()
    await search()
    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expect(announced().textContent).toBe('')

    await search()
    expect(announced().textContent).toBe('1 trip found')
    // Read when the outcome takes the focus.
    expect(outcome()!.getAttribute('aria-label')).toBe('Find journeys')
    expect(outcome()!.hasAttribute('aria-describedby')).toBe(false)
  })

  it('has the focus on the line until the end, and sends nothing more when the form is opened and closed', async () => {
    const { client } = setup()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    chooseRoute()
    find().focus()
    await search()

    openForm()
    click('Done')
    openForm()
    // Enter in a field.
    fireEvent.submit(document.querySelector('.planner-form')!)
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(false)

    await act(async () => pending.resolve(directJourneyFixture))
    expect(document.activeElement).toBe(line())
    expect(scrolled).toEqual([])
  })

  it.each([
    ['beside the map', false],
    ['in one column', true],
  ])('gives the focus of "Try again" to the outcome %s', async (_, narrow) => {
    widths(narrow)
    const { client } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('internal_error', 'x', 500))
    chooseRoute()
    await search()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    scrolled.length = 0
    button('Try again').focus()

    click('Try again')

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(document.activeElement).toBe(outcome())
    await act(async () => pending.resolve(directJourneyFixture))
    expect(document.activeElement).toBe(outcome())
    expect(scrolled).toEqual(narrow ? [card()] : [])
  })

  it('neither scrolls nor moves the focus for a search that a change starts', async () => {
    widths(true)
    setup()
    chooseRoute()
    await search()
    scrolled.length = 0
    openForm()
    const field = screen.getByRole('combobox', { name: 'To' })
    field.focus()
    const said = listen()

    pick('To', ZOO)
    await settle()

    expect(said.at(-1)).toBe('1 trip found')
    expect(document.activeElement).toBe(field)
    expect(scrolled).toEqual([])
  })

  it('does not take the focus back from where the person moved it after "Try again"', async () => {
    const { client } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('internal_error', 'x', 500))
    chooseRoute()
    await search()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    click('Try again')
    openForm()
    const field = screen.getByRole('combobox', { name: 'From' })
    field.focus()

    await act(async () => pending.resolve(directJourneyFixture))

    expect(document.activeElement).toBe(field)
  })

  it.each([
    ['beside the map', false],
    ['in one column', true],
  ])('gives the focus of "Cancel" to the outcome %s', async (_, narrow) => {
    widths(narrow)
    const { client } = setup()
    client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)
    chooseRoute()
    await search()
    await wait(5_000)
    button('Cancel').focus()

    click('Cancel')

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(document.activeElement).toBe(outcome())
    expect(scrolled).toEqual([])
  })
})

describe('PlanView: later journeys', () => {
  const NO_LATER = 'No later journeys found.'
  const [journey] = directJourneyFixture.direct_journeys
  const ride = (departure_time: string, arrival_time: string, service_date = journey.service_date) =>
    ({ ...journey, trip_id: `${service_date} ${departure_time}`, service_date, departure_time, arrival_time })
  const answer = (...direct_journeys: typeof journey[]): JourneySearchResponse =>
    ({ ...directJourneyFixture, direct_journeys })
  const FIRST = answer(ride('08:02:00', '08:18:00'), ride('08:12:00', '08:28:00'))
  const NEXT = answer(ride('08:12:00', '08:28:00'), ride('08:22:00', '08:38:00'))
  const noDirect = (suggestion: JourneySearchResponse['transfer_suggestion']): JourneySearchResponse =>
    ({ ...directJourneyFixture, direct_journeys: [], transfer_suggestion: suggestion })
  /** The journey with a transfer of the fixtures, ten minutes later. */
  const laterChange = {
    ...twoLegSuggestionFixture,
    departure_time: '08:12:00',
    arrival_time: '08:30:00',
    legs: twoLegSuggestionFixture.legs.map((leg) => ({ ...leg, trip_id: `${leg.trip_id}-b` })),
  }

  const cards = () => screen.getAllByRole('button', { name: /^U2/ })
  const departures = () => cards().map((one) => one.getAttribute('aria-label')!.match(/\d\d:\d\d/)![0])
  const later = () => button('Later')
  const laterOrNull = () => screen.queryByRole('button', { name: 'Later' })
  const status = (text: string) => screen.getAllByRole('status').find((one) => one.textContent === text)
  async function pressLater() {
    later().focus()
    fireEvent.click(later())
    await settle()
  }

  async function searched(first: JourneySearchResponse = FIRST) {
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValueOnce(first)
    rendered.client.planAlternatives.mockResolvedValueOnce(first)
    chooseRoute()
    await search()
    return rendered
  }

  it('adds what leaves after the last one to the main group and keeps what was there', async () => {
    const first = { ...FIRST, transfer_suggestion: twoLegSuggestionFixture }
    const otherWay = { ...laterChange, departure_time: '08:05:00' }
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValueOnce(first)
    rendered.client.planAlternatives.mockResolvedValueOnce({ ...first, other_ways: [otherWay] })
    chooseRoute()
    await search()
    const { client } = rendered
    client.planStationJourneys.mockResolvedValueOnce(NEXT)
    fireEvent.click(cards()[1])
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll

    await pressLater()

    expect(client.planStationJourneys.mock.calls[1][0]).toEqual({
      origin_station_id: NOLLENDORF.station_id,
      destination_station_id: ALEX.station_id,
      service_date: '2026-11-03',
      departure_after: '08:13:00',
      direct_limit: 5,
      estimated_transfers: true,
    })
    // Two direct ones, the new one, then the suggestion and the other way of the first search.
    expect(departures()).toEqual(['08:02', '08:12', '08:22', '08:02', '08:05'])
    expect(cards().map((one) => one.getAttribute('aria-expanded')))
      .toEqual(['false', 'true', 'false', 'false', 'false'])
    expect(document.activeElement).toBe(later())
    expect(status('1 trip found')).toBeTruthy()
    expect(scroll).not.toHaveBeenCalled()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('leaves out journeys shown as a suggestion or as another way', async () => {
    const first = { ...FIRST, transfer_suggestion: twoLegSuggestionFixture }
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValueOnce(first)
    rendered.client.planAlternatives.mockResolvedValueOnce({ ...first, other_ways: [laterChange] })
    chooseRoute()
    await search()
    rendered.client.planStationJourneys.mockResolvedValueOnce({
      ...noDirect(twoLegSuggestionFixture), later_transfer_suggestions: [laterChange],
    }).mockResolvedValueOnce(answer())

    await pressLater()

    expect(cards()).toHaveLength(4)
    expect(screen.getByText(NO_LATER)).toBeTruthy()
  })

  it('does not repeat as another way a journey that was added before the alternatives came', async () => {
    const { client } = setup()
    const slow = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(noDirect(laterChange))
    client.planAlternatives.mockReturnValueOnce(slow.promise)
    chooseRoute()
    await search()
    await pressLater()

    await act(async () => slow.resolve({ ...FIRST, other_ways: [laterChange] }))

    expect(departures()).toEqual(['08:02', '08:12', '08:12'])
    expect(screen.queryByText('Other ways, by other lines')).toBeNull()
  })

  it('keeps day markers and says what to take if an added journey or connection is missed', async () => {
    const { client } = await searched(noDirect({
      ...twoLegSuggestionFixture, departure_time: '23:55:00', arrival_time: '24:15:00',
    }))
    const night = (departure_time: string, arrival_time: string, trip: string) => ({
      ...laterChange,
      service_date: '2026-11-04',
      departure_time,
      arrival_time,
      legs: laterChange.legs.map((leg) => ({ ...leg, trip_id: `${leg.trip_id}-${trip}` })),
    })
    const added = night('00:05:00', '00:25:00', 'c')
    const page = { ...noDirect(added), later_transfer_suggestions: [night('00:15:00', '00:35:00', 'd')] }
    const [transfer] = added.transfers
    client.planStationJourneys.mockResolvedValueOnce(page)
    client.planAlternatives.mockClear()
    client.planAlternatives.mockResolvedValueOnce({
      ...page, transfer_suggestion: { ...added, transfers: [{ ...transfer, if_missed: null }] },
    })

    await pressLater()
    fireEvent.click(cards()[1])

    expect(client.planStationJourneys.mock.calls[1][0])
      .toMatchObject({ service_date: '2026-11-03', departure_after: '23:56:00' })
    expect(client.planAlternatives).toHaveBeenCalledExactlyOnceWith(...client.planStationJourneys.mock.calls[1])
    expect(cards()[1].getAttribute('aria-label')).toContain('00:05 +1 – 00:25 +1')
    expect(screen.getByText('If you miss it: U2 + S1 at 00:15 +1, arrives 00:35 +1 (10 min later)')).toBeTruthy()
    expect(screen.getByText(/^If you miss the .*no good connection found after it$/)).toBeTruthy()
  })

  it('looks for what comes after a missed journey among the added ones', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockResolvedValueOnce(NEXT)
    fireEvent.click(cards()[1])
    expect(screen.queryByText(/^If you miss it/)).toBeNull()

    await pressLater()

    expect(screen.getByText('If you miss it: U2 at 08:22, arrives 08:38 (10 min later)')).toBeTruthy()
  })

  it('says nothing when the alternatives of the added journeys cannot be found', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockResolvedValueOnce(NEXT)
    client.planAlternatives.mockRejectedValueOnce(new PlannerApiError('internal_error', 'no', 500))

    await pressLater()

    expect(cards()).toHaveLength(3)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['brings nothing new', () => Promise.resolve(FIRST)],
    ['is past the schedule', () => Promise.reject(new PlannerApiError('service_date_out_of_coverage', 'no', 422))],
  ])('says that there is nothing later when the page %s', async (_, page) => {
    const { client } = await searched()
    client.planStationJourneys.mockImplementationOnce(page)
    client.planAlternatives.mockClear()

    await pressLater()

    expect(laterOrNull()).toBeNull()
    expect(document.activeElement).toBe(status(NO_LATER))
    expect(cards()).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(client.planAlternatives).not.toHaveBeenCalled()
  })

  it('does not take the focus from elsewhere when there is nothing later', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockResolvedValueOnce(FIRST)
    fireEvent.click(later())
    cards()[0].focus()

    await settle()

    expect(status(NO_LATER)).toBeTruthy()
    expect(document.activeElement).toBe(cards()[0])
  })

  it('says that the search failed and lets the person try again', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'no', 0))

    await pressLater()

    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expect(document.activeElement).toBe(later())
    expect(cards()).toHaveLength(2)

    client.planStationJourneys.mockResolvedValueOnce(NEXT)
    await pressLater()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cards()).toHaveLength(3)
  })

  it('stays in place while it loads and sends nothing on a second press', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)

    await pressLater()
    fireEvent.click(later())

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(later().disabled).toBe(false)
    expect(later().getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(later())
    // Seen as well as announced.
    expect(status('Searching…')?.className).toBe('planner-message')
  })

  const DIRECT = 'Direct journeys'
  const WITH_CHANGE = 'No direct journey. With a transfer (not a complete list):'
  const MIXED = 'Journeys. Those with a change are not a complete list:'
  const heading = (name: string) => screen.queryByRole('heading', { name })

  it.each([
    ['direct ones get one with a change', FIRST, noDirect(laterChange), DIRECT],
    ['ones with a change get a direct one', noDirect(twoLegSuggestionFixture), NEXT, WITH_CHANGE],
  ])('gives the main group a neutral heading when %s', async (_, first, page, before) => {
    const { client } = await searched(first)
    expect(heading(before)).toBeTruthy()
    client.planStationJourneys.mockResolvedValueOnce(page)

    await pressLater()

    expect(heading(MIXED)).toBeTruthy()
    expect(heading(before)).toBeNull()
  })

  it.each([
    ['direct', FIRST, NEXT, 3, DIRECT],
    ['with a change', noDirect(twoLegSuggestionFixture), noDirect(laterChange), 2, WITH_CHANGE],
  ])('keeps the heading while all are %s', async (_, first, page, count, title) => {
    const { client } = await searched(first)
    client.planStationJourneys.mockResolvedValueOnce(page)

    await pressLater()

    expect(cards()).toHaveLength(count)
    expect(heading(title)).toBeTruthy()
    expect(heading(MIXED)).toBeNull()
  })

  it('keeps one card open when the open other way is added by the running page', async () => {
    const { client } = setup()
    const alternatives = deferred<JourneySearchResponse>()
    const page = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValueOnce(locatedJourneyFixture).mockReturnValueOnce(page.promise)
    client.planAlternatives.mockReturnValueOnce(alternatives.promise)
    chooseRoute()
    await search()
    await pressLater()
    await act(async () => alternatives.resolve({ ...locatedJourneyFixture, other_ways: [transferWithPathFixture] }))
    fireEvent.click(cards()[1])
    await act(async () => { await vi.dynamicImportSettled() })
    const drawn = journeyMap.legs.mock.calls.length

    await act(async () => page.resolve(noDirect(structuredClone(transferWithPathFixture))))

    expect(screen.queryByText('Other ways, by other lines')).toBeNull()
    expect(cards().map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    expect(cards()[1].parentElement?.contains(detail())).toBe(true)
    expect(journeyMap.legs).toHaveBeenCalledTimes(drawn)
    expect(screen.getByTestId('journey-map')).toBeTruthy()
  })

  it('does not list as another way the suggestion that is already shown', async () => {
    const first = { ...FIRST, transfer_suggestion: twoLegSuggestionFixture }
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValueOnce(first)
    rendered.client.planAlternatives.mockResolvedValueOnce({ ...first, other_ways: [twoLegSuggestionFixture] })
    chooseRoute()
    await search()

    fireEvent.click(cards()[2])

    expect(cards().map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'true'])
    expect(screen.queryByText('Other ways, by other lines')).toBeNull()
  })

  it.each([
    ['the direction changes', swap],
    ['a field changes, which searches again', () => pick('To', ZOO)],
  ])('drops the alternatives of a page that are still running when %s', async (_, leave) => {
    const { client } = await searched()
    const slow = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValueOnce(noDirect(laterChange))
    client.planAlternatives.mockReturnValueOnce(slow.promise)
    await pressLater()
    const [, signal] = client.planAlternatives.mock.calls[1]
    // The next search finds the same journey, so a late answer would show on it.
    client.planStationJourneys.mockResolvedValue(noDirect(laterChange))
    client.planAlternatives.mockResolvedValue(noDirect(laterChange))

    leave()
    await settle()
    const [transfer] = laterChange.transfers
    await act(async () => slow.resolve(noDirect({ ...laterChange, transfers: [{ ...transfer, if_missed: null }] })))

    expect(signal?.aborted).toBe(true)
    expect(cards()).toHaveLength(1)
    expect(screen.queryByText(/^If you miss the/)).toBeNull()
  })

  it('adds a running page after the station list was reloaded', async () => {
    const { client, update } = await searched()
    const page = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(page.promise)
    await pressLater()

    update({ list: stationList({ schedule_hash: 'newer' }) })
    await act(async () => page.resolve(NEXT))

    expect(client.planStationJourneys.mock.calls[1][1]?.aborted).toBe(false)
    expect(departures()).toEqual(['08:02', '08:12', '08:22'])
  })

  it('goes on from the last added one with a second page', async () => {
    const { client } = await searched()
    client.planStationJourneys.mockResolvedValueOnce(NEXT)
    await pressLater()
    client.planStationJourneys.mockResolvedValueOnce(
      answer(ride('08:12:00', '08:28:00'), ride('08:22:00', '08:38:00'), ride('08:32:00', '08:48:00')),
    )

    await pressLater()

    expect(client.planStationJourneys.mock.calls[2][0]).toMatchObject({ departure_after: '08:23:00' })
    expect(departures()).toEqual(['08:02', '08:12', '08:22', '08:32'])
    expect(status('1 trip found')).toBeTruthy()
  })

  it('reloads the station list when the page comes from another schedule', async () => {
    const { client, reload } = await searched()
    client.planStationJourneys.mockResolvedValueOnce({
      ...NEXT, snapshot: { ...NEXT.snapshot, schedule_hash: 'newer' },
    })

    await pressLater()

    expect(reload).toHaveBeenCalledOnce()
    expect(cards()).toHaveLength(3)
  })

  it('has no button without a journey', async () => {
    await searched(noDirect(null))

    expect(laterOrNull()).toBeNull()
  })

  it.each([
    ['a field changes', () => pick('To', ZOO)],
    ['the direction changes', swap],
    ['the person goes home', () => click('Home')],
  ])('aborts it and ignores its late answer when %s', async (_, leave) => {
    const { client } = await searched()
    const pending = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(pending.promise)
    await pressLater()
    const [, signal] = client.planStationJourneys.mock.calls[1]
    client.planStationJourneys.mockResolvedValue(FIRST)
    client.planAlternatives.mockClear()

    leave()
    await settle()
    const requested = client.planAlternatives.mock.calls.length
    await act(async () => pending.resolve(NEXT))

    expect(signal?.aborted).toBe(true)
    expect(screen.queryByRole('button', { name: /08:22/ })).toBeNull()
    expect(client.planAlternatives).toHaveBeenCalledTimes(requested)
  })

  it('aborts it when the planner is unmounted', async () => {
    const { client, unmount } = await searched()
    client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)
    await pressLater()

    unmount()

    expect(client.planStationJourneys.mock.calls[1][1]?.aborted).toBe(true)
  })
})

describe('PlanView: trip mode', () => {
  const START = 'Start journey'
  const start = () => screen.queryByRole<HTMLButtonElement>('button', { name: START })
  const tripTitle = () => document.querySelector('.planner-trip h2')
  const mapShown = () => screen.queryByTestId('journey-map')
  const loadMap = () => act(async () => { await vi.dynamicImportSettled() })
  const widths = (narrow: boolean) => {
    const listeners = new Set<() => void>()
    const state = { narrow }
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() { return state.narrow && query === '(max-width: 859px)' },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }))
    return (next: boolean) => act(() => {
      state.narrow = next
      listeners.forEach((listener) => listener())
    })
  }

  async function found(response = locatedJourneyFixture) {
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValueOnce(response)
    rendered.client.planAlternatives.mockResolvedValueOnce(response)
    chooseRoute()
    await search()
    await loadMap()
    return rendered
  }

  it('offers the start in the open card before the way to save it, until the last arrival', async () => {
    await found()
    const actions = within(detail()!).getAllByRole('button').map((one) => one.textContent)
    expect(actions).toEqual([START, 'Save journey', 'Copy', 'Calendar'])

    // The arrival is at 08:18:30; it has departed long before.
    await wait(18 * 60_000)
    expect(start()).toBeTruthy()
    await wait(60_000)
    expect(start()).toBeNull()
    expect(button('Save journey')).toBeTruthy()
    expect(button('Copy')).toBeTruthy()
    expect(button('Calendar')).toBeTruthy()
  })

  it('has the start above the stops, in sight without scrolling past them', async () => {
    await found()
    const stops = detail()!.querySelector('.planner-timeline')!

    expect(start()!.compareDocumentPosition(stops)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(stops.compareDocumentPosition(button('Save journey'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('reaches Copy and Calendar before the form that saves, in the order in which they are seen', async () => {
    await found()
    click('Save journey')

    const names = within(detail()!).getAllByRole('button').map((one) => one.textContent)
    expect(names.indexOf('Copy')).toBe(1)
    expect(names.indexOf('Calendar')).toBe(2)
    expect(names.indexOf('Save')).toBeGreaterThan(2)
  })

  it('copies the full name of the stop to board at when the journey leaves from another one', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const joined = {
      ...station('de:11000:900056101', 'S Nollendorfplatz (Berlin)'), other_station_ids: ['de:11000:900056102'],
    }
    const { client } = setup({ stations: { list: { ...stationList(), stations: [ALEX, joined] } } })
    client.planStationJourneys.mockResolvedValueOnce(locatedJourneyFixture)
    chooseRoute(joined)
    await search()

    await act(async () => click('Copy'))

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('08:02 U Nollendorfplatz, Platform 4'))
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('takes the screen, with the focus on its title, and hides the results and their notice', async () => {
    await found()
    click(START)

    expect(screenName()).toBe('trip')
    expect(tripTitle()?.textContent).toBe('Take the U2')
    expect(document.activeElement).toBe(tripTitle())
    expect(document.querySelector<HTMLElement>('.planner-scroll')?.hidden).toBe(true)
    expect(document.querySelector<HTMLElement>('.planner-footer')?.hidden).toBe(true)
    expect(cardOrNull()).toBeNull()
  })

  it.each([
    ['End', () => click('End')],
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
  ])('goes back with %s to the results as they were', async (_, end) => {
    const { client } = await found({
      ...locatedJourneyFixture,
      direct_journeys: [
        ...locatedJourneyFixture.direct_journeys,
        { ...locatedJourneyFixture.direct_journeys[0], trip_id: 'b', departure_time: '08:12:00', arrival_time: '08:28:00' },
      ],
    })
    client.planStationJourneys.mockResolvedValueOnce({
      ...locatedJourneyFixture,
      direct_journeys: [
        { ...locatedJourneyFixture.direct_journeys[0], trip_id: 'c', departure_time: '08:22:00', arrival_time: '08:38:00' },
      ],
    })
    click('Later')
    await settle()
    const cards = () => screen.getAllByRole('button', { name: /^U2, \d/ })
    fireEvent.click(cards()[1])
    const panel = document.querySelector('.planner-scroll')!
    const body = document.querySelector('.planner-body')!
    panel.scrollTop = 240
    body.scrollTop = 120
    click(START)
    // What a browser may do to a box that is not shown.
    panel.scrollTop = 0
    body.scrollTop = 0

    end()

    expect(screenName()).toBe('results')
    expect(cards().map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false'])
    expect([panel.scrollTop, body.scrollTop]).toEqual([240, 120])
    expect(document.activeElement).toBe(start())
    expect(document.querySelector('.planner-trip')).toBeNull()
    expect(document.querySelector<HTMLElement>('.planner-footer')?.hidden).toBe(false)
  })

  it('gives the focus to the head of the card once the journey is over', async () => {
    const [journey] = locatedJourneyFixture.direct_journeys
    await found({ ...locatedJourneyFixture, direct_journeys: [{ ...journey, arrival_time: '08:18:40' }] })
    click(START)
    // 10 seconds after the arrival: the results notice it only with their next tick.
    await wait(18 * 60_000 + 50_000)
    expect(screen.getByText('The arrival was scheduled for 08:18')).toBeTruthy()

    click('End')

    expect(document.activeElement).toBe(card())
  })

  it('keeps one map through start and end, with the same route', async () => {
    await found()
    expect(journeyMap.mounted).toHaveBeenCalledOnce()
    const shown = mapShown()

    click(START)
    await loadMap()
    expect(mapShown()).toBe(shown)
    click('End')
    await loadMap()

    expect(mapShown()).toBe(shown)
    expect(journeyMap.mounted).toHaveBeenCalledOnce()
    expect(journeyMap.legs).toHaveBeenCalledOnce()
  })

  it('has no map in one column during the trip, also when the window gets narrow meanwhile', async () => {
    const resize = widths(true)
    await found()
    expect(mapShown()).toBeTruthy()

    click(START)
    expect(mapShown()).toBeNull()
    expect(document.querySelector('.planner-map-pane')).toBeNull()
    resize(false)
    await loadMap()
    expect(mapShown()).toBeTruthy()
    resize(true)
    expect(mapShown()).toBeNull()

    click('End')
    await loadMap()
    expect(mapShown()).toBeTruthy()
  })

  it.each([
    ['"Hide map"', () => button('Hide map')],
    ['the map', () => {
      const map = mapShown()!
      map.tabIndex = 0
      return map
    }],
  ])('gives the focus to the title when the window gets narrow with the focus on %s', async (_, part) => {
    const resize = widths(false)
    await found()
    click(START)
    await loadMap()
    part().focus()

    resize(true)

    expect(document.activeElement).toBe(tripTitle())
  })

  it('leaves the focus where it is when the window gets narrow', async () => {
    const resize = widths(false)
    await found()
    click(START)
    button('End').focus()

    resize(true)

    expect(document.activeElement).toBe(button('End'))
  })

  it('keeps "Hide map" in force', async () => {
    await found()
    click('Hide map')
    click(START)
    await loadMap()
    expect(mapShown()).toBeNull()
    expect(button('Show map')).toBeTruthy()

    click('End')
    await loadMap()
    expect(mapShown()).toBeNull()
  })

  it('takes over what to do after a missed connection when that arrives later', async () => {
    const { client } = setup()
    const slow = deferred<JourneySearchResponse>()
    const response = { ...directJourneyFixture, direct_journeys: [], transfer_suggestion: twoLegSuggestionFixture }
    client.planStationJourneys.mockResolvedValueOnce(response)
    client.planAlternatives.mockReturnValueOnce(slow.promise)
    chooseRoute()
    await search()
    click(START)
    await wait(8 * 60_000)
    expect(tripTitle()?.textContent).toBe('Change to the S1')
    expect(document.querySelector('.planner-trip-missed')).toBeNull()

    const [transfer] = twoLegSuggestionFixture.transfers
    await act(async () => slow.resolve({
      ...response, transfer_suggestion: { ...twoLegSuggestionFixture, transfers: [{ ...transfer, if_missed: null }] },
    }))

    expect(document.querySelector('.planner-trip-missed')?.textContent)
      .toBe('If you miss the S1: no good connection found after it')
  })

  it('lets a running "Later" finish quietly', async () => {
    const { client } = await found()
    const page = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(page.promise)
    click('Later')
    click(START)

    await act(async () => page.resolve({
      ...locatedJourneyFixture,
      direct_journeys: [{ ...locatedJourneyFixture.direct_journeys[0], trip_id: 'c', departure_time: '08:22:00', arrival_time: '08:38:00' }],
    }))

    expect(screenName()).toBe('trip')
    expect(document.activeElement).toBe(tripTitle())
    expect(screen.getAllByRole('status')).toHaveLength(1)
    click('End')
    expect(screen.getAllByRole('button', { name: /^U2, \d/ })).toHaveLength(2)
  })

  it('goes on after the station list was reloaded', async () => {
    const { update } = await found()
    click(START)
    update({ list: stationList({ schedule_hash: 'new' }) })
    update({ list: { ...stationList(), stations: [] } })

    expect(tripTitle()?.textContent).toBe('Take the U2')
    click('End')
    expect(card()).toBeTruthy()
  })

  it('ends without an error when the reloaded schedule drops the chosen day', async () => {
    const { client, update } = setup()
    client.planStationJourneys.mockResolvedValueOnce(locatedJourneyFixture)
    chooseRoute()
    chooseOtherTime()
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await search()
    click(START)
    expect(screenName()).toBe('trip')

    update({ list: stationList({ calendar_max_date: '2026-11-03' }) })

    expect(screenName()).toBe('results')
    expect(document.querySelector('.planner-trip')).toBeNull()
    expect(document.querySelector('.planner-problem')).toBeNull()
    expect(document.activeElement).toBe(outcome())
  })

  it('asks for nothing by itself and stores nothing', async () => {
    items.set('berlin-pulse-favorites', JSON.stringify({
      version: 1,
      nextId: 2,
      stations: [],
      journeys: [{
        id: 1,
        name: 'Work',
        origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
        destination: { stationId: ALEX.station_id, name: ALEX.name },
        lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
        time: '08:02',
        days: [1, 2, 3, 4, 5],
      }],
    }))
    const { client, automatic } = await found()
    const asked = [automatic, client.planStationJourneys, client.planAlternatives].map((mock) => mock.mock.calls.length)
    setItem.mockClear()

    click(START)
    await wait(30 * 60_000)
    click('End')

    expect([automatic, client.planStationJourneys, client.planAlternatives].map((mock) => mock.mock.calls.length)).toEqual(asked)
    expect(setItem).not.toHaveBeenCalled()
  })
})

describe('PlanView: saving a journey', () => {
  const HINT = 'Now choose the return journey. You can change the time.'
  const SAVED = 'Journey saved on this device.'
  const NOT_SAVED = 'This could not be saved on this device.'
  const SUGGESTED = 'Nollendorfplatz → Alexanderplatz'
  const WITH_RETURN = 'Save and create the return'

  const journey = directJourneyFixture.direct_journeys[0]
  /** Two cards, the first with its agency. */
  const RESPONSE: JourneySearchResponse = {
    ...directJourneyFixture,
    direct_journeys: [
      { ...journey, agency_id: '796' },
      { ...journey, trip_id: 'later', departure_time: '08:12:00', arrival_time: '08:28:00' },
    ],
  }
  const cards = () => screen.getAllByRole('button', { name: /^U2, \d/ })
  const choose = (index = 0) => fireEvent.click(cards()[index])
  const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
  const form = () => screen.queryByRole('textbox', { name: 'Name' })
  const rename = (value: string) => fireEvent.change(nameField(), { target: { value } })
  const saved = () => JSON.parse(localStorage.getItem('berlin-pulse-favorites') ?? 'null')
  const statuses = () => screen.getAllByRole('status').map((status) => status.textContent)

  async function chosen(options: Parameters<typeof setup>[0] = {}) {
    const rendered = setup(options)
    rendered.client.planStationJourneys.mockResolvedValue(RESPONSE)
    chooseRoute()
    await search()
    choose()
    return rendered
  }

  async function saveWithReturn(name?: string) {
    click('Save journey')
    if (name !== undefined) rename(name)
    click(WITH_RETURN)
    await settle()
  }

  it('offers to save only once a journey was found', async () => {
    setup()
    chooseRoute()
    expect(screen.queryByRole('button', { name: 'Save journey' })).toBeNull()

    await search()

    expect(button('Save journey')).toBeTruthy()
  })

  it('saves the chosen journey on the device and says so', async () => {
    await chosen()
    click('Save journey')
    expect(document.activeElement).toBe(nameField())

    click('Save')

    expect(saved()).toEqual({
      version: 1,
      nextId: 2,
      stations: [],
      journeys: [{
        id: 1,
        name: SUGGESTED,
        origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
        destination: { stationId: ALEX.station_id, name: ALEX.name },
        lines: [{
          agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1,
          headsign: 'S+U Alexanderplatz Bhf (Berlin)',
        }],
        time: '08:02',
        days: [1, 2, 3, 4, 5],
      }],
    })
    expect(form()).toBeNull()
    expect(statuses()).toContain(SAVED)
    expect(document.activeElement).toBe(button('Save journey'))
    expect(screen.queryByText(HINT)).toBeNull()
  })

  it.each([
    ['form', chooseOtherTime],
    ['selection', () => choose(1)],
    ['direction', swap],
  ])('removes the saved message at the next change of %s', async (_, change) => {
    await chosen()
    click('Save journey')
    click('Save')

    change()
    await settle()

    expect(screen.queryByText(SAVED)).toBeNull()
  })

  it('gives the focus back to the button when the form is cancelled', async () => {
    await chosen()
    click('Save journey')
    click('Cancel')

    expect(form()).toBeNull()
    expect(document.activeElement).toBe(button('Save journey'))
    expect(saved()).toBeNull()
  })

  it.each([
    ['another journey is chosen', () => choose(1)],
    ['the choice is cleared', swap],
  ])('closes the form without saving when %s', async (_, change) => {
    await chosen()
    click('Save journey')

    change()

    expect(form()).toBeNull()
    expect(saved()).toBeNull()
  })

  it('keeps the form open when the same journey is pressed again', async () => {
    await chosen()
    click('Save journey')
    rename('Home')

    choose()

    expect(nameField().value).toBe('Home')
  })

  it('keeps the form open and says when it could not be saved', async () => {
    const { client } = await chosen()
    click('Save journey')
    setItem.mockImplementationOnce(() => {
      throw new Error('blocked')
    })

    click(WITH_RETURN)

    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED)
    expect(form()).toBeTruthy()
    expect(screen.queryByText(HINT)).toBeNull()
    expect(client.planStationJourneys).toHaveBeenCalledOnce()

    click('Save')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(statuses()).toContain(SAVED)
  })

  it('searches the return at once, then saves it with the reversed name and the same days', async () => {
    const { client } = await chosen()
    click('Save journey')
    rename('Casa → Trabalho')
    click('Saturday')
    click(WITH_RETURN)
    await settle()

    expect(client.planStationJourneys.mock.calls[1][0]).toEqual({
      origin_station_id: ALEX.station_id,
      destination_station_id: NOLLENDORF.station_id,
      service_date: '2026-11-03',
      departure_after: '17:00:00',
      direct_limit: 5,
      estimated_transfers: true,
    })
    expect(line()!.textContent).toBe('Alexanderplatz → NollendorfplatzToday, 17:00')
    expect(screenName()).toBe('results')
    expect(statuses()).toContain(HINT)
    expect(screen.queryByText(SAVED)).toBeNull()
    expect(document.activeElement).toBe(screen.getByText(HINT))

    choose()
    click('Save journey')
    expect(nameField().value).toBe('Trabalho → Casa')
    expect(screen.queryByRole('button', { name: WITH_RETURN })).toBeNull()
    click('Save')

    expect(saved().journeys[1]).toMatchObject({
      id: 2,
      name: 'Trabalho → Casa',
      origin: { stationId: ALEX.station_id },
      destination: { stationId: NOLLENDORF.station_id },
      days: [1, 2, 3, 4, 5, 6],
    })
    expect(screen.queryByText(HINT)).toBeNull()
    expect(statuses()).toContain(SAVED)
  })

  it('searches the return on the searched date, not on the service date of a night journey', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValue({
      ...directJourneyFixture,
      direct_journeys: [{ ...journey, service_date: '2026-11-02', departure_time: '32:02:00', arrival_time: '32:18:00' }],
    })
    chooseRoute()
    await search()
    fireEvent.click(card())
    await saveWithReturn()

    expect(client.planStationJourneys.mock.calls[1][0])
      .toMatchObject({ service_date: '2026-11-03', departure_after: '17:00:00' })
  })

  it('suggests the usual name for the return of a renamed journey', async () => {
    await chosen()
    await saveWithReturn('Work')
    choose()
    click('Save journey')

    expect(nameField().value).toBe('Alexanderplatz → Nollendorfplatz')
  })

  it('stays in the return when the time changes or the form is cancelled', async () => {
    await chosen()
    await saveWithReturn('Casa → Trabalho')

    openWhen()
    fireEvent.change(screen.getByRole('combobox', { name: 'Hour' }), { target: { value: '18' } })
    expect(statuses()).toContain(HINT)
    await wait(500)
    choose()
    click('Save journey')
    click('Cancel')
    expect(statuses()).toContain(HINT)
    click('Save journey')

    expect(nameField().value).toBe('Trabalho → Casa')
  })

  it('stays in the return when an option changes, and searches it again after half a second', async () => {
    const { client } = await chosen()
    await saveWithReturn('Casa → Trabalho')

    toggle('Fewer changes')
    expect(statuses()).toContain(HINT)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    await wait(500)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(3)
    expect(client.planStationJourneys.mock.lastCall![0])
      .toMatchObject({ origin_station_id: ALEX.station_id, departure_after: '17:00:00', fewer_changes: true })
    expect(statuses()).toContain(HINT)
    click('Save journey')
    expect(nameField().value).toBe('Trabalho → Casa')
  })

  it.each([
    ['the origin', () => pick('From', ZOO)],
    ['the destination', () => pick('To', ZOO)],
    ['the direction', swap],
  ])('leaves the return when %s changes', async (_, change) => {
    await chosen()
    await saveWithReturn('Casa → Trabalho')

    change()
    expect(screen.queryByText(HINT)).toBeNull()
    await settle()
    choose()
    click('Save journey')

    expect(nameField().value).not.toBe('Trabalho → Casa')
    expect(button(WITH_RETURN)).toBeTruthy()
  })

  it.each([
    ['fails', new PlannerApiError('internal_error', 'x', 500)],
    ['finds nothing', null],
  ])('keeps the return hint when the search %s', async (_, failure) => {
    const { client } = await chosen()
    if (failure) client.planStationJourneys.mockRejectedValueOnce(failure)
    else client.planStationJourneys.mockResolvedValueOnce({ ...directJourneyFixture, direct_journeys: [] })

    await saveWithReturn()

    expect(statuses()).toContain(HINT)
    expect(cardOrNull()).toBeNull()
  })

  it.each([
    ['de', 'Verbindungen suchen', 'Strecke speichern', 'Speichern und Rückweg anlegen',
      'Wähle jetzt den Rückweg. Du kannst die Uhrzeit ändern.'],
    ['pt', 'Buscar viagens', 'Salvar trajeto', 'Salvar e criar a volta',
      'Agora escolha a viagem de volta. Você pode mudar o horário.'],
  ] as const)('speaks %s', async (locale, findLabel, save, withReturn, hint) => {
    const { client } = setup({ locale })
    client.planStationJourneys.mockResolvedValue(RESPONSE)
    screen.getAllByRole('combobox').slice(0, 2).forEach((input, index) => {
      fireEvent.click(input)
      fireEvent.change(input, { target: { value: [NOLLENDORF, ALEX][index].name } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    click(findLabel)
    await settle()
    choose()
    click(save)
    click(withReturn)
    await settle()

    expect(screen.getByText(hint)).toBeTruthy()
  })
})

describe('PlanView: saved journeys', () => {
  const NOT_SAVED = 'This could not be saved on this device.'
  const saved = (id: number, name: string, destination = ALEX) => ({
    id,
    name,
    origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
    destination: { stationId: destination.station_id, name: destination.name },
    lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
    time: '08:02',
    days: [1, 2, 3, 4, 5],
  })
  const store = (...journeys: ReturnType<typeof saved>[]) =>
    items.set('berlin-pulse-favorites', JSON.stringify({ version: 1, nextId: 10, stations: [], journeys }))
  const storedNames = () =>
    JSON.parse(items.get('berlin-pulse-favorites') ?? 'null').journeys.map((other: { name: string }) => other.name)
  const field = (name: 'From' | 'To') => screen.getByRole<HTMLInputElement>('combobox', { name })
  const heading = () => screen.queryByRole('heading', { name: 'Your journeys' })
  const blocked = () => {
    throw new Error('blocked')
  }

  it('fills the stations and "Now", and searches at once', async () => {
    store(saved(1, 'Work'))
    const { client } = setup()
    chooseRoute(ZOO, ALEX)
    chooseOtherTime()

    click('Find journeys for Work')
    await settle()

    expect(line()!.textContent).toBe('Nollendorfplatz → AlexanderplatzLeave now')
    openForm()
    expect(field('From').value).toBe('Nollendorfplatz')
    expect(field('To').value).toBe('Alexanderplatz')
    expect(when().textContent).toBe('Leave now')
    expect(client.planStationJourneys).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        origin_station_id: NOLLENDORF.station_id,
        destination_station_id: ALEX.station_id,
        service_date: '2026-11-03',
        departure_after: '08:00:00',
      }),
      expect.any(AbortSignal),
    )
    expect(card()).toBeTruthy()
  })

  it('opens a journey saved with the id of a stop that was joined to another station', async () => {
    store(saved(1, 'Work', station('de:alex-tram', 'U Alexanderplatz (Berlin) [Tram]')))
    const joined = { ...ALEX, other_station_ids: ['de:alex-tram'] }
    const { client } = setup({ stations: { list: { ...stationList(), stations: [joined, NOLLENDORF, ZOO] } } })

    click('Find journeys for Work')
    await settle()

    openForm()
    expect(field('To').value).toBe('Alexanderplatz')
    expect(client.planStationJourneys.mock.calls[0][0]).toMatchObject({ destination_station_id: ALEX.station_id })
  })

  it('supersedes a running search, ignores its late answer and counts the wait anew', async () => {
    store(saved(1, 'Work'), saved(2, 'Zoo', ZOO))
    const { client } = setup()
    const old = deferred<JourneySearchResponse>()
    const next = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    click('Find journeys for Work')
    await wait(6_000)
    expect(screen.getByText(SLOW)).toBeTruthy()

    // The saved journeys are on the first screen.
    click('Home')
    click('Find journeys for Zoo')

    expect(client.planStationJourneys.mock.calls[0][1]?.aborted).toBe(true)
    expect(client.planStationJourneys.mock.calls[1][0]).toMatchObject({ destination_station_id: ZOO.station_id })
    expect(screen.queryByText(SLOW)).toBeNull()
    await act(async () => old.resolve(directJourneyFixture))
    expect(cardOrNull()).toBeNull()
    expect(screen.getByText('Searching…')).toBeTruthy()
    await wait(5_000)
    expect(screen.getByText(SLOW)).toBeTruthy()

    await act(async () => next.resolve(directJourneyFixture))
    expect(card()).toBeTruthy()
  })

  it('ends the return mode and closes the save form', async () => {
    store(saved(1, 'Work'))
    setup()
    chooseRoute()
    await search()
    fireEvent.click(card())
    click('Save journey')
    click('Save and create the return')
    await settle()
    fireEvent.click(card())
    click('Save journey')

    click('Home')
    click('Find journeys for Work')
    await settle()

    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
    expect(screen.queryByText('Now choose the return journey. You can change the time.')).toBeNull()
  })

  it('only fills the form when today is outside the schedule', async () => {
    store(saved(1, 'Work'))
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'))
    const { client } = setup()

    click('Find journeys for Work')
    await settle()

    expect(field('From').value).toBe('Nollendorfplatz')
    expect(field('To').value).toBe('Alexanderplatz')
    expect(client.planStationJourneys).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('outside the available schedule')
  })

  it('does not search a journey whose station is gone', () => {
    store(saved(1, 'Work', station('de:gone', ALEX.name)))
    const { client } = setup()

    expect(screen.queryByRole('button', { name: 'Find journeys for Work' })).toBeNull()
    expect(screen.getByText(/no longer in the schedule/)).toBeTruthy()
    expect(client.planStationJourneys).not.toHaveBeenCalled()
  })

  it('keeps edits and deletions on the device, also after a remount', () => {
    store(saved(1, 'Work'), saved(2, 'Gym'), saved(3, 'Zoo', ZOO))
    const { unmount } = setup()
    click('Edit Work')
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Office' } })
    click('Save')
    click('Delete Gym')
    click('Cancel')
    click('Delete Zoo')
    click('Delete')

    expect(storedNames()).toEqual(['Office', 'Gym'])
    unmount()
    setup()

    expect(screen.getAllByRole('heading', { level: 3 }).map((title) => title.textContent)).toEqual(['Office', 'Gym'])
  })

  it('moves the focus to the first station field when the list disappears', () => {
    store(saved(1, 'Work'))
    setup()
    click('Delete Work')

    click('Delete')

    expect(heading()).toBeNull()
    expect(document.activeElement).toBe(field('From'))
  })

  it.each([
    ['edit', () => click('Edit Work'), () => click('Save')],
    ['deletion', () => click('Delete Work'), () => click('Delete')],
  ])('keeps the stored journey and says so when the %s cannot be saved', (_, open, confirm) => {
    store(saved(1, 'Work'))
    setup()
    open()
    setItem.mockImplementationOnce(blocked)

    confirm()

    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED)
    expect(storedNames()).toEqual(['Work'])
    expect(heading()).toBeTruthy()
  })

  it('removes the form of a journey deleted in another tab', () => {
    store(saved(1, 'Work'))
    setup()
    click('Edit Work')

    store()
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'berlin-pulse-favorites' })))

    expect(heading()).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
  })

  it('announces a star that could not be saved every time', () => {
    setup()
    chooseRoute()
    const star = () => click('Show Alexanderplatz first in the list')
    setItem.mockImplementationOnce(blocked).mockImplementationOnce(blocked)

    star()
    const first = screen.getByRole('alert')
    star()

    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED)
    expect(screen.getByRole('alert')).not.toBe(first)
  })

  it('announces a journey that could not be saved every time', async () => {
    setup()
    chooseRoute()
    await search()
    fireEvent.click(card())
    click('Save journey')
    setItem.mockImplementationOnce(blocked).mockImplementationOnce(blocked)

    click('Save')
    const first = screen.getByRole('alert')
    click('Save')

    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED)
    expect(screen.getByRole('alert')).not.toBe(first)
  })

  it('keeps the full names in the form of two stations that would look the same', async () => {
    const [from, to] = [station('de:s-buch', 'S Buch (Berlin)'), station('de:buch', 'Buch')]
    setup({ stations: { list: { ...stationList(), stations: [from, to] } } })
    // Typed text finds both, so each is picked in the list.
    for (const [field, name] of [['From', from.name], ['To', to.name]]) {
      fireEvent.click(screen.getByRole('combobox', { name: field }))
      fireEvent.click(screen.getByRole('option', { name: `${name}, U2` }))
    }
    await search()
    click('Save journey')

    // In the line and in the form that saves.
    expect(screen.getAllByText('S Buch (Berlin) → Buch')).toHaveLength(2)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('S Buch (Berlin) → Buch')
  })

  const LONG_ORIGIN = station('de:long-a', 'S+U Aaaaaaaaaa Bbbbbbbbbb Strasse (Berlin)')
  const LONG_DESTINATION = station('de:long-b', 'S+U Cccccccccc Dddddddddd Eeeeeeeeee Platz (Berlin)')

  it.each([
    ['kept', undefined, 'Cccccccccc Dddddddddd Eeeeeeeeee Platz → Aaaaaaaaaa Bbbbbbbb'],
    ['replaced', 'Casa → Trabalho', 'Trabalho → Casa'],
  ])('names the return of a journey whose cut suggestion was %s', async (_, typed, expected) => {
    setup({ stations: { list: { ...stationList(), stations: [LONG_ORIGIN, LONG_DESTINATION] } } })
    chooseRoute(LONG_ORIGIN, LONG_DESTINATION)
    await search()
    fireEvent.click(card())
    click('Save journey')
    const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
    if (typed) fireEvent.change(name(), { target: { value: typed } })
    click('Save and create the return')
    await settle()
    fireEvent.click(card())
    click('Save journey')

    expect(name().value).toBe(expected)
  })
})

describe('PlanView: next departures of saved journeys', () => {
  const saveWork = () => items.set('berlin-pulse-favorites', JSON.stringify({
    version: 1,
    nextId: 2,
    stations: [],
    journeys: [{
      id: 1,
      name: 'Work',
      origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
      destination: { stationId: ALEX.station_id, name: ALEX.name },
      lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
      time: '08:00',
      days: [1],
    }],
  }))
  const pending = () => deferred<JourneySearchResponse>().promise

  beforeEach(saveWork)

  it('shows the next departure on the card at home, and keeps it for the way back home', async () => {
    const { client, automatic } = setup()
    automatic.mockResolvedValue(directJourneyFixture)
    await settle()

    expect(screen.getByText('Leaves in 2 min')).toBeTruthy()
    expect(automatic).toHaveBeenCalledOnce()
    expect(client.planStationJourneys).not.toHaveBeenCalled()

    click('Find journeys for Work')
    await settle()
    click('Home')
    await settle()

    expect(screen.getByText('Leaves in 2 min')).toBeTruthy()
    expect(automatic).toHaveBeenCalledOnce()
  })

  it.each([
    ['another area of the site is open', { active: false }],
    ['today is outside the schedule', { active: true, list: stationList({ calendar_min_date: '2026-12-01' }) }],
  ])('asks for nothing while %s', async (_, { active, ...stations }) => {
    const { automatic, update } = setup({ stations: { list: null } })
    update({ list: stationList(), ...stations }, active)
    await settle()

    expect(automatic).not.toHaveBeenCalled()
  })

  it('stops when the planner is left for another area', async () => {
    const { automatic, update } = setup()
    automatic.mockImplementation(pending)
    await settle()

    update({}, false)

    expect(automatic.mock.calls[0][1]?.aborted).toBe(true)
  })

  it('aborts the automatic request before the search of "Find journeys" is sent', async () => {
    const { client, automatic } = setup()
    automatic.mockImplementation(pending)
    await settle()
    const signal = automatic.mock.calls[0][1]!
    let abortedFirst: boolean | undefined
    client.planStationJourneys.mockImplementation(() => {
      abortedFirst = signal.aborted
      return pending()
    })
    chooseRoute()

    fireEvent.click(find())

    expect(abortedFirst).toBe(true)
    await wait(10_000)
    expect(automatic).toHaveBeenCalledOnce()
  })

  it('asks once with the final options after quick presses at home', async () => {
    const { automatic } = setup()
    automatic.mockResolvedValue(directJourneyFixture)
    await settle()
    toggle('Fewer changes')
    expect(screen.queryByText('Leaves in 2 min')).toBeNull()
    await wait(300)
    toggle('Without buses')
    await wait(499)
    expect(automatic).toHaveBeenCalledOnce()
    await wait(1)

    expect(automatic).toHaveBeenCalledTimes(2)
    expect(automatic.mock.calls[1][0]).toMatchObject({ fewer_changes: true, without_bus: true })
    expect(screen.getByText('Leaves in 2 min')).toBeTruthy()
  })

  it('leaves the planner to a search that starts right after an option was changed', async () => {
    const { client, automatic } = setup()
    client.planStationJourneys.mockImplementation(pending)
    await settle()
    chooseRoute()
    toggle('Fewer changes')

    fireEvent.click(find())
    await wait(10_000)

    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    expect(automatic).toHaveBeenCalledOnce()
  })

  it('leaves the card usable and shows no error when the planner stops or is slow', async () => {
    const { automatic } = setup()
    automatic.mockRejectedValue(new PlannerApiError('network_unavailable', 'no', 0))
    await settle()

    expect(screen.queryByRole('alert')).toBeNull()
    expect(button('Find journeys for Work').disabled).toBe(false)
    expect(button('Edit Work').disabled).toBe(false)
  })
})

describe('PlanView: bringing results into view', () => {
  const HINT = 'Now choose the return journey. You can change the time.'
  const OPEN = 'Find journeys for Work'
  let scrolled: { element: Element; options: unknown }[]

  beforeEach(() => {
    scrolled = []
    // The lists and the cards scroll too, but without saying how; only what a search led to counts.
    Element.prototype.scrollIntoView = function (options) {
      if ((options as ScrollIntoViewOptions).behavior) scrolled.push({ element: this, options })
    }
    items.set('berlin-pulse-favorites', JSON.stringify({
      version: 1,
      nextId: 10,
      stations: [],
      journeys: [{
        id: 1,
        name: 'Work',
        origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
        destination: { stationId: ALEX.station_id, name: ALEX.name },
        lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
        time: '08:02',
        days: [1, 2, 3, 4, 5],
      }],
    }))
  })
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  /** The block that starts with the return hint. */
  const block = (container: HTMLElement) => container.querySelector('.planner-return-hint')!.parentElement!
  const oneColumn = () => vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 859px)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))

  function pending(options: Parameters<typeof setup>[0] = {}) {
    const rendered = setup(options)
    const answer = deferred<JourneySearchResponse>()
    rendered.client.planStationJourneys.mockReturnValueOnce(answer.promise)
    const open = () => {
      button(OPEN).focus()
      click(OPEN)
    }
    return {
      ...rendered,
      open,
      answer: () => act(async () => answer.resolve(directJourneyFixture)),
      fail: () => act(async () => answer.reject(new PlannerApiError('internal_error', 'x', 500))),
    }
  }

  async function returnSearch() {
    const rendered = setup()
    chooseRoute()
    await search()
    fireEvent.click(card())
    click('Save journey')
    const answer = deferred<JourneySearchResponse>()
    rendered.client.planStationJourneys.mockReturnValueOnce(answer.promise)
    scrolled.length = 0
    click('Save and create the return')
    return { ...rendered, answer }
  }

  // No further than needed: above the first journey are the map and the line of the search.
  it('brings the first journey of a saved one into view once, when its search has settled, and focuses the outcome', async () => {
    oneColumn()
    const { container, open, answer } = pending()
    open()
    expect(scrolled).toEqual([])

    await answer()

    expect(scrolled).toEqual([{ element: card(), options: { block: 'nearest', behavior: 'smooth' } }])
    expect(document.activeElement).toBe(block(container))
    expect(block(container).tabIndex).toBe(-1)
    fireEvent.click(card())
    expect(scrolled).toHaveLength(1)
  })

  it('scrolls to the outcome also when the search of an opened journey fails', async () => {
    oneColumn()
    const { container, open, fail } = pending()
    open()

    await fail()

    expect(scrolled.map((call) => call.element)).toEqual([block(container)])
    expect(block(container).textContent).toContain(FAILED)
    expect(document.activeElement).toBe(block(container))
  })

  it('scrolls to the return once its search has settled, leaving the focus on the hint', async () => {
    const { container, answer } = await returnSearch()
    expect(scrolled).toEqual([])
    expect(document.activeElement).toBe(screen.getByText(HINT))

    await act(async () => answer.resolve(directJourneyFixture))

    expect(scrolled.map((call) => call.element)).toEqual([card()])
    expect(block(container).textContent).toContain(HINT)
    expect(document.activeElement).toBe(screen.getByText(HINT))
  })

  it('scrolls to the return also when its search fails', async () => {
    const { container, answer } = await returnSearch()

    await act(async () => answer.reject(new PlannerApiError('internal_error', 'x', 500)))

    expect(scrolled.map((call) => call.element)).toEqual([block(container)])
  })

  it('waits for the search that replaced another one', async () => {
    oneColumn()
    const { client, open, answer } = pending()
    const next = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(next.promise)
    open()
    click('Home')
    open()

    await answer()
    expect(scrolled).toEqual([])
    await act(async () => next.resolve(directJourneyFixture))

    expect(scrolled).toHaveLength(1)
  })

  it.each([
    ['with the button', async () => {
      chooseRoute()
      await search()
    }],
    ['by a change, one that replaced an opening', async (client: ReturnType<typeof setup>['client']) => {
      client.planStationJourneys.mockReturnValueOnce(deferred<JourneySearchResponse>().promise)
      click(OPEN)
      swap()
      await settle()
    }],
  ])('does not scroll for a search started %s', async (_, start) => {
    const { client } = setup()

    await start(client)

    expect(cardOrNull()).toBeTruthy()
    expect(scrolled).toEqual([])
  })

  it.each([
    ['its journeys', () => Promise.resolve(directJourneyFixture)],
    ['its error', () => Promise.reject(new PlannerApiError('internal_error', 'x', 500))],
  ])('in one column brings %s into view, which the map pushes down', async (_, answer) => {
    oneColumn()
    const { client, container } = setup()
    client.planStationJourneys.mockImplementationOnce(answer)
    chooseRoute()
    find().focus()

    await search()

    expect(scrolled.map((call) => call.element)).toEqual([cardOrNull() ?? block(container)])
    expect(document.activeElement).toBe(block(container))
  })

  it('has the focus on the line of a search with the map beside the journeys', async () => {
    setup()
    chooseRoute()
    find().focus()

    await search()

    expect(document.activeElement).toBe(line())
  })

  it('does not scroll after the search was cancelled and repeated', async () => {
    const { open } = pending()
    open()
    await wait(6_000)
    click('Cancel')

    await search()

    expect(scrolled).toEqual([])
  })

  it.each([
    ['the wheel', () => fireEvent.wheel(document.body)],
    ['a finger', () => fireEvent.touchMove(document.body)],
    ['the page key', () => fireEvent.keyDown(document.body, { key: 'PageDown' })],
    ['an arrow key', () => fireEvent.keyDown(document.body, { key: 'ArrowDown' })],
  ])('leaves a person who scrolls with %s where they are, and gives them the focus that got lost', async (_, scroll) => {
    oneColumn()
    const { open, answer } = pending()
    open()

    scroll()
    await answer()

    expect(scrolled).toEqual([])
    expect(document.activeElement).toBe(outcome())
  })

  it('leaves the focus on the line of a search when the person goes on from there', async () => {
    oneColumn()
    const { client } = setup()
    const response = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(response.promise)
    chooseRoute()
    const field = screen.getByRole('combobox', { name: 'From' })
    field.focus()
    fireEvent.submit(field.closest('form')!)

    fireEvent.keyDown(line()!, { key: 'ArrowDown' })
    await act(async () => response.resolve(directJourneyFixture))

    expect(card()).toBeTruthy()
    expect(scrolled.filter((call) => call.element.matches('.planner-outcome'))).toEqual([])
    expect(document.activeElement).toBe(line())
  })

  it('does not take the focus from where a person who scrolled moved it', async () => {
    oneColumn()
    const { open, answer } = pending()
    open()
    openForm()
    const elsewhere = screen.getByRole('combobox', { name: 'From' })
    elsewhere.focus()

    fireEvent.wheel(document.body)
    await answer()

    expect(scrolled).toEqual([])
    expect(document.activeElement).toBe(elsewhere)
  })

  it('only moves the focus to an opened journey with the map beside it, where all is in sight', async () => {
    const { container, open, answer } = pending()
    open()

    await answer()

    expect(document.activeElement).toBe(block(container))
    expect(scrolled).toEqual([])
  })

  it('still scrolls after a key that does not scroll', async () => {
    oneColumn()
    const { open, answer } = pending()
    open()

    fireEvent.keyDown(document.body, { key: 'Tab' })
    await answer()

    expect(scrolled).toHaveLength(1)
  })

  it('does not take the focus from where the person moved it', async () => {
    oneColumn()
    const { open, answer } = pending()
    open()
    openForm()
    const elsewhere = screen.getByRole('combobox', { name: 'From' })
    elsewhere.focus()

    await answer()

    expect(document.activeElement).toBe(elsewhere)
    expect(scrolled).toHaveLength(1)
  })

  it('waits until the planner is shown again', async () => {
    oneColumn()
    const { open, answer, update } = pending()
    open()
    update({}, false)

    await answer()
    expect(scrolled).toEqual([])
    update({}, true)

    expect(scrolled).toHaveLength(1)
  })

  it('jumps without animation when less motion is preferred', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: ['(prefers-reduced-motion: reduce)', '(max-width: 859px)'].includes(query),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const { open, answer } = pending()
    open()

    await answer()

    expect(scrolled.map((call) => call.options)).toEqual([{ block: 'nearest', behavior: 'auto' }])
  })
})

describe('PlanView: the date and days of the way back', () => {
  const journey = directJourneyFixture.direct_journeys[0]

  async function createReturn(client: ReturnType<typeof setup>['client']) {
    chooseRoute()
    await search()
    fireEvent.click(card())
    click('Save journey')
    click('Save and create the return')
    await settle()
    return client.planStationJourneys.mock.calls[1][0]
  }

  it('searches the way back on the next chosen day when its time has passed', async () => {
    // Friday 6 November, 19:00 in Berlin: 17:00 has gone, Monday is next.
    vi.setSystemTime(new Date('2026-11-06T18:00:00Z'))
    const { client } = setup()
    client.planStationJourneys.mockResolvedValue({
      ...directJourneyFixture,
      direct_journeys: [{ ...journey, service_date: '2026-11-06', departure_time: '08:02:00' }],
    })

    // The morning departure gives 17:00 as the time of the way back.
    expect(await createReturn(client)).toMatchObject({ service_date: '2026-11-09', departure_after: '17:00:00' })
  })

  it('moves the days one later for a way back that departs after midnight', async () => {
    const { client } = setup()
    client.planStationJourneys.mockResolvedValueOnce(directJourneyFixture).mockResolvedValue({
      ...directJourneyFixture,
      direct_journeys: [{ ...journey, departure_time: '24:10:00', arrival_time: '24:26:00' }],
    })
    await createReturn(client)

    fireEvent.click(card())
    click('Save journey')

    expect(button('Saturday').getAttribute('aria-pressed')).toBe('true')
    expect(button('Monday').getAttribute('aria-pressed')).toBe('false')
  })
})

describe('PlanView: arriving and options', () => {
  const LAST = 'This is the latest departure we found that arrives by 09:00.'
  const ALL_LEFT = 'The journeys that arrive in time have already left, by the timetable.'
  const NO_BUS = 'No journeys without buses found.'

  const [journey] = locatedJourneyFixture.direct_journeys
  const ride = (departure_time: string, arrival_time: string) =>
    ({ ...journey, trip_id: departure_time, departure_time, arrival_time })
  const FOUND: JourneySearchResponse = {
    ...locatedJourneyFixture, direct_journeys: [ride('08:40:00', '08:56:00'), ride('08:30:00', '08:46:00')],
  }
  const NONE: JourneySearchResponse = { ...directJourneyFixture, direct_journeys: [] }
  const cards = () => screen.getAllByRole('button', { name: /^U2/ })
  const statuses = () => screen.getAllByRole('status').map((status) => status.textContent)

  type Choice = { by?: Parameters<typeof arriveBy>; options?: Option[] }
  const NINE: Choice = { by: ['09:00'] }
  async function searched({ by, options = [] }: Choice, response = FOUND) {
    const rendered = setup()
    rendered.client.planStationJourneys.mockResolvedValue(response)
    rendered.client.planAlternatives.mockResolvedValue(response)
    chooseRoute()
    if (by) arriveBy(...by)
    options.forEach(toggle)
    await search()
    return rendered
  }

  it('starts with none of them, and then sends none of their fields', async () => {
    const { client } = setup()
    expect([isOn('Fewer changes'), isOn('Without buses')]).toEqual([false, false])
    chooseRoute()
    await search()

    expect(Object.keys(client.planStationJourneys.mock.calls[0][0]).sort()).toEqual([
      'departure_after', 'destination_station_id', 'direct_limit', 'estimated_transfers', 'origin_station_id',
      'service_date',
    ])
  })

  it('searches again half a second after the last change, with the focus on the pressed button', async () => {
    const { client } = await searched({})
    openForm()
    button('Fewer changes').focus()
    click('Fewer changes')
    expect(cardOrNull()).toBeNull()
    expect(within(outcome()!).getByText('Searching…')).toBeTruthy()
    await wait(400)
    click('Without buses')
    button('Without buses').focus()
    await wait(499)
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    await wait(1)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0])
      .toMatchObject({ departure_after: '08:00:00', fewer_changes: true, without_bus: true })
    expect(cards()).toHaveLength(2)
    expect(line()).toBeNull()
    expect(document.activeElement).toBe(button('Without buses'))
    expect([isOn('Fewer changes'), isOn('Without buses')]).toEqual([true, true])
  })

  it('does not say that it searches when an option or the time changes and no search can start', async () => {
    const { client } = await searched({})
    pick('To', NOLLENDORF)

    toggle('Fewer changes')
    expect(within(outcome()!).queryByText('Searching…')).toBeNull()
    chooseOtherTime()
    expect(within(outcome()!).queryByText('Searching…')).toBeNull()

    await wait(2_000)
    expect(client.planStationJourneys).toHaveBeenCalledOnce()
    // It counts for the next search.
    pick('To', ZOO)
    await settle()
    expect(client.planStationJourneys.mock.lastCall![0]).toMatchObject({ fewer_changes: true })
  })

  it('searches after the wait also while another area is shown, and has the result on return', async () => {
    const { client, update } = await searched({})
    toggle('Fewer changes')
    await wait(400)
    update({}, false)
    await wait(100)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    update({}, true)

    expect(cards()).toHaveLength(2)
    await wait(2_000)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
  })

  it('searches once after the wait when the schedule is reloaded meanwhile and still covers the day', async () => {
    const { client, update } = await searched({})
    arriveBy('09:30', 'Tomorrow')
    await wait(400)
    update({ list: stationList({ calendar_max_date: '2026-11-30' }) })
    await wait(2_000)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0]).toMatchObject({ service_date: '2026-11-04', arrival_by: '09:30:59' })
    expect(cards()).toHaveLength(2)
  })

  it('searches once for a change of the time and of an option', async () => {
    const { client } = await searched({})
    arriveBy('09:30', 'Tomorrow')
    await wait(400)
    toggle('Without buses')
    await wait(2_000)

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2)
    expect(client.planStationJourneys.mock.calls[1][0])
      .toMatchObject({ service_date: '2026-11-04', arrival_by: '09:30:59', without_bus: true })
  })

  it('says the arrival and the options in the one line of the form and in its name', async () => {
    await searched({ by: ['09:00', 'Tomorrow'], options: ['Fewer changes', 'Without buses'] })
    const said = 'Arrive by tomorrow, 09:00, fewer changes, without buses'

    expect(line()!.textContent).toBe(`Nollendorfplatz → Alexanderplatz${said}`)
    expect(line()!.getAttribute('aria-label')).toBe(`Change search: Nollendorfplatz to Alexanderplatz, ${said}`)
    // The options are in sight below the time, which therefore does not repeat them.
    openForm()
    expect(when().textContent).toBe('Arrive by tomorrow, 09:00')
  })

  it('forgets the options with the page and stores nothing about them', async () => {
    const { unmount } = await searched({ ...NINE, options: ['Fewer changes', 'Without buses'] })
    expect(items.size).toBe(0)
    unmount()
    setup()

    expect([isOn('Fewer changes'), isOn('Without buses')]).toEqual([false, false])
    expect(when().textContent).toBe('Leave now')
  })

  it('opens the latest departure, says that it is the last one, and what comes after the others', async () => {
    const { client } = await searched(NINE)

    expect(client.planStationJourneys.mock.calls[0][0]).toMatchObject({ arrival_by: '09:00:59' })
    expect(cards()[0].getAttribute('aria-label')).toContain('08:40 – 08:56')
    expect(cards()[0].getAttribute('aria-expanded')).toBe('true')
    expect(within(detail()!).getByText(LAST)).toBeTruthy()
    expect(statuses()).toContain('2 trips found')

    fireEvent.click(cards()[1])

    expect(screen.queryByText(LAST)).toBeNull()
    expect(screen.getByText('If you miss it: U2 at 08:40, arrives 08:56 (10 min later)')).toBeTruthy()
  })

  it('finds what arrives within the chosen minute, which is shown as that time', async () => {
    const { client } = setup()
    const rides = [ride('08:44:00', '09:00:30'), ride('08:30:00', '08:46:00')]
    // As the planner does: up to the exact second.
    const plan = async (body: StationJourneySearchRequest) => ({
      ...FOUND, direct_journeys: rides.filter((one) => 'arrival_by' in body && one.arrival_time <= body.arrival_by),
    })
    client.planStationJourneys.mockImplementation(plan)
    client.planAlternatives.mockImplementation(plan)
    chooseRoute()
    arriveBy('09:00')
    await search()

    expect(cards().map((one) => one.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('08:44 – 09:00'), expect.stringContaining('08:30 – 08:46'),
    ])
    expect(within(detail()!).getByText(LAST)).toBeTruthy()
    expect(screen.queryByText(ALL_LEFT)).toBeNull()
  })

  it('says it of the suggestion with a change when that one leaves last', async () => {
    await searched(NINE, {
      ...FOUND, transfer_suggestion: { ...twoLegSuggestionFixture, departure_time: '08:42:00', arrival_time: '08:59:00' },
    })
    expect(screen.queryByText(LAST)).toBeNull()

    click(/^U2, S1/)

    expect(screen.getByText(LAST)).toBeTruthy()
  })

  it.each<Option>(['Fewer changes', 'Without buses'])('does not claim it while an option leaves journeys out: %s', async (option) => {
    await searched({ ...NINE, options: [option] })

    expect(cards()).toHaveLength(2)
    expect(screen.queryByText(LAST)).toBeNull()
  })

  it('does not say it of a search by departure', async () => {
    await searched({})
    fireEvent.click(cards()[1])

    expect(screen.queryByText(/^This is the latest departure/)).toBeNull()
  })

  it('says that all have left once the last one has, and counts down no further', async () => {
    await searched(NINE)
    expect(screen.queryByText(ALL_LEFT)).toBeNull()

    await wait(41 * 60_000)

    expect(screen.getByText(ALL_LEFT)).toBeTruthy()
    expect(screen.getAllByText('departed (scheduled)')).toHaveLength(2)
    expect(outcome()!.textContent).not.toMatch(/-\d+ min/)
  })

  it('adds earlier ones below, tells how many, and then that there are no more', async () => {
    const { client } = await searched(NINE)
    client.planStationJourneys.mockResolvedValueOnce(
      { ...FOUND, direct_journeys: [ride('08:30:00', '08:46:00'), ride('08:20:00', '08:36:00')] },
    )
    click('Earlier')
    await settle()

    expect(cards().map((one) => one.getAttribute('aria-label')!.match(/\d\d:\d\d/)![0]))
      .toEqual(['08:40', '08:30', '08:20'])
    expect(statuses()).toContain('1 trip found')
    // It stays the last one in time, whatever is listed before it.
    expect(screen.getByText(LAST)).toBeTruthy()

    button('Earlier').focus()
    click('Earlier')
    await settle()
    expect(document.activeElement?.textContent).toBe('No earlier journeys found.')
  })

  it.each<[string, Choice]>([
    ['leaving', { options: ['Without buses'] }],
    ['arriving', { ...NINE, options: ['Fewer changes', 'Without buses'] }],
  ])('allows buses again from the empty result, %s, and searches at once', async (_, change) => {
    const { client } = await searched(change, NONE)
    expect(screen.getByText(NO_BUS)).toBeTruthy()
    const running = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(running.promise)
    button('Allow buses').focus()

    click('Allow buses')

    const [first, second] = client.planStationJourneys.mock.calls.map(([body]) => body)
    const { without_bus, ...rest } = first
    expect(without_bus).toBe(true)
    expect(second).toEqual(rest)
    expect(document.activeElement).toBe(outcome())
    expect(screen.queryByText(NO_BUS)).toBeNull()

    await act(async () => running.resolve(FOUND))
    expect(cards()).toHaveLength(2)
    expect(document.activeElement).toBe(outcome())
    // It stays off for the next search.
    openForm()
    expect(isOn('Without buses')).toBe(false)
    await search()
    expect(client.planStationJourneys.mock.lastCall![0]).not.toHaveProperty('without_bus')
  })

  it('keeps the options at home, for the next departures and when a saved journey is opened', async () => {
    items.set('berlin-pulse-favorites', JSON.stringify({
      version: 1,
      nextId: 2,
      stations: [],
      journeys: [{
        id: 1,
        name: 'Work',
        origin: { stationId: ZOO.station_id, name: ZOO.name },
        destination: { stationId: ALEX.station_id, name: ALEX.name },
        lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
        time: '08:00',
        days: [1],
      }],
    }))
    const { client, automatic } = await searched({ ...NINE, options: ['Without buses'] })
    automatic.mockClear()

    click('Home')
    await settle()
    expect(isOn('Without buses')).toBe(true)
    // The request of before, without the option, was asked for at 08:00 as well.
    expect(automatic.mock.calls.every(([body]) => 'without_bus' in body)).toBe(true)

    click('Find journeys for Work')
    await settle()
    const opened = client.planStationJourneys.mock.lastCall![0]
    expect(opened).toMatchObject({ origin_station_id: ZOO.station_id, departure_after: '08:00:00', without_bus: true })
    expect(opened).not.toHaveProperty('arrival_by')
    expect(line()!.textContent).toBe('Zoologischer Garten → AlexanderplatzLeave now, without buses')
  })

  it('saves a journey found by arrival as any other, and keeps the options for its way back', async () => {
    const { client } = await searched({ ...NINE, options: ['Fewer changes'] })
    click('Save journey')
    click('Save and create the return')
    await settle()

    const stored = JSON.parse(items.get('berlin-pulse-favorites')!)
    expect(stored.version).toBe(1)
    expect(Object.keys(stored.journeys[0]).sort())
      .toEqual(['days', 'destination', 'id', 'lines', 'name', 'origin', 'time'])
    expect(stored.journeys[0].time).toBe('08:40')
    expect(client.planStationJourneys.mock.lastCall![0]).toMatchObject({
      origin_station_id: ALEX.station_id, service_date: '2026-11-03', departure_after: '17:00:00', fewer_changes: true,
    })
  })

  /** Runs with a clipboard and with files that are kept instead of downloaded. */
  async function exporting(run: (writeText: ReturnType<typeof vi.fn>, files: Blob[]) => Promise<void>) {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const files: Blob[] = []
    const { createObjectURL, revokeObjectURL } = URL
    URL.createObjectURL = (file) => { files.push(file as Blob); return 'blob:x' }
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      await run(writeText, files)
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
      Object.assign(URL, { createObjectURL, revokeObjectURL })
    }
  }

  it('copies, adds to the calendar and follows a journey found by arrival', () => exporting(async (writeText, files) => {
    await searched(NINE)

    await act(async () => click('Copy'))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('08:40 – 08:56'))
    click('Calendar')
    expect(await files[0].text()).toContain('DTSTART:20261103T074000Z')

    click('Start journey')
    expect(screenName()).toBe('trip')
    click('End')
    expect(screenName()).toBe('results')
    expect(screen.getByText(LAST)).toBeTruthy()
  }))

  it('copies, adds to the calendar and saves by its own day a journey that leaves the evening before', () => exporting(async (writeText, files) => {
    // It leaves on Saturday 7 November for an arrival on Sunday, the day that is asked for.
    const { client } = await searched(
      { by: ['00:30', 'Sun 8 Nov'] },
      { ...FOUND, direct_journeys: [{ ...ride('23:50:00', '24:06:00'), service_date: '2026-11-07' }] },
    )
    expect(client.planStationJourneys.mock.calls[0][0]).toMatchObject({ service_date: '2026-11-08', arrival_by: '00:30:59' })
    expect(cards()[0].getAttribute('aria-label')).toContain('Sat 7 Nov, 23:50 – 00:06 +1')

    await act(async () => click('Copy'))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('7 November 2026, 23:50 – 00:06 +1'))
    click('Calendar')
    const event = await files[0].text()
    expect(event).toContain('DTSTART:20261107T225000Z')
    expect(event).toContain('DTEND:20261107T230600Z')

    click('Save journey')
    click('Save')
    expect(JSON.parse(items.get('berlin-pulse-favorites')!).journeys[0]).toMatchObject({ time: '23:50', days: [6] })
  }))

  it('shows the usual error when an older planner refuses the new fields, and other searches work', async () => {
    const { client } = setup()
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('request_failed', 'no', 422))
    chooseRoute()
    toggle('Fewer changes')
    await search()
    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expect(button('Try again')).toBeTruthy()

    toggle('Fewer changes')
    await wait(500)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(card()).toBeTruthy()
  })

  it('returns to "Now" when a reloaded schedule no longer covers the day to arrive', async () => {
    const { client, update } = await searched({ by: ['09:00', 'Thu 10 Dec'], options: ['Fewer changes'] })

    update({ list: stationList({ calendar_max_date: '2026-12-01' }) })
    await settle()
    // The options do not depend on the day.
    expect(line()!.textContent).toBe('Nollendorfplatz → AlexanderplatzLeave now, fewer changes')
    await search()

    expect(client.planStationJourneys.mock.lastCall![0]).toMatchObject({ service_date: '2026-11-03', departure_after: '08:00:00' })
  })
})

describe('PlanView: the departures of a stop', () => {
  const BOARD_NOTICE = 'Scheduled times. Delays and cancellations are not shown.'
  const work = {
    id: 1,
    name: 'Work',
    origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
    destination: { stationId: ALEX.station_id, name: ALEX.name },
    lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
    time: '08:02',
    days: [1, 2, 3, 4, 5],
  }
  const save = (stations: string[], journeys: object[] = []) => items.set('berlin-pulse-favorites', JSON.stringify({
    version: 1, nextId: 2, stations, journeys,
  }))
  const section = () => screen.getByRole('region', { name: 'Departures from a stop' })
  const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Departures from a stop' })
  const shortcuts = () => within(section()).queryAllByRole('button').map((one) => one.textContent)
  const boardTitle = () => document.querySelector('.planner-board-title')
  const value = (name: 'From' | 'To') => screen.getByRole<HTMLInputElement>('combobox', { name }).value

  async function openBoard(chosen = ALEX) {
    fireEvent.click(field())
    fireEvent.change(field(), { target: { value: chosen.name } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    await settle()
  }

  it('has its section between the search and the saved journeys', () => {
    save([], [work])
    setup()

    expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent))
      .toEqual(['Where to?', 'Departures from a stop', 'Your journeys'])
    expect(section().compareDocumentPosition(find()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(shortcuts()).toEqual([])
  })

  it.each([
    ['de', 'Abfahrten an einer Haltestelle', 'Fahrt ab hier suchen', 'Fahrplanzeiten. Verspätungen und Ausfälle werden nicht angezeigt.'],
    ['pt', 'Partidas de uma parada', 'Buscar viagem daqui', 'Horários programados. Não mostramos atrasos nem cancelamentos.'],
  ] as const)('speaks %s', async (locale, heading, fromHere, notice) => {
    save([ALEX.station_id])
    setup({ locale })
    expect(screen.getByRole('heading', { level: 2, name: heading })).toBeTruthy()
    click('Alexanderplatz')
    await settle()
    expect(button(fromHere)).toBeTruthy()
    expect(screen.getByText(notice)).toBeTruthy()
  })

  it('opens the board of a chosen station in place of the home page, with the focus on its title', async () => {
    save([], [work])
    const { client } = setup()
    document.querySelector('.planner-scroll')!.scrollTop = 300
    await openBoard()

    expect(screenName()).toBe('board')
    expect(boardTitle()?.textContent).toBe('Alexanderplatz')
    expect(document.activeElement).toBe(boardTitle())
    expect(document.querySelector('.planner-scroll')!.scrollTop).toBe(0)
    expect(client.getDepartures).toHaveBeenCalledExactlyOnceWith(
      { station_id: ALEX.station_id, service_date: '2026-11-03', departure_after: '08:00:00' }, expect.any(AbortSignal),
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(document.querySelector<HTMLElement>('.planner-form')!.hidden).toBe(true)
    expect(screen.queryByRole('button', { name: 'Find journeys' })).toBeNull()
    expect(screen.queryByText('Your journeys')).toBeNull()
  })

  it('offers the starred stations that still exist, in the order they were starred', async () => {
    save([ZOO.station_id, 'de:gone', ALEX.station_id])
    const { client } = setup()
    expect(shortcuts()).toEqual(['Zoologischer Garten', 'Alexanderplatz'])

    click('Zoologischer Garten')
    await settle()

    expect(document.activeElement).toBe(boardTitle())
    expect(client.getDepartures.mock.calls[0][0].station_id).toBe(ZOO.station_id)
  })

  it('shows the field as the form does while there is no list, or when it failed', () => {
    save([ALEX.station_id])
    const { update } = setup({ stations: { list: null } })
    const says = () => within(section()).getByRole('status').textContent
    fireEvent.click(field())
    expect(says()).toBe('Loading stations…')
    expect(shortcuts()).toEqual([])

    update({ list: null, error: 'stationsUnavailable' })
    expect(says()).toBe('The station list is not available right now.')
  })

  it('has its own notice in the footer, in sight with the date of the timetable', async () => {
    const answer = deferred<typeof boardFixture>()
    const { client } = setup()
    client.getDepartures.mockReturnValueOnce(answer.promise)
    expectNotice()
    await openBoard()

    const footer = document.querySelector('.planner-footer')!
    expect([...footer.children].map((one) => one.textContent)).toEqual([BOARD_NOTICE, SCHEDULE_DATE])
    await act(async () => answer.reject(new PlannerApiError('request_failed', 'no', 404)))
    expect(screen.getByRole('alert').textContent).toBe(FAILED)
    expect(footer.textContent).toContain(BOARD_NOTICE)

    click('Home')
    expectNotice()
    expect(screen.queryByText(BOARD_NOTICE)).toBeNull()
  })

  it('goes home with the focus on the title there, and stops asking', async () => {
    const { client } = setup()
    client.getDepartures.mockReturnValueOnce(new Promise(() => {}))
    await openBoard()

    click('Home')

    expect(screenName()).toBe('home')
    expect(document.activeElement?.textContent).toBe('Where to?')
    expect(client.getDepartures.mock.calls[0][1]?.aborted).toBe(true)
    await wait(3_600_000)
    expect(client.getDepartures).toHaveBeenCalledOnce()
  })

  it.each([
    ['keeps "To"', [NOLLENDORF, ZOO], 'Zoologischer Garten'],
    ['empties "To" when it is the same station', [NOLLENDORF, ALEX], ''],
    ['leaves an empty "To" empty', [], ''],
  ])('finds a journey from here: %s', async (_, [origin, destination], to) => {
    const { client } = setup()
    if (origin) chooseRoute(origin, destination)
    toggle('Fewer changes')
    arriveBy('09:30')
    await openBoard()

    click('Find a journey from here')

    expect(screenName()).toBe('home')
    expect([value('From'), value('To')]).toEqual(['Alexanderplatz', to])
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'To' }))
    // Its own time and options stay, and nothing is searched for yet.
    expect(when().textContent).toBe('Arrive by today, 09:30')
    expect(isOn('Fewer changes')).toBe(true)
    await wait(1_000)
    expect(client.planStationJourneys).not.toHaveBeenCalled()
  })

  it('empties "To" also when a reload has joined it to the station of the board', async () => {
    const { update } = setup()
    chooseRoute(NOLLENDORF, ZOO)
    const joined = { ...ALEX, other_station_ids: [ZOO.station_id] }
    update({ list: { ...stationList(), stations: [joined, NOLLENDORF] } })
    await openBoard()

    click('Find a journey from here')

    expect([value('From'), value('To')]).toEqual(['Alexanderplatz', ''])
  })

  it('starts with "Now" each time, and leaves the time of the form alone', async () => {
    save([ALEX.station_id])
    const { client } = setup()
    click('Alexanderplatz')
    await settle()
    fireEvent.click(when())
    click('Other time')
    fireEvent.change(screen.getByRole('combobox', { name: 'Hour' }), { target: { value: '17' } })
    await wait(500)
    expect(client.getDepartures.mock.lastCall![0].departure_after).toBe('17:00:00')

    click('Home')
    expect(when().textContent).toBe('Leave now')
    chooseOtherTime()
    click('Alexanderplatz')
    await settle()

    expect(when().textContent).toBe('Now')
    expect(client.getDepartures.mock.lastCall![0].departure_after).toBe('08:00:00')
  })

  it('asks for no saved journeys while it is open, and stores nothing', async () => {
    save([ALEX.station_id], [work])
    const { client, automatic } = setup()
    await settle()
    const asked = automatic.mock.calls.length
    const href = location.href
    setItem.mockClear()

    click('Alexanderplatz')
    await wait(1_800_000)
    click('Find a journey from here')

    expect(automatic.mock.calls.length).toBe(asked)
    expect(client.planStationJourneys).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(location.href).toBe(href)
  })

  it('is as it was after a visit to the radar', async () => {
    const { client, update } = setup()
    client.getDepartures.mockResolvedValue({ ...boardFixture, rows: [
      ...['08:30', '08:31'].map((time, index) => ({
        ...boardFixture.rows[0],
        route_mode: index === 0 ? 'bus' as const : 'tram' as const,
        departures: [{ service_date: '2026-11-03', departure_time: `${time}:00`, trip_id: time }],
      })),
    ] })
    await openBoard()
    click('Bus')
    const rows = document.querySelector('.planner-board-rows')

    update({}, false)
    await wait(60_000)
    update({}, true)
    await settle()

    expect(screenName()).toBe('board')
    expect(document.querySelector('.planner-board-rows')).toBe(rows)
    expect(button('Bus').getAttribute('aria-pressed')).toBe('true')
    expect(client.getDepartures).toHaveBeenCalledOnce()
  })

  it('does nothing with Escape', async () => {
    const { client } = setup()
    await openBoard()

    for (const target of [boardTitle()!, button('Home'), when()]) fireEvent.keyDown(target, { key: 'Escape' })

    expect(screenName()).toBe('board')
    expect(document.activeElement).toBe(boardTitle())
    expect(client.getDepartures).toHaveBeenCalledOnce()
  })

  it('stars its station, and says when that could not be saved until the board is left', async () => {
    setup()
    await openBoard()
    const star = button('Show Alexanderplatz first in the list')
    setItem.mockImplementationOnce(() => {
      throw new Error('blocked')
    })
    fireEvent.click(star)
    expect(screen.getByRole('alert').textContent).toBe('This could not be saved on this device.')
    click('Home')
    expect(screen.queryByRole('alert')).toBeNull()

    await openBoard()
    click('Show Alexanderplatz first in the list')
    click('Home')
    expect(shortcuts()).toEqual(['Alexanderplatz'])
  })

  it('says that its station is gone after the list was loaded again for it, and leaves the way home', async () => {
    const { client, reload, update } = setup()
    client.getDepartures.mockRejectedValue(new PlannerApiError('stop_not_found', 'no', 404))
    await openBoard()
    expect(reload).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert').textContent).toBe(FAILED)

    update({ list: { ...stationList({ schedule_hash: 'ffffffff' }), stations: [NOLLENDORF, ZOO] } })
    expect(screen.getByRole('alert').textContent).toBe('This station is no longer in the schedule.')

    click('Home')
    expect(screenName()).toBe('home')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
