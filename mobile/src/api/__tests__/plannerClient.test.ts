import { PlannerClient } from '../plannerClient';
import { stopSearchFixture } from './fixtures/plannerFixtures';
import { journeySearchFixture } from './fixtures/journeySearchFixture';
import { twoLegSuggestionFixture } from '../../screens/__tests__/fixtures/transferJourneyFixture';
import type { JourneySearchRequest } from '../../types/planner';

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
});
