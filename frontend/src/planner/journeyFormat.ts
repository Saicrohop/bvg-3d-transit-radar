// Pure rules for journey cards and the stop timeline (no React, no translated text).
import { addDays, departureCountdown, epochMsToGtfsTime, gtfsTimeToEpochMs } from './berlinTime'
import { otherStopName } from './searchStations'
import type {
  JourneySearchResponse, ScheduledJourney, ScheduledTransfer, Station, TransferSuggestion, TransitMode,
} from './types'

export type JourneyItem = (
  | { kind: 'direct'; journey: ScheduledJourney }
  | { kind: 'transfer'; suggestion: TransferSuggestion }
) & {
  /** Service date of the search; day markers ("+1") are relative to it, see `countedFrom`. Defaults to the journey's own date. */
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
 * `referenceDate`. A night trip of the previous service date at 24:40 is 00:40 of
 * the date itself, so it has no marker. An earlier day has none either, so the
 * times of a journey are counted from `countedFrom`.
 */
export function formatGtfsTime(time: string, serviceDate?: string, referenceDate?: string): string {
  const [h, m] = time.split(':').map(Number)
  const pad = (n: number) => String(n).padStart(2, '0')
  const offset = serviceDate && referenceDate ? daysBetween(referenceDate, serviceDate) : 0
  const days = Math.floor(h / 24) + offset
  const base = `${pad(h % 24)}:${pad(m)}`
  return days > 0 ? `${base} +${days}` : base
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

function absoluteDeparture(j: JourneyTimes): number {
  return gtfsTimeToEpochMs(j.service_date, j.departure_time)
}

function absoluteArrival(j: JourneyTimes): number {
  return gtfsTimeToEpochMs(j.service_date, j.arrival_time)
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

/** Service date, trips and departures: what makes two found journeys the same one. */
export function journeyKey(item: JourneyItem): string {
  const rides = item.kind === 'direct' ? [item.journey] : item.suggestion.legs
  return [timesOf(item).service_date, ...rides.map((ride) => `${ride.trip_id}-${ride.departure_time}`)].join()
}

export function sameJourney(a: JourneyItem, b: JourneyItem): boolean {
  return journeyKey(a) === journeyKey(b)
}

/** The same journey with what to take after each missed connection, once that is known. */
export function withMissedConnections(item: JourneyItem, alternatives: JourneySearchResponse[]): JourneyItem {
  if (item.kind === 'direct') return item
  const suggestion = alternatives
    .flatMap(transferSuggestions)
    .find((one) => sameJourney({ kind: 'transfer', suggestion: one }, item))
  return suggestion ? { ...item, suggestion } : item
}

/**
 * The main group of the results: the direct journeys, or without any, those with a transfer, which
 * the planner gives in order. `latestFirst` is for a search by arrival.
 */
export function mainJourneys(
  response: JourneySearchResponse, searchedServiceDate: string, latestFirst = false,
): JourneyItem[] {
  if (response.direct_journeys.length > 0) {
    const direct = latestFirst
      ? [...response.direct_journeys].sort((a, b) => absoluteDeparture(b) - absoluteDeparture(a))
      : sortDirect(response.direct_journeys)
    return direct.map((journey) => ({ kind: 'direct', journey, searchedServiceDate }))
  }
  return transferSuggestions(response).map((suggestion) => ({ kind: 'transfer', suggestion, searchedServiceDate }))
}

/** The one suggestion listed below direct journeys; without those the suggestions are the main group. */
export function suggestionBesideDirect(response: JourneySearchResponse): TransferSuggestion | undefined {
  return response.direct_journeys.length > 0 ? transferSuggestions(response).at(0) : undefined
}

/** All that is listed of a search, in no order: with its other ways, and with `more` added later. */
export function listedJourneys(
  response: JourneySearchResponse, alternatives: JourneySearchResponse | null, searchedServiceDate: string,
  more: JourneyItem[] = [],
): JourneyItem[] {
  const beside = suggestionBesideDirect(response)
  return [
    ...mainJourneys(response, searchedServiceDate),
    ...more,
    ...[...(beside ? [beside] : []), ...otherWays(alternatives)].map((suggestion) => (
      { kind: 'transfer' as const, suggestion, searchedServiceDate }
    )),
  ]
}

/** The first card of the results; null without a journey. */
export function firstJourney(
  response: JourneySearchResponse, searchedServiceDate: string, latestFirst = false,
): JourneyItem | null {
  return mainJourneys(response, searchedServiceDate, latestFirst)[0] ?? null
}

/** The stop to board at, when it is not the main one of the station searched from. */
export function boardingStopName(origin: Station, item: JourneyItem): string | null {
  const first = item.kind === 'direct' ? item.journey : item.suggestion.legs[0]
  return 'from_stop_id' in first
    ? otherStopName(origin, first.from_stop_id, first.from_stop_name)
    : otherStopName(origin, first.origin_stop_id, first.origin_stop_name)
}

/** The first journey of the results that has not departed by `now`; null without one. */
export function upcomingJourney(
  response: JourneySearchResponse, searchedServiceDate: string, now: Date,
): JourneyItem | null {
  return mainJourneys(response, searchedServiceDate).find((item) => !hasDeparted(item, now)) ?? null
}

type JourneyTimes = { service_date: string; departure_time: string; arrival_time: string }

/** The scheduled times of a journey, direct or not. */
export function timesOf(item: JourneyItem): JourneyTimes {
  return item.kind === 'direct' ? item.journey : item.suggestion
}

/**
 * The day that "+1" is counted from in the times of a journey: the one searched for, or the day it
 * leaves when that is before.
 */
export function countedFrom(item: JourneyItem): string {
  const { service_date, departure_time } = timesOf(item)
  const leavesOn = addDays(service_date, Math.floor(Number(departure_time.split(':')[0]) / 24))
  const searched = item.searchedServiceDate ?? service_date
  return leavesOn < searched ? leavesOn : searched
}

/** Whether it has left by `now`, by the timetable. */
export function hasDeparted(item: JourneyItem, now: Date): boolean {
  const { service_date, departure_time } = timesOf(item)
  return departureCountdown(now, service_date, departure_time).kind === 'departed'
}

/** Whether none of `all` leaves after it. */
export function isLatest(item: JourneyItem, all: JourneyItem[]): boolean {
  return all.every((one) => absoluteDeparture(timesOf(one)) <= absoluteDeparture(timesOf(item)))
}

const MINUTE_MS = 60_000
const startOfMinute = (epochMs: number) => Math.floor(epochMs / MINUTE_MS) * MINUTE_MS

function departureAt(epochMs: number): { serviceDate: string; departureAfter: string } {
  const { serviceDate, time } = epochMsToGtfsTime(epochMs)
  return { serviceDate, departureAfter: time }
}

function arrivalAt(epochMs: number): { serviceDate: string; arrivalBy: string } {
  const { serviceDate, time } = epochMsToGtfsTime(epochMs)
  return { serviceDate, arrivalBy: time }
}

const latestDeparture = (items: JourneyItem[]) => Math.max(...items.map((item) => absoluteDeparture(timesOf(item))))
const earliestArrival = (items: JourneyItem[]) => Math.min(...items.map((item) => absoluteArrival(timesOf(item))))

/** What to ask for to find these again and what follows them: the latest departure itself. */
export function departureOfLast(items: JourneyItem[]): { serviceDate: string; departureAfter: string } {
  return departureAt(latestDeparture(items))
}

/** What to ask for to find journeys after these: the minute after the latest departure. */
export function departureAfterLast(items: JourneyItem[]): { serviceDate: string; departureAfter: string } {
  return departureAt(startOfMinute(latestDeparture(items)) + MINUTE_MS)
}

/** When arriving, to find these again and what comes before them: the earliest arrival itself. */
export function arrivalOfLast(items: JourneyItem[]): { serviceDate: string; arrivalBy: string } {
  return arrivalAt(earliestArrival(items))
}

/** When arriving, to find journeys before these: up to the last second before the earliest arrival's minute. */
export function arrivalBeforeLast(items: JourneyItem[]): { serviceDate: string; arrivalBy: string } {
  return arrivalAt(startOfMinute(earliestArrival(items)) - 1000)
}

/**
 * What to take if `item` is missed: of the journeys found, `more` of them added later, that
 * leave after it and have not departed by `now`, the one that arrives first. Null without one.
 */
export function nextJourney(
  response: JourneySearchResponse, item: JourneyItem, now: Date, more: JourneyItem[] = [],
): JourneyItem | null {
  const { searchedServiceDate } = item
  const found: JourneyItem[] = [
    ...response.direct_journeys.map((journey) => ({ kind: 'direct' as const, journey, searchedServiceDate })),
    ...[...transferSuggestions(response), ...otherWays(response)].map((suggestion) => (
      { kind: 'transfer' as const, suggestion, searchedServiceDate }
    )),
    ...more,
  ]
  const departure = (one: JourneyItem) => absoluteDeparture(timesOf(one))
  const arrival = (one: JourneyItem) => absoluteArrival(timesOf(one))
  const [next] = found
    .filter((one) => departure(one) > departure(item))
    .filter((one) => !hasDeparted(one, now))
    .sort((a, b) => arrival(a) - arrival(b) || departure(a) - departure(b))
  return next ?? null
}

export type TimelineStop = { key: string; name: string; time: string; platform: string | null }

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
