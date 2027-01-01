// A chosen journey as plain text and as a calendar event (no React).
import { dateLocale, type Locale, type Translator } from '../i18n'
import { berlinNow, gtfsTimeToEpochMs } from './berlinTime'
import { formatGtfsTime, timesOf, timelineOf, type JourneyItem } from './journeyFormat'
import { clockOf, estimatedMinutes, lineLabel, platformLabel } from './journeyText'
import { shortStopName, shownPair } from './stopName'

/** `stop` is where to board, when it is not at the main stop of the chosen station. */
function boardingName(item: JourneyItem, stop: string | null): string {
  return stop ?? shortStopName(timelineOf(item).legs[0].stops[0].name)
}

/** The date, the lines and their times, which changes are estimated, and that the times are those of the timetable. */
export function journeyAsText(item: JourneyItem, t: Translator, locale: Locale, stop: string | null = null): string {
  const { service_date, departure_time, arrival_time } = timesOf(item)
  const { legs, transfers } = timelineOf(item)
  // The day it leaves, which after midnight is not the service date. Later days are marked against it.
  const { date: day } = clockOf(departure_time, service_date)
  const time = (value: string) => formatGtfsTime(value, service_date, day)
  const date = new Intl.DateTimeFormat(dateLocale(locale), {
    timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(`${day}T12:00:00Z`))

  const end = ({ name }: { name: string }) => ({ stationId: '', name })
  return [
    // Full names when the short ones would be the same.
    shownPair(end(legs[0].stops[0]), end(legs.at(-1)!.stops.at(-1)!), null).join(' → '),
    `${date}, ${time(departure_time)} – ${time(arrival_time)}`,
    ...legs.flatMap(({ lineName, mode, headsign, stops }, index) => {
      const [from] = stops
      const to = stops.at(-1)!
      const name = index === 0 ? boardingName(item, stop) : shortStopName(from.name)
      const platform = platformLabel(from.platform, mode, t)
      const line = lineLabel(lineName, mode, t)
      const estimate = estimatedMinutes(transfers[index - 1])
      return [
        ...(estimate === null ? [] : [t('estimatedChange', { minutes: estimate })]),
        [`${time(from.time)} ${name}`, platform].filter(Boolean).join(', '),
        headsign ? `${line} → ${shortStopName(headsign)}` : line,
        `${time(to.time)} ${shortStopName(to.name)}`,
      ]
    }),
    t('scheduleNotice'),
  ].join('\n')
}

/** "20261229T185700Z". */
function utc(instant: Date): string {
  return instant.toISOString().replace(/[-:]|\.\d{3}/g, '')
}

function departureOf(item: JourneyItem): Date {
  const { service_date, departure_time } = timesOf(item)
  return new Date(gtfsTimeToEpochMs(service_date, departure_time))
}

/** A text value of a calendar file (RFC 5545, 3.3.11). */
function escaped(value: string): string {
  return value.replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n')
}

const encoder = new TextEncoder()

/** A line of at most 75 bytes, continued on lines that start with a space; no character is cut. */
function folded(line: string): string {
  let out = ''
  let bytes = 0
  for (const character of line) {
    const size = encoder.encode(character).length
    if (bytes + size > 75) {
      out += '\r\n '
      bytes = 1
    }
    out += character
    bytes += size
  }
  return out
}

/** One event from the departure to the arrival, with the text of the journey and no reminder. */
export function journeyAsIcs(
  item: JourneyItem, t: Translator, locale: Locale, stamp: Date, uid: string, stop: string | null = null,
): string {
  const text = journeyAsText(item, t, locale, stop)
  const start = departureOf(item)
  const { service_date, arrival_time } = timesOf(item)
  const end = new Date(gtfsTimeToEpochMs(service_date, arrival_time))
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Berlin Pulse//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${utc(stamp)}`,
    `DTSTART:${utc(start)}`,
    // An end has to be later than the start (RFC 5545, 3.8.2.2); without one the event is still valid.
    ...(end > start ? [`DTEND:${utc(end)}`] : []),
    `SUMMARY:${escaped(text.split('\n')[0])}`,
    `LOCATION:${escaped(boardingName(item, stop))}`,
    `DESCRIPTION:${escaped(text)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(folded).join('\r\n')
}

/** "berlin-pulse-2026-12-29-1957.ics", by the day and time in Berlin at which it leaves. */
export function icsFileName(item: JourneyItem): string {
  const { serviceDate, time } = berlinNow(departureOf(item))
  return `berlin-pulse-${serviceDate}-${time.replace(':', '')}.ics`
}
