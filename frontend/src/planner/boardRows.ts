// Pure rules for the departure board (no React, no translated text).
import { departureCountdown, gtfsTimeToEpochMs } from './berlinTime'
import { MODE_ORDER } from './modes'
import type { BoardDeparture, BoardRow, DepartureBoardResponse, TransitMode } from './types'

const MINUTE_MS = 60_000

const instantOf = (departure: BoardDeparture) => gtfsTimeToEpochMs(departure.service_date, departure.departure_time)

/** What is left of the board at `now`, by the next departure. Only for "now": a chosen time hides nothing. */
export function currentRows(response: DepartureBoardResponse, now: Date): BoardRow[] {
  return response.rows
    .map((row) => ({
      ...row,
      departures: row.departures.filter(({ service_date, departure_time }) => (
        departureCountdown(now, service_date, departure_time).kind !== 'departed'
      )),
    }))
    .filter((row) => row.departures.length > 0)
    .map((row) => ({ row, next: instantOf(row.departures[0]) }))
    .sort((a, b) => a.next - b.next)
    .map(({ row }) => row)
}

/** The instant from which `currentRows` drops a departure: the end of the first one's minute. Null without any. */
export function firstLeavesAt(response: DepartureBoardResponse): number | null {
  const instants = response.rows.flatMap((row) => row.departures.map(instantOf))
  return instants.length > 0 ? Math.floor(Math.min(...instants) / MINUTE_MS) * MINUTE_MS + MINUTE_MS : null
}

/** The modes present, in the order of the filter. */
export function rowModes(rows: BoardRow[]): TransitMode[] {
  return MODE_ORDER.filter((mode) => rows.some((row) => row.route_mode === mode))
}

/** Two departures of a row may have the same minute, and a trip may call twice. */
export function departureKey({ trip_id, service_date, departure_time }: BoardDeparture): string {
  return [trip_id, service_date, departure_time].join()
}
