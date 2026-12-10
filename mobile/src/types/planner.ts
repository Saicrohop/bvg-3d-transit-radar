export interface SnapshotMetadata {
  schedule_hash: string;
  downloaded_at: string;
  calendar_min_date?: string;
  calendar_max_date?: string;
}

export type TransitMode =
  | 'u_bahn' | 's_bahn' | 'tram' | 'bus' | 'regional' | 'ferry' | 'other';

export interface StationLine {
  short_name: string;
  mode: TransitMode;
  color: string | null;
}

export interface Station {
  station_id: string;
  name: string;
  child_stop_ids: string[];
  lines: StationLine[];
}

export interface StationListResponse {
  snapshot: SnapshotMetadata & {
    calendar_min_date: string;
    calendar_max_date: string;
  };
  stations: Station[];
}

export interface PathStop {
  stop_id: string;
  stop_name: string;
  lat: number | null;
  lon: number | null;
  arrival_time: string;
  departure_time: string;
}

export interface StopMatch {
  stop_id: string;
  stop_name: string;
  location_type: number;
  parent_station_id?: string | null;
  platform_code?: string | null;
}

export interface StopSearchResponse {
  snapshot: SnapshotMetadata;
  matches: StopMatch[];
}

export interface StopSearchRequest {
  query: string;
  limit: number;
}

export interface JourneySearchRequest {
  origin_stop_id: string;
  destination_stop_id: string;
  service_date: string;
  departure_after: string;
  direct_limit: number;
}

export interface StationJourneySearchRequest {
  origin_station_id: string;
  destination_station_id: string;
  service_date: string;
  departure_after: string;
  direct_limit: number;
}

export interface ScheduledJourney {
  trip_id: string;
  route_id: string;
  route_short_name: string | null;
  trip_headsign: string | null;
  direction_id: number | null;
  service_date: string;
  origin_stop_id: string;
  origin_stop_name: string;
  origin_platform_code?: string | null;
  destination_stop_id: string;
  destination_stop_name: string;
  destination_platform_code?: string | null;
  departure_time: string;
  arrival_time: string;
  duration_seconds: number;
  route_mode: TransitMode;
  route_color: string | null;
  path_stops: PathStop[];
  operation_confirmed: false;
}

export interface ScheduledLeg {
  trip_id: string;
  route_id: string;
  route_short_name: string | null;
  trip_headsign: string | null;
  from_stop_id: string;
  from_stop_name: string;
  from_platform_code?: string | null;
  to_stop_id: string;
  to_stop_name: string;
  to_platform_code?: string | null;
  departure_time: string;
  arrival_time: string;
  duration_seconds: number;
  route_mode: TransitMode;
  route_color: string | null;
  path_stops: PathStop[];
}

export interface ScheduledTransfer {
  from_stop_id: string;
  from_stop_name: string;
  to_stop_id: string;
  to_stop_name: string;
  transfer_type: number | null;
  min_transfer_time_seconds: number | null;
  scheduled_gap_seconds: number;
  pathway_traversal_seconds: number | null;
  pathway_stop_ids: string[];
  pathway_ids: string[];
  pathway_modes: number[];
}

export interface TransferSuggestion {
  service_date: string;
  departure_time: string;
  arrival_time: string;
  duration_seconds: number;
  legs: ScheduledLeg[];
  transfers: ScheduledTransfer[];
  operation_confirmed: false;
}

export interface JourneySearchResponse {
  snapshot: SnapshotMetadata & {
    calendar_min_date: string;
    calendar_max_date: string;
  };
  operation_confirmed: false;
  operation_message: string;
  direct_journeys: ScheduledJourney[];
  transfer_suggestion: TransferSuggestion | null;
}

export interface PlannerErrorEnvelope {
  error: {
    code: string;
    message: string;
  };
}
