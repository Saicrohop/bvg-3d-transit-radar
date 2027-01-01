import { dateLocale, type Locale } from '../i18n'

/** 1 is Monday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

export function weekdayName(day: number, width: 'short' | 'long', locale: Locale): string {
  // 1 January 2024 was a Monday.
  return new Intl.DateTimeFormat(dateLocale(locale), { timeZone: 'UTC', weekday: width })
    .format(new Date(Date.UTC(2024, 0, day)))
}
