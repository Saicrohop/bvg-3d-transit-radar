import type {
  DepartureBoardRequest,
  DepartureBoardResponse,
  JourneySearchResponse,
  StationJourneySearchRequest,
  StationListResponse,
} from './types'
import { LOOPBACK_HOSTNAMES, PLANNER_API_BASE_URL } from '../config'

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const INVALID_RESPONSE_MESSAGE = 'Planner returned an invalid response.'

type JsonRecord = Record<string, unknown>
type ResponseParser<T> = (payload: unknown) => T

export interface PlannerHttpResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

export type PlannerTransport = (
  url: string,
  init: RequestInit,
) => Promise<PlannerHttpResponse>

export class PlannerApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'PlannerApiError'
    this.code = code
    this.status = status
  }
}

export interface PlannerClientOptions {
  baseUrl?: string
  transport?: PlannerTransport
}

export class PlannerClient {
  private readonly baseUrl: string
  private readonly transport: PlannerTransport

  constructor(options: PlannerClientOptions = {}) {
    const baseUrl = (options.baseUrl ?? PLANNER_API_BASE_URL).replace(/\/$/, '')
    const hostname = new URL(baseUrl).hostname
    if (!LOOPBACK_HOSTNAMES.includes(hostname)) {
      throw new Error('Planner API must use loopback only.')
    }
    this.baseUrl = baseUrl
    this.transport = options.transport ?? ((url, init) => fetch(url, init))
  }

  planStationJourneys(
    request: StationJourneySearchRequest,
    signal?: AbortSignal,
  ): Promise<JourneySearchResponse> {
    return this.post('/api/planner/journeys', request, parseJourneySearchResponse, signal)
  }

  /** The same answer plus the other ways and what to take after a missed connection, which take longer. */
  planAlternatives(
    request: StationJourneySearchRequest,
    signal?: AbortSignal,
  ): Promise<JourneySearchResponse> {
    return this.post(
      '/api/planner/journeys', { ...request, include_alternatives: true }, parseJourneySearchResponse, signal,
    )
  }

  /** The next departures of a station. An older service does not know the address: `request_failed`. */
  getDepartures(request: DepartureBoardRequest, signal?: AbortSignal): Promise<DepartureBoardResponse> {
    return this.post('/api/planner/departures', request, parseDepartureBoardResponse, signal)
  }

  getStations(): Promise<StationListResponse> {
    return this.request(
      '/api/planner/stations',
      { method: 'GET', redirect: 'error' },
      parseStationListResponse,
    )
  }

  private post<T>(
    path: string,
    body: object,
    parse: ResponseParser<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      },
      parse,
    )
  }

  private async request<T>(
    path: string,
    init: RequestInit,
    parse: ResponseParser<T>,
  ): Promise<T> {
    let response: PlannerHttpResponse
    try {
      response = await this.transport(`${this.baseUrl}${path}`, init)
    } catch (error) {
      if (error instanceof PlannerApiError) throw error
      const message = error instanceof Error && error.message
        ? error.message
        : 'Planner is unreachable.'
      throw new PlannerApiError('network_unavailable', message, 0)
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      if (response.ok) {
        throw new PlannerApiError('invalid_response', INVALID_RESPONSE_MESSAGE, 502)
      }
      throw new PlannerApiError('request_failed', 'Planner request failed.', response.status)
    }

    if (!response.ok) {
      const errorEnvelope = payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error?: { code?: unknown; message?: unknown } }).error
        : undefined
      const code = typeof errorEnvelope?.code === 'string' ? errorEnvelope.code : 'request_failed'
      const message = typeof errorEnvelope?.message === 'string'
        ? errorEnvelope.message
        : 'Planner request failed.'
      throw new PlannerApiError(code, message, response.status)
    }

    try {
      return parse(payload)
    } catch {
      throw new PlannerApiError('invalid_response', INVALID_RESPONSE_MESSAGE, 502)
    }
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireRecord(value: unknown): JsonRecord {
  if (!isRecord(value)) throw new TypeError('Expected an object')
  return value
}

function requireString(record: JsonRecord, key: string): string {
  const value = record[key]
  if (typeof value !== 'string') throw new TypeError('Expected text')
  return value
}

function requireNumber(record: JsonRecord, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('Expected a finite number')
  }
  return value
}

function requireNullableString(record: JsonRecord, key: string): string | null {
  const value = record[key]
  if (value !== null && typeof value !== 'string') {
    throw new TypeError('Expected text or null')
  }
  return value
}

function validateOptionalNullableString(record: JsonRecord, key: string): void {
  if (key in record && record[key] !== null && typeof record[key] !== 'string') {
    throw new TypeError('Expected optional text or null')
  }
}

function requireNullableNumber(record: JsonRecord, key: string): number | null {
  const value = record[key]
  if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw new TypeError('Expected a finite number or null')
  }
  return value
}

function validateOptionalNullableNumber(record: JsonRecord, key: string): void {
  if (key in record) requireNullableNumber(record, key)
}

function requireFalse(record: JsonRecord, key: string): void {
  if (record[key] !== false) throw new TypeError('Expected false')
}

function requireStringArray(value: unknown): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TypeError('Expected an array of text')
  }
}

function requireNumberArray(value: unknown): void {
  if (!Array.isArray(value) || value.some((item) => (
    typeof item !== 'number' || !Number.isFinite(item)
  ))) {
    throw new TypeError('Expected an array of finite numbers')
  }
}

function validateSnapshot(value: unknown): void {
  const snapshot = requireRecord(value)
  requireString(snapshot, 'schedule_hash')
  requireString(snapshot, 'downloaded_at')
  requireString(snapshot, 'calendar_min_date')
  requireString(snapshot, 'calendar_max_date')
}

const TRANSIT_MODES: readonly string[] = [
  'u_bahn', 's_bahn', 'tram', 'bus', 'regional', 'ferry', 'other',
]

function requireTransitMode(record: JsonRecord, key: string): void {
  const value = record[key]
  if (typeof value !== 'string' || !TRANSIT_MODES.includes(value)) {
    throw new TypeError('Expected a known transit mode')
  }
}

function validateStationLine(value: unknown): void {
  const line = requireRecord(value)
  requireString(line, 'short_name')
  requireTransitMode(line, 'mode')
  requireNullableString(line, 'color')
}

function validateStation(value: unknown): void {
  const station = requireRecord(value)
  requireString(station, 'station_id')
  requireString(station, 'name')
  requireStringArray(station.child_stop_ids)
  for (const field of ['other_station_ids', 'other_names']) {
    if (station[field] !== undefined) requireStringArray(station[field])
  }
  if (!Array.isArray(station.lines)) throw new TypeError('Expected lines')
  station.lines.forEach(validateStationLine)
}

function validatePathStop(value: unknown): void {
  const stop = requireRecord(value)
  for (const field of ['stop_id', 'stop_name', 'arrival_time', 'departure_time']) {
    requireString(stop, field)
  }
  requireNullableNumber(stop, 'lat')
  requireNullableNumber(stop, 'lon')
}

function validateOptionalShape(record: JsonRecord): void {
  const shape = record.shape
  if (shape === undefined || shape === null) return
  if (!Array.isArray(shape)) throw new TypeError('Expected a shape')
  shape.forEach((point) => {
    requireNumberArray(point)
    if ((point as number[]).length !== 2) throw new TypeError('Expected a position')
  })
}

function validateRouteDetails(record: JsonRecord): void {
  requireTransitMode(record, 'route_mode')
  requireNullableString(record, 'route_color')
  validateOptionalNullableString(record, 'agency_id')
  if (!Array.isArray(record.path_stops)) throw new TypeError('Expected path stops')
  record.path_stops.forEach(validatePathStop)
  validateOptionalShape(record)
}

function validateScheduledJourney(value: unknown): void {
  const journey = requireRecord(value)
  for (const field of [
    'trip_id', 'route_id', 'service_date', 'origin_stop_id', 'origin_stop_name',
    'destination_stop_id', 'destination_stop_name', 'departure_time', 'arrival_time',
  ]) requireString(journey, field)
  requireNullableString(journey, 'route_short_name')
  requireNullableString(journey, 'trip_headsign')
  requireNullableNumber(journey, 'direction_id')
  validateOptionalNullableString(journey, 'origin_platform_code')
  validateOptionalNullableString(journey, 'destination_platform_code')
  requireNumber(journey, 'duration_seconds')
  validateRouteDetails(journey)
  requireFalse(journey, 'operation_confirmed')
}

function validateScheduledLeg(value: unknown): void {
  const leg = requireRecord(value)
  for (const field of [
    'trip_id', 'route_id', 'from_stop_id', 'from_stop_name', 'to_stop_id',
    'to_stop_name', 'departure_time', 'arrival_time',
  ]) requireString(leg, field)
  requireNullableString(leg, 'route_short_name')
  requireNullableString(leg, 'trip_headsign')
  validateOptionalNullableNumber(leg, 'direction_id')
  validateOptionalNullableString(leg, 'from_platform_code')
  validateOptionalNullableString(leg, 'to_platform_code')
  requireNumber(leg, 'duration_seconds')
  validateRouteDetails(leg)
}

function validateScheduledTransfer(value: unknown): void {
  const transfer = requireRecord(value)
  for (const field of ['from_stop_id', 'from_stop_name', 'to_stop_id', 'to_stop_name']) {
    requireString(transfer, field)
  }
  requireNullableNumber(transfer, 'transfer_type')
  requireNullableNumber(transfer, 'min_transfer_time_seconds')
  requireNumber(transfer, 'scheduled_gap_seconds')
  requireNullableNumber(transfer, 'pathway_traversal_seconds')
  requireStringArray(transfer.pathway_stop_ids)
  requireStringArray(transfer.pathway_ids)
  requireNumberArray(transfer.pathway_modes)
  validateOptionalNullableNumber(transfer, 'estimated_transfer_seconds')
  if (transfer.if_missed !== undefined && transfer.if_missed !== null) {
    validateAfterMissedConnection(transfer.if_missed)
  }
}

function validateAfterMissedConnection(value: unknown): void {
  const after = requireRecord(value)
  for (const field of ['service_date', 'departure_time', 'arrival_time', 'from_stop_id', 'from_stop_name']) {
    requireString(after, field)
  }
  requireNullableString(after, 'from_platform_code')
  if (!Array.isArray(after.lines) || after.lines.length === 0) throw new TypeError('Expected lines')
  after.lines.forEach((entry) => {
    const line = requireRecord(entry)
    requireNullableString(line, 'route_short_name')
    requireTransitMode(line, 'route_mode')
    requireNullableString(line, 'route_color')
  })
  if (after.has_estimated_transfer !== undefined && typeof after.has_estimated_transfer !== 'boolean') {
    throw new TypeError('Expected true or false')
  }
}

function validateTransferSuggestion(value: unknown): void {
  const suggestion = requireRecord(value)
  for (const field of ['service_date', 'departure_time', 'arrival_time']) {
    requireString(suggestion, field)
  }
  requireNumber(suggestion, 'duration_seconds')
  requireFalse(suggestion, 'operation_confirmed')
  if (!Array.isArray(suggestion.legs)) throw new TypeError('Expected legs')
  if (!Array.isArray(suggestion.transfers)) throw new TypeError('Expected transfers')
  suggestion.legs.forEach(validateScheduledLeg)
  suggestion.transfers.forEach(validateScheduledTransfer)
}

function requireMatch(record: JsonRecord, key: string, format: RegExp): void {
  if (!format.test(requireString(record, key))) throw new TypeError('Expected another format')
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** The hours may pass 24. */
const SERVICE_TIME = /^\d{1,3}:[0-5]\d:[0-5]\d$/

function validateBoardRow(value: unknown): void {
  const row = requireRecord(value)
  requireNullableString(row, 'route_short_name')
  requireTransitMode(row, 'route_mode')
  for (const field of ['route_color', 'headsign', 'platform_code']) requireNullableString(row, field)
  for (const field of ['stop_id', 'stop_name']) requireString(row, field)
  if (!Array.isArray(row.departures) || row.departures.length === 0) throw new TypeError('Expected departures')
  row.departures.forEach((entry) => {
    const departure = requireRecord(entry)
    requireString(departure, 'trip_id')
    // The board plans its next request from them: one that cannot be read would make it ask without a pause.
    requireMatch(departure, 'service_date', DATE)
    requireMatch(departure, 'departure_time', SERVICE_TIME)
  })
}

function parseStationListResponse(payload: unknown): StationListResponse {
  const response = requireRecord(payload)
  validateSnapshot(response.snapshot)
  if (!Array.isArray(response.stations)) throw new TypeError('Expected stations')
  response.stations.forEach(validateStation)
  return response as unknown as StationListResponse
}

function parseDepartureBoardResponse(payload: unknown): DepartureBoardResponse {
  const response = requireRecord(payload)
  validateSnapshot(response.snapshot)
  requireFalse(response, 'operation_confirmed')
  requireString(response, 'operation_message')
  if (typeof response.within_the_hour !== 'boolean') throw new TypeError('Expected true or false')
  if (!Array.isArray(response.rows)) throw new TypeError('Expected rows')
  response.rows.forEach(validateBoardRow)
  return response as unknown as DepartureBoardResponse
}

function parseJourneySearchResponse(payload: unknown): JourneySearchResponse {
  const response = requireRecord(payload)
  validateSnapshot(response.snapshot)
  requireFalse(response, 'operation_confirmed')
  requireString(response, 'operation_message')
  if (!Array.isArray(response.direct_journeys)) {
    throw new TypeError('Expected direct journeys')
  }
  response.direct_journeys.forEach(validateScheduledJourney)
  if (response.transfer_suggestion !== null) {
    validateTransferSuggestion(response.transfer_suggestion)
  }
  for (const field of ['later_transfer_suggestions', 'other_ways']) {
    const suggestions = response[field]
    if (suggestions === undefined) continue
    if (!Array.isArray(suggestions)) throw new TypeError(`Expected ${field}`)
    suggestions.forEach(validateTransferSuggestion)
  }
  return response as unknown as JourneySearchResponse
}
