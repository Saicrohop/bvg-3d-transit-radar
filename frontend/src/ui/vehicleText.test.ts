import { describe, expect, it } from 'vitest'

import { createTranslator } from '../i18n'
import type { Station } from '../planner/types'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { berlinClock, createStopNames, delayText, matchVehicles } from './vehicleText'

const t = createTranslator('en')

describe('delayText', () => {
  it.each([
    [null, 'no live delay data'],
    [0, 'on time'],
    [60, 'on time'],
    [-60, 'on time'],
    [61, 'about 1 min late'],
    [125, 'about 2 min late'],
    [-61, 'about 1 min early'],
  ])('describes %s seconds as "%s"', (seconds, expected) => {
    expect(delayText(seconds, t)).toBe(expected)
  })

  it('speaks the chosen language', () => {
    expect(delayText(125, createTranslator('de'))).toBe('etwa 2 Min. verspätet')
    expect(delayText(-125, createTranslator('pt'))).toBe('cerca de 2 min de antecipação')
    expect(delayText(null, createTranslator('pt'))).toBe('sem dados de atraso ao vivo')
  })
})

describe('berlinClock', () => {
  it('shows Berlin time in summer and winter, whatever the device timezone', () => {
    expect(berlinClock('2026-09-11T08:03:00Z')).toBe('10:03')
    expect(berlinClock('2026-12-28T08:03:00Z')).toBe('09:03')
  })

  it('writes the hour after midnight as 00', () => {
    expect(berlinClock('2026-12-27T23:05:00Z')).toBe('00:05')
  })

  it('returns null for text that is not a time', () => {
    expect(berlinClock('soon')).toBeNull()
    expect(berlinClock('')).toBeNull()
  })
})

describe('matchVehicles', () => {
  const vehicle = (line: string, trip: string, headsign: string | null = null) =>
    createEstimatedVehiclePosition({
      route_short_name: line, route_id: `route-${trip}`, trip_id: trip,
      entity_id: `entity-${trip}`, trip_headsign: headsign,
    })
  const s4 = vehicle('S4', 'trip-a', 'S Westkreuz')
  const s41 = vehicle('S41', 'trip-b', 'S+U Gesundbrunnen')
  const s42 = vehicle('S42', 'trip-c', 'S Köpenick')
  const m1 = vehicle('M1', 'trip-d', 'S+U Pankow')

  it('returns only the exact line when it exists', () => {
    expect(matchVehicles([s41, s4, s42], 'S4')).toEqual([s4])
    expect(matchVehicles([s41, s4, s42], ' s4 ')).toEqual([s4])
  })

  it('falls back to lines that start with the text', () => {
    expect(matchVehicles([s41, m1, s42], 'S4')).toEqual([s41, s42])
  })

  it('finds vehicles by destination, ignoring accents and case', () => {
    expect(matchVehicles([s41, m1, s42], 'pankow')).toEqual([m1])
    expect(matchVehicles([s41, m1, s42], 'kopenick')).toEqual([s42])
    expect(matchVehicles([s41, m1, s42], 'BRUNNEN')).toEqual([s41])
  })

  it.each(['trip-b', 'route-trip-b'])('keeps finding one vehicle by its identifier %s', query => {
    expect(matchVehicles([s4, s41, s42], query)).toEqual([s41])
  })

  it('ignores the identifier of the live data entry, which could look like a line', () => {
    expect(matchVehicles([s4, s41, s42], 'entity-trip-b')).toEqual([])
    const lookalike = createEstimatedVehiclePosition({ trip_id: 'trip-e', route_short_name: 'U8', entity_id: 'S4' })
    expect(matchVehicles([lookalike, s4], 'S4')).toEqual([s4])
  })

  it('does not find a line without a name by the start of its hidden identifier', () => {
    const unnamed = createEstimatedVehiclePosition({ route_short_name: null, route_id: '17514_400' })
    expect(matchVehicles([unnamed], '175')).toEqual([])
    expect(matchVehicles([unnamed], '17514_400')).toEqual([unnamed])
  })

  it('does not match part of an identifier', () => {
    expect(matchVehicles([s4, s41], 'trip-')).toEqual([])
  })

  it('returns everything for an empty search', () => {
    expect(matchVehicles([s4, s41], '')).toEqual([s4, s41])
    expect(matchVehicles([s4, s41], '   ')).toEqual([s4, s41])
  })
})

describe('createStopNames', () => {
  const station = (name: string, child_stop_ids: string[]): Station => ({
    station_id: `station-${name}`, name, child_stop_ids, lines: [],
  })

  it('names every platform of a station and nothing else', () => {
    const stopName = createStopNames([station('S+U Pankow', ['a', 'b']), station('U Alexanderplatz', ['c'])])
    expect(stopName('a')).toBe('S+U Pankow')
    expect(stopName('b')).toBe('S+U Pankow')
    expect(stopName('c')).toBe('U Alexanderplatz')
    expect(stopName('unknown')).toBeNull()
  })

  it('knows no names without a station list', () => {
    expect(createStopNames([])('a')).toBeNull()
  })
})
