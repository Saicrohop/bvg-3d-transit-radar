// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DepartureChoice } from './departureText'
import { timesOf } from './journeyFormat'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import { directJourneyFixture, twoLegSuggestionFixture } from './testFixtures'
import type { JourneySearchResponse, Station, TransferSuggestion } from './types'
import { NO_OPTIONS, searchRequest, useJourneySearch, type SearchOptions, type SearchQuery } from './useJourneySearch'

const station = (station_id: string): Station => ({ station_id, name: station_id, child_stop_ids: [], lines: [] })

afterEach(cleanup)
afterEach(() => void vi.useRealTimers())

it('counts a search once, also when something fails after its answer', async () => {
  const client = {
    planStationJourneys: vi.fn().mockResolvedValue({
      ...directJourneyFixture,
      // Another schedule than the one of the list, which asks for a reload.
      snapshot: { ...directJourneyFixture.snapshot, schedule_hash: 'ffffffff' },
    }),
    planAlternatives: vi.fn().mockResolvedValue(directJourneyFixture),
  }
  const stations = {
    list: { snapshot: directJourneyFixture.snapshot, stations: [] },
    error: null,
    reload: () => { throw new Error('reload failed') },
  }
  const now = new Date('2026-11-03T07:00:00Z')
  const { result } = renderHook(() => useJourneySearch(client, stations, now))

  await act(async () => result.current.search({
    origin: station('a'), destination: station('b'),
    departure: { kind: 'at', serviceDate: '2026-11-03', time: '08:00' }, options: NO_OPTIONS,
  }))

  expect(result.current.settled).toBe(1)
  expect(result.current.searching).toBe(false)
})

const [A, B] = [station('a'), station('b')]
const FEWER: SearchOptions = { fewerChanges: true, withoutBus: false }
const WITHOUT_BUS: SearchOptions = { fewerChanges: false, withoutBus: true }
const leave = (serviceDate: string, time: string): DepartureChoice => ({ kind: 'at', serviceDate, time })
const arrive = (serviceDate: string, time: string): DepartureChoice => ({ kind: 'arrive', serviceDate, time })

describe('searchRequest', () => {
  const stations = { origin_station_id: 'a', destination_station_id: 'b', direct_limit: 5, estimated_transfers: true }

  it('sends the time to leave or to arrive, never both', () => {
    expect(searchRequest(A, B, leave('2026-11-03', '08:00'), NO_OPTIONS))
      .toEqual({ ...stations, service_date: '2026-11-03', departure_after: '08:00:00' })
    expect(searchRequest(A, B, arrive('2026-11-03', '09:00'), NO_OPTIONS))
      .toEqual({ ...stations, service_date: '2026-11-03', arrival_by: '09:00:59' })
  })

  it.each([
    [NO_OPTIONS, {}],
    [FEWER, { fewer_changes: true }],
    [WITHOUT_BUS, { without_bus: true }],
    [{ fewerChanges: true, withoutBus: true }, { fewer_changes: true, without_bus: true }],
  ])('sends only the options in use: %o', (options, sent) => {
    // An older planner refuses a field that it does not know, so it must not even be there.
    expect(Object.keys(searchRequest(A, B, leave('2026-11-03', '08:00'), options)).sort())
      .toEqual([...Object.keys(stations), 'service_date', 'departure_after', ...Object.keys(sent)].sort())
    expect(searchRequest(A, B, arrive('2026-11-03', '08:00'), options)).toMatchObject(sent)
  })

  it('resolves "now" in Berlin when it asks, to the minute', () => {
    vi.useFakeTimers({ now: new Date('2026-11-03T07:07:42Z') })

    expect(searchRequest(A, B, { kind: 'now' }, NO_OPTIONS))
      .toMatchObject({ service_date: '2026-11-03', departure_after: '08:07:00' })
  })

  it.each([
    // On an ordinary day it is the time on the clock.
    ['2026-11-03', '12:00', '2026-11-03', '12:00:00'],
    ['2026-11-03', '23:50', '2026-11-03', '23:50:00'],
    ['2026-11-03', '00:30', '2026-11-03', '00:30:00'],
    ['2026-11-03', '23:59', '2026-11-03', '23:59:00'],
    ['2026-07-03', '00:30', '2026-07-03', '00:30:00'],
    // The night with 25 hours: its first hour is before the service day of the date.
    ['2026-10-24', '23:50', '2026-10-24', '23:50:00'],
    ['2026-10-25', '00:00', '2026-10-24', '24:00:00'],
    ['2026-10-25', '00:30', '2026-10-24', '24:30:00'],
    ['2026-10-25', '00:59', '2026-10-24', '24:59:00'],
    ['2026-10-25', '01:30', '2026-10-25', '00:30:00'],
    ['2026-10-25', '02:30', '2026-10-25', '01:30:00'],
    ['2026-10-25', '03:00', '2026-10-25', '03:00:00'],
    // The night with 23 hours.
    ['2027-03-27', '23:50', '2027-03-27', '23:50:00'],
    ['2027-03-28', '00:30', '2027-03-28', '01:30:00'],
    ['2027-03-28', '01:30', '2027-03-28', '02:30:00'],
    ['2027-03-28', '01:59', '2027-03-28', '02:59:00'],
    ['2027-03-28', '02:30', '2027-03-28', '03:00:00'],
    ['2027-03-28', '03:00', '2027-03-28', '03:00:00'],
  ])('sends %s %s on the clock as time of a service day', (date, time, service_date, sent) => {
    expect(searchRequest(A, B, leave(date, time), NO_OPTIONS)).toMatchObject({ service_date, departure_after: sent })
    // Until the end of the minute, which is still the same service day.
    expect(searchRequest(A, B, arrive(date, time), NO_OPTIONS))
      .toMatchObject({ service_date, arrival_by: sent.replace(/00$/, '59') })
  })

  it.each([
    ['2026-10-24T22:10:00Z', '2026-10-24', '24:10:00'],
    ['2026-10-25T00:30:00Z', '2026-10-25', '01:30:00'],
    // The second 02:30 of that night, which only "now" can mean.
    ['2026-10-25T01:30:00Z', '2026-10-25', '02:30:00'],
    ['2027-03-28T00:30:00Z', '2027-03-28', '02:30:00'],
  ])('sends "now" at %s as time of a service day', (now, service_date, departure_after) => {
    vi.useFakeTimers({ now: new Date(now) })

    expect(searchRequest(A, B, { kind: 'now' }, NO_OPTIONS)).toMatchObject({ service_date, departure_after })
  })
})

describe('more journeys', () => {
  type Plan = PlannerClient['planStationJourneys']
  const [journey] = directJourneyFixture.direct_journeys
  const ride = (departure_time: string, arrival_time: string, service_date = '2026-11-03') =>
    ({ ...journey, trip_id: `${service_date} ${departure_time}`, service_date, departure_time, arrival_time })
  const answer = (...direct_journeys: typeof journey[]): JourneySearchResponse => ({
    ...directJourneyFixture,
    snapshot: { ...directJourneyFixture.snapshot, calendar_max_date: '2027-06-01' },
    direct_journeys,
  })
  const NONE = answer()
  const outOfCoverage = () => new PlannerApiError('service_date_out_of_coverage', 'no', 422)
  const LISTED = answer(ride('08:42:00', '08:58:30'), ride('08:32:00', '08:48:30'))

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((done) => { resolve = done })
    return { promise, resolve }
  }

  async function searched(query: Partial<SearchQuery>, first: JourneySearchResponse) {
    const client = {
      planStationJourneys: vi.fn<Plan>().mockResolvedValueOnce(first),
      planAlternatives: vi.fn<Plan>().mockResolvedValue(first),
    }
    const stations = { list: { snapshot: first.snapshot, stations: [] }, error: null, reload: vi.fn() }
    const now = new Date('2026-11-03T07:00:00Z')
    const { result } = renderHook(() => useJourneySearch(client, stations, now))
    const search = (change: Partial<SearchQuery>) => act(async () => result.current.search({
      origin: A, destination: B, departure: arrive('2026-11-03', '09:00'), options: NO_OPTIONS, ...query, ...change,
    }))
    await search({})
    return {
      client,
      result,
      search,
      loadMore: () => act(async () => result.current.loadMore()),
      added: () => result.current.more.map((item) => `${timesOf(item).service_date} ${timesOf(item).departure_time}`),
      /** The day and time of each request after the search. */
      asked: () => client.planStationJourneys.mock.calls.slice(1).map(([body]) => (
        `${body.service_date} ${'arrival_by' in body ? `by ${body.arrival_by}` : `after ${body.departure_after}`}`
      )),
    }
  }

  it('selects the latest departure of a search by arrival, and keeps what it answers', async () => {
    const { result } = await searched({}, answer(ride('08:32:00', '08:48:30'), ride('08:42:00', '08:58:30')))

    expect(timesOf(result.current.selected!).departure_time).toBe('08:42:00')
    expect(result.current.result).toMatchObject({
      serviceDate: '2026-11-03', time: '09:00', query: { departure: arrive('2026-11-03', '09:00'), options: NO_OPTIONS },
    })
  })

  it('keeps the day of the clock, also when another service day was sent', async () => {
    const { client, result } = await searched(
      { departure: arrive('2026-10-25', '00:30') }, answer(ride('24:05:00', '24:20:00', '2026-10-24')),
    )

    expect(client.planStationJourneys.mock.calls[0][0]).toMatchObject({ service_date: '2026-10-24', arrival_by: '24:30:59' })
    expect(result.current.result).toMatchObject({ serviceDate: '2026-10-25', time: '00:30' })
    expect(result.current.selected).toMatchObject({ searchedServiceDate: '2026-10-25' })
  })

  it('asks for what arrives until the earliest one listed and leaves that one out', async () => {
    const { client, result, loadMore, added, asked } = await searched({ options: WITHOUT_BUS }, LISTED)
    client.planStationJourneys.mockResolvedValueOnce(
      answer(ride('08:32:00', '08:48:30'), ride('08:22:00', '08:38:30'), ride('08:12:00', '08:28:30')),
    )

    await loadMore()

    expect(client.planStationJourneys.mock.calls[1][0]).toEqual({
      origin_station_id: 'a', destination_station_id: 'b', direct_limit: 5,
      service_date: '2026-11-03', arrival_by: '08:48:30', without_bus: true, estimated_transfers: true,
    })
    expect(added()).toEqual(['2026-11-03 08:22:00', '2026-11-03 08:12:00'])
    expect(result.current.moreState).toBe('idle')
    expect(client.planAlternatives.mock.lastCall![0]).toEqual(client.planStationJourneys.mock.calls[1][0])

    client.planStationJourneys.mockResolvedValueOnce(answer(ride('08:12:00', '08:28:30'), ride('08:02:00', '08:18:30')))
    await loadMore()
    expect(asked()).toEqual(['2026-11-03 by 08:48:30', '2026-11-03 by 08:28:30'])
    expect(added().at(-1)).toBe('2026-11-03 08:02:00')
  })

  it('goes on from the main group, not from the suggestion beside it', async () => {
    const { client, loadMore, asked } = await searched({}, {
      ...LISTED, transfer_suggestion: { ...twoLegSuggestionFixture, departure_time: '08:47:00', arrival_time: '08:20:00' },
    })
    client.planStationJourneys.mockResolvedValueOnce(answer(ride('08:22:00', '08:38:30')))

    await loadMore()

    expect(asked()).toEqual(['2026-11-03 by 08:48:30'])
  })

  it('crosses midnight into the service day before, twice, and ends', async () => {
    const late = ride('23:55:00', '24:10:00', '2026-11-02')
    const { client, result, loadMore, added, asked } = await searched(
      { departure: arrive('2026-11-03', '00:30') }, answer(ride('24:10:00', '24:25:00', '2026-11-02'), late),
    )
    const [earlier, last] = [ride('23:40:00', '23:55:00', '2026-11-02'), ride('23:20:00', '23:35:00', '2026-11-02')]
    client.planStationJourneys.mockResolvedValueOnce(answer(late, earlier))
    await loadMore()
    client.planStationJourneys.mockResolvedValueOnce(answer(earlier, last))
    await loadMore()
    client.planStationJourneys.mockResolvedValueOnce(answer(last)).mockResolvedValueOnce(NONE)
    await loadMore()

    expect(asked()).toEqual([
      '2026-11-03 by 00:10:00', '2026-11-02 by 23:55:00', '2026-11-02 by 23:35:00', '2026-11-02 by 23:34:59',
    ])
    expect(added()).toEqual(['2026-11-02 23:40:00', '2026-11-02 23:20:00'])
    expect(result.current.more[0]).toMatchObject({ searchedServiceDate: '2026-11-03' })
    expect(result.current.moreState).toBe('none')

    await loadMore()
    expect(asked()).toHaveLength(4)
  })

  it('goes on in the first hour of the night with 25 hours without asking the same again', async () => {
    const rides = ['24:40:00', '24:20:00', '23:50:00'].map((time) => (
      ride(time, `${time.slice(0, 3)}${Number(time.slice(3, 5)) + 5}:00`, '2026-10-24')
    ))
    const { client, loadMore, asked } = await searched({ departure: arrive('2026-10-25', '00:50') }, answer(rides[0]))
    client.planStationJourneys.mockResolvedValueOnce(answer(rides[0], rides[1]))
    await loadMore()
    client.planStationJourneys.mockResolvedValueOnce(answer(rides[1], rides[2]))
    await loadMore()

    expect(asked()).toEqual(['2026-10-24 by 24:45:00', '2026-10-24 by 24:25:00'])
  })

  const LATER = answer(ride('08:02:00', '08:18:30'), ride('08:12:20', '08:28:30'))
  it.each([
    ['Earlier', arrive('2026-11-03', '09:00'), NO_OPTIONS, LISTED, ['2026-11-03 by 08:48:30', '2026-11-03 by 08:47:59']],
    ['Later with fewer changes', leave('2026-11-03', '08:00'), FEWER, LATER,
      ['2026-11-03 after 08:12:20', '2026-11-03 after 08:13:00']],
  ])('asks once more, from the next minute, when "%s" brings only what is listed', async (_, departure, options, first, both) => {
    const { client, result, loadMore, added, asked } = await searched({ departure, options }, first)
    const second = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValueOnce(first).mockReturnValueOnce(second.promise)
    client.planAlternatives.mockClear()

    await loadMore()

    expect(asked()).toEqual(both)
    // One state for both requests, and no second pair while they run.
    expect(result.current.moreState).toBe('loading')
    await loadMore()
    expect(asked()).toHaveLength(2)

    await act(async () => second.resolve(answer(ride('10:00:00', '10:16:00'))))
    expect(result.current.moreState).toBe('idle')
    expect(added()).toEqual(['2026-11-03 10:00:00'])
    expect(client.planAlternatives.mock.calls.map(([body]) => body))
      .toEqual([client.planStationJourneys.mock.calls[2][0]])
  })

  it.each([
    ['brings nothing new either', () => Promise.resolve(LISTED)],
    ['is past the schedule', () => Promise.reject(outOfCoverage())],
  ])('ends when the second request %s', async (_, second) => {
    const { client, result, loadMore, added } = await searched({}, LISTED)
    client.planStationJourneys.mockResolvedValueOnce(LISTED).mockImplementationOnce(second)
    client.planAlternatives.mockClear()

    await loadMore()

    expect(result.current.moreState).toBe('none')
    expect(added()).toEqual([])
    expect(client.planAlternatives).not.toHaveBeenCalled()
  })

  describe('past journeys that are shown elsewhere', () => {
    const change = (departure_time: string, arrival_time: string): TransferSuggestion => ({
      ...twoLegSuggestionFixture, departure_time, arrival_time,
      legs: twoLegSuggestionFixture.legs.map((leg) => ({ ...leg, trip_id: `${leg.trip_id} ${departure_time}` })),
    })
    const changes = (...found: TransferSuggestion[]): JourneySearchResponse =>
      ({ ...NONE, transfer_suggestion: found[0], later_transfer_suggestions: found.slice(1) })

    it.each<[string, DepartureChoice, SearchOptions, JourneySearchResponse, TransferSuggestion, string[]]>([
      ['Earlier', arrive('2026-11-03', '09:00'), NO_OPTIONS, LISTED, change('08:10:00', '08:40:30'),
        ['2026-11-03 by 08:48:30', '2026-11-03 by 08:40:30', '2026-11-03 by 08:39:59']],
      ['Later', leave('2026-11-03', '08:00'), NO_OPTIONS, LATER, change('08:20:10', '08:50:00'),
        ['2026-11-03 after 08:13:00', '2026-11-03 after 08:21:00']],
      ['Later with fewer changes', leave('2026-11-03', '08:00'), FEWER, LATER, change('08:20:10', '08:50:00'),
        ['2026-11-03 after 08:12:20', '2026-11-03 after 08:20:10', '2026-11-03 after 08:21:00']],
    ])('goes on from the suggestion or the other way that "%s" brings', async (_, departure, options, first, shown, times) => {
      for (const elsewhere of [{ transfer_suggestion: shown }, { other_ways: [shown] }]) {
        const { client, result, loadMore, added, asked } = await searched({ departure, options }, { ...first, ...elsewhere })
        for (let page = 1; page < times.length; page += 1) client.planStationJourneys.mockResolvedValueOnce(changes(shown))
        client.planStationJourneys.mockResolvedValueOnce(changes(change('07:00:00', '07:30:00')))

        await loadMore()

        expect(asked()).toEqual(times)
        expect(added()).toEqual(['2026-11-03 07:00:00'])
        expect(result.current.moreState).toBe('idle')
      }
    })

    it('ends once a page brings none that it has not passed', async () => {
      const shown = change('08:10:00', '08:40:30')
      const { client, result, loadMore, asked } = await searched({}, { ...LISTED, transfer_suggestion: shown })
      client.planStationJourneys.mockResolvedValue(changes(shown))

      await loadMore()

      expect(asked()).toEqual(['2026-11-03 by 08:48:30', '2026-11-03 by 08:40:30', '2026-11-03 by 08:39:59'])
      expect(result.current.moreState).toBe('none')
    })

    it('sends no more than two requests for each of them and two for the list, and then ends', async () => {
      const ways = [change('08:10:00', '08:40:30'), change('08:00:00', '08:30:30'), change('07:50:00', '08:20:30')]
      const { client, result, loadMore, asked } = await searched({}, { ...LISTED, other_ways: ways })
      for (const way of ways) client.planStationJourneys.mockResolvedValueOnce(NONE).mockResolvedValueOnce(changes(way))
      client.planStationJourneys.mockResolvedValue(NONE)

      await loadMore()

      expect(asked()).toHaveLength(8)
      expect(result.current.moreState).toBe('none')
    })
  })

  it('asks "Later" once, from the minute after, without fewer changes', async () => {
    const { client, result, loadMore, asked } = await searched({ departure: leave('2026-11-03', '08:00') }, LATER)
    client.planStationJourneys.mockResolvedValueOnce(LATER)

    await loadMore()

    expect(asked()).toEqual(['2026-11-03 after 08:13:00'])
    expect(result.current.moreState).toBe('none')
  })

  it('fails as a whole when the second request fails, and tries both again', async () => {
    const { client, result, loadMore, asked } = await searched({}, LISTED)
    client.planStationJourneys.mockResolvedValueOnce(LISTED)
      .mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'no', 0))
    await loadMore()
    expect(result.current.moreState).toBe('failed')

    client.planStationJourneys.mockResolvedValueOnce(LISTED).mockResolvedValueOnce(NONE)
    await loadMore()
    expect(asked()).toHaveLength(4)
    expect(result.current.moreState).toBe('none')
  })

  const changes: [string, Partial<SearchQuery>][] = [
    ['an option', { options: FEWER }],
    ['the time', { departure: arrive('2026-11-03', '10:00') }],
    ['the direction of the time', { departure: leave('2026-11-03', '09:00') }],
    ['a station', { destination: station('c') }],
  ]

  it.each(changes)('sends no second request and adds nothing once %s has changed', async (_, change) => {
    const { client, result, search, loadMore, added } = await searched({}, LISTED)
    const first = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockReturnValueOnce(first.promise)
    await loadMore()
    client.planStationJourneys.mockResolvedValueOnce(answer(ride('07:00:00', '07:16:00')))
    await search(change)
    const requests = client.planStationJourneys.mock.calls.length

    await act(async () => first.resolve(LISTED))

    expect(client.planStationJourneys.mock.calls[1][1]?.aborted).toBe(true)
    expect(client.planStationJourneys).toHaveBeenCalledTimes(requests)
    expect(added()).toEqual([])
    expect(result.current.moreState).toBe('idle')
  })

  it.each(changes)('ignores the second request once %s has changed', async (_, change) => {
    const { client, result, search, loadMore, added } = await searched({}, LISTED)
    const second = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValueOnce(LISTED).mockReturnValueOnce(second.promise)
    await loadMore()
    client.planStationJourneys.mockResolvedValueOnce(LISTED)
    await search(change)

    await act(async () => second.resolve(answer(ride('08:22:00', '08:38:30'))))

    expect(client.planStationJourneys.mock.calls[2][1]?.aborted).toBe(true)
    expect(added()).toEqual([])
    expect(result.current.moreState).toBe('idle')
  })

  it.each(changes)('ignores alternatives that arrive after %s has changed', async (_, change) => {
    const { client, result, search } = await searched({}, LISTED)
    const slow = deferred<JourneySearchResponse>()
    client.planStationJourneys.mockResolvedValue(LISTED)
    client.planAlternatives.mockReturnValueOnce(slow.promise)
    await search({})
    client.planAlternatives.mockRejectedValueOnce(new Error('none'))
    await search(change)

    await act(async () => slow.resolve({ ...LISTED, other_ways: [twoLegSuggestionFixture] }))

    expect(result.current.alternatives).toBeNull()
  })

  it('offers another try when an older planner refuses a new field, and searches as usual after that', async () => {
    const { client, result, search } = await searched({}, LISTED)
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('invalid_request', 'extra field', 422))
    await search({ options: FEWER })
    expect(result.current.error).toEqual({ key: 'searchFailed', withCoverageDate: false, retryable: true })
    expect(result.current.result).toBeNull()

    client.planStationJourneys.mockResolvedValueOnce(LATER)
    await search({ departure: leave('2026-11-03', '08:00') })
    expect(result.current.error).toBeNull()
    expect(result.current.result?.response).toBe(LATER)
    expect(client.planStationJourneys.mock.lastCall![0]).toEqual({
      origin_station_id: 'a', destination_station_id: 'b', direct_limit: 5,
      service_date: '2026-11-03', departure_after: '08:00:00', estimated_transfers: true,
    })
  })
})
