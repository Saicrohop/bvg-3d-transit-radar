import { PlannerApiError, PlannerClient } from '../plannerClient';
import { stopSearchFixture } from './fixtures/plannerFixtures';
import { journeySearchFixture } from './fixtures/journeySearchFixture';
import { twoLegSuggestionFixture } from '../../screens/__tests__/fixtures/transferJourneyFixture';
import type { JourneySearchRequest, StationJourneySearchRequest } from '../../types/planner';

describe('PlannerClient', () => {
  it('searches the loopback planner with a manually entered stop name', async () => {
    const transport = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => stopSearchFixture,
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.searchStops('Nollendorfplatz')).resolves.toEqual(stopSearchFixture);

    expect(transport).toHaveBeenCalledWith(
      'http://localhost:8012/api/planner/stops/search',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Nollendorfplatz', limit: 20 }),
        redirect: 'error',
      }),
    );
  });

  it('submits journey planning with stop IDs and the manually selected service time', async () => {
    const request: JourneySearchRequest = {
      origin_stop_id: 'de:11000:900056102::4',
      destination_stop_id: 'de:11000:900100003::2',
      service_date: '2026-11-03',
      departure_after: '08:00:00',
      direct_limit: 5,
    };
    const transport = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => journeySearchFixture,
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.planJourneys(request)).resolves.toEqual(journeySearchFixture);

    expect(transport).toHaveBeenCalledWith(
      'http://localhost:8012/api/planner/journeys',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(request) }),
    );
  });

  it('exposes stable planner error codes without echoing submitted journey data', async () => {
    const transport = jest.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({
        error: { code: 'service_date_out_of_coverage', message: 'Service date is outside schedule coverage.' },
      }),
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.searchStops('Nollendorfplatz'))
      .rejects.toMatchObject({ name: 'PlannerApiError', code: 'service_date_out_of_coverage' });
  });

  it('rejects API URLs that could contact a LAN or public host', () => {
    expect(() => new PlannerClient({ baseUrl: 'http://192.168.1.20:8012' }))
      .toThrow('Planner API must use loopback only.');
  });

  it('uses a generic typed failure when an error response is malformed', async () => {
    const transport = jest.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => null,
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.searchStops('Nollendorfplatz')).rejects.toMatchObject({
      name: 'PlannerApiError',
      code: 'request_failed',
      message: 'Planner request failed.',
    });
  });

  it('rejects malformed successful stop-search payloads without exposing the payload', async () => {
    const privateValue = 'PRIVATE-STOP-DETAIL';
    const transport = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ...stopSearchFixture,
        matches: [{ ...stopSearchFixture.matches[0], stop_id: privateValue, stop_name: 42 }],
      }),
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.searchStops('Nollendorfplatz')).rejects.toMatchObject({
      name: 'PlannerApiError',
      code: 'invalid_response',
      status: 502,
      message: 'Planner returned an invalid response.',
    });
  });

  it('rejects malformed successful journey payloads', async () => {
    const transport = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ...journeySearchFixture, operation_confirmed: true }),
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.planJourneys({
      origin_stop_id: 'S1',
      destination_stop_id: 'S2',
      service_date: '2026-11-03',
      departure_after: '08:00:00',
      direct_limit: 5,
    })).rejects.toMatchObject({
      name: 'PlannerApiError',
      code: 'invalid_response',
      status: 502,
    });
  });

  it('accepts a well-formed nested transfer suggestion', async () => {
    const payload = {
      ...journeySearchFixture,
      transfer_suggestion: twoLegSuggestionFixture,
    };
    const transport = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response));
    const client = new PlannerClient({ transport });

    await expect(client.planJourneys({
      origin_stop_id: 'S1',
      destination_stop_id: 'S2',
      service_date: '2026-11-03',
      departure_after: '08:00:00',
      direct_limit: 5,
    })).resolves.toEqual(payload);
  });
  describe('station list and station journeys', () => {
    const stationsPayload = {
      snapshot: journeySearchFixture.snapshot,
      stations: [{
        station_id: 'de:11000:900056102',
        name: 'U Nollendorfplatz (Berlin)',
        child_stop_ids: ['de:11000:900056102::4'],
        lines: [{ short_name: 'U2', mode: 'u_bahn', color: '#9C2D91' }],
      }],
    };
    const okTransport = (payload: unknown) => jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response));

    it('getStations parses stations with a GET request', async () => {
      const transport = okTransport(stationsPayload);
      const client = new PlannerClient({ transport });

      await expect(client.getStations()).resolves.toEqual(stationsPayload);

      expect(transport).toHaveBeenCalledWith(
        'http://localhost:8012/api/planner/stations',
        expect.objectContaining({ method: 'GET', redirect: 'error' }),
      );
    });

    it('getStations rejects a line with an unknown mode', async () => {
      const payload = {
        ...stationsPayload,
        stations: [{
          ...stationsPayload.stations[0],
          lines: [{ short_name: 'X1', mode: 'hovercraft', color: null }],
        }],
      };
      const client = new PlannerClient({ transport: okTransport(payload) });

      await expect(client.getStations()).rejects.toMatchObject({
        name: 'PlannerApiError',
        code: 'invalid_response',
        status: 502,
      });
    });

    it('planStationJourneys posts station ids and parses path_stops', async () => {
      const request: StationJourneySearchRequest = {
        origin_station_id: 'de:11000:900056102',
        destination_station_id: 'de:11000:900100003',
        service_date: '2026-11-03',
        departure_after: '08:00:00',
        direct_limit: 5,
      };
      const payload = {
        ...journeySearchFixture,
        direct_journeys: [{
          ...journeySearchFixture.direct_journeys[0],
          path_stops: [
            {
              stop_id: 'de:11000:900056102::4', stop_name: 'U Nollendorfplatz (Berlin)',
              lat: 52.5, lon: 13.35, arrival_time: '08:02:00', departure_time: '08:02:00',
            },
            {
              stop_id: 'de:11000:900100003::2', stop_name: 'S+U Alexanderplatz Bhf (Berlin)',
              lat: null, lon: null, arrival_time: '08:18:30', departure_time: '08:18:30',
            },
          ],
        }],
      };
      const transport = okTransport(payload);
      const client = new PlannerClient({ transport });

      await expect(client.planStationJourneys(request)).resolves.toEqual(payload);

      expect(transport).toHaveBeenCalledWith(
        'http://localhost:8012/api/planner/journeys',
        expect.objectContaining({ method: 'POST', body: JSON.stringify(request) }),
      );
    });

    it('rejects path_stops without stop_id', async () => {
      const payload = {
        ...journeySearchFixture,
        direct_journeys: [{
          ...journeySearchFixture.direct_journeys[0],
          path_stops: [{
            stop_name: 'X', lat: null, lon: null, arrival_time: '08:00:00', departure_time: '08:00:00',
          }],
        }],
      };
      const client = new PlannerClient({ transport: okTransport(payload) });

      await expect(client.planStationJourneys({
        origin_station_id: 'A', destination_station_id: 'B',
        service_date: '2026-11-03', departure_after: '08:00:00', direct_limit: 5,
      })).rejects.toMatchObject({ code: 'invalid_response', status: 502 });
    });

    it('rejects an unknown route_mode on a journey', async () => {
      const payload = {
        ...journeySearchFixture,
        direct_journeys: [{ ...journeySearchFixture.direct_journeys[0], route_mode: 'rocket' }],
      };
      const client = new PlannerClient({ transport: okTransport(payload) });

      await expect(client.planJourneys({
        origin_stop_id: 'S1', destination_stop_id: 'S2',
        service_date: '2026-11-03', departure_after: '08:00:00', direct_limit: 5,
      })).rejects.toMatchObject({ code: 'invalid_response' });
    });

    it('transport rejection becomes network_unavailable', async () => {
      const transport = jest.fn(async () => { throw new TypeError('Network request failed'); });
      const client = new PlannerClient({ transport });

      const failure = await client.getStations().catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(PlannerApiError);
      expect(failure).toMatchObject({
        code: 'network_unavailable',
        message: 'Network request failed',
        status: 0,
      });
    });

    it('does not re-wrap a PlannerApiError thrown by the transport', async () => {
      const original = new PlannerApiError('custom', 'boom', 418);
      const transport = jest.fn(async () => { throw original; });
      const client = new PlannerClient({ transport });

      await expect(client.searchStops('x')).rejects.toBe(original);
    });
  });
});
