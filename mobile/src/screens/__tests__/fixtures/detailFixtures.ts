import type { JourneyItem } from '../../../components/JourneyList';
import type { PathStop, TransferSuggestion } from '../../../types/planner';
import { directJourneyFixture } from './journeyFixtures';

function stop(id: string, name: string, lat: number | null, lon: number | null, time: string): PathStop {
  return { stop_id: id, stop_name: name, lat, lon, arrival_time: time, departure_time: time };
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
};

export const transferItem: JourneyItem = { kind: 'transfer', suggestion: transferWithPathFixture };

export const directItem: JourneyItem = {
  kind: 'direct',
  journey: {
    ...directJourneyFixture.direct_journeys[0],
    path_stops: [
      stop('de:a', 'U Nollendorfplatz (Berlin)', 52.4995, 13.3537, '08:02:00'),
      stop('de:b', 'S+U Alexanderplatz Bhf (Berlin)', 52.5219, 13.4115, '08:18:30'),
    ],
  },
};
