import { describe, expect, it, vi } from 'vitest'
import { PlannerApiError, PlannerClient } from './plannerClient'
import { boardFixture, boardRowFixture, directJourneyFixture, twoLegSuggestionFixture } from './testFixtures'
import type { StationJourneySearchRequest } from './types'

const STATION_REQUEST: StationJourneySearchRequest = {
  origin_station_id: 'de:11000:900056102',
  destination_station_id: 'de:11000:900100003',
  service_date: '2026-11-03',
  departure_after: '08:00:00',
  direct_limit: 5,
  estimated_transfers: true,
}

describe('PlannerClient', () => {
  it('exposes stable planner error codes without echoing submitted journey data', async () => {
    const transport = vi.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({
        error: { code: 'service_date_out_of_coverage', message: 'Service date is outside schedule coverage.' },
      }),
    } as Response))
    const client = new PlannerClient({ transport })

    await expect(client.planStationJourneys(STATION_REQUEST))
      .rejects.toMatchObject({ name: 'PlannerApiError', code: 'service_date_out_of_coverage' })
  })

  it('rejects API URLs that could contact a LAN or public host', () => {
    expect(() => new PlannerClient({ baseUrl: 'http://192.168.1.20:8012' }))
      .toThrow('Planner API must use loopback only.')
  })

  it('uses a generic typed failure when an error response is malformed', async () => {
    const transport = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => null,
    } as Response))
    const client = new PlannerClient({ transport })

    await expect(client.getStations()).rejects.toMatchObject({
      name: 'PlannerApiError',
      code: 'request_failed',
      message: 'Planner request failed.',
    })
  })

  it('rejects malformed successful station payloads without exposing the payload', async () => {
    const privateValue = 'PRIVATE-STATION-DETAIL'
    const transport = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        snapshot: directJourneyFixture.snapshot,
        stations: [{ station_id: privateValue, name: 42, child_stop_ids: [], lines: [] }],
      }),
    } as Response))
    const client = new PlannerClient({ transport })

    const failure = await client.getStations().catch((error: unknown) => error)

    expect(failure).toMatchObject({
      name: 'PlannerApiError',
      code: 'invalid_response',
      status: 502,
      message: 'Planner returned an invalid response.',
    })
    expect(String((failure as Error).message)).not.toContain(privateValue)
  })

  it('rejects malformed successful journey payloads', async () => {
    const transport = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ...directJourneyFixture, operation_confirmed: true }),
    } as Response))
    const client = new PlannerClient({ transport })

    await expect(client.planStationJourneys(STATION_REQUEST)).rejects.toMatchObject({
      name: 'PlannerApiError',
      code: 'invalid_response',
      status: 502,
    })
  })

  it('accepts a well-formed nested transfer suggestion', async () => {
    const payload = {
      ...directJourneyFixture,
      transfer_suggestion: twoLegSuggestionFixture,
    }
    const transport = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response))
    const client = new PlannerClient({ transport })

    await expect(client.planStationJourneys(STATION_REQUEST)).resolves.toEqual(payload)
  })
  it('checks the later transfer suggestions like the first one', async () => {
    const [leg] = twoLegSuggestionFixture.legs
    const search = (later: unknown) => new PlannerClient({
      transport: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ...directJourneyFixture, later_transfer_suggestions: later }),
      } as Response),
    }).planStationJourneys(STATION_REQUEST)

    await expect(search([twoLegSuggestionFixture])).resolves.toMatchObject({
      later_transfer_suggestions: [twoLegSuggestionFixture],
    })
    for (const bad of [null, {}, [{ ...twoLegSuggestionFixture, legs: [{ ...leg, trip_id: 5 }] }]]) {
      await expect(search(bad)).rejects.toMatchObject({ code: 'invalid_response' })
    }
  })

  const respondWith = (payload: unknown) => vi.fn(async () => (
    { ok: true, status: 200, json: async () => payload } as Response
  ))

  it('asks for the alternatives with the same search', async () => {
    const transport = respondWith({ ...directJourneyFixture, other_ways: [twoLegSuggestionFixture] })

    await expect(new PlannerClient({ transport }).planAlternatives(STATION_REQUEST))
      .resolves.toMatchObject({ other_ways: [twoLegSuggestionFixture] })
    expect(transport).toHaveBeenCalledWith(
      'http://127.0.0.1:8012/api/planner/journeys',
      expect.objectContaining({ body: JSON.stringify({ ...STATION_REQUEST, include_alternatives: true }) }),
    )
  })

  it('checks the other ways and what follows a missed connection', async () => {
    const after = {
      service_date: '2026-11-03', departure_time: '08:20:00', arrival_time: '08:30:00',
      from_stop_id: 'a', from_stop_name: 'A', from_platform_code: null,
      lines: [{ route_short_name: 'S2', route_mode: 's_bahn', route_color: null }],
    }
    const [transfer] = twoLegSuggestionFixture.transfers
    const ways = (missed: unknown) => new PlannerClient({
      transport: respondWith({
        ...directJourneyFixture,
        other_ways: [{ ...twoLegSuggestionFixture, transfers: [{ ...transfer, if_missed: missed }] }],
      }),
    }).planAlternatives(STATION_REQUEST)

    await expect(ways(after)).resolves.toBeTruthy()
    await expect(ways(null)).resolves.toBeTruthy()
    for (const bad of [
      'S2', { ...after, arrival_time: 830 }, { ...after, lines: null }, { ...after, lines: [] },
      { ...after, lines: [{ ...after.lines[0], route_mode: 'boat' }] },
    ]) {
      await expect(ways(bad)).rejects.toMatchObject({ code: 'invalid_response' })
    }
  })

  describe('estimated changes', () => {
    const [transfer] = twoLegSuggestionFixture.transfers
    const after = {
      service_date: '2026-11-03', departure_time: '08:20:00', arrival_time: '08:30:00',
      from_stop_id: 'a', from_stop_name: 'A', from_platform_code: null,
      lines: [{ route_short_name: 'S2', route_mode: 's_bahn', route_color: null }],
    }
    const payloadWith = (transferFields: object, afterFields: object) => ({
      ...directJourneyFixture,
      transfer_suggestion: {
        ...twoLegSuggestionFixture,
        transfers: [{ ...transfer, ...transferFields, if_missed: { ...after, ...afterFields } }],
      },
    })
    const search = (payload: unknown) => new PlannerClient({ transport: respondWith(payload) })
      .planStationJourneys(STATION_REQUEST)

    it.each([
      ['absent, as from an older planner', {}, {}],
      ['null and false', { estimated_transfer_seconds: null }, { has_estimated_transfer: false }],
      ['filled in', { estimated_transfer_seconds: 300 }, { has_estimated_transfer: true }],
    ])('accepts the marks when they are %s', async (_case, transferFields, afterFields) => {
      const payload = payloadWith(transferFields, afterFields)

      await expect(search(payload)).resolves.toEqual(payload)
    })

    it.each([
      ['a textual time of a change', { estimated_transfer_seconds: '300' }, {}],
      ['a time of a change that is not finite', { estimated_transfer_seconds: Number.POSITIVE_INFINITY }, {}],
      ['a textual mark of a way to go on', {}, { has_estimated_transfer: 'yes' }],
      ['a null mark of a way to go on', {}, { has_estimated_transfer: null }],
    ])('rejects %s', async (_case, transferFields, afterFields) => {
      await expect(search(payloadWith(transferFields, afterFields))).rejects.toMatchObject({ code: 'invalid_response' })
    })
  })

  describe('agency and direction of a line', () => {
    const journey = directJourneyFixture.direct_journeys[0]
    const leg = twoLegSuggestionFixture.legs[0]
    const payloadWith = (journeyFields: object, legFields: object) => ({
      ...directJourneyFixture,
      direct_journeys: [{ ...journey, ...journeyFields }],
      transfer_suggestion: { ...twoLegSuggestionFixture, legs: [{ ...leg, ...legFields }] },
    })
    const search = (payload: unknown) => new PlannerClient({
      transport: vi.fn(async () => ({ ok: true, status: 200, json: async () => payload } as Response)),
    }).planStationJourneys(STATION_REQUEST)

    it.each([
      ['absent, as from an older service', {}, {}],
      ['null', { agency_id: null }, { agency_id: null, direction_id: null }],
      ['filled in', { agency_id: '796' }, { agency_id: '796', direction_id: 1 }],
    ])('accepts them %s', async (_case, journeyFields, legFields) => {
      const payload = payloadWith(journeyFields, legFields)

      await expect(search(payload)).resolves.toEqual(payload)
    })

    it.each([
      ['a numeric agency_id on a journey', { agency_id: 5 }, {}],
      ['a numeric agency_id on a leg', {}, { agency_id: 5 }],
      ['a textual direction_id on a journey', { direction_id: '0' }, {}],
      ['a textual direction_id on a leg', {}, { direction_id: '0' }],
    ])('rejects %s', async (_case, journeyFields, legFields) => {
      await expect(search(payloadWith(journeyFields, legFields))).rejects.toMatchObject({
        code: 'invalid_response',
      })
    })
  })

  describe('track of a ride', () => {
    const journey = directJourneyFixture.direct_journeys[0]
    const leg = twoLegSuggestionFixture.legs[0]
    const search = (payload: unknown) => new PlannerClient({ transport: respondWith(payload) })
      .planStationJourneys(STATION_REQUEST)
    const onJourney = (fields: object) => ({
      ...directJourneyFixture, direct_journeys: [{ ...journey, ...fields }],
    })
    const onLeg = (fields: object) => ({
      ...directJourneyFixture,
      transfer_suggestion: { ...twoLegSuggestionFixture, legs: [{ ...leg, ...fields }] },
    })

    it.each([
      ['absent, as from an older service', {}],
      ['null', { shape: null }],
      ['a list of positions', { shape: [[13.35378, 52.49951], [13.41121, 52.52149]] }],
    ])('accepts a shape that is %s', async (_case, fields) => {
      for (const payload of [onJourney(fields), onLeg(fields)]) {
        await expect(search(payload)).resolves.toEqual(payload)
      }
    })

    it.each([
      ['a text', 'line'],
      ['a flat list', [13.3, 52.5]],
      ['a point with one number', [[13.3]]],
      ['a point with three numbers', [[13.3, 52.5, 0]]],
      ['a point with a text', [[13.3, '52.5']]],
      ['a point that is not finite', [[13.3, Number.NaN]]],
    ])('rejects a shape that is %s', async (_case, shape) => {
      for (const payload of [onJourney({ shape }), onLeg({ shape })]) {
        await expect(search(payload)).rejects.toMatchObject({ code: 'invalid_response' })
      }
    })
  })

  describe('station list and station journeys', () => {
    const stationsPayload = {
      snapshot: directJourneyFixture.snapshot,
      stations: [{
        station_id: 'de:11000:900056102',
        name: 'U Nollendorfplatz (Berlin)',
        child_stop_ids: ['de:11000:900056102::4'],
        lines: [{ short_name: 'U2', mode: 'u_bahn', color: '#9C2D91' }],
      }],
    }
    const okTransport = (payload: unknown) => vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response))

    it('getStations parses stations with a GET request', async () => {
      const transport = okTransport(stationsPayload)
      const client = new PlannerClient({ transport })

      await expect(client.getStations()).resolves.toEqual(stationsPayload)

      expect(transport).toHaveBeenCalledWith(
        'http://127.0.0.1:8012/api/planner/stations',
        expect.objectContaining({ method: 'GET', redirect: 'error' }),
      )
    })

    it('getStations accepts the other stops of a joined station, and only as texts', async () => {
      const answer = (extra: object) => new PlannerClient({
        transport: okTransport({ ...stationsPayload, stations: [{ ...stationsPayload.stations[0], ...extra }] }),
      }).getStations()
      const joined = { other_station_ids: ['de:11000:900056103'], other_names: ['U Nollendorfplatz (Berlin) [Bus]'] }

      expect((await answer(joined)).stations[0]).toMatchObject(joined)
      await expect(answer({ other_station_ids: [7] })).rejects.toMatchObject({ code: 'invalid_response' })
      await expect(answer({ other_names: 'x' })).rejects.toMatchObject({ code: 'invalid_response' })
    })

    it('getStations rejects a line with an unknown mode', async () => {
      const payload = {
        ...stationsPayload,
        stations: [{
          ...stationsPayload.stations[0],
          lines: [{ short_name: 'X1', mode: 'hovercraft', color: null }],
        }],
      }
      const client = new PlannerClient({ transport: okTransport(payload) })

      await expect(client.getStations()).rejects.toMatchObject({
        name: 'PlannerApiError',
        code: 'invalid_response',
        status: 502,
      })
    })

    it('planStationJourneys posts station ids and parses path_stops', async () => {
      const request = STATION_REQUEST
      const payload = {
        ...directJourneyFixture,
        direct_journeys: [{
          ...directJourneyFixture.direct_journeys[0],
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
      }
      const transport = okTransport(payload)
      const client = new PlannerClient({ transport })

      await expect(client.planStationJourneys(request)).resolves.toEqual(payload)

      expect(transport).toHaveBeenCalledWith(
        'http://127.0.0.1:8012/api/planner/journeys',
        expect.objectContaining({ method: 'POST', body: JSON.stringify(request) }),
      )
    })

    it('rejects path_stops without stop_id', async () => {
      const payload = {
        ...directJourneyFixture,
        direct_journeys: [{
          ...directJourneyFixture.direct_journeys[0],
          path_stops: [{
            stop_name: 'X', lat: null, lon: null, arrival_time: '08:00:00', departure_time: '08:00:00',
          }],
        }],
      }
      const client = new PlannerClient({ transport: okTransport(payload) })

      await expect(client.planStationJourneys({
        origin_station_id: 'A', destination_station_id: 'B',
        service_date: '2026-11-03', departure_after: '08:00:00', direct_limit: 5, estimated_transfers: true,
      })).rejects.toMatchObject({ code: 'invalid_response', status: 502 })
    })

    it('rejects an unknown route_mode on a journey', async () => {
      const payload = {
        ...directJourneyFixture,
        direct_journeys: [{ ...directJourneyFixture.direct_journeys[0], route_mode: 'rocket' }],
      }
      const client = new PlannerClient({ transport: okTransport(payload) })

      await expect(client.planStationJourneys(STATION_REQUEST)).rejects.toMatchObject({ code: 'invalid_response' })
    })

    it('transport rejection becomes network_unavailable', async () => {
      const transport = vi.fn(async () => { throw new TypeError('Network request failed') })
      const client = new PlannerClient({ transport })

      const failure = await client.getStations().catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(PlannerApiError)
      expect(failure).toMatchObject({
        code: 'network_unavailable',
        message: 'Network request failed',
        status: 0,
      })
    })

    it('does not re-wrap a PlannerApiError thrown by the transport', async () => {
      const original = new PlannerApiError('custom', 'boom', 418)
      const transport = vi.fn(async () => { throw original })
      const client = new PlannerClient({ transport })

      await expect(client.getStations()).rejects.toBe(original)
    })
  })

  it('passes the abort signal of a journey search to the transport', async () => {
    const controller = new AbortController()
    controller.abort()
    const transport = vi.fn(async (_url: string, init: RequestInit): Promise<Response> => {
      expect(init.signal?.aborted).toBe(true)
      throw new DOMException('Aborted', 'AbortError')
    })
    const client = new PlannerClient({ transport })

    await expect(client.planStationJourneys(STATION_REQUEST, controller.signal))
      .rejects.toMatchObject({ code: 'network_unavailable' })
    expect(transport).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    )
  })

  describe('departures of a stop', () => {
    const BOARD_REQUEST = {
      station_id: 'de:11000:900056102', service_date: '2026-11-03', departure_after: '08:00:00',
    }
    const board = (payload: unknown) => (
      new PlannerClient({ transport: respondWith(payload) }).getDepartures(BOARD_REQUEST)
    )

    it('posts the station and the time with the signal, and forbids redirects', async () => {
      const transport = respondWith(boardFixture)
      const { signal } = new AbortController()

      await expect(new PlannerClient({ transport }).getDepartures(BOARD_REQUEST, signal)).resolves.toEqual(boardFixture)
      expect(transport).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8012/api/planner/departures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(BOARD_REQUEST),
        redirect: 'error',
        signal,
      })
    })

    it('accepts a board without rows, and a row without a name, colour, headsign or platform', async () => {
      const empty = { ...boardFixture, within_the_hour: false, rows: [] }
      const bare = {
        ...boardFixture,
        rows: [{ ...boardRowFixture, route_short_name: null, route_color: null, headsign: null, platform_code: null }],
      }

      await expect(board(empty)).resolves.toEqual(empty)
      await expect(board(bare)).resolves.toEqual(bare)
    })

    const [departure] = boardRowFixture.departures
    const without = (record: object, field: string) => (
      Object.fromEntries(Object.entries(record).filter(([key]) => key !== field))
    )
    it.each([
      ...Object.keys(boardFixture).map((field) => [field, without(boardFixture, field)] as const),
      ...Object.keys(boardRowFixture).map((field) => (
        [`rows.${field}`, { ...boardFixture, rows: [without(boardRowFixture, field)] }] as const
      )),
      ...Object.keys(departure).map((field) => [
        `departures.${field}`,
        { ...boardFixture, rows: [{ ...boardRowFixture, departures: [departure, without(departure, field)] }] },
      ] as const),
    ])('refuses an answer without %s', async (_, payload) => {
      await expect(board(payload)).rejects.toMatchObject({ code: 'invalid_response', status: 502 })
    })

    it.each([
      ['an unknown mode', { rows: [{ ...boardRowFixture, route_mode: 'tube' }] }],
      ['a row without departures', { rows: [{ ...boardRowFixture, departures: [] }] }],
      ['a confirmed operation', { operation_confirmed: true }],
    ])('refuses %s', async (_, change) => {
      await expect(board({ ...boardFixture, ...change })).rejects.toMatchObject({ code: 'invalid_response' })
    })

    it.each([
      ...['', 'soon', '08:02', '08:2:00', '08:60:00', '-1:00:00', ' 08:02:00'].map((departure_time) => ({ departure_time })),
      ...['', '20261103', '2026-11-3'].map((service_date) => ({ service_date })),
    ])('refuses a departure that cannot be read: %j', async (change) => {
      const rows = [{ ...boardRowFixture, departures: [departure, { ...departure, ...change }] }]

      await expect(board({ ...boardFixture, rows })).rejects.toMatchObject({ code: 'invalid_response', status: 502 })
    })

    it.each(['8:02:00', '24:00:00', '31:15:59'])('accepts the time %s of a service day', async (departure_time) => {
      const payload = { ...boardFixture, rows: [{ ...boardRowFixture, departures: [{ ...departure, departure_time }] }] }

      await expect(board(payload)).resolves.toEqual(payload)
    })

    it.each([
      [404, async () => ({ detail: 'Not Found' })],
      [405, async () => ({ detail: 'Method Not Allowed' })],
      [404, async () => { throw new SyntaxError('no JSON') }],
    ])('does not take the %i of an older planner for a station that is gone', async (status, json) => {
      const client = new PlannerClient({ transport: async () => ({ ok: false, status, json }) })

      await expect(client.getDepartures(BOARD_REQUEST)).rejects.toMatchObject({ code: 'request_failed', status })
    })
  })

  it.each([
    'http://192.168.1.20:8012', 'https://planner.example', 'http://localhost.example:8012',
  ])('throws for the non-loopback base URL %s', (baseUrl) => {
    expect(() => new PlannerClient({ baseUrl })).toThrow('Planner API must use loopback only.')
  })

  it('forbids redirects on both requests', async () => {
    const transport = vi.fn(async (_url: string, _init: RequestInit) => (
      { ok: false, status: 500, json: async () => null }
    ))
    const client = new PlannerClient({ transport })

    await expect(client.getStations()).rejects.toBeInstanceOf(PlannerApiError)
    await expect(client.planStationJourneys(STATION_REQUEST)).rejects.toBeInstanceOf(PlannerApiError)

    expect(transport.mock.calls.map(([, init]) => init.redirect)).toEqual(['error', 'error'])
  })
})
