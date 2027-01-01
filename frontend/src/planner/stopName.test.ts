import { describe, expect, it } from 'vitest'

import { shortStationNames, shortStopName, shownPair } from './stopName'
import type { Station } from './types'

const station = (station_id: string, name: string): Station => ({ station_id, name, child_stop_ids: [], lines: [] })

describe('shortStopName', () => {
  it.each([
    ['U Nollendorfplatz (Berlin)', 'Nollendorfplatz'],
    ['S+U Alexanderplatz Bhf (Berlin)', 'Alexanderplatz'],
    ['U+S Wuhletal', 'Wuhletal'],
    ['S Potsdam Hauptbahnhof', 'Potsdam Hauptbahnhof'],
    ['Ulmenstr. (Berlin)', 'Ulmenstr.'],
    ['Bahnhofstr. (Potsdam)', 'Bahnhofstr. (Potsdam)'],
    ['S+U Alexanderplatz Bhf (Berlin) [Tram]', 'Alexanderplatz [Tram]'],
  ])('shortens %s to %s', (name, short) => {
    expect(shortStopName(name)).toBe(short)
  })

  it('keeps a name that would become empty', () => {
    expect(shortStopName('S  Bhf')).toBe('S  Bhf')
  })
})

describe('shownPair', () => {
  const saved = (stationId: string, name: string) => ({ stationId, name })
  const buch = saved('a', 'S Buch (Berlin)')
  const other = saved('b', 'Buch')

  it('keeps the names whole when the two would look the same, also without a list', () => {
    expect(shownPair(buch, other, null)).toEqual(['S Buch (Berlin)', 'Buch'])
  })

  it('keeps a name whole that another station of the list would share', () => {
    const list = [station('a', 'S Buch (Berlin)'), station('b', 'Buch'), station('c', 'U Seestr. (Berlin)')]
    expect(shownPair(buch, saved('c', 'U Seestr. (Berlin)'), list)).toEqual(['S Buch (Berlin)', 'Seestr.'])
  })
})

describe('shortStationNames', () => {
  it('keeps the full name of stations that would get the same short one', () => {
    const names = shortStationNames([
      station('a', 'S Buch (Berlin)'),
      station('b', 'Buch'),
      station('c', 'U Seestr. (Berlin)'),
    ])

    expect([...names]).toEqual([['a', 'S Buch (Berlin)'], ['b', 'Buch'], ['c', 'Seestr.']])
  })
})
