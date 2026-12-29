// Pure rules for journey cards and the stop timeline (no React, no translated text).
import { departureCountdown, gtfsTimeToEpochMs } from './berlinTime'
import type { JourneySearchResponse, ScheduledJourney, ScheduledTransfer, TransferSuggestion, TransitMode } from './types'

export type JourneyItem = (
  | { kind: 'direct'; journey: ScheduledJourney }
  | { kind: 'transfer'; suggestion: TransferSuggestion }
) & {
  /** Service date of the search; day markers ("+1") are relative to it. Defaults to the journey's own date. */
  searchedServiceDate?: string
}

function daysBetween(fromDate: string, toDate: string): number {
  const utc = (date: string) => {
    const [y, m, d] = date.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(toDate) - utc(fromDate)) / 86_400_000)
}

/**
 * GTFS times may pass 24:00:00; show HH:MM with a day marker ("+1") relative to
 * `referenceDate` (the searched date). A night trip of the previous service date
 * at 24:40 is 00:40 of the searched date, so it has no marker.
 */
export function formatGtfsTime(time: string, serviceDate?: string, referenceDate?: string): string {
  const [h, m] = time.split(':').map(Number)
  const pad = (n: number) => String(n).padStart(2, '0')
  const offset = serviceDate && referenceDate ? daysBetween(referenceDate, serviceDate) : 0
  const days = Math.floor(h / 24) + offset
  const base = `${pad(h % 24)}:${pad(m)}`
  if (days === 0) return base
  return days > 0 ? `${base} +${days}` : `${base} ${days}`
}

/**
 * Whole minutes between two times of one service date, as they are shown: seconds
 * are never displayed, so counting them would contradict the times beside it
 * (08:04:00 → 08:20:30 is 16 min). `fallback` is for times that run backwards.
 */
export function displayedMinutes(from: string, to: string, fallback: number): number {
  const minuteOf = (time: string) => {
    const [h, m] = time.split(':').map(Number)
    return h * 60 + m
  }
  const minutes = minuteOf(to) - minuteOf(from)
  return minutes >= 0 ? minutes : fallback
}

function absoluteDeparture(j: ScheduledJourney): number {
  return gtfsTimeToEpochMs(j.service_date, j.departure_time)
}

/** Before 06:00 a list may mix the previous service date's night trips with today's. */
export function sortDirect(journeys: ScheduledJourney[]): ScheduledJourney[] {
  return [...journeys].sort((a, b) => absoluteDeparture(a) - absoluteDeparture(b))
}

/** The journeys with a transfer, by arrival. A "suggestion" of one leg is not one. */
export function transferSuggestions(response: JourneySearchResponse): TransferSuggestion[] {
  return [response.transfer_suggestion, ...(response.later_transfer_suggestions ?? [])]
    .filter((suggestion) => suggestion !== null)
    .filter((suggestion) => suggestion.legs.length > 1)
}

/** The journeys by other lines, once the alternatives are there. */
export function otherWays(alternatives: JourneySearchResponse | null): TransferSuggestion[] {
  return (alternatives?.other_ways ?? []).filter((way) => way.legs.length > 1)
}

/** The same journey with what to take after each missed connection, once that is known. */
export function withMissedConnections(item: JourneyItem, alternatives: JourneySearchResponse | null): JourneyItem {
  if (item.kind === 'direct' || !alternatives) return item
  const rides = ({ service_date, legs }: TransferSuggestion) =>
    [service_date, ...legs.map((leg) => `${leg.trip_id}-${leg.departure_time}`)].join()
  const suggestion = transferSuggestions(alternatives).find((one) => rides(one) === rides(item.suggestion))
  return suggestion ? { ...item, suggestion } : item
}

/** The first card of the results; null without a journey. */
export function firstJourney(response: JourneySearchResponse, searchedServiceDate: string): JourneyItem | null {
  const [journey] = sortDirect(response.direct_journeys)
  if (journey) return { kind: 'direct', journey, searchedServiceDate }
  const [suggestion] = transferSuggestions(response)
  return suggestion ? { kind: 'transfer', suggestion, searchedServiceDate } : null
}

type JourneyTimes = { service_date: string; departure_time: string; arrival_time: string }

/** The scheduled times of a journey, direct or not. */
export function timesOf(item: JourneyItem): JourneyTimes {
  return item.kind === 'direct' ? item.journey : item.suggestion
}

/**
 * What to take if `item` is missed: of the journeys found that leave after it and have not
 * departed by `now`, the one that arrives first. Null when the search found none.
 */
export function nextJourney(response: JourneySearchResponse, item: JourneyItem, now: Date): JourneyItem | null {
  const { searchedServiceDate } = item
  const found: JourneyItem[] = [
    ...response.direct_journeys.map((journey) => ({ kind: 'direct' as const, journey, searchedServiceDate })),
    ...[...transferSuggestions(response), ...otherWays(response)].map((suggestion) => (
      { kind: 'transfer' as const, suggestion, searchedServiceDate }
    )),
  ]
  const departure = (one: JourneyItem) => gtfsTimeToEpochMs(timesOf(one).service_date, timesOf(one).departure_time)
  const arrival = (one: JourneyItem) => gtfsTimeToEpochMs(timesOf(one).service_date, timesOf(one).arrival_time)
  const [next] = found
    .filter((one) => departure(one) > departure(item))
    .filter((one) => departureCountdown(now, timesOf(one).service_date, timesOf(one).departure_time).kind !== 'departed')
    .sort((a, b) => arrival(a) - arrival(b) || departure(a) - departure(b))
  return next ?? null
}

export type TimelineStop = { key: string; name: string; time: string; platform: string | null }

export type DayContext = { serviceDate: string; searchedServiceDate: string | undefined }

export type TimelineLeg = {
  key: string
  lineName: string | null
  mode: TransitMode
  color: string | null
  headsign: string | null
  stops: TimelineStop[]
}

type LegSource = {
  trip_id: string
  route_short_name: string | null
  trip_headsign: string | null
  route_mode: TransitMode
  route_color: string | null
  from: { name: string; time: string; platform: string | null | undefined }
  to: { name: string; time: string; platform: string | null | undefined }
  path_stops: { stop_id: string; stop_name: string; arrival_time: string; departure_time: string }[]
}

/**
 * Stops of one leg with their scheduled times: departure for boarding and
 * intermediate stops, arrival for the alighting stop. Without path_stops the
 * leg falls back to its boarding and alighting stops.
 */
function toTimelineLeg(leg: LegSource, index: number): TimelineLeg {
  const last = leg.path_stops.length - 1
  const stops: TimelineStop[] =
    leg.path_stops.length > 0
      ? leg.path_stops.map((s, i) => ({
        key: `${s.stop_id}-${i}`,
        name: s.stop_name,
        time: i === last ? s.arrival_time : s.departure_time,
        platform: (i === 0 ? leg.from.platform : i === last ? leg.to.platform : null) ?? null,
      }))
      : [
        { key: 'from', name: leg.from.name, time: leg.from.time, platform: leg.from.platform ?? null },
        { key: 'to', name: leg.to.name, time: leg.to.time, platform: leg.to.platform ?? null },
      ]
  return {
    key: `${leg.trip_id}-${index}`,
    lineName: leg.route_short_name,
    mode: leg.route_mode,
    color: leg.route_color,
    headsign: leg.trip_headsign,
    stops,
  }
}

export function dayContextOf(item: JourneyItem): DayContext {
  const serviceDate = item.kind === 'direct' ? item.journey.service_date : item.suggestion.service_date
  return { serviceDate, searchedServiceDate: item.searchedServiceDate }
}

export function timelineOf(item: JourneyItem): { legs: TimelineLeg[]; transfers: ScheduledTransfer[] } {
  if (item.kind === 'direct') {
    const j = item.journey
    const leg = toTimelineLeg(
      {
        ...j,
        from: { name: j.origin_stop_name, time: j.departure_time, platform: j.origin_platform_code },
        to: { name: j.destination_stop_name, time: j.arrival_time, platform: j.destination_platform_code },
      },
      0,
    )
    return { legs: [leg], transfers: [] }
  }
  const legs = item.suggestion.legs.map((l, i) =>
    toTimelineLeg(
      {
        ...l,
        from: { name: l.from_stop_name, time: l.departure_time, platform: l.from_platform_code },
        to: { name: l.to_stop_name, time: l.arrival_time, platform: l.to_platform_code },
      },
      i,
    ),
  )
  return { legs, transfers: item.suggestion.transfers }
}
