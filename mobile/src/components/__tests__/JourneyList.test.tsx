import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { JourneyList } from '../JourneyList';
import { I18nProvider, type Locale } from '../../i18n';
import type { JourneySearchResponse, ScheduledJourney, TransferSuggestion } from '../../types/planner';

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
) {
  render(
    <I18nProvider locale={locale}>
      <JourneyList response={r} now={now} searchedDepartureAfter={searchedDepartureAfter} onOpen={onOpen} />
    </I18nProvider>,
  );
  return onOpen;
}

describe('JourneyList', () => {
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

  it('hides single-leg suggestions', () => {
    renderList(response({ transfer_suggestion: suggestion(['U2']) }));
    expect(screen.queryByText('One suggestion with a transfer, not a complete list')).toBeNull();
    expect(screen.getByText(/No suggestion with a transfer was found/)).toBeTruthy();
  });

  it('shows a transfer suggestion with all leg chips and opens it', () => {
    const s = suggestion(['U2', 'U6']);
    const onOpen = renderList(response({ transfer_suggestion: s }));
    expect(screen.getByText('One suggestion with a transfer, not a complete list')).toBeTruthy();
    expect(screen.getByText('U6')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /U2, U6/ }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'transfer', suggestion: s });
  });

  it('opens a direct journey on press', () => {
    const j = journey();
    const onOpen = renderList(response({ direct_journeys: [j] }));
    fireEvent.press(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'direct', journey: j });
  });

  it('empty with a transfer suggestion shows noDirectButTransfer', () => {
    renderList(response({ direct_journeys: [], transfer_suggestion: suggestion(['U2', 'U6']) }));
    expect(screen.getByText('No direct journey. One suggestion with a transfer:')).toBeTruthy();
    expect(screen.getByText('U6')).toBeTruthy();
  });

  it('empty with nothing shows noJourneys without claiming cancellation', () => {
    renderList(response({ direct_journeys: [] }));
    expect(
      screen.getByText('No scheduled journey between these stations after 21:45. This does not indicate a cancellation.'),
    ).toBeTruthy();
  });

  it('empty state names the searched time, not the current time', () => {
    // 14:12 Berlin now, but the user searched for 18:30.
    renderList(response({ direct_journeys: [] }), jest.fn(), 'en', new Date('2026-12-11T13:12:00Z'), '18:30:00');
    expect(screen.getByText(/after 18:30\./)).toBeTruthy();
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

  it('localises the countdown in German', () => {
    renderList(response(), jest.fn(), 'de');
    expect(screen.getByText(/in 3 Min|in 3 min/i)).toBeTruthy();
  });
});
