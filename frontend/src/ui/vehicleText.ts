import type { Translator } from '../i18n'
import { berlinNow } from '../planner/berlinTime'
import { normalizeStationName } from '../planner/searchStations'
import type { Station } from '../planner/types'
import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'

// The same limit as the punctuality panel: up to 60 s of difference is on time.
const ON_TIME_SECONDS = 60

export function delayText(seconds: number | null, t: Translator): string {
  if (seconds === null) return t('noLiveDelay')
  if (Math.abs(seconds) <= ON_TIME_SECONDS) return t('onTime')
  const minutes = Math.round(Math.abs(seconds) / 60)
  return t(seconds > 0 ? 'minutesLate' : 'minutesEarly', { minutes })
}

/** Berlin wall-clock time (24 h) of an ISO instant, whatever the device timezone. */
export function berlinClock(iso: string): string | null {
  const instant = new Date(iso)
  return Number.isNaN(instant.getTime()) ? null : berlinNow(instant).time
}

/**
 * An exact line name or identifier wins. Only when no vehicle at all has one,
 * the search widens to line prefixes and destinations. Pass every vehicle and
 * filter afterwards, so a hidden exact match is not replaced by partial ones.
 */
export function matchVehicles(
  vehicles: readonly EstimatedVehiclePosition[],
  query: string,
): readonly EstimatedVehiclePosition[] {
  const typed = query.trim().toLowerCase()
  if (typed === '') return vehicles
  const exact = vehicles.filter(vehicle =>
    [vehicle.route_short_name, vehicle.route_id, vehicle.trip_id, vehicle.entity_id].some(
      value => value?.trim().toLowerCase() === typed,
    ),
  )
  if (exact.length > 0) return exact
  const text = normalizeStationName(query)
  return vehicles.filter(vehicle =>
    normalizeStationName(vehicle.route_short_name || vehicle.route_id).startsWith(text) ||
    normalizeStationName(vehicle.trip_headsign ?? '').includes(text),
  )
}

/** Looks up the station name of a platform or stop identifier. */
export function createStopNames(stations: readonly Station[]): (stopId: string) => string | null {
  const names = new Map<string, string>()
  for (const station of stations) {
    for (const stopId of station.child_stop_ids) names.set(stopId, station.name)
  }
  return stopId => names.get(stopId) ?? null
}
