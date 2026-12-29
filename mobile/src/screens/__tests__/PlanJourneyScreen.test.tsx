import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, AppState, ScrollView } from 'react-native';
import { PlanJourneyScreen, type ReturnPlan } from '../PlanJourneyScreen';
import { PlannerApiError } from '../../api/plannerClient';
import { I18nProvider, type Locale } from '../../i18n';
import { FAVORITES_KEY, toggleStation, type FavoriteJourney } from '../../favorites/favorites';
import { useFavorites } from '../../favorites/useFavorites';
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

const noFavorites = {
  alternatives: null,
  onAlternatives: jest.fn(),
  favorites: null,
  favoritesFailed: false,
  updateFavorites: jest.fn(),
  returnPlan: null,
  onReturnEnd: jest.fn(),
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
    planAlternatives: jest.fn().mockResolvedValue(directJourneyFixture),
  };
  const onOpenJourney = jest.fn();
  render(
    <I18nProvider locale="en">
      <PlanJourneyScreen client={client} onOpenJourney={onOpenJourney} {...noFavorites} />
    </I18nProvider>,
  );
  return { client, onOpenJourney };
}

function startsWith(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}

/**
 * Opens the picker and taps the station row. The field is named "From" or, once a station
 * is chosen, "From: <station>". The open list renders last, so the row is the last match.
 */
async function pickStation(field: 'From' | 'To', station: Station) {
  fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${field}(:|$)`) }));
  const matches = await screen.findAllByRole('button', { name: startsWith(station.name) });
  fireEvent.press(matches[matches.length - 1]);
}

async function chooseRoute(origin = NOLLENDORF, destination = ALEXANDER) {
  await pickStation('From', origin);
  await pickStation('To', destination);
}

const PLANNER_UNAVAILABLE = 'The local planner is unavailable. Is it running on the computer and connected over USB?';
const SEARCH_FAILED = 'The planner could not answer this search. Try again.';

function renderWithClient(client: { getStations: jest.Mock; planStationJourneys: jest.Mock; planAlternatives: jest.Mock }) {
  render(
    <I18nProvider locale="en">
      <PlanJourneyScreen client={client} onOpenJourney={jest.fn()} {...noFavorites} />
    </I18nProvider>,
  );
}

function findButton() {
  return screen.getByRole('button', { name: 'Find journeys' });
}

describe('PlanJourneyScreen', () => {
  describe('alternatives', () => {
    const onAlternatives = jest.fn();
    const renderSearch = (client: { getStations: jest.Mock; planStationJourneys: jest.Mock; planAlternatives: jest.Mock }) =>
      render(
        <I18nProvider locale="en">
          <PlanJourneyScreen client={client} onOpenJourney={jest.fn()} {...noFavorites} onAlternatives={onAlternatives} />
        </I18nProvider>,
      );
    const clientWith = (planAlternatives: jest.Mock, found: unknown = directJourneyFixture) => ({
      getStations: jest.fn().mockResolvedValue(stationsResponse),
      planStationJourneys: jest.fn().mockResolvedValue(found),
      planAlternatives,
    });
    const search = async () => {
      fireEvent.press(findButton());
      await act(async () => {});
    };

    it('asks for them after the journeys, with the same search', async () => {
      const slow = deferred<typeof directJourneyFixture>();
      const client = clientWith(jest.fn().mockReturnValue(slow.promise));
      renderSearch(client);
      await chooseRoute();
      onAlternatives.mockClear();
      await search();

      expect(screen.getByText('Direct journeys')).toBeTruthy();
      expect(client.planAlternatives.mock.calls).toEqual(client.planStationJourneys.mock.calls);
      expect(onAlternatives.mock.calls).toEqual([[null]]);
      const full = { ...directJourneyFixture, other_ways: [] };
      await act(async () => slow.resolve(full));
      expect(onAlternatives).toHaveBeenLastCalledWith(full);
    });

    it('drops those of an earlier search', async () => {
      const slow = deferred<typeof directJourneyFixture>();
      renderSearch(clientWith(jest.fn().mockReturnValue(slow.promise)));
      await chooseRoute();
      await search();
      await search();
      onAlternatives.mockClear();
      // Only the second search is still wanted; a change of the form drops that one too.
      fireEvent.press(screen.getByRole('button', { name: 'Swap origin and destination' }));
      await act(async () => slow.resolve(directJourneyFixture));
      expect(onAlternatives.mock.calls).toEqual([[null]]);
    });

    it('keeps the journeys when they fail, and does not ask without a journey', async () => {
      renderSearch(clientWith(jest.fn().mockRejectedValue(new PlannerApiError('request_failed', 'no', 422))));
      await chooseRoute();
      await search();
      expect(screen.getByText('Direct journeys')).toBeTruthy();
      expect(screen.queryByText(SEARCH_FAILED)).toBeNull();
      screen.unmount();

      const client = clientWith(jest.fn(), { ...directJourneyFixture, direct_journeys: [], transfer_suggestion: null });
      renderSearch(client);
      await chooseRoute();
      await search();
      expect(client.planAlternatives).not.toHaveBeenCalled();
    });
  });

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
    expect(screen.getByText('Schedule snapshot 7c93c04b · October 18, 2026')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: /^U2, S\+U Alexanderplatz/ }));
    expect(onOpenJourney).toHaveBeenCalledWith(
      { kind: 'direct', journey: directJourneyFixture.direct_journeys[0], searchedServiceDate: '2026-11-03' },
      directJourneyFixture,
      { origin: NOLLENDORF, destination: ALEXANDER, serviceDate: '2026-11-03' },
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
      planAlternatives: jest.fn(),
    };
    render(
      <I18nProvider locale="en">
        <PlanJourneyScreen client={failingClient} onOpenJourney={jest.fn()} {...noFavorites} />
      </I18nProvider>,
    );

    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    expect(await screen.findByText('The station list is not available right now.')).toBeTruthy();

    const retries = screen.getAllByRole('button', { name: 'Try again' });
    fireEvent.press(retries[retries.length - 1]);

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

  it.each(['internal_error', 'invalid_response', 'request_failed', 'invalid_request', 'something_new'])(
    'shows the generic search failure with a retry for %s',
    async (code) => {
      const { client } = setup();
      client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError(code, 'server text', 500));
      await chooseRoute();

      fireEvent.press(findButton());

      expect(await screen.findByText(SEARCH_FAILED)).toBeTruthy();
      expect(screen.queryByText(PLANNER_UNAVAILABLE)).toBeNull();
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Direct journeys')).toBeTruthy();
      expect(client.planStationJourneys).toHaveBeenCalledTimes(2);
    },
  );

  it('reloads the station list and shows the generic message when a station is not found', async () => {
    const { client } = setup();
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('stop_not_found', 'Stop not found', 404));
    await chooseRoute();

    fireEvent.press(findButton());

    expect(await screen.findByText(SEARCH_FAILED)).toBeTruthy();
    expect(client.getStations).toHaveBeenCalledTimes(2);
  });

  it('shows a station-list failure on the plan screen with a retry, without opening the picker', async () => {
    const client = {
      getStations: jest
        .fn()
        .mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'offline', 0))
        .mockResolvedValueOnce(stationsResponse),
      planStationJourneys: jest.fn(),
      planAlternatives: jest.fn(),
    };
    renderWithClient(client);

    expect(await screen.findByText(PLANNER_UNAVAILABLE)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: 'Other time' })).toBeTruthy();
    expect(screen.queryByText(PLANNER_UNAVAILABLE)).toBeNull();
    expect(client.getStations).toHaveBeenCalledTimes(2);
  });

  it('retries the station list automatically with a growing delay while the planner warms up', async () => {
    const offline = new PlannerApiError('network_unavailable', 'offline', 0);
    const client = {
      getStations: jest
        .fn()
        .mockRejectedValueOnce(offline)
        .mockRejectedValueOnce(offline)
        .mockResolvedValueOnce(stationsResponse),
      planStationJourneys: jest.fn(),
      planAlternatives: jest.fn(),
    };
    renderWithClient(client);
    expect(await screen.findByText(PLANNER_UNAVAILABLE)).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(1_999);
    });
    expect(client.getStations).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(client.getStations).toHaveBeenCalledTimes(2);
    await act(async () => {
      jest.advanceTimersByTime(3_999);
    });
    expect(client.getStations).toHaveBeenCalledTimes(2);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(client.getStations).toHaveBeenCalledTimes(3);
    expect(await screen.findByRole('button', { name: 'Other time' })).toBeTruthy();
    expect(screen.queryByText(PLANNER_UNAVAILABLE)).toBeNull();
  });

  it('stops retrying automatically after about 90 seconds but keeps the manual retry', async () => {
    const client = {
      getStations: jest.fn().mockRejectedValue(new PlannerApiError('network_unavailable', 'offline', 0)),
      planStationJourneys: jest.fn(),
      planAlternatives: jest.fn(),
    };
    renderWithClient(client);
    expect(await screen.findByText(PLANNER_UNAVAILABLE)).toBeTruthy();

    for (let second = 0; second < 300; second += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1_000);
      });
    }
    const automaticCalls = client.getStations.mock.calls.length;
    expect(automaticCalls).toBeGreaterThan(4);
    expect(automaticCalls).toBeLessThan(10);

    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(client.getStations).toHaveBeenCalledTimes(automaticCalls + 1);
  });

  it('reloads the station list when a journey response comes from another snapshot', async () => {
    const { client } = setup();
    client.planStationJourneys.mockResolvedValueOnce({
      ...directJourneyFixture,
      snapshot: { ...directJourneyFixture.snapshot, schedule_hash: 'ffffffff' },
    });
    await chooseRoute();

    fireEvent.press(findButton());

    expect(await screen.findByText('Direct journeys')).toBeTruthy();
    expect(client.getStations).toHaveBeenCalledTimes(2);
  });

  it('does not reload the station list when the journey snapshot matches', async () => {
    const { client } = setup();
    await chooseRoute();

    fireEvent.press(findButton());

    expect(await screen.findByText('Direct journeys')).toBeTruthy();
    expect(client.getStations).toHaveBeenCalledTimes(1);
  });

  it('reloads the station list when the app becomes active, at most once per 10 minutes', async () => {
    const listeners: ((state: string) => void)[] = [];
    // Swapped by hand: restoring a spy would also drop the preset's own AppState mock.
    const original = AppState.addEventListener;
    AppState.addEventListener = ((_: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never;
    try {
      const { client } = setup();
      expect(await screen.findByRole('button', { name: 'Other time' })).toBeTruthy();
      const becomeActive = async () => {
        await act(async () => {
          listeners.forEach((listener) => listener('active'));
        });
      };

      await becomeActive();
      expect(client.getStations).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      await becomeActive();
      expect(client.getStations).toHaveBeenCalledTimes(2);

      await becomeActive();
      expect(client.getStations).toHaveBeenCalledTimes(2);
    } finally {
      AppState.addEventListener = original;
    }
  });

  it('offers a retry on the out-of-coverage alert that reloads the station list', async () => {
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    const { client } = setup();
    expect(await screen.findByText(/outside the available schedule/)).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    await act(async () => {});
    expect(client.getStations).toHaveBeenCalledTimes(2);
  });

  it('shows a localized "Scheduled times" subtitle under the title', () => {
    setup();
    expect(screen.getByText('Scheduled times')).toBeTruthy();
  });
});

describe('PlanJourneyScreen saved stations', () => {
  const STAR = `Show ${NOLLENDORF.name} first in the list`;
  const NOT_SAVED = 'This could not be saved on this device.';
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    jest.useFakeTimers({ now: IN_COVERAGE_NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** The screen with the real favourites, kept in the mocked storage. */
  function renderStored(stations = stationsResponse.stations) {
    const client = {
      getStations: jest.fn().mockResolvedValue({ ...stationsResponse, stations }),
      planStationJourneys: jest.fn().mockResolvedValue(directJourneyFixture),
      planAlternatives: jest.fn(),
    };
    function Stored() {
      const { favorites, failed, update } = useFavorites();
      return (
        <PlanJourneyScreen
          alternatives={null}
          onAlternatives={jest.fn()}
          client={client}
          onOpenJourney={jest.fn()}
          favorites={favorites}
          favoritesFailed={failed}
          updateFavorites={update}
          returnPlan={null}
          onReturnEnd={jest.fn()}
        />
      );
    }
    render(
      <I18nProvider locale="en">
        <Stored />
      </I18nProvider>,
    );
    return { client };
  }

  const star = () => screen.getByRole('button', { name: STAR });
  const pressStar = () =>
    act(async () => {
      fireEvent.press(star());
    });
  const savedStations = async () => JSON.parse((await AsyncStorage.getItem(FAVORITES_KEY))!).stations;

  it('saves and removes the chosen station, keeping the shown results', async () => {
    renderStored();
    await chooseRoute();
    fireEvent.press(findButton());
    expect(await screen.findByText('Direct journeys')).toBeTruthy();

    await pressStar();
    expect(await savedStations()).toEqual([NOLLENDORF.station_id]);
    expect(star().props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText('Direct journeys')).toBeTruthy();

    await pressStar();
    expect(await savedStations()).toEqual([]);
    expect(star().props.accessibilityState).toMatchObject({ selected: false });
  });

  it('keeps the star of a stop that was joined to another station, and removes it from there', async () => {
    await AsyncStorage.setItem(
      FAVORITES_KEY,
      JSON.stringify({ version: 1, nextId: 1, journeys: [], stations: ['de:old', ZOO.station_id] }),
    );
    const joined = { ...NOLLENDORF, other_station_ids: ['de:old'] };
    renderStored([ALEXANDER, joined, ZOO]);
    await pickStation('From', joined);
    expect(star().props.accessibilityState).toMatchObject({ selected: true });

    await pressStar();

    expect(star().props.accessibilityState).toMatchObject({ selected: false });
    expect(await savedStations()).toEqual([ZOO.station_id]);
  });

  it('keeps a running search when a station is starred', async () => {
    const { client } = renderStored();
    const pending = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(pending.promise);
    await chooseRoute();
    fireEvent.press(findButton());

    await pressStar();
    await act(async () => {
      pending.resolve(directJourneyFixture);
    });

    expect(screen.getByText('Direct journeys')).toBeTruthy();
  });

  it('takes the star failure away after any later save, also one made elsewhere', async () => {
    const client = { getStations: jest.fn().mockResolvedValue(stationsResponse), planStationJourneys: jest.fn(), planAlternatives: jest.fn() };
    let store!: ReturnType<typeof useFavorites>['update'];
    function Stored() {
      const { favorites, failed, update } = useFavorites();
      store = update;
      return (
        <PlanJourneyScreen
          {...noFavorites}
          client={client}
          onOpenJourney={jest.fn()}
          favorites={favorites}
          updateFavorites={update}
        />
      );
    }
    render(
      <I18nProvider locale="en">
        <Stored />
      </I18nProvider>,
    );
    await chooseRoute();
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full'));
    await pressStar();
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();

    await act(async () => {
      await store((current) => toggleStation(current, ZOO.station_id));
    });

    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it('says and announces each failed save, until one works', async () => {
    renderStored();
    await chooseRoute();
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full')).mockRejectedValueOnce(new Error('full'));

    await pressStar();
    expect(screen.getByRole('alert', { name: NOT_SAVED })).toBeTruthy();
    await pressStar();
    expect(announce.mock.calls).toEqual([[NOT_SAVED], [NOT_SAVED]]);

    await pressStar();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });
});


const COMMUTE: FavoriteJourney = {
  id: 1,
  name: 'Home → Work',
  origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
  destination: { stationId: ALEXANDER.station_id, name: ALEXANDER.name },
  lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
  time: '08:02',
  days: [1],
};
const seed = (journeys: FavoriteJourney[] = [COMMUTE]) =>
  AsyncStorage.setItem(FAVORITES_KEY, JSON.stringify({ version: 1, nextId: 9, journeys, stations: [] }));
const RETURN: ReturnPlan = {
  origin: ALEXANDER,
  destination: NOLLENDORF,
  serviceDate: '2026-11-05',
  time: '17:00',
  name: 'Work → Home',
  days: [1],
};
const HINT = 'Now choose the return journey. You can change the time.';

type Client = { getStations: jest.Mock; planStationJourneys: jest.Mock; planAlternatives: jest.Mock };

/** The screen with the real favourites and a return plan that the test controls. */
function renderPlanner({ returnPlan = null as ReturnPlan | null, locale = 'en' as Locale, strict = false, client = {
  getStations: jest.fn().mockResolvedValue(stationsResponse),
  planStationJourneys: jest.fn().mockResolvedValue(directJourneyFixture),
  planAlternatives: jest.fn(),
} as Client } = {}) {
  const onReturnEnd = jest.fn();
  function Stored({ plan }: { plan: ReturnPlan | null }) {
    const { favorites, failed, update } = useFavorites();
    return (
      <PlanJourneyScreen
        alternatives={null}
        onAlternatives={jest.fn()}
        client={client}
        onOpenJourney={jest.fn()}
        favorites={favorites}
        favoritesFailed={failed}
        updateFavorites={update}
        returnPlan={plan}
        onReturnEnd={onReturnEnd}
      />
    );
  }
  const element = (plan: ReturnPlan | null) => {
    const tree = (
      <I18nProvider locale={locale}>
        <Stored plan={plan} />
      </I18nProvider>
    );
    return strict ? <React.StrictMode>{tree}</React.StrictMode> : tree;
  };
  const view = render(element(returnPlan));
  const setPlan = (plan: ReturnPlan | null) =>
    act(async () => {
      view.rerender(element(plan));
    });
  return { client, onReturnEnd, setPlan };
}

const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
  });
const OPEN = 'Find journeys for Home → Work';
const loaded = async () => expect(await screen.findByRole('button', { name: 'Other time' })).toBeTruthy();
const field = (name: string) => screen.queryByRole('button', { name });

describe('PlanJourneyScreen saved journeys', () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    jest.useFakeTimers({ now: IN_COVERAGE_NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens a saved journey: fills both stations and searches from now', async () => {
    await seed();
    const { client, onReturnEnd } = renderPlanner();
    await loaded();
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));

    await press(OPEN);

    expect(field(`From: ${NOLLENDORF.name}`)).toBeTruthy();
    expect(field(`To: ${ALEXANDER.name}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Now' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(client.planStationJourneys.mock.calls).toEqual([
      [
        {
          origin_station_id: NOLLENDORF.station_id,
          destination_station_id: ALEXANDER.station_id,
          service_date: '2026-11-03',
          departure_after: '08:00:00',
          direct_limit: 5,
        },
      ],
    ]);
    expect(screen.getByText('Direct journeys')).toBeTruthy();
    expect(onReturnEnd).toHaveBeenCalled();
  });

  it('ignores the late answer of the search that opening replaced', async () => {
    await seed();
    const { client } = renderPlanner();
    const old = deferred<JourneySearchResponse>();
    const fresh = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    await loaded();
    await chooseRoute(ZOO, ALEXANDER);
    fireEvent.press(findButton());

    await press(OPEN);
    await act(async () => old.resolve(directJourneyFixture));

    expect(screen.queryByText('Direct journeys')).toBeNull();
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeTruthy();
    await act(async () => fresh.resolve(directJourneyFixture));
    expect(screen.getByText('Direct journeys')).toBeTruthy();
  });

  it('only fills the stations when today is outside the schedule', async () => {
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    await seed();
    const { client } = renderPlanner();
    await loaded();

    await press(OPEN);

    expect(field(`From: ${NOLLENDORF.name}`)).toBeTruthy();
    expect(field(`To: ${ALEXANDER.name}`)).toBeTruthy();
    expect(screen.getByText(/outside the available schedule/)).toBeTruthy();
    expect(client.planStationJourneys).not.toHaveBeenCalled();
  });

  it('cannot open while the station list is loading', async () => {
    await seed();
    const client = { getStations: jest.fn().mockReturnValue(new Promise(() => {})), planStationJourneys: jest.fn(), planAlternatives: jest.fn() };
    renderPlanner({ client });

    const open = await screen.findByRole('button', { name: OPEN });
    expect(open.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('moves the accessibility focus to the first station field when the last journey is deleted', async () => {
    await seed();
    renderPlanner();
    await loaded();

    await press('Delete Home → Work');
    await press('Delete');

    expect(screen.queryByText('Saved journeys')).toBeNull();
    expect(focus).toHaveBeenCalledTimes(1);
    const [target, kind] = focus.mock.calls[0] as unknown as [{ props: { accessibilityLabel: string } }, string];
    expect([target.props.accessibilityLabel, kind]).toEqual(['From', 'focus']);
  });

  it.each([false, true])('applies a return plan once (strict mode: %s)', async (strict) => {
    const { client, setPlan } = renderPlanner({ strict });
    await loaded();

    await setPlan(RETURN);

    expect(field(`From: ${ALEXANDER.name}`)).toBeTruthy();
    expect(field(`To: ${NOLLENDORF.name}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Other time' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'Other time 17:00' })).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(screen.getByText('Direct journeys')).toBeTruthy();
    expect(announce.mock.calls).toEqual([[HINT]]);

    await setPlan(RETURN);

    expect(client.planStationJourneys.mock.calls).toEqual([
      [expect.objectContaining({
        origin_station_id: ALEXANDER.station_id,
        destination_station_id: NOLLENDORF.station_id,
        service_date: '2026-11-05',
        departure_after: '17:00:00',
      })],
    ]);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('applies a second return plan that has the same values', async () => {
    const { client, setPlan } = renderPlanner();
    await loaded();

    await setPlan(RETURN);
    await setPlan({ ...RETURN });

    expect(client.planStationJourneys).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it('keeps the hint when the search for the return fails', async () => {
    const { client, setPlan } = renderPlanner();
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'offline', 0));
    await loaded();

    await setPlan(RETURN);

    expect(screen.getByText(PLANNER_UNAVAILABLE)).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
  });

  it.each([
    ['choosing a station', () => pickStation('To', ZOO)],
    ['swapping', () => press('Swap origin and destination')],
    ['opening a saved journey', () => press(OPEN)],
  ])('ends the return on %s', async (_, leave) => {
    await seed();
    const { onReturnEnd, setPlan } = renderPlanner();
    await loaded();
    await setPlan(RETURN);
    expect(onReturnEnd).not.toHaveBeenCalled();

    await leave();

    expect(onReturnEnd).toHaveBeenCalled();
  });

  it('keeps the return when only the time changes, and drops the hint without a plan', async () => {
    const { onReturnEnd, setPlan } = renderPlanner();
    await loaded();
    await setPlan(RETURN);

    fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.press(screen.getByRole('button', { name: 'Now' }));
    expect(onReturnEnd).not.toHaveBeenCalled();
    expect(screen.getByText(HINT)).toBeTruthy();

    await setPlan(null);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it.each([
    [
      'de',
      'Gespeicherte Strecken',
      'Verbindungen für Home → Work suchen',
      'Home → Work löschen?',
      'Wähle jetzt den Rückweg. Du kannst die Uhrzeit ändern.',
    ],
    [
      'pt',
      'Trajetos salvos',
      'Buscar viagens de Home → Work',
      'Apagar Home → Work?',
      'Agora escolha a viagem de volta. Você pode mudar o horário.',
    ],
  ] as const)('shows the saved-journey texts in %s', async (locale, title, open, question, hint) => {
    await seed();
    renderPlanner({ locale, returnPlan: RETURN });

    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByRole('button', { name: open })).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    await press(locale === 'de' ? 'Home → Work löschen' : 'Apagar Home → Work');
    expect(screen.getByText(question)).toBeTruthy();
    // And of the star, beside a chosen station.
    await press(locale === 'de' ? 'Abbrechen' : 'Cancelar');
    await press(open);
    const star = locale === 'de' ? 'zuerst in der Liste zeigen' : 'primeiro na lista';
    expect(screen.getAllByRole('button', { name: new RegExp(star) })).toHaveLength(2);
  });
});

describe('PlanJourneyScreen bringing results into view', () => {
  let scrollTo: jest.SpyInstance;

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    jest.useFakeTimers({ now: IN_COVERAGE_NOW });
    scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo(): void }, 'scrollTo');
  });

  afterEach(() => {
    scrollTo.mockRestore();
    jest.useRealTimers();
  });

  /** What React Native reports when the area under the form is laid out; all zero while hidden. */
  const layout = (y: number, width = 360) =>
    fireEvent(screen.getByTestId('results-area'), 'layout', {
      nativeEvent: { layout: { x: 0, y, width, height: width && 200 } },
    });

  it('scrolls to the hint once per return plan, when its search has settled', async () => {
    const { client, setPlan } = renderPlanner();
    const pending = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(pending.promise);
    await loaded();
    await setPlan(RETURN);

    // Too early: without the results there may not be enough to scroll.
    layout(500);
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => pending.resolve(directJourneyFixture));
    // Still hidden under the detail.
    layout(0, 0);
    expect(scrollTo).not.toHaveBeenCalled();
    layout(640);
    expect(scrollTo.mock.calls).toEqual([[{ y: 640, animated: true }]]);

    layout(700);
    fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));
    layout(720);
    fireEvent.press(findButton());
    await act(async () => {});
    layout(740);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    await setPlan({ ...RETURN });
    layout(800);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('scrolls to the hint also when the search for the return fails', async () => {
    const { client, setPlan } = renderPlanner();
    client.planStationJourneys.mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'offline', 0));
    await loaded();
    await setPlan(RETURN);

    layout(640);

    expect(scrollTo.mock.calls).toEqual([[{ y: 640, animated: true }]]);
  });

  it('scrolls to the results once per opening of a saved journey', async () => {
    await seed();
    renderPlanner();
    await loaded();

    await press(OPEN);
    layout(900);
    layout(950);
    expect(scrollTo.mock.calls).toEqual([[{ y: 900, animated: true }]]);

    await press(OPEN);
    layout(910);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('does not scroll once the person has started to', async () => {
    await seed();
    const { client } = renderPlanner();
    const pending = deferred<JourneySearchResponse>();
    client.planStationJourneys.mockReturnValueOnce(pending.promise);
    await loaded();
    await press(OPEN);

    let node = screen.getByTestId('results-area').parent;
    while (node && !node.props.onScrollBeginDrag) node = node.parent;
    act(() => node!.props.onScrollBeginDrag());
    await act(async () => pending.resolve(directJourneyFixture));
    layout(900);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not scroll for a search with the button, also one that replaced an opening', async () => {
    await seed();
    const { client } = renderPlanner();
    client.planStationJourneys.mockReturnValueOnce(new Promise(() => {}));
    await loaded();
    await press(OPEN);
    fireEvent.press(screen.getByRole('button', { name: 'Swap origin and destination' }));

    fireEvent.press(findButton());
    await act(async () => {});
    layout(900);

    expect(screen.getByText('Direct journeys')).toBeTruthy();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves the position when opening cannot search', async () => {
    jest.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    await seed();
    renderPlanner();
    await loaded();

    await press(OPEN);
    layout(900);

    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('PlanJourneyScreen when the saved list cannot be read', () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    jest.useFakeTimers({ now: IN_COVERAGE_NOW });
  });

  it.each<[Locale, string]>([
    ['en', 'Your saved journeys could not be read. Close the app and open it again.'],
    ['de', 'Deine gespeicherten Strecken konnten nicht gelesen werden. Schließe die App und öffne sie wieder.'],
    ['pt', 'Não foi possível ler seus trajetos salvos. Feche o app e abra de novo.'],
  ])('says and announces it in %s, instead of looking like it loads', async (locale, text) => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('blocked'));
    renderPlanner({ locale });

    expect(await screen.findByRole('alert', { name: text })).toBeTruthy();
    expect(announce.mock.calls).toEqual([[text]]);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  it('says nothing while the list loads or once it is read', async () => {
    await seed();
    renderPlanner();

    expect(screen.queryByText(/could not be read/)).toBeNull();
    expect(await screen.findByRole('button', { name: OPEN })).toBeTruthy();
    expect(screen.queryByText(/could not be read/)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });
});
