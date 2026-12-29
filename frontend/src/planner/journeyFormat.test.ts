import { describe, expect, it } from 'vitest'
import { formatGtfsTime, nextJourney, sortDirect, timelineOf, type JourneyItem } from './journeyFormat'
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

  it('orders a night journey of the previous service date by its real time', () => {
    const night = direct('24:40:00', '25:00:00', '2026-11-02')
    const morning = direct('01:10:00', '01:30:00')

    expect(nextJourney(answer([morning, night]), directOf(night), new Date('2026-11-02T23:30:00Z')))
      .toEqual(directOf(morning))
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
