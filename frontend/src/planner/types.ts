export interface SnapshotMetadata {
  schedule_hash: string
  downloaded_at: string
  calendar_min_date?: string
  calendar_max_date?: string
}

export type TransitMode =
  | 'u_bahn' | 's_bahn' | 'tram' | 'bus' | 'regional' | 'ferry' | 'other'

export interface StationLine {
  short_name: string
  mode: TransitMode
  color: string | null
}

export interface Station {
  station_id: string
  name: string
  child_stop_ids: string[]
  /** Ids and names of nearby stops of the same place that were joined in this station. */
  other_station_ids?: string[]
  other_names?: string[]
  lines: StationLine[]
}

export interface StationListResponse {
  snapshot: SnapshotMetadata & {
    calendar_min_date: string
    calendar_max_date: string
  }
  stations: Station[]
}

export interface PathStop {
  stop_id: string
  stop_name: string
  lat: number | null
  lon: number | null
  arrival_time: string
  departure_time: string
}

/**
 * The time is that of the service day. An older service refuses the options, so they are only sent when used.
 * `estimated_transfers` is always sent: it needs the planner of this version.
 */
export type StationJourneySearchRequest = {
  origin_station_id: string
  destination_station_id: string
  service_date: string
  direct_limit: number
  estimated_transfers: true
  fewer_changes?: true
  without_bus?: true
} & ({ departure_after: string } | { arrival_by: string })

/** The time is that of the service day. */
export interface DepartureBoardRequest {
  station_id: string
  service_date: string
  departure_after: string
}

export interface BoardDeparture {
  /** May be the day before or after; the time may pass 24:00:00. */
  service_date: string
  departure_time: string
  trip_id: string
}

/** One line to one destination from one platform, with its next departure and up to two more. */
export interface BoardRow {
  route_short_name: string | null
  route_mode: TransitMode
  route_color: string | null
  headsign: string | null
  stop_id: string
  stop_name: string
  platform_code: string | null
  departures: BoardDeparture[]
}

export interface DepartureBoardResponse {
  snapshot: SnapshotMetadata & {
    calendar_min_date: string
    calendar_max_date: string
  }
  operation_confirmed: false
  operation_message: string
  /** False when the rows are those of the next 12 hours, for want of any within the hour. */
  within_the_hour: boolean
  rows: BoardRow[]
}

/** How to go on from a platform whose trip has just left. */
export interface AfterMissedConnection {
  service_date: string
  departure_time: string
  arrival_time: string
  from_stop_id: string
  from_stop_name: string
  from_platform_code: string | null
  lines: { route_short_name: string | null; route_mode: TransitMode; route_color: string | null }[]
  /** True when this way needs a change whose time is estimated. Absent from an older service. */
  has_estimated_transfer?: boolean
}

export interface ScheduledJourney {
  trip_id: string
  route_id: string
  route_short_name: string | null
  trip_headsign: string | null
  agency_id?: string | null
  direction_id: number | null
  service_date: string
  origin_stop_id: string
  origin_stop_name: string
  origin_platform_code?: string | null
  destination_stop_id: string
  destination_stop_name: string
  destination_platform_code?: string | null
  departure_time: string
  arrival_time: string
  duration_seconds: number
  route_mode: TransitMode
  route_color: string | null
  path_stops: PathStop[]
  /** The track from boarding to alighting, as [lon, lat]. Absent from an older service. */
  shape?: [number, number][] | null
  operation_confirmed: false
}

export interface ScheduledLeg {
  trip_id: string
  route_id: string
  route_short_name: string | null
  trip_headsign: string | null
  agency_id?: string | null
  direction_id?: number | null
  from_stop_id: string
  from_stop_name: string
  from_platform_code?: string | null
  to_stop_id: string
  to_stop_name: string
  to_platform_code?: string | null
  departure_time: string
  arrival_time: string
  duration_seconds: number
  route_mode: TransitMode
  route_color: string | null
  path_stops: PathStop[]
  shape?: [number, number][] | null
}

export interface ScheduledTransfer {
  from_stop_id: string
  from_stop_name: string
  to_stop_id: string
  to_stop_name: string
  transfer_type: number | null
  min_transfer_time_seconds: number | null
  scheduled_gap_seconds: number
  pathway_traversal_seconds: number | null
  pathway_stop_ids: string[]
  pathway_ids: string[]
  pathway_modes: number[]
  /** The time of a change that the timetable lacks, which then has no official one; else null or absent. */
  estimated_transfer_seconds?: number | null
  /** Only with the alternatives; null when no good way to go on was found. */
  if_missed?: AfterMissedConnection | null
}

export interface TransferSuggestion {
  service_date: string
  departure_time: string
  arrival_time: string
  duration_seconds: number
  legs: ScheduledLeg[]
  transfers: ScheduledTransfer[]
  operation_confirmed: false
}

export interface JourneySearchResponse {
  snapshot: SnapshotMetadata & {
    calendar_min_date: string
    calendar_max_date: string
  }
  operation_confirmed: false
  operation_message: string
  direct_journeys: ScheduledJourney[]
  transfer_suggestion: TransferSuggestion | null
  /** The next ones after it, when there is no direct journey. Absent from an older service. */
  later_transfer_suggestions?: TransferSuggestion[]
  /** Journeys by other lines, a little slower. Only with the alternatives. */
  other_ways?: TransferSuggestion[]
}
