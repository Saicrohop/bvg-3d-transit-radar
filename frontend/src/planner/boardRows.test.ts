import { describe, expect, it } from 'vitest'

import { currentRows, departureKey, firstLeavesAt, rowModes } from './boardRows'
import { boardFixture, boardRowFixture } from './testFixtures'
import type { BoardDeparture, TransitMode } from './types'

const dep = (departure_time: string, service_date = '2026-11-03', trip_id = departure_time): BoardDeparture => (
  { service_date, departure_time, trip_id }
)
const row = (headsign: string, ...departures: BoardDeparture[]) => ({ ...boardRowFixture, headsign, departures })
const board = (...rows: ReturnType<typeof row>[]) => ({ ...boardFixture, rows })
const shown = (rows: ReturnType<typeof currentRows>) => (
  rows.map(({ headsign, departures }) => [headsign, ...departures.map((one) => one.departure_time)])
)

describe('currentRows', () => {
  it('keeps a departure during its minute and drops it after that', () => {
    const response = board(row('Pankow', dep('08:02:20'), dep('08:07:00')))

    expect(shown(currentRows(response, new Date('2026-11-03T07:02:59.999Z')))).toEqual([['Pankow', '08:02:20', '08:07:00']])
    expect(shown(currentRows(response, new Date('2026-11-03T07:03:00Z')))).toEqual([['Pankow', '08:07:00']])
  })

  it('drops a row with nothing left, and orders the others by what they have next', () => {
    const response = board(
      row('Pankow', dep('08:02:00'), dep('08:12:00')),
      row('Ruhleben', dep('08:03:00')),
      row('Krumme Lanke', dep('08:04:00'), dep('08:09:00')),
      row('Spandau', dep('08:08:00')),
    )

    expect(shown(currentRows(response, new Date('2026-11-03T07:05:00Z')))).toEqual([
      ['Spandau', '08:08:00'], ['Krumme Lanke', '08:09:00'], ['Pankow', '08:12:00'],
    ])
    expect(currentRows(response, new Date('2026-11-03T08:00:00Z'))).toEqual([])
  })

  it('keeps the order of the planner for the same moment, and leaves the answer as it is', () => {
    const response = board(row('B', dep('08:09:00')), row('A', dep('24:01:00', '2026-11-02'), dep('08:09:00')))
    const before = structuredClone(response)

    expect(shown(currentRows(response, new Date('2026-11-03T07:00:00Z')))).toEqual([['B', '08:09:00'], ['A', '08:09:00']])
    expect(response).toEqual(before)
  })

  it('compares moments, not the text of the times, across service days', () => {
    const response = board(
      row('late', dep('24:20:00', '2026-11-02')),
      row('early', dep('00:10:00'), dep('00:40:00')),
      row('gone', dep('23:59:00', '2026-11-02')),
    )

    // 00:05 of the 3rd.
    expect(shown(currentRows(response, new Date('2026-11-02T23:05:00Z')))).toEqual([
      ['early', '00:10:00', '00:40:00'], ['late', '24:20:00'],
    ])
  })

  it.each([
    // The service days of these dates begin at 01:00 and at 23:00 on the clock.
    ['2026-10-25', '01:30:00', '2026-10-25T00:30:59Z', '2026-10-25T00:31:00Z'],
    ['2027-03-28', '03:30:00', '2027-03-28T01:30:59Z', '2027-03-28T01:31:00Z'],
  ])('is right in the night the clock changes: %s %s', (date, time, still, gone) => {
    const response = board(row('Pankow', dep(time, date)))

    expect(currentRows(response, new Date(still))).toHaveLength(1)
    expect(currentRows(response, new Date(gone))).toEqual([])
  })
})

describe('firstLeavesAt', () => {
  it('is the moment when the first departure of all rows is no longer shown', () => {
    const response = board(
      row('Pankow', dep('00:12:00')), row('Ruhleben', dep('24:02:30', '2026-11-02'), dep('00:22:00')),
    )
    const at = firstLeavesAt(response)!

    expect(new Date(at).toISOString()).toBe('2026-11-02T23:03:00.000Z')
    expect(currentRows(response, new Date(at - 1))).toHaveLength(2)
    expect(shown(currentRows(response, new Date(at)))).toEqual([['Pankow', '00:12:00'], ['Ruhleben', '00:22:00']])
  })

  it('is null without a departure', () => {
    expect(firstLeavesAt(board())).toBeNull()
  })
})

it('lists each mode of the rows once, in the order of the filter', () => {
  const rows = (['other', 'bus', 'ferry', 'tram', 'bus', 'regional', 's_bahn', 'u_bahn'] as TransitMode[])
    .map((route_mode) => ({ ...boardRowFixture, route_mode }))

  expect(rowModes(rows)).toEqual(['u_bahn', 's_bahn', 'tram', 'bus', 'regional', 'ferry', 'other'])
  expect(rowModes(rows.slice(1, 5))).toEqual(['tram', 'bus', 'ferry'])
  expect(rowModes([])).toEqual([])
})

it('tells apart departures of the same minute, the same trip on two days and its two calls', () => {
  const departures = [
    dep('08:02:00', '2026-11-03', 'a'), dep('08:02:00', '2026-11-03', 'b'),
    dep('08:02:00', '2026-11-04', 'a'), dep('08:32:00', '2026-11-03', 'a'),
  ]

  expect(new Set(departures.map(departureKey)).size).toBe(4)
})
