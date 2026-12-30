import { describe, expect, it } from 'vitest'

import { shortStationNames, shortStopName } from './stopName'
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
  ])('shortens %s to %s', (name, short) => {
    expect(shortStopName(name)).toBe(short)
  })

  it('keeps a name that would become empty', () => {
    expect(shortStopName('S  Bhf')).toBe('S  Bhf')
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
