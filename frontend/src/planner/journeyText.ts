// Translated wording for journey cards and the stop timeline (no React).
import { countText, type Locale, type MessageKey, type Translator } from '../i18n'
import { gtfsTimeToEpochMs, type Countdown } from './berlinTime'
import { displayedMinutes, formatGtfsTime, timesOf, timelineOf, type JourneyItem } from './journeyFormat'
import type { ScheduledTransfer, TransitMode } from './types'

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

export function countdownText(countdown: Countdown, t: Translator): string | null {
  switch (countdown.kind) {
    case 'minutes':
      return t('inMinutes', { minutes: countdown.minutes })
    case 'now':
      return t('departingNow')
    case 'departed':
      return t('departed')
    default:
      return null
  }
}

/** Spoken form: says that the time is the scheduled one. */
export function countdownLabel(countdown: Countdown, t: Translator, locale: Locale): string | null {
  if (countdown.kind === 'minutes') return countText(t, locale, 'departsInA11y', countdown.minutes)
  if (countdown.kind === 'now') return t('departsNowA11y')
  return countdownText(countdown, t)
}

/** "If you miss it: U2 + S2 at 20:02, arrives 20:15 (5 min later)", in scheduled times. */
export function missedText(item: JourneyItem, next: JourneyItem, t: Translator): string {
  const { service_date, departure_time, arrival_time } = timesOf(next)
  const minuteOfArrival = (one: JourneyItem) =>
    Math.floor(gtfsTimeToEpochMs(timesOf(one).service_date, timesOf(one).arrival_time) / 60_000)
  const minutes = minuteOfArrival(next) - minuteOfArrival(item)
  return t(minutes > 0 ? 'ifMissedLater' : 'ifMissed', {
    lines: timelineOf(next).legs.map((leg) => lineLabel(leg.lineName, leg.mode, t)).join(' + '),
    departure: formatGtfsTime(departure_time, service_date, next.searchedServiceDate),
    arrival: formatGtfsTime(arrival_time, service_date, next.searchedServiceDate),
    minutes,
  })
}

/** "Transfer at X", the gap between the displayed `arrival` and next `departure` and, when the timetable has it, the walk; never an accessibility claim. */
export function transferLines(transfer: ScheduledTransfer, arrival: string, departure: string, t: Translator): string[] {
  const gap = displayedMinutes(arrival, departure, Math.floor(transfer.scheduled_gap_seconds / 60))
  const lines = [
    t('transferAt', { station: transfer.from_stop_name }),
    t('scheduledGap', { minutes: gap }),
  ]
  if (transfer.pathway_traversal_seconds !== null) {
    lines.push(t('pathwayWalk', { minutes: Math.max(1, Math.ceil(transfer.pathway_traversal_seconds / 60)) }))
  }
  return lines
}
