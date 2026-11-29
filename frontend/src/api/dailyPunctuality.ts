import { VEHICLE_CATEGORIES, type VehicleCategory } from '../realtime/vehiclePositions'

type PunctualityVehicleCategory = VehicleCategory | 'unknown'

export type DailyPunctualityEntry = Readonly<{
  position: number
  route_id: string
  route_short_name: string | null
  vehicle_category: PunctualityVehicleCategory
  samples: number
  on_time_ratio: number
  mean_delay_seconds: number
}>

export type DailyPunctualityResponse = Readonly<{
  date: string
  most_punctual: readonly DailyPunctualityEntry[]
  least_punctual: readonly DailyPunctualityEntry[]
  totals: Readonly<{
    routes: number
    route_categories: number
    samples: number
    on_time: number
    late: number
  }>
}>

export const DAILY_PUNCTUALITY_LIMIT = 10
export const DAILY_PUNCTUALITY_MIN_SAMPLES = 40

export function buildDailyPunctualityUrl(
  apiBaseUrl: string,
  limit = DAILY_PUNCTUALITY_LIMIT,
  minSamples = DAILY_PUNCTUALITY_MIN_SAMPLES,
): string | null {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isInteger(minSamples) || minSamples < 1 || minSamples > 1_000_000) {
    return null
  }
  try {
    const base = new URL(apiBaseUrl)
    if ((base.protocol !== 'http:' && base.protocol !== 'https:') ||
        base.username || base.password || base.search || base.hash) {
      return null
    }
    const basePath = base.pathname.replace(/\/+$/, '')
    const endpoint = new URL(`${basePath}/api/punctuality/daily`, base.origin)
    endpoint.searchParams.set('limit', String(limit))
    endpoint.searchParams.set('min_samples', String(minSamples))
    return endpoint.toString()
  } catch {
    return null
  }
}

export function parseDailyPunctualityResponse(value: unknown): DailyPunctualityResponse | null {
  if (!isRecord(value) || !isServiceDate(value.date) ||
      !Array.isArray(value.most_punctual) || !Array.isArray(value.least_punctual) ||
      !isRecord(value.totals)) {
    return null
  }

  const mostPunctual = parseEntries(value.most_punctual)
  const leastPunctual = parseEntries(value.least_punctual)
  const totals = parseTotals(value.totals)
  if (mostPunctual === null || leastPunctual === null || totals === null ||
      totals.on_time + totals.late !== totals.samples ||
      totals.routes > totals.route_categories || (totals.routes === 0 && totals.route_categories !== 0)) {
    return null
  }

  const uniqueEntries = new Map<string, DailyPunctualityEntry>()
  for (const entry of [...mostPunctual, ...leastPunctual]) {
    uniqueEntries.set(`${entry.route_id}\u0000${entry.vehicle_category}`, entry)
  }
  const uniqueRoutes = new Set([...uniqueEntries.values()].map(entry => entry.route_id))
  if (uniqueEntries.size > totals.route_categories || uniqueRoutes.size > totals.routes) return null

  return {
    date: value.date,
    most_punctual: mostPunctual,
    least_punctual: leastPunctual,
    totals,
  }
}

export async function fetchDailyPunctuality(
  apiBaseUrl: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<DailyPunctualityResponse | null> {
  if (signal.aborted) return null
  const url = buildDailyPunctualityUrl(apiBaseUrl)
  if (url === null) return null
  try {
    const response = await fetcher(url, { signal, headers: { Accept: 'application/json' } })
    if (!response.ok || signal.aborted) return null
    const payload: unknown = await response.json()
    if (signal.aborted) return null
    return parseDailyPunctualityResponse(payload)
  } catch {
    return null
  }
}

function parseEntries(value: readonly unknown[]): DailyPunctualityEntry[] | null {
  if (value.length > 100) return null
  const entries: DailyPunctualityEntry[] = []
  for (const candidate of value) {
    if (!isRecord(candidate) || !Number.isSafeInteger(candidate.position) || (candidate.position as number) < 1 ||
        typeof candidate.route_id !== 'string' || candidate.route_id.trim().length === 0 ||
        (candidate.route_short_name !== null && typeof candidate.route_short_name !== 'string') ||
        !isPunctualityCategory(candidate.vehicle_category) ||
        !Number.isSafeInteger(candidate.samples) || (candidate.samples as number) < 1 ||
        !isFiniteNumber(candidate.on_time_ratio) || candidate.on_time_ratio < 0 || candidate.on_time_ratio > 1 ||
        !isFiniteNumber(candidate.mean_delay_seconds)) {
      return null
    }
    entries.push({
      position: candidate.position as number,
      route_id: candidate.route_id,
      route_short_name: candidate.route_short_name,
      vehicle_category: candidate.vehicle_category,
      samples: candidate.samples as number,
      on_time_ratio: candidate.on_time_ratio,
      mean_delay_seconds: candidate.mean_delay_seconds,
    })
  }
  return entries
}

function parseTotals(value: Record<string, unknown>): DailyPunctualityResponse['totals'] | null {
  const fields = ['routes', 'route_categories', 'samples', 'on_time', 'late'] as const
  if (!fields.every(field => Number.isSafeInteger(value[field]) && (value[field] as number) >= 0)) return null
  return {
    routes: value.routes as number,
    route_categories: value.route_categories as number,
    samples: value.samples as number,
    on_time: value.on_time as number,
    late: value.late as number,
  }
}

function isPunctualityCategory(value: unknown): value is PunctualityVehicleCategory {
  return value === 'unknown' || (typeof value === 'string' && VEHICLE_CATEGORIES.includes(value as VehicleCategory))
}

function isServiceDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
