// Test data shared by the planner tests (copied from the mobile app fixtures).
import type { JourneyItem } from './journeyFormat'
import type {
  BoardRow, DepartureBoardResponse, JourneySearchResponse, PathStop, ScheduledLeg, ScheduledTransfer, TransferSuggestion,
} from './types'

export const directJourneyFixture: JourneySearchResponse = {
  snapshot: {
    schedule_hash: '7c93c04b',
    downloaded_at: '2026-10-18T18:07:48Z',
    calendar_min_date: '2026-10-15',
    calendar_max_date: '2026-12-12',
  },
  operation_confirmed: false,
  operation_message: 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.',
  direct_journeys: [
    {
      trip_id: '308887037',
      route_id: '17514_400',
      route_short_name: 'U2',
      trip_headsign: 'S+U Alexanderplatz Bhf (Berlin)',
      direction_id: 1,
      service_date: '2026-11-03',
      origin_stop_id: 'de:11000:900056102::4',
      origin_stop_name: 'U Nollendorfplatz (Berlin)',
      origin_platform_code: '4',
      destination_stop_id: 'de:11000:900100003::2',
      destination_stop_name: 'S+U Alexanderplatz Bhf (Berlin)',
      destination_platform_code: '2',
      departure_time: '08:02:00',
      arrival_time: '08:18:30',
      duration_seconds: 990,
      route_mode: 'u_bahn',
      route_color: '#9C2D91',
      path_stops: [],
      operation_confirmed: false,
    },
  ],
  transfer_suggestion: null,
}

const locatedStop = (stop_id: string, stop_name: string, time: string, lat: number, lon: number): PathStop => ({
  stop_id, stop_name, arrival_time: time, departure_time: time, lat, lon,
})

/** The direct result with coordinates, so that there is a route to draw. */
export const locatedJourneyFixture: JourneySearchResponse = {
  ...directJourneyFixture,
  direct_journeys: [
    {
      ...directJourneyFixture.direct_journeys[0],
      path_stops: [
        locatedStop('de:11000:900056102::4', 'U Nollendorfplatz (Berlin)', '08:02:00', 52.4995, 13.3538),
        locatedStop('de:11000:900100003::2', 'S+U Alexanderplatz Bhf (Berlin)', '08:18:30', 52.5215, 13.4112),
      ],
    },
  ],
}

export const twoLegSuggestionFixture: TransferSuggestion = {
  service_date: '2026-11-03',
  departure_time: '08:02:00',
  arrival_time: '08:20:00',
  duration_seconds: 1080,
  operation_confirmed: false,
  legs: [
    {
      trip_id: 'u2-1',
      route_id: 'u2',
      route_short_name: 'U2',
      trip_headsign: 'Potsdamer Platz',
      from_stop_id: 'de:origin',
      from_stop_name: 'U Nollendorfplatz',
      from_platform_code: '2 (U2)',
      to_stop_id: 'de:transfer-a',
      to_stop_name: 'S+U Potsdamer Platz',
      to_platform_code: '3 (U2)',
      departure_time: '08:02:00',
      arrival_time: '08:06:00',
      duration_seconds: 240,
      route_mode: 'u_bahn',
      route_color: '#9C2D91',
      path_stops: [],
    },
    {
      trip_id: 's1-2',
      route_id: 's1',
      route_short_name: 'S1',
      trip_headsign: 'Oranienburg',
      from_stop_id: 'de:transfer-b',
      from_stop_name: 'S Potsdamer Platz',
      to_stop_id: 'de:destination',
      to_stop_name: 'S+U Alexanderplatz',
      departure_time: '08:12:00',
      arrival_time: '08:20:00',
      duration_seconds: 480,
      route_mode: 's_bahn',
      route_color: null,
      path_stops: [],
    },
  ],
  transfers: [
    {
      from_stop_id: 'de:transfer-a',
      from_stop_name: 'S+U Potsdamer Platz',
      to_stop_id: 'de:transfer-b',
      to_stop_name: 'S Potsdamer Platz',
      transfer_type: null,
      min_transfer_time_seconds: null,
      scheduled_gap_seconds: 360,
      pathway_traversal_seconds: null,
      pathway_stop_ids: [],
      pathway_ids: [],
      pathway_modes: [],
    },
  ],
}

function stop(id: string, name: string, lat: number | null, lon: number | null, time: string): PathStop {
  return { stop_id: id, stop_name: name, lat, lon, arrival_time: time, departure_time: time }
}

export const transferWithPathFixture: TransferSuggestion = {
  service_date: '2026-11-03',
  departure_time: '23:52:00',
  arrival_time: '24:10:00',
  duration_seconds: 1080,
  operation_confirmed: false,
  legs: [
    {
      trip_id: 'u2-1',
      route_id: 'u2',
      route_short_name: 'U2',
      trip_headsign: 'Pankow',
      from_stop_id: 'de:origin',
      from_stop_name: 'U Nollendorfplatz',
      from_platform_code: '2',
      to_stop_id: 'de:transfer-a',
      to_stop_name: 'S+U Potsdamer Platz',
      to_platform_code: '3',
      departure_time: '23:52:00',
      arrival_time: '23:58:00',
      duration_seconds: 360,
      route_mode: 'u_bahn',
      route_color: '#FFD800',
      path_stops: [
        stop('de:origin', 'U Nollendorfplatz', 52.4995, 13.3537, '23:52:00'),
        stop('de:mid-1', 'U Bülowstraße', 52.4977, 13.3627, '23:54:00'),
        stop('de:no-coords', 'U Gleisdreieck', null, null, '23:56:00'),
        stop('de:transfer-a', 'S+U Potsdamer Platz', 52.5096, 13.3759, '23:58:00'),
      ],
    },
    {
      trip_id: 's1-2',
      route_id: 's1',
      route_short_name: 'S1',
      trip_headsign: 'Oranienburg',
      from_stop_id: 'de:transfer-b',
      from_stop_name: 'S Potsdamer Platz',
      from_platform_code: '1',
      to_stop_id: 'de:destination',
      to_stop_name: 'S Oranienburger Straße',
      to_platform_code: null,
      departure_time: '24:04:00',
      arrival_time: '24:10:00',
      duration_seconds: 360,
      route_mode: 's_bahn',
      route_color: null,
      path_stops: [
        stop('de:transfer-b', 'S Potsdamer Platz', 52.5094, 13.3762, '24:04:00'),
        stop('de:mid-2', 'S Brandenburger Tor', 52.5165, 13.3811, '24:07:00'),
        stop('de:destination', 'S Oranienburger Straße', 52.5251, 13.3929, '24:10:00'),
      ],
    },
  ],
  transfers: [
    {
      from_stop_id: 'de:transfer-a',
      from_stop_name: 'S+U Potsdamer Platz',
      to_stop_id: 'de:transfer-b',
      to_stop_name: 'S Potsdamer Platz',
      transfer_type: null,
      min_transfer_time_seconds: null,
      scheduled_gap_seconds: 360,
      pathway_traversal_seconds: null,
      pathway_stop_ids: [],
      pathway_ids: [],
      pathway_modes: [],
    },
  ],
}

export const transferItem: JourneyItem = { kind: 'transfer', suggestion: transferWithPathFixture }

export const directItem: JourneyItem = {
  kind: 'direct',
  journey: {
    ...directJourneyFixture.direct_journeys[0],
    path_stops: [
      stop('de:a', 'U Nollendorfplatz (Berlin)', 52.4995, 13.3537, '08:02:00'),
      stop('de:b', 'S+U Alexanderplatz Bhf (Berlin)', 52.5219, 13.4115, '08:18:30'),
    ],
  },
}

/** U2 19:57:00 to 20:03:30, a walk of 236 s, then the S25 from 20:09:18 to 20:10:54. */
export function u2S25Item(
  transfer: Partial<ScheduledTransfer> = {}, second: Partial<ScheduledLeg> = {}, first: Partial<ScheduledLeg> = {},
): JourneyItem & { kind: 'transfer' } {
  const [u2, other] = twoLegSuggestionFixture.legs
  const legs = [
    { ...u2, from_platform_code: '2', departure_time: '19:57:00', arrival_time: '20:03:30', route_color: null, ...first },
    {
      ...other, route_short_name: 'S25', route_mode: 's_bahn' as const, route_color: null,
      departure_time: '20:09:18', arrival_time: '20:10:54', ...second,
    },
  ]
  return {
    kind: 'transfer',
    searchedServiceDate: '2026-12-11',
    suggestion: {
      ...twoLegSuggestionFixture,
      service_date: '2026-12-11',
      departure_time: legs[0].departure_time,
      arrival_time: legs[1].arrival_time,
      duration_seconds: 834,
      legs,
      transfers: [{ ...twoLegSuggestionFixture.transfers[0], pathway_traversal_seconds: 236, ...transfer }],
    },
  }
}

export const boardRowFixture: BoardRow = {
  route_short_name: 'U2',
  route_mode: 'u_bahn',
  route_color: '#9C2D91',
  headsign: 'S+U Pankow (Berlin)',
  stop_id: 'de:11000:900056102::4',
  stop_name: 'U Nollendorfplatz (Berlin)',
  platform_code: '4',
  departures: [
    { service_date: '2026-11-03', departure_time: '08:02:00', trip_id: '308887037' },
    { service_date: '2026-11-03', departure_time: '08:12:00', trip_id: '308887038' },
  ],
}

export const boardFixture: DepartureBoardResponse = {
  snapshot: directJourneyFixture.snapshot as DepartureBoardResponse['snapshot'],
  operation_confirmed: false,
  operation_message: directJourneyFixture.operation_message,
  within_the_hour: true,
  rows: [boardRowFixture],
}
