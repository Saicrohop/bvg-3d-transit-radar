const TIME_ZONE = 'Europe/Berlin'

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

type BerlinParts = { year: number; month: number; day: number; hour: number; minute: number; second: number }

function berlinParts(epochMs: number): BerlinParts {
  const out: Record<string, number> = {}
  for (const part of formatter.formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') out[part.type] = Number(part.value)
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour % 24,
    minute: out.minute,
    second: out.second,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function berlinNow(now: Date): { serviceDate: string; time: string } {
  const p = berlinParts(now.getTime())
  return { serviceDate: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` }
}

export function addDays(serviceDate: string, days: number): string {
  const [y, m, d] = serviceDate.split('-').map(Number)
  const shifted = new Date(Date.UTC(y, m - 1, d + days))
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

/** Berlin UTC offset (ms) at a given instant. */
function berlinOffsetMs(epochMs: number): number {
  const p = berlinParts(epochMs)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(epochMs / 1000) * 1000
}

/**
 * GTFS rule: service-day time is measured from "noon minus 12 h" of the service
 * date in local time, so it stays correct on DST change days.
 */
export function gtfsTimeToEpochMs(serviceDate: string, gtfsTime: string): number {
  const [y, m, d] = serviceDate.split('-').map(Number)
  const [h, min, s = 0] = gtfsTime.split(':').map(Number)
  const utcNoon = Date.UTC(y, m - 1, d, 12)
  // DST changes happen at night, so the offset at ~noon is the offset at noon.
  const noonBerlin = utcNoon - berlinOffsetMs(utcNoon)
  return noonBerlin - 12 * 3_600_000 + ((h * 60 + min) * 60 + s) * 1000
}

/**
 * The reverse, as the planner reads a time: the Berlin date of the instant and the GTFS time of
 * that date. The nights the clock changes it is not the time on the clock: in October the first
 * hour of the date is before its service day begins, so it is 24:xx of the day before.
 */
export function epochMsToGtfsTime(epochMs: number): { serviceDate: string; time: string } {
  const date = berlinNow(new Date(epochMs)).serviceDate
  const serviceDate = epochMs < gtfsTimeToEpochMs(date, '00:00:00') ? addDays(date, -1) : date
  const seconds = Math.floor((epochMs - gtfsTimeToEpochMs(serviceDate, '00:00:00')) / 1000)
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  return { serviceDate, time: `${pad(hours)}:${pad(minutes)}:${pad(seconds % 60)}` }
}

/**
 * The instant of a time (HH:MM) on the clock in Berlin. Of a time that comes twice it is the
 * first; a time that is left out in spring gives the next one there is.
 */
export function clockToEpochMs(date: string, time: string): number {
  const hour = 3_600_000
  const asUtc = Date.parse(`${date}T${time}:00Z`)
  const inSummer = asUtc - 2 * hour
  if (berlinOffsetMs(inSummer) === 2 * hour) return inSummer
  const inWinter = asUtc - hour
  if (berlinOffsetMs(inWinter) === hour) return inWinter
  // The hour that is left out begins and ends on the full hour.
  return Math.floor(inWinter / hour) * hour
}

export type Countdown =
  | { kind: 'minutes'; minutes: number }
  | { kind: 'now' }
  | { kind: 'departed' }
  | { kind: 'none' }

/**
 * Countdown from the absolute departure (service date + GTFS time), so a night
 * trip of the previous service date counts down after midnight too. Departures
 * more than 60 minutes ahead show none.
 */
export function departureCountdown(now: Date, serviceDate: string, departureTime: string): Countdown {
  const departure = gtfsTimeToEpochMs(serviceDate, departureTime)
  const diff = departure - now.getTime()
  if (diff < 0) {
    return Math.floor(departure / 60_000) === Math.floor(now.getTime() / 60_000)
      ? { kind: 'now' }
      : { kind: 'departed' }
  }
  const minutes = Math.floor(diff / 60_000)
  if (minutes > 60 || (minutes === 60 && diff > 60 * 60_000)) return { kind: 'none' }
  return minutes === 0 ? { kind: 'now' } : { kind: 'minutes', minutes }
}
