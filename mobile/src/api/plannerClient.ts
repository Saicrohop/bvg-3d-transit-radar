import type {
  JourneySearchRequest,
  JourneySearchResponse,
  StationJourneySearchRequest,
  StationListResponse,
  StopSearchResponse,
} from '../types/planner';

const LOOPBACK_PLANNER_URL = 'http://localhost:8012';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const INVALID_RESPONSE_MESSAGE = 'Planner returned an invalid response.';

type JsonRecord = Record<string, unknown>;
type ResponseParser<T> = (payload: unknown) => T;

export interface PlannerHttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type PlannerTransport = (
  url: string,
  init: RequestInit,
) => Promise<PlannerHttpResponse>;

export class PlannerApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'PlannerApiError';
  }
}

export interface PlannerClientOptions {
  baseUrl?: string;
  transport?: PlannerTransport;
}

export class PlannerClient {
  private readonly baseUrl: string;
  private readonly transport: PlannerTransport;

  constructor(options: PlannerClientOptions = {}) {
    const baseUrl = (options.baseUrl ?? LOOPBACK_PLANNER_URL).replace(/\/$/, '');
    const hostname = new URL(baseUrl).hostname;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
      throw new Error('Planner API must use loopback only.');
    }
    this.baseUrl = baseUrl;
    this.transport = options.transport ?? ((url, init) => fetch(url, init));
  }

  searchStops(query: string, limit = 20): Promise<StopSearchResponse> {
    return this.post(
      '/api/planner/stops/search',
      { query, limit },
      parseStopSearchResponse,
    );
  }

  planJourneys(request: JourneySearchRequest): Promise<JourneySearchResponse> {
    return this.post('/api/planner/journeys', request, parseJourneySearchResponse);
  }

  planStationJourneys(request: StationJourneySearchRequest): Promise<JourneySearchResponse> {
    return this.post('/api/planner/journeys', request, parseJourneySearchResponse);
  }

  getStations(): Promise<StationListResponse> {
    return this.request(
      '/api/planner/stations',
      { method: 'GET', redirect: 'error' },
      parseStationListResponse,
    );
  }

  private post<T>(
    path: string,
    body: object,
    parse: ResponseParser<T>,
  ): Promise<T> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
        redirect: 'error',
      },
      parse,
    );
  }

  private async request<T>(
    path: string,
    init: RequestInit,
    parse: ResponseParser<T>,
  ): Promise<T> {
    let response: PlannerHttpResponse;
    try {
      response = await this.transport(`${this.baseUrl}${path}`, init);
    } catch (error) {
      if (error instanceof PlannerApiError) throw error;
      const message = error instanceof Error && error.message
        ? error.message
        : 'Planner is unreachable.';
      throw new PlannerApiError('network_unavailable', message, 0);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (response.ok) {
        throw new PlannerApiError('invalid_response', INVALID_RESPONSE_MESSAGE, 502);
      }
      throw new PlannerApiError('request_failed', 'Planner request failed.', response.status);
    }

    if (!response.ok) {
      const errorEnvelope = payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error?: { code?: unknown; message?: unknown } }).error
        : undefined;
      const code = typeof errorEnvelope?.code === 'string' ? errorEnvelope.code : 'request_failed';
      const message = typeof errorEnvelope?.message === 'string'
        ? errorEnvelope.message
        : 'Planner request failed.';
      throw new PlannerApiError(code, message, response.status);
    }

    try {
      return parse(payload);
    } catch {
      throw new PlannerApiError('invalid_response', INVALID_RESPONSE_MESSAGE, 502);
    }
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown): JsonRecord {
  if (!isRecord(value)) throw new TypeError('Expected an object');
  return value;
}

function requireString(record: JsonRecord, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new TypeError('Expected text');
  return value;
}

function requireNumber(record: JsonRecord, key: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('Expected a finite number');
  }
  return value;
}

function requireNullableString(record: JsonRecord, key: string): string | null {
  const value = record[key];
  if (value !== null && typeof value !== 'string') {
    throw new TypeError('Expected text or null');
  }
  return value;
}

function validateOptionalNullableString(record: JsonRecord, key: string): void {
  if (key in record && record[key] !== null && typeof record[key] !== 'string') {
    throw new TypeError('Expected optional text or null');
  }
}

function requireNullableNumber(record: JsonRecord, key: string): number | null {
  const value = record[key];
  if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw new TypeError('Expected a finite number or null');
  }
  return value;
}

function requireFalse(record: JsonRecord, key: string): void {
  if (record[key] !== false) throw new TypeError('Expected false');
}

function requireStringArray(value: unknown): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TypeError('Expected an array of text');
  }
}

function requireNumberArray(value: unknown): void {
  if (!Array.isArray(value) || value.some((item) => (
    typeof item !== 'number' || !Number.isFinite(item)
  ))) {
    throw new TypeError('Expected an array of finite numbers');
  }
}

function validateSnapshot(value: unknown, requireCalendar: boolean): void {
  const snapshot = requireRecord(value);
  requireString(snapshot, 'schedule_hash');
  requireString(snapshot, 'downloaded_at');
  if (requireCalendar) {
    requireString(snapshot, 'calendar_min_date');
    requireString(snapshot, 'calendar_max_date');
  } else {
    if ('calendar_min_date' in snapshot) requireString(snapshot, 'calendar_min_date');
    if ('calendar_max_date' in snapshot) requireString(snapshot, 'calendar_max_date');
  }
}

const TRANSIT_MODES: readonly string[] = [
  'u_bahn', 's_bahn', 'tram', 'bus', 'regional', 'ferry', 'other',
];

function requireTransitMode(record: JsonRecord, key: string): void {
  const value = record[key];
  if (typeof value !== 'string' || !TRANSIT_MODES.includes(value)) {
    throw new TypeError('Expected a known transit mode');
  }
}

function validateStationLine(value: unknown): void {
  const line = requireRecord(value);
  requireString(line, 'short_name');
  requireTransitMode(line, 'mode');
  requireNullableString(line, 'color');
}

function validateStation(value: unknown): void {
  const station = requireRecord(value);
  requireString(station, 'station_id');
  requireString(station, 'name');
  requireStringArray(station.child_stop_ids);
  if (!Array.isArray(station.lines)) throw new TypeError('Expected lines');
  station.lines.forEach(validateStationLine);
}

function validatePathStop(value: unknown): void {
  const stop = requireRecord(value);
  for (const field of ['stop_id', 'stop_name', 'arrival_time', 'departure_time']) {
    requireString(stop, field);
  }
  requireNullableNumber(stop, 'lat');
  requireNullableNumber(stop, 'lon');
}

function validateRouteDetails(record: JsonRecord): void {
  requireTransitMode(record, 'route_mode');
  requireNullableString(record, 'route_color');
  if (!Array.isArray(record.path_stops)) throw new TypeError('Expected path stops');
  record.path_stops.forEach(validatePathStop);
}

function validateStopMatch(value: unknown): void {
  const stop = requireRecord(value);
  requireString(stop, 'stop_id');
  requireString(stop, 'stop_name');
  const locationType = requireNumber(stop, 'location_type');
  if (!Number.isInteger(locationType)) throw new TypeError('Expected an integer');
  validateOptionalNullableString(stop, 'parent_station_id');
  validateOptionalNullableString(stop, 'platform_code');
}

function validateScheduledJourney(value: unknown): void {
  const journey = requireRecord(value);
  for (const field of [
    'trip_id', 'route_id', 'service_date', 'origin_stop_id', 'origin_stop_name',
    'destination_stop_id', 'destination_stop_name', 'departure_time', 'arrival_time',
  ]) requireString(journey, field);
  requireNullableString(journey, 'route_short_name');
  requireNullableString(journey, 'trip_headsign');
  requireNullableNumber(journey, 'direction_id');
  validateOptionalNullableString(journey, 'origin_platform_code');
  validateOptionalNullableString(journey, 'destination_platform_code');
  requireNumber(journey, 'duration_seconds');
  validateRouteDetails(journey);
  requireFalse(journey, 'operation_confirmed');
}

function validateScheduledLeg(value: unknown): void {
  const leg = requireRecord(value);
  for (const field of [
    'trip_id', 'route_id', 'from_stop_id', 'from_stop_name', 'to_stop_id',
    'to_stop_name', 'departure_time', 'arrival_time',
  ]) requireString(leg, field);
  requireNullableString(leg, 'route_short_name');
  requireNullableString(leg, 'trip_headsign');
  validateOptionalNullableString(leg, 'from_platform_code');
  validateOptionalNullableString(leg, 'to_platform_code');
  requireNumber(leg, 'duration_seconds');
  validateRouteDetails(leg);
}

function validateScheduledTransfer(value: unknown): void {
  const transfer = requireRecord(value);
  for (const field of ['from_stop_id', 'from_stop_name', 'to_stop_id', 'to_stop_name']) {
    requireString(transfer, field);
  }
  requireNullableNumber(transfer, 'transfer_type');
  requireNullableNumber(transfer, 'min_transfer_time_seconds');
  requireNumber(transfer, 'scheduled_gap_seconds');
  requireNullableNumber(transfer, 'pathway_traversal_seconds');
  requireStringArray(transfer.pathway_stop_ids);
  requireStringArray(transfer.pathway_ids);
  requireNumberArray(transfer.pathway_modes);
}

function validateTransferSuggestion(value: unknown): void {
  const suggestion = requireRecord(value);
  for (const field of ['service_date', 'departure_time', 'arrival_time']) {
    requireString(suggestion, field);
  }
  requireNumber(suggestion, 'duration_seconds');
  requireFalse(suggestion, 'operation_confirmed');
  if (!Array.isArray(suggestion.legs)) throw new TypeError('Expected legs');
  if (!Array.isArray(suggestion.transfers)) throw new TypeError('Expected transfers');
  suggestion.legs.forEach(validateScheduledLeg);
  suggestion.transfers.forEach(validateScheduledTransfer);
}

function parseStopSearchResponse(payload: unknown): StopSearchResponse {
  const response = requireRecord(payload);
  validateSnapshot(response.snapshot, false);
  if (!Array.isArray(response.matches)) throw new TypeError('Expected matches');
  response.matches.forEach(validateStopMatch);
  return response as unknown as StopSearchResponse;
}

function parseStationListResponse(payload: unknown): StationListResponse {
  const response = requireRecord(payload);
  validateSnapshot(response.snapshot, true);
  if (!Array.isArray(response.stations)) throw new TypeError('Expected stations');
  response.stations.forEach(validateStation);
  return response as unknown as StationListResponse;
}

function parseJourneySearchResponse(payload: unknown): JourneySearchResponse {
  const response = requireRecord(payload);
  validateSnapshot(response.snapshot, true);
  requireFalse(response, 'operation_confirmed');
  requireString(response, 'operation_message');
  if (!Array.isArray(response.direct_journeys)) {
    throw new TypeError('Expected direct journeys');
  }
  response.direct_journeys.forEach(validateScheduledJourney);
  if (response.transfer_suggestion !== null) {
    validateTransferSuggestion(response.transfer_suggestion);
  }
  return response as unknown as JourneySearchResponse;
}
