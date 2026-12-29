import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BackHandler, Modal, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../App.tsx';
import { FAVORITES_KEY } from '../src/favorites/favorites';
import { weekdayName } from '../src/favorites/weekdays';
import { createTranslator, resolveLocale } from '../src/i18n';
import { directJourneyFixture } from '../src/screens/__tests__/fixtures/journeyFixtures';
import type { StationListResponse } from '../src/types/planner';

// App resolves its language from the host, so expected texts come from the same translator.
const locale = resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale);
const t = createTranslator(locale);
const snapshotDate = new Intl.DateTimeFormat(locale, {
  timeZone: 'Europe/Berlin',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
}).format(new Date(directJourneyFixture.snapshot.downloaded_at));

const stationsResponse: StationListResponse = {
  snapshot: directJourneyFixture.snapshot,
  stations: [
    {
      station_id: 'de:11000:900056102',
      name: 'U Nollendorfplatz (Berlin)',
      child_stop_ids: ['de:11000:900056102::4'],
      lines: [],
    },
    {
      station_id: 'de:11000:900100003',
      name: 'S+U Alexanderplatz Bhf (Berlin)',
      child_stop_ids: ['de:11000:900100003::2'],
      lines: [],
    },
  ],
};

function jsonResponse(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

describe('Expo application entry', () => {
  let fetchSpy: jest.SpyInstance;
  let backHandlers: Parameters<typeof BackHandler.addEventListener>[1][];
  let removeSpies: jest.Mock[];

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.useFakeTimers({ now: new Date('2026-11-03T07:00:00Z') });
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/planner/stations')) return jsonResponse(stationsResponse);
      if (url.endsWith('/api/planner/journeys')) return jsonResponse(directJourneyFixture);
      throw new Error(`unexpected request ${url}`);
    });
    backHandlers = [];
    removeSpies = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      backHandlers.push(handler);
      const remove = jest.fn(() => {
        backHandlers = backHandlers.filter((h) => h !== handler);
      });
      removeSpies.push(remove);
      return { remove };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function pressBack(): boolean | undefined {
    let handled: boolean | undefined;
    act(() => {
      handled = backHandlers[backHandlers.length - 1]({ type: 'hardwareBackPress', timeStamp: Date.now() });
    });
    return handled;
  }

  it('only requests the local station list on start', async () => {
    render(<App />);

    expect(screen.getByText('BERLIN PULSE')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: t('from') }));
    expect(await screen.findByText('U Nollendorfplatz (Berlin)')).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('http://localhost:8012/api/planner/stations');
  });

  it('opens a journey detail and returns to the same results with the back button', async () => {
    const { unmount } = render(<App />);
    fireEvent.press(screen.getByRole('button', { name: t('from') }));
    fireEvent.press(await screen.findByText('U Nollendorfplatz (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('to') }));
    fireEvent.press(await screen.findByText('S+U Alexanderplatz Bhf (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('findJourneys') }));
    expect(await screen.findByText(t('directJourneys'))).toBeTruthy();

    // On the planning screen the system back button is not consumed.
    expect(pressBack()).toBe(false);

    fireEvent.press(screen.getByRole('button', { name: /^U2, S\+U Alexanderplatz/ }));
    expect(screen.getByRole('button', { name: t('back') })).toBeTruthy();
    expect(screen.getByText(t('snapshotLine', { hash: '7c93c04b', date: snapshotDate }))).toBeTruthy();
    expect(screen.queryByText(t('directJourneys'))).toBeNull();

    expect(pressBack()).toBe(true);

    expect(screen.queryByRole('button', { name: t('back') })).toBeNull();
    expect(screen.getByText(t('directJourneys'))).toBeTruthy();
    expect(screen.getByText('U Nollendorfplatz (Berlin)')).toBeTruthy();
    // Stations, the search and its alternatives: going back asks for nothing again.
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    unmount();
    expect(backHandlers).toHaveLength(0);
    expect(removeSpies.every((remove) => remove.mock.calls.length > 0)).toBe(true);
  });

  async function openJourney() {
    render(<App />);
    fireEvent.press(screen.getByRole('button', { name: t('from') }));
    fireEvent.press(await screen.findByText('U Nollendorfplatz (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('to') }));
    fireEvent.press(await screen.findByText('S+U Alexanderplatz Bhf (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('findJourneys') }));
    fireEvent.press(await screen.findByRole('button', { name: /^U2, S\+U Alexanderplatz/ }));
  }

  const press = (name: string) =>
    act(async () => {
      fireEvent.press(screen.getByRole('button', { name }));
    });

  const openModals = () => screen.UNSAFE_getAllByType(Modal).filter((modal) => modal.props.visible !== false);

  it('saves the opened journey on the device, with the stations of its search', async () => {
    await openJourney();
    await press(t('saveJourney'));
    await press(t('save'));

    expect(screen.getByText(t('journeySaved'))).toBeTruthy();
    expect(JSON.parse((await AsyncStorage.getItem(FAVORITES_KEY))!)).toEqual({
      version: 1,
      nextId: 2,
      stations: [],
      journeys: [
        {
          id: 1,
          name: 'U Nollendorfplatz → S+U Alexanderplatz Bhf',
          origin: { stationId: 'de:11000:900056102', name: 'U Nollendorfplatz (Berlin)' },
          destination: { stationId: 'de:11000:900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' },
          lines: [
            {
              agencyId: null,
              mode: 'u_bahn',
              shortName: 'U2',
              directionId: 1,
              headsign: 'S+U Alexanderplatz Bhf (Berlin)',
            },
          ],
          time: '08:02',
          days: [1, 2, 3, 4, 5],
        },
      ],
    });
  });

  it('closes the save form first and only then the journey on the back button', async () => {
    await openJourney();
    await press(t('saveJourney'));

    // While a Modal is open, Android hands the back button to it, not to BackHandler.
    expect(openModals()).toHaveLength(1);
    await act(async () => openModals()[0].props.onRequestClose());
    expect(openModals()).toHaveLength(0);
    expect(screen.getByRole('button', { name: t('saveJourney') })).toBeTruthy();

    expect(pressBack()).toBe(true);
    expect(screen.queryByRole('button', { name: t('saveJourney') })).toBeNull();
  });

  const savedJourneys = async () => JSON.parse((await AsyncStorage.getItem(FAVORITES_KEY))!).journeys;
  const lastSearch = () => JSON.parse(String(fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1][1].body));
  const nameValue = () => screen.UNSAFE_getByType(TextInput).props.value;
  const openResult = () => act(async () => {
    fireEvent.press(screen.getByRole('button', { name: /^U2, / }));
  });

  it('keeps the return when saving it fails', async () => {
    await openJourney();
    await press(t('saveJourney'));
    await press(t('saveWithReturn'));
    await openResult();
    await press(t('saveJourney'));
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full'));

    await press(t('save'));

    expect(screen.getByText(t('notSaved'))).toBeTruthy();
    await press(t('cancel'));
    pressBack();
    expect(screen.getByText(t('chooseReturn'))).toBeTruthy();
    expect(await savedJourneys()).toHaveLength(1);
  });

  it('saves a journey and then its return, and finds both again after a restart', async () => {
    // Not the suggestions: what the return takes from the outbound journey must show.
    const HOME_WORK = 'Home → Work';
    const WORK_HOME = 'Work → Home';
    const DAYS = [1, 2, 3, 4, 5, 6];
    await openJourney();
    await press(t('saveJourney'));
    fireEvent.changeText(screen.UNSAFE_getByType(TextInput), HOME_WORK);
    await press(weekdayName(6, 'long', locale));
    await press(t('saveWithReturn'));

    // Back on the planner, the other way round, searched at once.
    expect(screen.queryByRole('button', { name: t('back') })).toBeNull();
    expect(screen.getByText(t('chooseReturn'))).toBeTruthy();
    expect(screen.queryByText(t('journeySaved'))).toBeNull();
    expect(lastSearch()).toMatchObject({
      origin_station_id: 'de:11000:900100003',
      destination_station_id: 'de:11000:900056102',
      service_date: '2026-11-03',
      departure_after: '17:00:00',
    });

    // Looking at a journey without saving it keeps the return.
    await openResult();
    pressBack();
    expect(screen.getByText(t('chooseReturn'))).toBeTruthy();

    await openResult();
    await press(t('saveJourney'));
    expect(nameValue()).toBe(WORK_HOME);
    const selected = [1, 2, 3, 4, 5, 6, 7].filter(
      (day) => screen.getByRole('button', { name: weekdayName(day, 'long', locale) }).props.accessibilityState.selected,
    );
    expect(selected).toEqual(DAYS);
    expect(screen.queryByRole('button', { name: t('saveWithReturn') })).toBeNull();
    await press(t('save'));
    pressBack();
    expect(screen.queryByText(t('chooseReturn'))).toBeNull();

    expect(await savedJourneys()).toEqual([
      expect.objectContaining({ id: 1, name: HOME_WORK, days: DAYS }),
      expect.objectContaining({
        id: 2,
        name: WORK_HOME,
        origin: { stationId: 'de:11000:900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' },
        destination: { stationId: 'de:11000:900056102', name: 'U Nollendorfplatz (Berlin)' },
        days: DAYS,
      }),
    ]);
    const open = (name: string) => t('openFavorite', { name });
    expect(screen.getByRole('button', { name: open(HOME_WORK) })).toBeTruthy();
    expect(screen.getByRole('button', { name: open(WORK_HOME) })).toBeTruthy();

    screen.unmount();
    render(<App />);
    expect(await screen.findByRole('button', { name: open(WORK_HOME) })).toBeTruthy();
    await press(open(HOME_WORK));
    expect(lastSearch()).toMatchObject({
      origin_station_id: 'de:11000:900056102',
      destination_station_id: 'de:11000:900100003',
      departure_after: '08:00:00',
    });
    expect(screen.getByText(t('directJourneys'))).toBeTruthy();
  });
});

describe('Expo application entry, the way back', () => {
  const journey = directJourneyFixture.direct_journeys[0];
  let responses: (typeof directJourneyFixture)[];
  let fetchSpy: jest.SpyInstance;

  beforeEach(async () => {
    await AsyncStorage.clear();
    responses = [];
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/planner/stations')) return jsonResponse(stationsResponse);
      // The alternatives of a search do not use up the answer of the next search.
      if (String(init?.body).includes('include_alternatives')) return jsonResponse(directJourneyFixture);
      return jsonResponse(responses.shift() ?? directJourneyFixture);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const press = (name: string | RegExp) =>
    act(async () => {
      fireEvent.press(screen.getByRole('button', { name }));
    });

  async function createReturn() {
    render(<App />);
    fireEvent.press(screen.getByRole('button', { name: t('from') }));
    fireEvent.press(await screen.findByText('U Nollendorfplatz (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('to') }));
    fireEvent.press(await screen.findByText('S+U Alexanderplatz Bhf (Berlin)'));
    fireEvent.press(screen.getByRole('button', { name: t('findJourneys') }));
    fireEvent.press(await screen.findByRole('button', { name: /^U2, S\+U Alexanderplatz/ }));
    await press(t('saveJourney'));
    await press(t('saveWithReturn'));
    return JSON.parse(String(fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1][1].body));
  }

  it('searches it on the next chosen day when its time has passed', async () => {
    // Friday 6 November, 19:00 in Berlin: 17:00 has gone, Monday is next.
    jest.useFakeTimers({ now: new Date('2026-11-06T18:00:00Z') });
    responses = [{ ...directJourneyFixture, direct_journeys: [{ ...journey, service_date: '2026-11-06' }] }];

    expect(await createReturn()).toMatchObject({ service_date: '2026-11-09', departure_after: '17:00:00' });
  });

  it('moves the days one later when it departs after midnight', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-03T07:00:00Z') });
    const late = { ...journey, departure_time: '24:10:00', arrival_time: '24:26:00' };
    responses = [directJourneyFixture, { ...directJourneyFixture, direct_journeys: [late] }];
    await createReturn();

    await press(/^U2, /);
    await press(t('saveJourney'));

    const selected = [1, 2, 3, 4, 5, 6, 7].filter(
      (day) => screen.getByRole('button', { name: weekdayName(day, 'long', locale) }).props.accessibilityState.selected,
    );
    expect(selected).toEqual([2, 3, 4, 5, 6]);
  });

  it('says that the saved list could not be read', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-03T07:00:00Z') });
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('blocked'));
    render(<App />);

    expect(await screen.findByRole('alert', { name: t('notRead') })).toBeTruthy();
  });
});
