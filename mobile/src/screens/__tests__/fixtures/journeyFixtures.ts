import type { JourneySearchResponse } from '../../../types/planner';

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
};
