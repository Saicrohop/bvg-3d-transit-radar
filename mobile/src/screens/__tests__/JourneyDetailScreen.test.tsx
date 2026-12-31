import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Modal } from 'react-native';
import { draftOf } from '../../favorites/favorites';
import { I18nProvider, type Locale } from '../../i18n';
import { CARTO_DARK_STYLE_URL } from '../../map/mapStyle';
import { buildRouteGeoJson, journeyItemToMapLegs } from '../../map/routeGeoJson';
import { JourneyDetailScreen } from '../JourneyDetailScreen';
import { directJourneyFixture } from './fixtures/journeyFixtures';
import { directItem, transferItem, transferWithPathFixture } from './fixtures/detailFixtures';
import type { JourneyItem } from '../../components/JourneyList';
import type { JourneySearchResponse, ScheduledTransfer } from '../../types/planner';

const snapshot = directJourneyFixture.snapshot;
// 07:00 in Berlin, before the journeys of the fixtures.
const NOW = new Date('2026-11-03T06:00:00Z');

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());
const ORIGIN = { station_id: 'a', name: 'U Nollendorfplatz (Berlin)', child_stop_ids: [], lines: [] };
const DESTINATION = { station_id: 'b', name: 'S+U Alexanderplatz Bhf (Berlin)', child_stop_ids: [], lines: [] };

const draft = draftOf(directItem, ORIGIN, DESTINATION);

function renderDetail(item: JourneyItem, onBack = jest.fn(), canSave = true, onSave = jest.fn().mockResolvedValue(true), allowReturn = false, response: JourneySearchResponse = directJourneyFixture, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <JourneyDetailScreen
        item={item}
        response={response}
        onBack={onBack}
        draft={draft}
        canSave={canSave}
        allowReturn={allowReturn}
        onSave={onSave}
      />
    </I18nProvider>,
  );
  return onBack;
}

describe('JourneyDetailScreen', () => {
  it('passes the Carto dark style and the route FeatureCollection to the map', () => {
    renderDetail(transferItem);
    expect(screen.getByTestId('maplibre-map').props.mapStyle).toBe(CARTO_DARK_STYLE_URL);
    expect(screen.getByTestId('maplibre-map').props.attribution).toBe(true);
    expect(screen.getByTestId('maplibre-geojson-source').props.data).toEqual(
      buildRouteGeoJson(journeyItemToMapLegs(transferItem)),
    );
  });

  it('frames the camera on the route bounds with padding', () => {
    renderDetail(transferItem);
    const camera = screen.getByTestId('maplibre-camera');
    expect(camera.props.bounds).toEqual([13.3537, 52.4977, 13.3929, 52.5251]);
    expect(camera.props.padding).toEqual(expect.objectContaining({ top: expect.any(Number) }));
  });

  it('draws the walk of a transfer as dots, apart from the lines', () => {
    renderDetail(transferItem);
    const walk = screen.getByTestId('maplibre-layer-route-walk').props;
    expect(walk.filter).toEqual(['==', ['get', 'role'], 'walk']);
    expect(walk.layout['line-cap']).toBe('round');
    expect(walk.paint['line-dasharray'][0]).toBe(0);
    expect(screen.getByTestId('maplibre-layer-route-lines').props.filter).toContainEqual(['!=', ['get', 'role'], 'walk']);
  });

  it.each([
    ['en', 'If you miss it: U2 at 08:12, arrives 08:28 (10 min later)'],
    ['de', 'Falls du diese Verbindung verpasst: U2 um 08:12, Ankunft 08:28 (10 Min. später)'],
    ['pt', 'Se você perder esta viagem: U2, saída 08:12, chegada 08:28 (10 min depois)'],
  ] as const)('says in %s what comes next if the journey is missed', (locale, text) => {
    const [journey] = directJourneyFixture.direct_journeys;
    const later = { ...journey, departure_time: '08:12:00', arrival_time: '08:28:30' };
    const response = { ...directJourneyFixture, direct_journeys: [journey, later] };
    renderDetail({ kind: 'direct', journey }, jest.fn(), true, jest.fn(), false, response, locale);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('says nothing about a next journey when the search found none', () => {
    renderDetail(directItem);
    expect(screen.queryByText(/If you miss it/)).toBeNull();
  });

  it('draws line and circle layers and never shows the user location', () => {
    renderDetail(transferItem);
    expect(screen.getByTestId('maplibre-layer-route-lines').props.type).toBe('line');
    expect(screen.getByTestId('maplibre-layer-route-stops').props.type).toBe('circle');
    expect(screen.queryByTestId('maplibre-user-location')).toBeNull();
    expect(screen.getByTestId('maplibre-camera').props.trackUserLocation).toBeUndefined();
  });

  it('shows the map attribution as visible text', () => {
    renderDetail(transferItem);
    expect(screen.getByText('© OpenStreetMap contributors © CARTO')).toBeTruthy();
  });

  it('lists every stop with its scheduled time, including stops without coordinates', () => {
    renderDetail(transferItem);
    for (const name of ['U Nollendorfplatz', 'U Bülowstraße', 'U Gleisdreieck', 'S Brandenburger Tor', 'S Oranienburger Straße']) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    expect(screen.getByText('23:52')).toBeTruthy();
    expect(screen.getByText('00:10 +1')).toBeTruthy();
  });

  it('shows boarding and alighting platforms where available', () => {
    renderDetail(transferItem);
    expect(screen.getByText('Platform 2')).toBeTruthy();
    expect(screen.getByText('Platform 3')).toBeTruthy();
    expect(screen.getByText('Platform 1')).toBeTruthy();
  });

  it('shows the transfer with its scheduled gap', () => {
    renderDetail(transferItem);
    expect(screen.getByText('Transfer at S+U Potsdamer Platz')).toBeTruthy();
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy();
  });

  it('shows the full schedule notice', () => {
    renderDetail(directItem);
    expect(screen.getByText('A departure is scheduled, but we cannot confirm the service is running.')).toBeTruthy();
    expect(screen.getByText(`Schedule snapshot ${snapshot.schedule_hash} · October 18, 2026`)).toBeTruthy();
  });

  function withTransfer(over: Partial<(typeof transferWithPathFixture.transfers)[0]>): JourneyItem {
    return {
      kind: 'transfer',
      suggestion: {
        ...transferWithPathFixture,
        transfers: [{ ...transferWithPathFixture.transfers[0], ...over }],
      },
    };
  }

  it.each([
    ['en', 'If you miss the S1: S2 at 00:14 +1, arrives 00:25 +1'],
    ['de', 'Falls du S1 verpasst: S2 um 00:14 +1, Ankunft 00:25 +1'],
    ['pt', 'Se você perder S1: S2, saída 00:14 +1, chegada 00:25 +1'],
  ] as const)('adds in %s what to take after a missed connection once it is known', (locale, text) => {
    const [transfer] = transferWithPathFixture.transfers;
    const answered = (if_missed: ScheduledTransfer['if_missed']): JourneySearchResponse => ({
      ...directJourneyFixture,
      transfer_suggestion: { ...transferWithPathFixture, transfers: [{ ...transfer, if_missed }] },
    });
    const after = {
      service_date: '2026-11-03', departure_time: '24:14:00', arrival_time: '24:25:00',
      from_stop_id: transfer.to_stop_id, from_stop_name: transfer.to_stop_name, from_platform_code: '1',
      lines: [{ route_short_name: 'S2', route_mode: 's_bahn' as const, route_color: null }],
    };
    const view = (alternatives: JourneySearchResponse | null) => (
      <I18nProvider locale={locale}>
        <JourneyDetailScreen
          item={transferItem}
          response={directJourneyFixture}
          alternatives={alternatives}
          onBack={jest.fn()}
          draft={draft}
          canSave
          allowReturn={false}
          onSave={jest.fn()}
        />
      </I18nProvider>
    );
    render(view(null));
    expect(screen.queryByText(text)).toBeNull();
    const route = screen.getByTestId('maplibre-geojson-source').props.data;

    screen.rerender(view(answered(after)));
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`, ${text.replace(/\+/g, '\\+')}$`))).toBeTruthy();
    // The map does not move again.
    expect(screen.getByTestId('maplibre-geojson-source').props.data).toBe(route);

    if (locale !== 'en') return;
    screen.rerender(view(answered({ ...after, from_stop_id: 'x', from_stop_name: 'Ebertstr.', from_platform_code: null })));
    expect(screen.getByText(`${text} · from Ebertstr.`)).toBeTruthy();
    screen.rerender(view(answered(null)));
    expect(screen.getByText('If you miss the S1: no good connection found after it')).toBeTruthy();
  });

  it('rounds the scheduled gap down to whole minutes', () => {
    renderDetail(withTransfer({ scheduled_gap_seconds: 419 }));
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy();
  });

  it('shows the pathway walking time from the timetable data when present', () => {
    renderDetail(withTransfer({ pathway_traversal_seconds: 150 }));
    expect(screen.getByText('walk about 3 min (timetable data)')).toBeTruthy();
    expect(screen.getByLabelText(/walk about 3 min \(timetable data\)/)).toBeTruthy();
  });

  it('shows no walking time when the pathway time is unknown', () => {
    renderDetail(transferItem);
    expect(screen.queryByText(/walk about/)).toBeNull();
  });

  it('centers the camera on a route whose stops share one position', () => {
    const point = { lat: 52.5, lon: 13.4 };
    renderDetail({
      kind: 'direct',
      journey: {
        ...directJourneyFixture.direct_journeys[0],
        path_stops: [
          { stop_id: 'a', stop_name: 'A', ...point, arrival_time: '08:02:00', departure_time: '08:02:00' },
          { stop_id: 'b', stop_name: 'B', ...point, arrival_time: '08:18:30', departure_time: '08:18:30' },
        ],
      },
    });
    const camera = screen.getByTestId('maplibre-camera');
    expect(camera.props.bounds).toBeUndefined();
    expect(camera.props.center).toEqual([13.4, 52.5]);
    expect(camera.props.zoom).toBe(15);
  });

  it('names the mode on a line chip without a short name', () => {
    renderDetail({
      kind: 'direct',
      journey: { ...directJourneyFixture.direct_journeys[0], route_short_name: null, route_mode: 'bus' },
    });
    expect(screen.getByText('Bus')).toBeTruthy();
    expect(screen.queryByText('?')).toBeNull();
  });

  it('keeps the schedule notice outside the scrolling timeline', () => {
    renderDetail(transferItem);
    const typesAbove = (text: string) => {
      const types: string[] = [];
      for (let node = screen.getByText(text).parent; node; node = node.parent) {
        if (typeof node.type === 'string') types.push(node.type);
      }
      return types;
    };
    expect(typesAbove('A departure is scheduled, but we cannot confirm the service is running.')).not.toContain(
      'RCTScrollView',
    );
    // The stop timeline itself still scrolls.
    expect(typesAbove('U Bülowstraße')).toContain('RCTScrollView');
  });

  it('falls back to boarding and alighting stops when path stops are missing', () => {
    renderDetail({ kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0] } });
    expect(screen.getByText('U Nollendorfplatz (Berlin)')).toBeTruthy();
    expect(screen.getByText('S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.getByText('08:02')).toBeTruthy();
    expect(screen.getByText('08:18')).toBeTruthy();
  });

  it('shows times of a previous-day night trip on the searched day', () => {
    renderDetail({
      kind: 'direct',
      journey: {
        ...directJourneyFixture.direct_journeys[0],
        service_date: '2026-11-02',
        departure_time: '24:40:00',
        arrival_time: '25:00:00',
      },
      searchedServiceDate: '2026-11-03',
    });
    expect(screen.getByText('00:40')).toBeTruthy();
    expect(screen.getByText('01:00')).toBeTruthy();
  });

  it('calls onBack when the back button is pressed', () => {
    const onBack = renderDetail(directItem);
    const back = screen.getByRole('button', { name: 'Back' });
    fireEvent.press(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('JourneyDetailScreen saving', () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  beforeEach(() => announce.mockClear());

  const press = (name: string) =>
    act(async () => {
      fireEvent.press(screen.getByRole('button', { name }));
    });

  it('cannot save while favourites are not loaded', async () => {
    renderDetail(directItem, jest.fn(), false);
    expect(screen.getByRole('button', { name: 'Save journey' }).props.accessibilityState).toEqual({ disabled: true });
    await press('Save journey');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('saves the draft through the form, then closes it and announces that', async () => {
    const onSave = jest.fn().mockResolvedValue(true);
    renderDetail(directItem, jest.fn(), true, onSave);

    await press('Save journey');
    expect(screen.queryByRole('button', { name: 'Save and create the return' })).toBeNull();
    await press('Save');

    expect(onSave).toHaveBeenCalledWith(draft, false);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.getByText('Journey saved on this device.')).toBeTruthy();
    expect(announce.mock.calls).toEqual([['Journey saved on this device.']]);
  });

  it('offers the return when allowed, without its own saved message', async () => {
    const onSave = jest.fn().mockResolvedValue(true);
    renderDetail(directItem, jest.fn(), true, onSave, true);

    await press('Save journey');
    await press('Save and create the return');

    expect(onSave).toHaveBeenCalledWith(draft, true);
    // The planner's hint takes over.
    expect(announce).not.toHaveBeenCalled();
    expect(screen.queryByText('Journey saved on this device.')).toBeNull();
  });

  it('keeps the form open when saving fails', async () => {
    renderDetail(directItem, jest.fn(), true, jest.fn().mockResolvedValue(false));
    await press('Save journey');
    await press('Save');

    expect(screen.getByText('This could not be saved on this device.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.queryByText('Journey saved on this device.')).toBeNull();
  });

  it('closes only the form on the Android back button', async () => {
    const onBack = renderDetail(directItem);
    await press('Save journey');
    await act(async () => screen.UNSAFE_getByType(Modal).props.onRequestClose());

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save journey' })).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});

