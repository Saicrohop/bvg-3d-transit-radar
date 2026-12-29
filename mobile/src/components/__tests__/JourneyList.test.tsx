import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { JourneyList, formatGtfsTime } from '../JourneyList';
import { I18nProvider, type Locale } from '../../i18n';
import type { JourneySearchResponse, ScheduledJourney, Station, TransferSuggestion } from '../../types/planner';

// 2026-12-11 21:45 Berlin (UTC+1)
const NOW = new Date('2026-12-11T20:45:00Z');

const journey = (over: Partial<ScheduledJourney> = {}): ScheduledJourney => ({
  trip_id: 't1',
  route_id: 'r1',
  route_short_name: 'U2',
  trip_headsign: 'Pankow',
  direction_id: 0,
  service_date: '2026-12-11',
  origin_stop_id: 'a',
  origin_stop_name: 'A',
  origin_platform_code: '2',
  destination_stop_id: 'b',
  destination_stop_name: 'B',
  departure_time: '21:48:00',
  arrival_time: '22:04:00',
  duration_seconds: 960,
  route_mode: 'u_bahn',
  route_color: null,
  path_stops: [],
  operation_confirmed: false,
  ...over,
});

const leg = (name: string) => ({
  trip_id: name,
  route_id: name,
  route_short_name: name,
  trip_headsign: null,
  from_stop_id: 'a',
  from_stop_name: 'A',
  to_stop_id: 'b',
  to_stop_name: 'B',
  departure_time: '21:50:00',
  arrival_time: '22:10:00',
  duration_seconds: 1200,
  route_mode: 'u_bahn' as const,
  route_color: null,
  path_stops: [],
});

const suggestion = (legs: string[]): TransferSuggestion => ({
  service_date: '2026-12-11',
  departure_time: '21:50:00',
  arrival_time: '22:40:00',
  duration_seconds: 3000,
  legs: legs.map(leg),
  transfers: [],
  operation_confirmed: false,
});

const response = (over: Partial<JourneySearchResponse> = {}): JourneySearchResponse => ({
  snapshot: {
    schedule_hash: 'abcdef0123456789',
    downloaded_at: '2026-10-18T10:00:00Z',
    calendar_min_date: '2026-10-01',
    calendar_max_date: '2026-12-12',
  },
  operation_confirmed: false,
  operation_message: '',
  direct_journeys: [journey()],
  transfer_suggestion: null,
  ...over,
});

function renderList(
  r: JourneySearchResponse,
  onOpen = jest.fn(),
  locale: Locale = 'en',
  now: Date = NOW,
  searchedDepartureAfter = '21:45:00',
  searchedServiceDate = '2026-12-11',
  origin: Station = { station_id: 'a', name: 'A', child_stop_ids: [], lines: [] },
  alternatives: JourneySearchResponse | null = null,
) {
  render(
    <I18nProvider locale={locale}>
      <JourneyList
        response={r}
        alternatives={alternatives}
        origin={origin}
        now={now}
        searchedServiceDate={searchedServiceDate}
        searchedDepartureAfter={searchedDepartureAfter}
        onOpen={onOpen}
      />
    </I18nProvider>,
  );
  return onOpen;
}

describe('JourneyList', () => {
  it('says where to board when it is not at the main stop of the station', () => {
    const origin = { station_id: 'de:3', name: 'S+U Alexanderplatz Bhf (Berlin)', child_stop_ids: [], lines: [], other_station_ids: ['de:5'] };
    const tram = { origin_stop_id: 'de:5::1', origin_stop_name: 'U Alexanderplatz (Berlin) [Tram]' };
    renderList(
      response({ direct_journeys: [journey(tram), journey({ trip_id: 't2', origin_stop_id: 'de:3::2' })] }),
      undefined, 'en', NOW, undefined, undefined, origin,
    );
    expect(screen.getByText('21:48 → 22:04 · 16 min · from U Alexanderplatz [Tram] · Platform 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: /, from U Alexanderplatz \[Tram\], / })).toBeTruthy();
    expect(screen.getByText('21:48 → 22:04 · 16 min · Platform 2')).toBeTruthy();
  });

  it('shows the scheduled countdown, times, platform and duration', () => {
    renderList(response());
    expect(screen.getByText('in 3 min')).toBeTruthy();
    expect(screen.getByText('21:48 → 22:04 · 16 min · Platform 2')).toBeTruthy();
    expect(screen.getByText('→ Pankow')).toBeTruthy();
    expect(screen.getByText('U2')).toBeTruthy();
  });

  it('exposes a full accessible label with the scheduled wording', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '21:50:00' })] }));
    expect(screen.getByRole('button', { name: /departs in 5 minutes, scheduled time/ })).toBeTruthy();
  });

  it('dims departed cards but keeps them', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '21:30:00' })] }));
    expect(screen.getByText('departed (scheduled)')).toBeTruthy();
    const card = screen.getByRole('button');
    expect(StyleSheet.flatten(card.props.style).opacity).toBe(0.5);
  });

  it('shows no countdown for another day', () => {
    renderList(response({ direct_journeys: [journey({ service_date: '2026-12-12' })] }));
    expect(screen.queryByText(/in \d+ min/)).toBeNull();
    expect(screen.queryByText('now')).toBeNull();
    expect(screen.queryByText('departed (scheduled)')).toBeNull();
  });

  it('marks times past midnight with +1', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '24:05:00', arrival_time: '24:20:00' })] }));
    expect(screen.getByText(/00:05 \+1 → 00:20 \+1/)).toBeTruthy();
  });

  it.each([
    ['a single-leg suggestion', suggestion(['U2'])],
    ['no suggestion', null],
  ])('says nothing about transfers next to direct journeys when there is %s', (_, transferSuggestion) => {
    renderList(response({ transfer_suggestion: transferSuggestion }));
    expect(screen.getByText('Direct journeys')).toBeTruthy();
    expect(screen.queryByText('One suggestion with a transfer, not a complete list')).toBeNull();
    expect(screen.queryByText(/transfer/i)).toBeNull();
  });

  it('shows a transfer suggestion with all leg chips and opens it', () => {
    const s = suggestion(['U2', 'U6']);
    const onOpen = renderList(response({ transfer_suggestion: s }));
    expect(screen.getByText('One suggestion with a transfer, not a complete list')).toBeTruthy();
    expect(screen.getByText('U6')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /U2, U6/ }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'transfer', suggestion: s, searchedServiceDate: '2026-12-11' });
  });

  it('opens a direct journey on press', () => {
    const j = journey();
    const onOpen = renderList(response({ direct_journeys: [j] }));
    fireEvent.press(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'direct', journey: j, searchedServiceDate: '2026-12-11' });
  });

  it('empty with a transfer suggestion shows noDirectButTransfer', () => {
    renderList(response({ direct_journeys: [], transfer_suggestion: suggestion(['U2', 'U6']) }));
    expect(screen.getByText('No direct journey. With a transfer (not a complete list):')).toBeTruthy();
    expect(screen.getByText('U6')).toBeTruthy();
  });

  it('lists the next journeys with a transfer and opens the one pressed', () => {
    const second = { ...suggestion(['U2', 'S1']), departure_time: '21:58:00', arrival_time: '22:14:00' };
    const onOpen = renderList(response({
      direct_journeys: [],
      transfer_suggestion: suggestion(['U2', 'U6']),
      later_transfer_suggestions: [second, suggestion(['U2'])],
    }));
    expect(screen.getAllByRole('button')).toHaveLength(2);
    fireEvent.press(screen.getByRole('button', { name: /U2, S1, 21:58 → 22:14/ }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'transfer', suggestion: second, searchedServiceDate: '2026-12-11' });
  });

  it.each([
    ['next to journeys with a transfer', { direct_journeys: [], transfer_suggestion: suggestion(['U2', 'U6']) }],
    ['next to direct journeys', {}],
  ])('lists the other ways apart, %s', (_, found) => {
    const way = { ...suggestion(['U3', 'U5']), arrival_time: '22:47:00' };
    const r = response(found);
    const onOpen = jest.fn();
    renderList(r, onOpen, 'en', NOW, '21:45:00', '2026-12-11', undefined, { ...r, other_ways: [way, suggestion(['M19'])] });

    expect(screen.getByRole('header', { name: 'Other ways, by other lines' })).toBeTruthy();
    expect(screen.queryByText('M19')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: /^U3, U5/ }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'transfer', suggestion: way, searchedServiceDate: '2026-12-11' });
  });

  it('empty with nothing names the 4-hour transfer window without claiming there is no route', () => {
    renderList(response({ direct_journeys: [] }));
    expect(
      screen.getByText(
        'No direct journey after 21:45, and no transfer suggestion arriving within 4 hours. ' +
          'This does not mean there is no route or that a service is cancelled.',
      ),
    ).toBeTruthy();
  });

  it('empty state names the searched time, not the current time', () => {
    // 14:12 Berlin now, but the user searched for 18:30.
    renderList(response({ direct_journeys: [] }), jest.fn(), 'en', new Date('2026-12-11T13:12:00Z'), '18:30:00');
    expect(screen.getByText(/after 18:30,/)).toBeTruthy();
    expect(screen.queryByText(/14:12/)).toBeNull();
  });

  it('sorts direct journeys by departure', () => {
    renderList(
      response({
        direct_journeys: [
          journey({ trip_id: 'late', trip_headsign: 'Late', departure_time: '22:00:00' }),
          journey({ trip_id: 'early', trip_headsign: 'Early', departure_time: '21:50:00' }),
        ],
      }),
    );
    const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    expect(labels[0]).toMatch(/Early/);
    expect(labels[1]).toMatch(/Late/);
  });

  it('sorts by absolute departure and counts down a previous-day night trip', () => {
    // 00:30 Berlin on 2026-12-11: the 2026-12-10 trip at 24:40 leaves at 00:40, before 05:10.
    renderList(
      response({
        direct_journeys: [
          journey({ trip_id: 'early', trip_headsign: 'Early', departure_time: '05:10:00', arrival_time: '05:30:00' }),
          journey({
            trip_id: 'night',
            trip_headsign: 'Night',
            service_date: '2026-12-10',
            departure_time: '24:40:00',
            arrival_time: '25:00:00',
          }),
        ],
      }),
      jest.fn(),
      'en',
      new Date('2026-12-10T23:30:00Z'),
      '00:30:00',
    );
    const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    expect(labels[0]).toMatch(/Night/);
    expect(labels[1]).toMatch(/Early/);
    expect(screen.getByText('in 10 min')).toBeTruthy();
    // Shown on the searched day, so no "+1" marker.
    expect(screen.getByText(/^00:40 → 01:00 ·/)).toBeTruthy();
  });

  it('shows a localized mode name when a line has no short name', () => {
    renderList(response({ direct_journeys: [journey({ route_short_name: null, route_mode: 'tram' })] }), jest.fn(), 'de');
    expect(screen.getByText('Tram')).toBeTruthy();
    expect(screen.queryByText('?')).toBeNull();
  });

  it.each([
    ['u_bahn', 'Gleis 2'],
    ['s_bahn', 'Gleis 2'],
    ['regional', 'Gleis 2'],
    ['bus', 'Steig 2'],
    ['tram', 'Steig 2'],
    ['ferry', 'Steig 2'],
    ['other', 'Steig 2'],
  ] as const)('uses the German platform word for %s', (mode, word) => {
    renderList(response({ direct_journeys: [journey({ route_mode: mode })] }), jest.fn(), 'de');
    expect(screen.getByText(new RegExp(`· ${word}$`))).toBeTruthy();
  });

  it.each([
    ['en', 'Platform 2'],
    ['pt', 'Plataforma 2'],
  ] as const)('keeps the neutral platform word in %s for a bus', (locale, word) => {
    renderList(response({ direct_journeys: [journey({ route_mode: 'bus' })] }), jest.fn(), locale);
    expect(screen.getByText(new RegExp(`· ${word}$`))).toBeTruthy();
  });

  it('localises the countdown in German', () => {
    renderList(response(), jest.fn(), 'de');
    expect(screen.getByText(/in 3 Min|in 3 min/i)).toBeTruthy();
  });
});

describe('formatGtfsTime', () => {
  it('marks days relative to the searched service date', () => {
    expect(formatGtfsTime('24:40:00')).toBe('00:40 +1');
    expect(formatGtfsTime('24:40:00', '2026-12-11', '2026-12-11')).toBe('00:40 +1');
    expect(formatGtfsTime('24:40:00', '2026-12-10', '2026-12-11')).toBe('00:40');
    expect(formatGtfsTime('08:05:00', '2026-12-12', '2026-12-11')).toBe('08:05 +1');
  });
});
