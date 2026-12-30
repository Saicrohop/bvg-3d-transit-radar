// Station and stop names as they are shown; search and stored data keep the full ones.
import type { Station } from './types'

/** Without the "U", "S+U", "Bhf" and "(Berlin)" that the signs do not need. */
export function shortStopName(name: string): string {
  const short = name
    .replace(/^(S\+U|U\+S|S|U) /, '')
    .replace(/ \(Berlin\)$/, '')
    .replace(/ Bhf$/, '')
    .trim()
  return short || name
}

/** By station id. Stations that would get the same short name keep their full ones. */
export function shortStationNames(stations: Station[]): Map<string, string> {
  const count = new Map<string, number>()
  for (const { name } of stations) {
    const short = shortStopName(name)
    count.set(short, (count.get(short) ?? 0) + 1)
  }
  return new Map(stations.map(({ station_id, name }) => {
    const short = shortStopName(name)
    return [station_id, count.get(short) === 1 ? short : name]
  }))
}
