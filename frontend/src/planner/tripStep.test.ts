import { describe, expect, it } from 'vitest'

import { gtfsTimeToEpochMs } from './berlinTime'
import type { JourneyItem } from './journeyFormat'
import { directJourneyFixture, u2S25Item } from './testFixtures'
import { tripProgress, tripStep } from './tripStep'
import type { PathStop } from './types'

const DATE = '2026-12-11'
const at = (time: string, date = DATE) => new Date(gtfsTimeToEpochMs(date, time))
const path = (...times: string[]): PathStop[] => times.map((time, index) => ({
  stop_id: `stop-${index}`, stop_name: `Stop ${index}`, lat: null, lon: null, arrival_time: time, departure_time: time,
}))

/** The U2 stops at 19:58:30, 20:00:30 and 20:02:00 on its way. */
const U2_PATH = path('19:57:00', '19:58:30', '20:00:30', '20:02:00', '20:03:30')
const change = u2S25Item({}, { path_stops: path('20:09:18', '20:10:54') }, { path_stops: U2_PATH })
const [journey] = directJourneyFixture.direct_journeys
const direct = (change: Partial<typeof journey> = {}): JourneyItem => ({ kind: 'direct', journey: { ...journey, ...change } })

describe('tripStep', () => {
  it.each([
    ['19:00:00', { kind: 'board', leg: 0, time: '19:57:00' }],
    ['19:56:59', { kind: 'board', leg: 0, time: '19:57:00' }],
    ['19:57:00', { kind: 'ride', leg: 0, time: '20:03:30', stopsLeft: 4 }],
    ['20:02:30', { kind: 'ride', leg: 0, time: '20:03:30', stopsLeft: 1 }],
    ['20:03:30', { kind: 'change', leg: 1, time: '20:09:18' }],
    ['20:09:18', { kind: 'ride', leg: 1, time: '20:10:54', stopsLeft: 1 }],
    ['20:10:54', { kind: 'end', leg: 1, time: '20:10:54' }],
    ['23:00:00', { kind: 'end', leg: 1, time: '20:10:54' }],
  ])('follows a journey with one change at %s', (time, step) => {
    expect(tripStep(change, at(time))).toEqual(step)
  })

  it('takes a stop off once it is reached, also while the train still stands there', () => {
    const stops = U2_PATH.map((stop) => (stop.arrival_time === '20:00:30' ? { ...stop, departure_time: '20:01:30' } : stop))
    const item = u2S25Item({}, {}, { path_stops: stops })
    expect(tripStep(item, at('20:00:29'))).toMatchObject({ stopsLeft: 3 })
    expect(tripStep(item, at('20:01:00'))).toMatchObject({ stopsLeft: 2 })
  })

  it('goes from the ride to the end in a direct journey, and has no stops to count without a path', () => {
    expect(tripStep(direct(), at('08:01:59', '2026-11-03'))).toEqual({ kind: 'board', leg: 0, time: '08:02:00' })
    expect(tripStep(direct(), at('08:02:00', '2026-11-03')))
      .toEqual({ kind: 'ride', leg: 0, time: '08:18:30', stopsLeft: 0 })
    expect(tripStep(direct(), at('08:18:30', '2026-11-03'))).toEqual({ kind: 'end', leg: 0, time: '08:18:30' })
  })

  it('follows three lines', () => {
    const [first, second] = change.suggestion.legs
    const third = { ...second, trip_id: 'third', departure_time: '20:15:00', arrival_time: '20:20:00', path_stops: [] }
    const item: JourneyItem = {
      kind: 'transfer', suggestion: { ...change.suggestion, arrival_time: '20:20:00', legs: [first, second, third] },
    }
    expect(['19:50:00', '20:00:00', '20:05:00', '20:10:00', '20:12:00', '20:16:00', '20:20:00']
      .map((time) => tripStep(item, at(time))).map(({ kind, leg }) => `${kind} ${leg}`))
      .toEqual(['board 0', 'ride 0', 'change 1', 'ride 1', 'change 2', 'ride 2', 'end 2'])
  })

  it('follows a night journey of the previous service date after midnight', () => {
    const item = direct({ service_date: '2026-11-03', departure_time: '24:40:00', arrival_time: '24:55:00' })
    expect(tripStep(item, new Date('2026-11-03T23:39:00Z'))).toMatchObject({ kind: 'board' })
    expect(tripStep(item, new Date('2026-11-03T23:40:00Z'))).toMatchObject({ kind: 'ride' })
    expect(tripStep(item, new Date('2026-11-03T23:55:00Z'))).toMatchObject({ kind: 'end' })
  })

  it.each([
    ['no gap', '20:03:30'],
    ['a departure before the arrival', '20:03:00'],
  ])('goes on with the next line with %s, and reaches the end', (_, departure_time) => {
    const item = u2S25Item({}, { departure_time })
    expect(tripStep(item, at('20:03:29'))).toMatchObject({ kind: 'ride', leg: 0 })
    expect(tripStep(item, at('20:03:30'))).toMatchObject({ kind: 'ride', leg: 1 })
    expect(tripStep(item, at('20:10:54'))).toMatchObject({ kind: 'end' })
  })

  it('reaches the end with an arrival that is written without its day', () => {
    const item = u2S25Item({}, { departure_time: '23:50:00', arrival_time: '00:10:00' })
    expect(tripStep(item, at('23:49:59'))).toMatchObject({ kind: 'change', leg: 1 })
    expect(tripStep(item, at('23:50:00'))).toMatchObject({ kind: 'end', leg: 1 })
  })
})

describe('tripProgress', () => {
  it.each([
    ['19:00:00', 0], ['19:57:00', 0], ['20:03:57', 0.5], ['20:10:54', 1], ['22:00:00', 1],
  ])('is the share of the time that has passed at %s', (time, share) => {
    expect(tripProgress(change, at(time))).toBeCloseTo(share)
  })

  it('goes on across midnight', () => {
    const item = direct({ departure_time: '23:50:00', arrival_time: '24:10:00' })
    expect(tripProgress(item, new Date('2026-11-03T23:00:00Z'))).toBeCloseTo(0.5)
  })

  it('stays between 0 and 1 for a journey without a duration', () => {
    const item = direct({ arrival_time: '08:02:00' })
    expect(tripProgress(item, at('08:01:59', '2026-11-03'))).toBe(0)
    expect(tripProgress(item, at('08:02:00', '2026-11-03'))).toBe(1)
  })
})
