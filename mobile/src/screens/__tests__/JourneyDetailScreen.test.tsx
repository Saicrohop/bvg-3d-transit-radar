import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { I18nProvider } from '../../i18n';
import { CARTO_DARK_STYLE_URL } from '../../map/mapStyle';
import { buildRouteGeoJson, journeyItemToMapLegs } from '../../map/routeGeoJson';
import { JourneyDetailScreen } from '../JourneyDetailScreen';
import { directJourneyFixture } from './fixtures/journeyFixtures';
import { directItem, transferItem } from './fixtures/detailFixtures';
import type { JourneyItem } from '../../components/JourneyList';

const snapshot = directJourneyFixture.snapshot;

function renderDetail(item: JourneyItem, onBack = jest.fn()) {
  render(
    <I18nProvider locale="en">
      <JourneyDetailScreen item={item} snapshot={snapshot} onBack={onBack} />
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
    expect(screen.getByText(`Schedule snapshot ${snapshot.schedule_hash} · 2026-10-18`)).toBeTruthy();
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
