import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PlanJourneyScreen } from '../PlanJourneyScreen';
import { PlannerApiError } from '../../api/plannerClient';
import { I18nProvider } from '../../i18n';
import { directJourneyFixture } from './fixtures/journeyFixtures';
import type { JourneySearchResponse, Station, StationListResponse } from '../../types/planner';

// 08:00 in Berlin (CET) on a day inside the fixture coverage 2026-10-15..2026-12-12.
const IN_COVERAGE_NOW = new Date('2026-11-03T07:00:00Z');

const NOLLENDORF: Station = {
  station_id: 'de:11000:900056102',
  name: 'U Nollendorfplatz (Berlin)',
  child_stop_ids: ['de:11000:900056102::4'],
  lines: [{ short_name: 'U2', mode: 'u_bahn', color: null }],
};
const ALEXANDER: Station = {
  station_id: 'de:11000:900100003',
  name: 'S+U Alexanderplatz Bhf (Berlin)',
  child_stop_ids: ['de:11000:900100003::2'],
  lines: [{ short_name: 'U2', mode: 'u_bahn', color: null }],
};
const ZOO: Station = {
  station_id: 'de:11000:900023201',
  name: 'S+U Zoologischer Garten Bhf (Berlin)',
  child_stop_ids: ['de:11000:900023201::1'],
  lines: [],
};

const stationsResponse: StationListResponse = {
  snapshot: directJourneyFixture.snapshot,
  stations: [ALEXANDER, NOLLENDORF, ZOO],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const client = {
    getStations: jest.fn().mockResolvedValue(stationsResponse),
    planStationJourneys: jest.fn().mockResolvedValue(directJourneyFixture),
  };
  const onOpenJourney = jest.fn();
  render(
    <I18nProvider locale="en">
      <PlanJourneyScreen client={client} onOpenJourney={onOpenJourney} />
    </I18nProvider>,
  );
  return { client, onOpenJourney };
}

function startsWith(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}

/**
 * Opens the picker and taps the station row. A field that already shows the same station
 * also matches (through its hint), so the row is the last match: the open list renders last.
 */
async function pickStation(field: 'From' | 'To', station: Station) {
  fireEvent.press(screen.getByRole('button', { name: field }));
  const matches = await screen.findAllByRole('button', { name: startsWith(station.name) });
  fireEvent.press(matches[matches.length - 1]);
}

async function chooseRoute(origin = NOLLENDORF, destination = ALEXANDER) {
  await pickStation('From', origin);
  await pickStation('To', destination);
}

function findButton() {
  return screen.getByRole('button', { name: 'Find journeys' });
}

describe('PlanJourneyScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: IN_COVERAGE_NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('plans a station journey for "Now" and opens the tapped card', async () => {
    const { client, onOpenJourney } = setup();
    expect(client.getStations).toHaveBeenCalledTimes(1);

    await chooseRoute();
    fireEvent.press(findButton());

    expect(client.planStationJourneys).toHaveBeenCalledWith({
      origin_station_id: NOLLENDORF.station_id,
      destination_station_id: ALEXANDER.station_id,
      service_date: '2026-11-03',
      departure_after: '08:00:00',
      direct_limit: 5,
    });
    expect(await screen.findByText('Direct journeys')).toBeTruthy();
    expect(screen.getByText('in 2 min')).toBeTruthy();
    expect(screen.getByText('Schedule snapshot 7c93c04b · 2026-10-18')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: /^U2, S\+U Alexanderplatz/ }));
    expect(onOpenJourney).toHaveBeenCalledWith(
      { kind: 'direct', journey: directJourneyFixture.direct_journeys[0] },
      directJourneyFixture.snapshot,
    );
  });

  it('keeps the schedule notice in a fixed footer outside the scrolling results', async () => {
    setup();
    await chooseRoute();
    fireEvent.press(findButton());
    expect(await screen.findByText('Direct journeys')).toBeTruthy();

    const notice = screen.getByText('A departure is scheduled, but we cannot confirm the service is running.');
    const ancestorTypes: string[] = [];
    for (let node = notice.parent; node; node = node.parent) {
      if (typeof node.type === 'string') ancestorTypes.push(node.type);
    }
    expect(ancestorTypes).not.toContain('RCTScrollView');
    // The results themselves still scroll.
    const heading = screen.getByText('Direct journeys');
    const headingAncestors: string[] = [];
    for (let node = heading.parent; node; node = node.parent) {
      if (typeof node.type === 'string') headingAncestors.push(node.type);
    }
    expect(headingAncestors).toContain('RCTScrollView');
  });

  it('sends the chosen service date and time for "Other time"', async () => {
    const { client } = setup();
    await chooseRoute();

    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.press(findButton());

    expect(client.planStationJourneys).toHaveBeenCalledWith(
      expect.objectContaining({ service_date: '2026-11-04', departure_after: '08:00:00' }),
    );
    expect(await screen.findByText('Direct journeys')).toBeTruthy();
  });

  it('keeps search disabled until two different stations are chosen', async () => {
    const { client } = setup();
    expect(screen.getByRole('button', { name: 'Find journeys', disabled: true })).toBeTruthy();

    await chooseRoute(NOLLENDORF, NOLLENDORF);
    expect(screen.getByRole('button', { name: 'Find journeys', disabled: true })).toBeTruthy();
    fireEvent.press(findButton());
    expect(client.planStationJourneys).not.toHaveBeenCalled();

    await pickStation('To', ALEXANDER);
    expect(screen.getByRole('button', { name: 'Find journeys', disabled: false })).toBeTruthy();
  });

  it('swaps origin and destination and clears the shown results', async () => {
    const { client } = setup();
    await chooseRoute();
    fireEvent.press(findButton());
    expect(await screen.findByText('Direct journeys')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Swap origin and destination' }));
    expect(screen.queryByText('Direct journeys')).toBeNull();

    fireEvent.press(findButton());
    expect(client.planStationJourneys).toHaveBeenLastCalledWith(
      expect.objectContaining({
        origin_station_id: ALEXANDER.station_id,
        destination_station_id: NOLLENDORF.station_id,
      }),
    );
    expect(await screen.findByText('Direct journeys')).toBeTruthy();
  });

  it('shows the searching state and drops an in-flight response after the route changes', async () => {
    const { client } = setup();
    const pending = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(pending.promise);
    await chooseRoute();

    fireEvent.press(findButton());
    expect(screen.getByRole('button', { name: 'Searching…', disabled: true })).toBeTruthy();

    await pickStation('To', ZOO);
    await act(async () => {
      pending.resolve(directJourneyFixture);
    });

    expect(screen.queryByText('Direct journeys')).toBeNull();
    expect(screen.getByRole('button', { name: 'Find journeys', disabled: false })).toBeTruthy();
  });

  it('ignores an in-flight failure after the departure choice changes', async () => {
    const { client } = setup();
    const pending = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(pending.promise);
    await chooseRoute();

    fireEvent.press(findButton());
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    await act(async () => {
      pending.reject(new PlannerApiError('network_unavailable', 'offline', 0));
    });

    expect(screen.queryByText(/local planner is unavailable/)).toBeNull();
  });

  it('clears shown results when the departure choice changes', async () => {
    setup();
    await chooseRoute();
    fireEvent.press(findButton());
    expect(await screen.findByText('Direct journeys')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));

    expect(screen.queryByText('Direct journeys')).toBeNull();
  });

  it('retries loading the station list after a failure', async () => {
    const failingClient = {
      getStations: jest
        .fn()
        .mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'offline', 0))
        .mockResolvedValueOnce(stationsResponse),
      planStationJourneys: jest.fn(),
    };
    render(
      <I18nProvider locale="en">
        <PlanJourneyScreen client={failingClient} onOpenJourney={jest.fn()} />
      </I18nProvider>,
    );

    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    expect(await screen.findByText('The station list is not available right now.')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(ZOO.name)).toBeTruthy();
    expect(failingClient.getStations).toHaveBeenCalledTimes(2);
  });

  it('blocks searching when "Now" is outside the schedule coverage', async () => {
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    const { client } = setup();

    expect(
      await screen.findByText(
        'The current time is outside the available schedule, which runs until December 12, 2026.',
      ),
    ).toBeTruthy();
    await chooseRoute();

    expect(screen.getByRole('button', { name: 'Find journeys', disabled: true })).toBeTruthy();
    fireEvent.press(findButton());
    expect(client.planStationJourneys).not.toHaveBeenCalled();
  });

  it.each([
    [
      'service_date_out_of_coverage',
      'The schedule available runs until December 12, 2026. Update the snapshot to search this date.',
    ],
    ['unsupported_frequency_service', 'This service has no fixed timetable and cannot be planned here.'],
    ['snapshot_unavailable', 'No schedule snapshot is available. Update the snapshot and try again.'],
    ['invalid_request', 'The local planner is unavailable. Is it running on the computer and connected over USB?'],
  ])('maps the %s error to its message', async (code, message) => {
    const { client } = setup();
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError(code, 'server text', 400));
    await chooseRoute();

    fireEvent.press(findButton());

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText('server text')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers a retry that repeats the search when the planner is unreachable', async () => {
    const { client } = setup();
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'offline', 0));
    await chooseRoute();

    fireEvent.press(findButton());
    expect(
      await screen.findByText('The local planner is unavailable. Is it running on the computer and connected over USB?'),
    ).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Direct journeys')).toBeTruthy();
    expect(client.planStationJourneys).toHaveBeenCalledTimes(2);
    expect(client.planStationJourneys.mock.calls[1][0]).toEqual(client.planStationJourneys.mock.calls[0][0]);
  });
});
