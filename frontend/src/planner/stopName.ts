// Station and stop names as they are shown; search and stored data keep the full ones.
import type { SavedStation } from '../favorites/favorites'
import { findStation } from './searchStations'
import type { Station } from './types'

/** Without the "U", "S+U", "Bhf" and "(Berlin)" that the signs do not need. */
export function shortStopName(name: string): string {
  const short = name
    .replace(/^(S\+U|U\+S|S|U) /, '')
    // A "[Tram]" may follow them.
    .replace(/ \(Berlin\)(?=$| \[[^\]]*\]$)/, '')
    .replace(/ Bhf(?=$| \[[^\]]*\]$)/, '')
    .trim()
  return short || name
}

// A downloaded list does not change, so its names are worked out once.
const namesByList = new WeakMap<Station[], Map<string, string>>()

/** By station id. Stations that would get the same short name keep their full ones. */
export function shortStationNames(stations: Station[]): Map<string, string> {
  const known = namesByList.get(stations)
  if (known) return known
  const count = new Map<string, number>()
  for (const { name } of stations) {
    const short = shortStopName(name)
    count.set(short, (count.get(short) ?? 0) + 1)
  }
  const names = new Map(stations.map(({ station_id, name }) => {
    const short = shortStopName(name)
    return [station_id, count.get(short) === 1 ? short : name]
  }))
  namesByList.set(stations, names)
  return names
}

/** The name of one station as it is shown; it may be gone from a newer list. */
export function shownStationName(station: Station, stations: Station[] | null): string {
  return (stations && shortStationNames(stations).get(station.station_id)) ?? shortStopName(station.name)
}

/** The names of the two ends of a saved journey as they are shown, with or without a station list. */
export function shownPair(origin: SavedStation, destination: SavedStation, stations: Station[] | null): [string, string] {
  const names = shortStationNames(stations ?? [])
  const shown = ({ stationId, name }: SavedStation) => {
    const station = findStation(stations, stationId)
    return (station && names.get(station.station_id)) ?? shortStopName(name)
  }
  const pair: [string, string] = [shown(origin), shown(destination)]
  return pair[0] === pair[1] ? [origin.name, destination.name] : pair
}
