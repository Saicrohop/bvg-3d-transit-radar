import { dateLocale, type Locale, type Translator } from '../i18n'
import { addDays, berlinNow } from './berlinTime'

/** The day and time are those on the clock in Berlin. */
export type DepartureChoice =
  | { kind: 'now' }
  /** Leave at. */
  | { kind: 'at'; serviceDate: string; time: string }
  /** Arrive by. */
  | { kind: 'arrive'; serviceDate: string; time: string }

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

/** When to leave, as the form and its one line say it. */
export function departureText(departure: DepartureChoice, now: Date, locale: Locale, t: Translator): string {
  if (departure.kind === 'now') return t('leaveNow')
  return `${dayNamer(berlinNow(now).serviceDate, locale, t)(departure.serviceDate)}, ${departure.time}`
}
