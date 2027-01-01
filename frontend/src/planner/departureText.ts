import { dateLocale, type Locale, type Translator } from '../i18n'
import { addDays, berlinNow } from './berlinTime'
import type { SearchQuery } from './useJourneySearch'

/** The day and time are those on the clock in Berlin. */
export type DepartureChoice =
  | { kind: 'now' }
  /** Leave at. */
  | { kind: 'at'; serviceDate: string; time: string }
  /** Arrive by. */
  | { kind: 'arrive'; serviceDate: string; time: string }

/** The chosen day is not one of the schedule, or no longer after it was loaded again. */
export function dayOutOfCoverage(departure: DepartureChoice, coverage: { min: string; max: string } | null): boolean {
  return departure.kind !== 'now' && coverage !== null
    && (departure.serviceDate < coverage.min || departure.serviceDate > coverage.max)
}

/** Names days (YYYY-MM-DD) as they are shown. For many days at once: the format is made only once. */
export function dayNamer(today: string, locale: Locale, t: Translator): (date: string) => string {
  const format = new Intl.DateTimeFormat(dateLocale(locale), {
    // A written month: "1/2" and "1.2." depend on the reader's country.
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
  })
  const tomorrow = addDays(today, 1)
  return (date) => {
    if (date === today) return t('today')
    if (date === tomorrow) return t('tomorrow')
    return format.format(new Date(`${date}T12:00:00Z`))
  }
}

/** Within a sentence. */
const lowered = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** When to leave or to arrive, as the button of the form says it. */
export function departureText(departure: DepartureChoice, now: Date, locale: Locale, t: Translator): string {
  if (departure.kind === 'now') return t('leaveNow')
  const { serviceDate, time } = departure
  const today = berlinNow(now).serviceDate
  const day = dayNamer(today, locale, t)(serviceDate)
  if (departure.kind === 'at') return `${day}, ${time}`
  // "Today" and "Tomorrow", but not the name of a day.
  const isNear = serviceDate === today || serviceDate === addDays(today, 1)
  return t('arriveByTime', { time: `${isNear ? lowered(day) : day}, ${time}` })
}

/** All that is asked for besides the stations: when, and the options in use. */
export function searchText({ departure, options }: SearchQuery, now: Date, locale: Locale, t: Translator): string {
  return [
    departureText(departure, now, locale, t),
    ...(options.fewerChanges ? [lowered(t('fewerChanges'))] : []),
    ...(options.withoutBus ? [lowered(t('withoutBuses'))] : []),
  ].join(', ')
}
