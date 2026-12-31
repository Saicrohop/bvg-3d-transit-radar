import { describe, expect, it } from 'vitest'
import {
  arrivalBeforeLast,
  arrivalOfLast,
  departureAfterLast,
  departureOfLast,
  firstJourney,
  formatGtfsTime,
  isLatest,
  mainJourneys,
  nextJourney,
  sameJourney,
  sortDirect,
  timelineOf,
  withMissedConnections,
  type JourneyItem,
} from './journeyFormat'
import { directItem, directJourneyFixture, transferItem, twoLegSuggestionFixture } from './testFixtures'
import type { JourneySearchResponse, ScheduledJourney, TransferSuggestion } from './types'

describe('formatGtfsTime', () => {
  it('marks the day relative to the searched date', () => {
    expect(formatGtfsTime('24:40:00', '2026-12-28', '2026-12-29')).toBe('00:40')
    expect(formatGtfsTime('24:40:00')).toBe('00:40 +1')
    expect(formatGtfsTime('08:05:00', '2026-12-29', '2026-12-28')).toBe('08:05 +1')
    expect(formatGtfsTime('23:50:00', '2026-12-27', '2026-12-28')).toBe('23:50 -1')
  })
})

describe('sortDirect', () => {
  const journey = (trip_id: string, service_date: string, departure_time: string): ScheduledJourney => ({
    ...directJourneyFixture.direct_journeys[0], trip_id, service_date, departure_time,
  })

  it('orders by the absolute instant across two service dates without mutating', () => {
    const journeys = [
      journey('today-late', '2026-12-29', '00:50:00'),
      journey('night', '2026-12-28', '24:40:00'),
      journey('today-early', '2026-12-29', '00:30:00'),
    ]

    expect(sortDirect(journeys).map((j) => j.trip_id)).toEqual(['today-early', 'night', 'today-late'])
    expect(journeys.map((j) => j.trip_id)).toEqual(['today-late', 'night', 'today-early'])
  })
})

describe('nextJourney', () => {
  const DAY = '2026-11-03'
  // 08:00 in Berlin on that day.
  const EIGHT = new Date('2026-11-03T07:00:00Z')
  const direct = (departure_time: string, arrival_time: string, service_date = DAY): ScheduledJourney => ({
    ...directJourneyFixture.direct_journeys[0], trip_id: departure_time, service_date, departure_time, arrival_time,
  })
  const change = (departure_time: string, arrival_time: string): TransferSuggestion => ({
    ...twoLegSuggestionFixture, service_date: DAY, departure_time, arrival_time,
  })
  const answer = (direct_journeys: ScheduledJourney[], ...changes: TransferSuggestion[]): JourneySearchResponse => ({
    ...directJourneyFixture,
    direct_journeys,
    transfer_suggestion: changes[0] ?? null,
    later_transfer_suggestions: changes.slice(1),
  })
  const directOf = (journey: ScheduledJourney): JourneyItem => ({ kind: 'direct', journey, searchedServiceDate: DAY })
  const changeOf = (suggestion: TransferSuggestion): JourneyItem =>
    ({ kind: 'transfer', suggestion, searchedServiceDate: DAY })

  it('gives the journey with a transfer that leaves after the chosen one', () => {
    const [a, b, c] = [change('08:02:00', '08:15:00'), change('08:07:00', '08:20:00'), change('08:12:00', '08:25:00')]
    const response = answer([], a, b, c)

    expect(nextJourney(response, changeOf(a), EIGHT)).toEqual(changeOf(b))
    expect(nextJourney(response, changeOf(b), EIGHT)).toEqual(changeOf(c))
    expect(nextJourney(response, changeOf(c), EIGHT)).toBeNull()
  })

  it('gives the one that arrives first, not a slower one that leaves before it', () => {
    const [chosen, slow, fast] = [direct('08:02:00', '08:18:00'), direct('08:05:00', '08:40:00'), direct('08:10:00', '08:26:00')]

    expect(nextJourney(answer([chosen, slow, fast]), directOf(chosen), EIGHT)).toEqual(directOf(fast))
  })

  it('compares direct journeys with the one with a transfer', () => {
    const [chosen, later] = [direct('08:02:00', '08:18:00'), direct('08:22:00', '08:38:00')]
    const viaChange = change('08:05:00', '08:25:00')
    const response = answer([chosen, later], viaChange)

    expect(nextJourney(response, directOf(chosen), EIGHT)).toEqual(changeOf(viaChange))
    expect(nextJourney(response, changeOf(viaChange), EIGHT)).toEqual(directOf(later))
  })

  it('leaves out journeys that have departed by now', () => {
    const [a, b, c] = [change('08:02:00', '08:15:00'), change('08:07:00', '08:20:00'), change('08:12:00', '08:25:00')]
    const eightTen = new Date('2026-11-03T07:10:00Z')

    expect(nextJourney(answer([], a, b, c), changeOf(a), eightTen)).toEqual(changeOf(c))
  })

  it('also looks among the journeys that were added later', () => {
    const [chosen, added] = [change('08:02:00', '08:15:00'), change('08:30:00', '08:45:00')]

    expect(nextJourney(answer([], chosen), changeOf(chosen), EIGHT, [changeOf(added)])).toEqual(changeOf(added))
  })

  it('orders a night journey of the previous service date by its real time', () => {
    const night = direct('24:40:00', '25:00:00', '2026-11-02')
    const morning = direct('01:10:00', '01:30:00')

    expect(nextJourney(answer([morning, night]), directOf(night), new Date('2026-11-02T23:30:00Z')))
      .toEqual(directOf(morning))
  })
})

const rides = (departure_time: string): TransferSuggestion => ({
  ...twoLegSuggestionFixture,
  departure_time,
  legs: twoLegSuggestionFixture.legs.map((leg) => ({ ...leg, departure_time })),
})

describe('mainJourneys', () => {
  const [journey] = directJourneyFixture.direct_journeys
  const early = { ...journey, trip_id: 'early', departure_time: '07:00:00' }

  it('gives the direct journeys in order, else those with a transfer', () => {
    const both = {
      ...directJourneyFixture, direct_journeys: [journey, early], transfer_suggestion: twoLegSuggestionFixture,
    }

    expect(mainJourneys(both, '2026-11-02')).toEqual([
      { kind: 'direct', journey: early, searchedServiceDate: '2026-11-02' },
      { kind: 'direct', journey, searchedServiceDate: '2026-11-02' },
    ])
    expect(mainJourneys({ ...both, direct_journeys: [] }, '2026-11-02')).toEqual([
      { kind: 'transfer', suggestion: twoLegSuggestionFixture, searchedServiceDate: '2026-11-02' },
    ])
  })

  it('gives the latest departure first when arriving, and keeps the order of the planner among equals', () => {
    // Leaves with the first one of the fixture and arrives after it, as the planner orders them.
    const twin = { ...journey, trip_id: 'twin', arrival_time: '08:25:00' }
    const night = { ...journey, trip_id: 'night', service_date: '2026-11-02', departure_time: '31:30:00' }
    const found = { ...directJourneyFixture, direct_journeys: [early, journey, twin, night] }
    const trips = mainJourneys(found, '2026-11-03', true)
      .map((item) => item.kind === 'direct' && item.journey.trip_id)

    expect(trips).toEqual([journey.trip_id, 'twin', 'night', 'early'])
    expect(firstJourney(found, '2026-11-03', true)).toMatchObject({ journey })
    expect(firstJourney(found, '2026-11-03')).toMatchObject({ journey: early })
  })

  it('leaves journeys with a change in the order of the planner when arriving', () => {
    const before = { ...twoLegSuggestionFixture, departure_time: '07:50:00' }
    const found = {
      ...directJourneyFixture, direct_journeys: [],
      transfer_suggestion: twoLegSuggestionFixture, later_transfer_suggestions: [before],
    }

    expect(mainJourneys(found, '2026-11-03', true)).toMatchObject([
      { suggestion: twoLegSuggestionFixture }, { suggestion: before },
    ])
  })
})

describe('isLatest', () => {
  const leaving = (service_date: string, departure_time: string): JourneyItem =>
    ({ kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0], service_date, departure_time } })

  it('holds for the last departure of all, by the instant', () => {
    const night = leaving('2026-11-02', '24:40:00')
    const morning = leaving('2026-11-03', '00:30:00')
    const change: JourneyItem = { kind: 'transfer', suggestion: rides('08:02:00') }

    expect(isLatest(night, [morning, night])).toBe(true)
    expect(isLatest(morning, [morning, night])).toBe(false)
    expect(isLatest(night, [morning, night, change])).toBe(false)
    expect(isLatest(change, [morning, night, change])).toBe(true)
  })
})

describe('sameJourney', () => {
  const [journey] = directJourneyFixture.direct_journeys
  const direct = (change: Partial<ScheduledJourney> = {}): JourneyItem =>
    ({ kind: 'direct', journey: { ...journey, ...change } })
  const transfer = (suggestion: TransferSuggestion): JourneyItem => ({ kind: 'transfer', suggestion })

  it('compares service date, trips and departures', () => {
    expect(sameJourney(direct(), direct({ arrival_time: '09:00:00' }))).toBe(true)
    expect(sameJourney(direct(), direct({ service_date: '2026-11-04' }))).toBe(false)
    expect(sameJourney(direct(), direct({ trip_id: 'other' }))).toBe(false)
    expect(sameJourney(direct(), direct({ departure_time: '08:12:00' }))).toBe(false)
    expect(sameJourney(transfer(rides('08:02:00')), transfer(rides('08:02:00')))).toBe(true)
    expect(sameJourney(transfer(rides('08:02:00')), transfer(rides('08:12:00')))).toBe(false)
  })
})

describe('withMissedConnections', () => {
  it('finds the journey in any of the answers with alternatives', () => {
    const answer = (suggestion: TransferSuggestion) => ({
      ...directJourneyFixture, direct_journeys: [], transfer_suggestion: suggestion,
    })
    const [transfer] = twoLegSuggestionFixture.transfers
    const known = { ...rides('08:12:00'), transfers: [{ ...transfer, if_missed: null }] }
    const item: JourneyItem = { kind: 'transfer', suggestion: rides('08:12:00') }

    expect(withMissedConnections(item, [answer(rides('08:02:00')), answer(known)]))
      .toEqual({ kind: 'transfer', suggestion: known })
    expect(withMissedConnections(item, [])).toBe(item)
  })
})

describe('departureAfterLast', () => {
  const leaving = (service_date: string, departure_time: string): JourneyItem =>
    ({ kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0], service_date, departure_time } })

  it.each([
    ['2026-11-03', '20:12:00', '2026-11-03', '20:13:00'],
    ['2026-12-29', '24:10:00', '2026-12-30', '00:11:00'],
    ['2026-11-03', '23:59:30', '2026-11-04', '00:00:00'],
    // The nights the clock changes, GTFS time is not the time on the Berlin clock.
    ['2026-10-25', '01:30:00', '2026-10-25', '01:31:00'],
    ['2026-10-24', '26:30:00', '2026-10-25', '01:31:00'],
    ['2027-03-28', '01:00:00', '2027-03-28', '01:01:00'],
    ['2027-03-27', '26:30:00', '2027-03-28', '03:31:00'],
    // Before the service day of the date begins, an hour after its midnight.
    ['2026-10-24', '24:30:00', '2026-10-24', '24:31:00'],
    ['2026-10-24', '24:59:00', '2026-10-25', '00:00:00'],
  ])('is the minute after %s %s, as GTFS time', (date, time, serviceDate, departure) => {
    expect(departureAfterLast([leaving(date, time)])).toEqual({ serviceDate, departureAfter: departure })
  })

  it('counts from the latest departure, not from the last one listed', () => {
    const items = [leaving('2026-11-03', '08:30:00'), leaving('2026-11-03', '08:10:00')]

    expect(departureAfterLast(items).departureAfter).toBe('08:31:00')
  })
})

describe('departureOfLast', () => {
  it('is the latest departure itself, to the second', () => {
    const leaving = (departure_time: string): JourneyItem =>
      ({ kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0], departure_time } })

    expect(departureOfLast([leaving('08:30:42'), leaving('08:10:00')]))
      .toEqual({ serviceDate: '2026-11-03', departureAfter: '08:30:42' })
  })
})

describe('arrivalOfLast and arrivalBeforeLast', () => {
  const arriving = (service_date: string, arrival_time: string): JourneyItem =>
    ({ kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0], service_date, arrival_time } })

  it.each([
    ['2026-11-03', '20:12:00', ['2026-11-03', '20:12:00'], ['2026-11-03', '20:11:59']],
    // The seconds are not shown, but without them the listed journey itself would be left out.
    ['2026-11-03', '20:12:30', ['2026-11-03', '20:12:30'], ['2026-11-03', '20:11:59']],
    ['2026-12-29', '24:00:00', ['2026-12-30', '00:00:00'], ['2026-12-29', '23:59:59']],
    ['2026-10-24', '25:10:00', ['2026-10-25', '00:10:00'], ['2026-10-25', '00:09:59']],
    // Before the service day of the date begins, an hour after its midnight.
    ['2026-10-24', '24:30:00', ['2026-10-24', '24:30:00'], ['2026-10-24', '24:29:59']],
    ['2027-03-27', '26:30:00', ['2027-03-28', '03:30:00'], ['2027-03-28', '03:29:59']],
  ])('are %s %s itself and all before its minute, as GTFS time', (date, time, itself, before) => {
    const items = [arriving(date, time)]

    expect(arrivalOfLast(items)).toEqual({ serviceDate: itself[0], arrivalBy: itself[1] })
    expect(arrivalBeforeLast(items)).toEqual({ serviceDate: before[0], arrivalBy: before[1] })
  })

  it('count from the earliest arrival, not from the last one listed', () => {
    const items = [arriving('2026-11-03', '08:18:00'), arriving('2026-11-03', '08:28:00')]

    expect(arrivalOfLast(items).arrivalBy).toBe('08:18:00')
  })
})

describe('timelineOf', () => {
  it('builds one leg with platforms at the endpoints for a direct journey', () => {
    const { legs, transfers } = timelineOf(directItem)

    expect(transfers).toEqual([])
    expect(legs).toHaveLength(1)
    expect(legs[0]).toMatchObject({ lineName: 'U2', mode: 'u_bahn', color: '#9C2D91' })
    expect(legs[0].stops.map((s) => [s.name, s.time, s.platform])).toEqual([
      ['U Nollendorfplatz (Berlin)', '08:02:00', '4'],
      ['S+U Alexanderplatz Bhf (Berlin)', '08:18:30', '2'],
    ])
  })

  it('keeps every leg and transfer of a suggestion', () => {
    const { legs, transfers } = timelineOf(transferItem)

    expect(legs.map((l) => l.lineName)).toEqual(['U2', 'S1'])
    expect(legs[0].stops).toHaveLength(4)
    expect(transfers).toHaveLength(1)
  })

  it('uses departure for boarding and arrival for alighting, and falls back without path_stops', () => {
    const journey = directJourneyFixture.direct_journeys[0]
    const path = [
      { stop_id: 'a', stop_name: 'A', lat: null, lon: null, arrival_time: '08:00:00', departure_time: '08:02:00' },
      { stop_id: 'b', stop_name: 'B', lat: null, lon: null, arrival_time: '08:10:00', departure_time: '08:11:00' },
    ]

    const [withPath] = timelineOf({ kind: 'direct', journey: { ...journey, path_stops: path } }).legs
    expect(withPath.stops.map((s) => s.time)).toEqual(['08:02:00', '08:10:00'])

    const [fallback] = timelineOf({ kind: 'direct', journey }).legs
    expect(fallback.stops.map((s) => [s.name, s.time, s.platform])).toEqual([
      ['U Nollendorfplatz (Berlin)', '08:02:00', '4'],
      ['S+U Alexanderplatz Bhf (Berlin)', '08:18:30', '2'],
    ])
  })

  it('uses the departure time and no platform for an intermediate stop', () => {
    const journey = directJourneyFixture.direct_journeys[0]
    const at = (id: string, arrival_time: string, departure_time: string) =>
      ({ stop_id: id, stop_name: id, lat: null, lon: null, arrival_time, departure_time })
    const path = [at('a', '08:02:00', '08:02:00'), at('m', '08:05:00', '08:06:00'), at('b', '08:10:00', '08:12:00')]

    const [leg] = timelineOf({ kind: 'direct', journey: { ...journey, path_stops: path } }).legs

    expect(leg.stops[1]).toMatchObject({ name: 'm', time: '08:06:00', platform: null })
  })
})
