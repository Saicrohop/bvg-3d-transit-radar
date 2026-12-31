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
 * that date, to the minute. The nights the clock changes it is not the time on the clock. An
 * instant before the service day of its date begins gives its start.
 */
export function epochMsToGtfsTime(epochMs: number): { serviceDate: string; time: string } {
  const { serviceDate } = berlinNow(new Date(epochMs))
  const sinceStart = epochMs - gtfsTimeToEpochMs(serviceDate, '00:00:00')
  const minutes = Math.max(0, Math.floor(sinceStart / 60_000))
  return { serviceDate, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00` }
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
