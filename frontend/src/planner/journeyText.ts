// Translated wording for journey cards, the stop timeline and the departure board (no React).
import { countText, dateLocale, type Locale, type MessageKey, type Translator } from '../i18n'
import { addDays, berlinNow, departureCountdown, gtfsTimeToEpochMs, type Countdown } from './berlinTime'
import { countedFrom, displayedMinutes, formatGtfsTime, timesOf, timelineOf, type JourneyItem } from './journeyFormat'
import { shortStopName } from './stopName'
import type { TripStep } from './tripStep'
import type { AfterMissedConnection, BoardRow, ScheduledTransfer, TransitMode } from './types'

const MODE_LABEL_KEYS: Record<TransitMode, MessageKey> = {
  u_bahn: 'mode_u_bahn',
  s_bahn: 'mode_s_bahn',
  tram: 'mode_tram',
  bus: 'mode_bus',
  regional: 'mode_regional',
  ferry: 'mode_ferry',
  other: 'mode_other',
}

const RAIL_MODES: readonly TransitMode[] = ['u_bahn', 's_bahn', 'regional']

/** Line chip text: the short name, or the localized mode when the feed has none. */
export function lineLabel(shortName: string | null, mode: TransitMode, t: Translator): string {
  return shortName ?? t(MODE_LABEL_KEYS[mode])
}

/** "Platform 2"; German distinguishes a rail "Gleis" from a bus/tram/ferry "Steig". */
export function platformLabel(platform: string | null | undefined, mode: TransitMode, t: Translator): string | null {
  if (!platform) return null
  return t(RAIL_MODES.includes(mode) ? 'platform' : 'platformStop', { platform })
}

function countdownText(countdown: Countdown, t: Translator, locale: Locale): string | null {
  switch (countdown.kind) {
    case 'minutes':
      return countText(t, locale, 'leavesIn', countdown.minutes)
    case 'now':
      return t('leavesNow')
    case 'departed':
      return t('departed')
    default:
      return null
  }
}

/** Spoken form: says that the time is the scheduled one. */
function countdownLabel(countdown: Countdown, t: Translator, locale: Locale): string | null {
  if (countdown.kind === 'minutes') return countText(t, locale, 'departsInA11y', countdown.minutes)
  if (countdown.kind === 'now') return t('departsNowA11y')
  return countdownText(countdown, t, locale)
}

/** Minutes on foot as they are told: rounded up, at least one. */
function walkMinutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60))
}

/** The time of an estimated change in whole minutes, rounded up; null for any other change. */
export function estimatedMinutes(transfer: ScheduledTransfer | undefined): number | null {
  const seconds = transfer?.estimated_transfer_seconds
  return seconds == null ? null : Math.ceil(seconds / 60)
}

function hasEstimatedChange(transfers: ScheduledTransfer[]): boolean {
  return transfers.some((transfer) => estimatedMinutes(transfer) !== null)
}

/**
 * "13 min, 1 change, about 4 min walk, Platform 2"; the walk only when the timetable has all of it.
 * A change that the planner estimated is said to be one.
 */
function journeyFacts(item: JourneyItem, t: Translator, locale: Locale): string {
  const { departure_time, arrival_time } = timesOf(item)
  const { duration_seconds } = item.kind === 'direct' ? item.journey : item.suggestion
  const { legs, transfers } = timelineOf(item)
  // With one walk unknown, a sum of the others would claim less than the walk is.
  const walks = transfers.every((transfer) => transfer.pathway_traversal_seconds !== null)
    ? transfers.map((transfer) => walkMinutes(transfer.pathway_traversal_seconds!))
    : []
  return [
    t('durationMinutes', { minutes: displayedMinutes(departure_time, arrival_time, Math.round(duration_seconds / 60)) }),
    legs.length === 1 ? t('direct') : countText(t, locale, 'changes', legs.length - 1),
    hasEstimatedChange(transfers) ? t('hasEstimatedChange') : null,
    walks.length > 0 ? t('walkMinutes', { minutes: walks.reduce((sum, minutes) => sum + minutes) }) : null,
    platformLabel(legs[0].stops[0].platform, legs[0].mode, t),
  ].filter(Boolean).join(', ')
}

/** What the card of a journey says, in the results and on a saved journey. */
export function cardText(item: JourneyItem, stop: string | null, now: Date, t: Translator, locale: Locale) {
  const { service_date, departure_time, arrival_time } = timesOf(item)
  const countdown = departureCountdown(now, service_date, departure_time)
  const from = countedFrom(item)
  const time = (value: string) => formatGtfsTime(value, service_date, from)
  // A day before the searched one is named, once for both times.
  const day = item.searchedServiceDate && from < item.searchedServiceDate
    ? `${tripDay(departure_time, service_date, now, t, locale).day}, ` : ''
  const times = `${day}${time(departure_time)} – ${time(arrival_time)}`
  const facts = journeyFacts(item, t, locale)
  const stopText = stop && t('leavesFrom', { stop })
  const lines = timelineOf(item).legs.map((leg) => lineLabel(leg.lineName, leg.mode, t))
  return {
    departed: countdown.kind === 'departed',
    /** The countdown; without one the times are the headline. */
    soon: countdownText(countdown, t, locale),
    times,
    facts,
    stopText,
    /** All of it in one spoken sentence. */
    label: [lines.join(', '), times, facts, stopText, countdownLabel(countdown, t, locale)].filter(Boolean).join(', '),
  }
}

/**
 * "If you miss it: U2 + S2 at 20:02, arrives 20:15 (5 min later) · estimated change", in scheduled times;
 * days count as in those of `item`. The mark is for an estimated change of `next`, not of `item`.
 */
export function missedText(item: JourneyItem, next: JourneyItem, t: Translator): string {
  const { service_date, departure_time, arrival_time } = timesOf(next)
  const minuteOfArrival = (one: JourneyItem) =>
    Math.floor(gtfsTimeToEpochMs(timesOf(one).service_date, timesOf(one).arrival_time) / 60_000)
  const minutes = minuteOfArrival(next) - minuteOfArrival(item)
  const { legs, transfers } = timelineOf(next)
  const text = t(minutes > 0 ? 'ifMissedLater' : 'ifMissed', {
    lines: legs.map((leg) => lineLabel(leg.lineName, leg.mode, t)).join(' + '),
    departure: formatGtfsTime(departure_time, service_date, countedFrom(item)),
    arrival: formatGtfsTime(arrival_time, service_date, countedFrom(item)),
    minutes,
  })
  return [text, hasEstimatedChange(transfers) ? t('hasEstimatedChange') : null].filter(Boolean).join(' · ')
}

/**
 * "If you miss the S25: S2 at 20:14, arrives 20:15 · from another stop · estimated change"; null while
 * it is not known. Days count from `day`.
 */
export function missedConnectionText(
  transfer: ScheduledTransfer, line: string, day: string, t: Translator,
): string | null {
  const after: AfterMissedConnection | null | undefined = transfer.if_missed
  if (after === undefined) return null
  if (after === null) return t('ifMissedNothing', { line })
  const text = t('ifMissedConnection', {
    line,
    lines: after.lines.map((one) => lineLabel(one.route_short_name, one.route_mode, t)).join(' + '),
    departure: formatGtfsTime(after.departure_time, after.service_date, day),
    arrival: formatGtfsTime(after.arrival_time, after.service_date, day),
  })
  const elsewhere = after.from_stop_id !== transfer.to_stop_id
  const stop = elsewhere && after.from_stop_name !== transfer.to_stop_name
    ? t('leavesFrom', { stop: after.from_stop_name }) : null
  const platform = elsewhere ? platformLabel(after.from_platform_code, after.lines[0].route_mode, t) : null
  const estimate = after.has_estimated_transfer ? t('hasEstimatedChange') : null
  return [text, stop, platform, estimate].filter(Boolean).join(' · ')
}

/**
 * "Transfer at X", the gap between the displayed `arrival` and next `departure` and then the walk when
 * the timetable has it, or else the time of an estimated change; never an accessibility claim.
 */
export function transferLines(transfer: ScheduledTransfer, arrival: string, departure: string, t: Translator): string[] {
  const gap = displayedMinutes(arrival, departure, Math.floor(transfer.scheduled_gap_seconds / 60))
  const lines = [
    t('transferAt', { station: shortStopName(transfer.from_stop_name) }),
    t('scheduledGap', { minutes: gap }),
  ]
  const estimate = estimatedMinutes(transfer)
  if (transfer.pathway_traversal_seconds !== null) {
    lines.push(t('pathwayWalk', { minutes: walkMinutes(transfer.pathway_traversal_seconds) }))
  } else if (estimate !== null) {
    lines.push(t('estimatedChange', { minutes: estimate }))
  }
  return lines
}

/**
 * A GTFS time, which may pass 24:00, as a date and a time of day. The times are counted as they
 * are written: around a change of the clocks the clock on the wall may differ by an hour.
 */
export function clockOf(time: string, serviceDate: string): { date: string; clock: string } {
  const date = addDays(serviceDate, Math.floor(Number(time.split(':')[0]) / 24))
  return { date, clock: formatGtfsTime(time, serviceDate, date) }
}

function shortDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(dateLocale(locale), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${date}T12:00:00Z`))
}

/** A time with its date, unless that is the day the reader knows: "19:57", "19:57 (Fri 11 Dec)". */
export function timeBeside(knownDay: string, time: string, serviceDate: string, locale: Locale): string {
  const { date, clock } = clockOf(time, serviceDate)
  return date === knownDay ? clock : `${clock} (${shortDate(date, locale)})`
}

/** A time of a running trip, with its date unless that is today. */
export function tripTime(time: string, serviceDate: string, now: Date, locale: Locale): string {
  return timeBeside(berlinNow(now).serviceDate, time, serviceDate, locale)
}

/** The day and the time apart, for the headline of a step that is far ahead. */
export function tripDay(time: string, serviceDate: string, now: Date, t: Translator, locale: Locale) {
  const { date, clock } = clockOf(time, serviceDate)
  const today = berlinNow(now).serviceDate
  const day = date === today ? t('today') : date === addDays(today, 1) ? t('tomorrow') : shortDate(date, locale)
  return { day, clock }
}

/**
 * What a row of the departure board says. `stop` is where it leaves, when that is not the main
 * stop of the station, and `boardDay` the day that the board is for, which the rows do not repeat.
 */
export function boardRowText(
  row: BoardRow, stop: string | null, boardDay: string, now: Date, t: Translator, locale: Locale,
) {
  /** The day that was named last: it holds for the times after it. */
  let named = boardDay
  const departures = row.departures.map(({ service_date, departure_time }) => {
    const countdown = departureCountdown(now, service_date, departure_time)
    if (countdown.kind === 'minutes') return { countdown, day: null, time: t('leavesInShort', { minutes: countdown.minutes }) }
    if (countdown.kind === 'now') return { countdown, day: null, time: t('leavesNowShort') }
    const { date } = clockOf(departure_time, service_date)
    const { day, clock } = tripDay(departure_time, service_date, now, t, locale)
    const isNamed = date === named
    named = date
    return { countdown, day: isNamed ? null : day, time: clock }
  })
  const [next, ...others] = departures
  const later = others.map(({ day, time }) => (day ? `${day}, ${time}` : time))
  const line = lineLabel(row.route_short_name, row.route_mode, t)
  const headsign = row.headsign && shortStopName(row.headsign)
  const departed = next.countdown.kind === 'departed' ? t('departed') : null
  const place = [platformLabel(row.platform_code, row.route_mode, t), stop && t('leavesFrom', { stop })]
  const counts = next.countdown.kind === 'minutes' || next.countdown.kind === 'now'
  return {
    line,
    headsign,
    /** The next departure; its day only when it is not that of the board. */
    next: next.time,
    day: next.day,
    /** The ones after it, each with its day when that is another one. */
    later,
    facts: [...place, departed].filter(Boolean).join(', '),
    /** All of it in one spoken sentence. */
    label: [
      line, headsign, ...place,
      ...(counts ? [countdownLabel(next.countdown, t, locale)] : [next.day, next.time, departed]),
      ...later,
    ].filter(Boolean).join(', '),
  }
}

/** How a line is spoken of: as a line, a bus or a train, or without a short name by its mode. */
function lineWords(shortName: string | null, mode: TransitMode): 'Line' | 'Bus' | 'Train' | 'Mode' {
  if (shortName === null) return 'Mode'
  if (mode === 'bus') return 'Bus'
  return mode === 'regional' ? 'Train' : 'Line'
}

/**
 * What to do in a step of a trip, and the timetable's facts for it. `stop` is where to board,
 * when it is not at the main stop of the chosen station.
 */
export function tripStepText(
  item: JourneyItem, step: TripStep, stop: string | null, now: Date, t: Translator, locale: Locale,
): { title: string; sentence: string } {
  const { legs, transfers } = timelineOf(item)
  const { lineName, mode, headsign, stops } = legs[step.leg]
  const time = tripTime(step.time, timesOf(item).service_date, now, locale)
  const last = stops.at(-1)!
  const joined = (...facts: (string | null)[]) => facts.filter(Boolean).join(' · ')

  if (step.kind === 'end') return { title: shortStopName(last.name), sentence: t('arrivalWas', { time }) }
  if (step.kind === 'ride') {
    const name = shortStopName(last.name)
    return { title: t('getOffAt', { stop: name }), sentence: joined(`${time} ${name}`, platformLabel(last.platform, mode, t)) }
  }
  const change = step.kind === 'change' ? transfers[step.leg - 1] : undefined
  const walk = change?.pathway_traversal_seconds ?? null
  const estimate = estimatedMinutes(change)
  const [first] = stops
  const place = step.kind === 'board' && stop !== null
    ? `${time}, ${t('leavesFrom', { stop })}`
    : `${time} ${shortStopName(first.name)}`
  return {
    title: t(`${step.kind === 'board' ? 'take' : 'change'}${lineWords(lineName, mode)}`, { line: lineLabel(lineName, mode, t) }),
    sentence: joined(
      walk === null ? null : t('walkMinutes', { minutes: walkMinutes(walk) }),
      estimate === null ? null : t('estimatedChangeShort', { minutes: estimate }),
      place,
      platformLabel(first.platform, mode, t),
      headsign && `→ ${shortStopName(headsign)}`,
    ),
  }
}
