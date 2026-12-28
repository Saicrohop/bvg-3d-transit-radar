import { describe, expect, it } from 'vitest'
import { formatGtfsTime, sortDirect, timelineOf } from './journeyFormat'
import { directItem, directJourneyFixture, transferItem } from './testFixtures'
import type { ScheduledJourney } from './types'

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
