import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StationPicker } from '../StationPicker';
import { searchStations } from '../../stations/searchStations';

jest.mock('../../stations/searchStations', () => {
  const actual = jest.requireActual('../../stations/searchStations');
  return { ...actual, searchStations: jest.fn(actual.searchStations) };
});
import { I18nProvider } from '../../i18n';
import type { Station } from '../../types/planner';

const station = (id: string, name: string, lines: Station['lines'] = []): Station => ({
  station_id: id,
  name,
  child_stop_ids: [`${id}::1`],
  lines,
});

const stations: Station[] = [
  station('de:11000:1', 'S+U Alexanderplatz Bhf (Berlin)', [
    { short_name: 'U2', mode: 'u_bahn', color: null },
    { short_name: 'S5', mode: 's_bahn', color: null },
  ]),
  station('de:11000:2', 'U Nollendorfplatz (Berlin)', [{ short_name: 'U1', mode: 'u_bahn', color: '#7DAD4C' }]),
  station('de:11000:3', 'Zoologischer Garten'),
];

function setup(props: Partial<React.ComponentProps<typeof StationPicker>> = {}) {
  const onSelect = jest.fn();
  const onRetry = jest.fn();
  const onToggleStar = jest.fn();
  render(
    <I18nProvider locale="en">
      <StationPicker
        label="From"
        stations={stations}
        loadError={false}
        onRetry={onRetry}
        onSelect={onSelect}
        starred={new Set()}
        onToggleStar={onToggleStar}
        {...props}
      />
    </I18nProvider>,
  );
  return { onSelect, onRetry, onToggleStar };
}

describe('StationPicker', () => {
  it('shows stations on first open without typing', () => {
    setup();
    expect(screen.queryByText('Zoologischer Garten')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    expect(screen.getByText('Zoologischer Garten')).toBeTruthy();
    expect(screen.getByText('S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.getByText('U2')).toBeTruthy();
  });

  it('filters while typing and shows an empty message', () => {
    setup();
    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    const input = screen.getByLabelText('Search for a station');
    fireEvent.changeText(input, 'alexander');
    expect(screen.getByText('S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.queryByText('Zoologischer Garten')).toBeNull();
    fireEvent.changeText(input, 'qqqq');
    expect(screen.getByText('No station matches your search.')).toBeTruthy();
  });

  it('selects, closes the modal and shows the chosen station', () => {
    const { onSelect } = setup();
    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    fireEvent.press(screen.getByText('Zoologischer Garten'));
    expect(onSelect).toHaveBeenCalledWith(stations[2]);
    expect(screen.queryByLabelText('Search for a station')).toBeNull();
  });

  it('shows the selected station name and line chips on the field, never an id', () => {
    setup({ selected: stations[0] });
    expect(screen.getByText('S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.getByText('U2')).toBeTruthy();
    expect(screen.queryByText(/de:11000/)).toBeNull();
  });

  it('collapses extra line chips into a +N chip', () => {
    const many = station(
      'de:11000:9',
      'Busbahnhof',
      Array.from({ length: 9 }, (_, i) => ({ short_name: `B${i}`, mode: 'bus' as const, color: null })),
    );
    setup({ selected: many });
    expect(screen.getByText('B5')).toBeTruthy();
    expect(screen.queryByText('B6')).toBeNull();
    expect(screen.getByText('+3')).toBeTruthy();
  });

  it('names the field with the chosen station for screen readers', () => {
    setup({ selected: stations[0] });
    expect(screen.getByRole('button', { name: 'From: S+U Alexanderplatz Bhf (Berlin)' })).toBeTruthy();
  });

  it('sorts the full list once per station list, not on every close', () => {
    const search = jest.mocked(searchStations);
    search.mockClear();
    setup();
    for (let round = 0; round < 3; round += 1) {
      fireEvent.press(screen.getByRole('button', { name: 'From' }));
      fireEvent.changeText(screen.getByLabelText('Search for a station'), 'alex');
      fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    }
    expect(search.mock.calls.filter(([, query]) => query === '')).toHaveLength(1);
  });

  it('does not sort the full list while closed', () => {
    const search = jest.mocked(searchStations);
    search.mockClear();
    setup({ starred: new Set(['de:11000:3']) });
    expect(search).not.toHaveBeenCalled();
  });

  it('shows a loading indicator while stations are null', () => {
    setup({ stations: null });
    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    expect(screen.getByLabelText('Searching…')).toBeTruthy();
  });

  it('offers retry when the station list failed to load', () => {
    const { onRetry } = setup({ stations: null, loadError: true });
    fireEvent.press(screen.getByRole('button', { name: 'From' }));
    expect(screen.getByText('The station list is not available right now.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('StationPicker saved stations', () => {
  const open = () => fireEvent.press(screen.getByRole('button', { name: /^From/ }));
  const rowNames = () =>
    screen
      .getAllByRole('button')
      .map((node) => node.props.accessibilityLabel as string)
      .filter((label) => /Alexanderplatz|Nollendorf|Zoologischer/.test(label));

  it('lists saved stations first, marked with a star that the accessible name spells out', () => {
    setup({ starred: new Set(['de:11000:3']) });
    open();
    expect(rowNames()).toEqual([
      'Zoologischer Garten, saved station',
      'S+U Alexanderplatz Bhf (Berlin), U2, S5',
      'U Nollendorfplatz (Berlin), U1',
    ]);
    expect(screen.getByText('★ Zoologischer Garten')).toBeTruthy();
    expect(screen.getByText('U Nollendorfplatz (Berlin)')).toBeTruthy();
  });

  it('stars the chosen station with a button beside the field', () => {
    const { onToggleStar } = setup({ selected: stations[1] });
    const star = screen.getByRole('button', { name: 'Show U Nollendorfplatz (Berlin) first in the list' });
    expect(star.props.accessibilityState).toEqual({ selected: false, disabled: false });
    expect(screen.getByText('☆')).toBeTruthy();
    fireEvent.press(star);
    expect(onToggleStar).toHaveBeenCalledWith('de:11000:2');
  });

  it('shows a saved chosen station as selected', () => {
    setup({ selected: stations[1], starred: new Set(['de:11000:2']) });
    const star = screen.getByRole('button', { name: /first in the list$/ });
    expect(star.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText('★')).toBeTruthy();
  });

  it('has no star without a chosen station', () => {
    setup();
    expect(screen.queryByRole('button', { name: /first in the list$/ })).toBeNull();
  });

  it('keeps the normal order and disables the star until favourites are loaded', () => {
    const { onToggleStar } = setup({ selected: stations[1], starred: null });
    const star = screen.getByRole('button', { name: /first in the list$/ });
    expect(star.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(star);
    expect(onToggleStar).not.toHaveBeenCalled();
    open();
    expect(rowNames().filter((label) => !/^(From|Show)/.test(label))).toEqual([
      'S+U Alexanderplatz Bhf (Berlin), U2, S5',
      'U Nollendorfplatz (Berlin), U1',
      'Zoologischer Garten',
    ]);
  });
});
