import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StopSearchField } from '../StopSearchField';
import type { StopMatch } from '../../types/planner';

const platformMatches: StopMatch[] = [
  {
    stop_id: 'de:11000:900056102::4',
    stop_name: 'U Nollendorfplatz (Berlin)',
    location_type: 0,
    parent_station_id: 'de:11000:900056102',
    platform_code: '2 (U2)',
  },
  {
    stop_id: 'de:11000:900056102::5',
    stop_name: 'U Nollendorfplatz (Berlin)',
    location_type: 0,
    parent_station_id: 'de:11000:900056102',
    platform_code: '3 (U3)',
  },
];

describe('StopSearchField', () => {
  it('searches manually and lets the rider select a distinct platform', async () => {
    const onSearch = jest.fn().mockResolvedValue(platformMatches);
    const onSelect = jest.fn();
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={onSelect} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('Nollendorfplatz'));
    const secondPlatform = screen.getByRole('button', {
      name: 'U Nollendorfplatz (Berlin), platform 3 (U3), stop ID de:11000:900056102::5',
    });
    fireEvent.press(secondPlatform);

    expect(onSelect).toHaveBeenCalledWith(platformMatches[1]);
  });

  it('clears previous matches as soon as the query changes', async () => {
    const onSearch = jest.fn().mockResolvedValue(platformMatches);
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByRole('button', { name: /platform 3 \(U3\)/ })).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Alexanderplatz');

    expect(screen.queryByRole('button', { name: /Nollendorfplatz/ })).toBeNull();
  });

  it('ignores an older search response that arrives after the newer response', async () => {
    const olderMatches: StopMatch[] = [{
      stop_id: 'de:11000:old-result',
      stop_name: 'Old Query Stop',
      location_type: 0,
    }];
    const newerMatches: StopMatch[] = [{
      stop_id: 'de:11000:new-result',
      stop_name: 'New Query Stop',
      location_type: 0,
    }];
    let resolveOlder!: (matches: StopMatch[]) => void;
    let resolveNewer!: (matches: StopMatch[]) => void;
    const onSearch = jest.fn((query: string) => new Promise<StopMatch[]>((resolve) => {
      if (query === 'Old Query') resolveOlder = resolve;
      else resolveNewer = resolve;
    }));
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Old Query');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'New Query');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    resolveNewer(newerMatches);
    expect(await screen.findByRole('button', { name: /New Query Stop/ })).toBeTruthy();

    await act(async () => {
      resolveOlder(olderMatches);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New Query Stop/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Old Query Stop/ })).toBeNull();
    });
  });

  it('shows the selected stop platform and opaque stop ID', () => {
    render(
      <StopSearchField
        label="Origin"
        onSearch={jest.fn().mockResolvedValue([])}
        onSelect={jest.fn()}
        selectedStop={platformMatches[0]}
      />,
    );

    expect(screen.getByText('Platform 2 (U2) · Stop ID de:11000:900056102::4')).toBeTruthy();
  });

  it('shows a station parent as a group, not as a selectable stop', async () => {
    const stationParent: StopMatch = {
      stop_id: 'de:11000:900056102',
      stop_name: 'U Nollendorfplatz (Berlin)',
      location_type: 1,
    };
    const onSearch = jest.fn().mockResolvedValue([stationParent]);
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByText('Station group · choose a platform below')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /stop ID de:11000:900056102$/ })).toBeNull();
  });

  it('labels an entrance or exit without calling it a station group', async () => {
    const entrance: StopMatch = {
      stop_id: 'de:11000:entrance-1',
      stop_name: 'Nollendorfplatz North Entrance',
      location_type: 2,
    };
    const onSearch = jest.fn().mockResolvedValue([entrance]);
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByText('Entrance/exit · not selectable')).toBeTruthy();
    expect(screen.queryByText('Station group · choose a platform below')).toBeNull();
  });

  it('requires a query of at least two characters before searching', async () => {
    const onSearch = jest.fn().mockResolvedValue([]);
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'A');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByText('Enter a stop name between 2 and 80 characters.')).toBeTruthy();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('rejects a stop search query longer than eighty characters', async () => {
    const onSearch = jest.fn().mockResolvedValue([]);
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'N'.repeat(81));
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByText('Enter a stop name between 2 and 80 characters.')).toBeTruthy();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('shows an unavailable state when stop search fails', async () => {
    const onSearch = jest.fn().mockRejectedValue(new Error('network down'));
    render(<StopSearchField label="Origin" onSearch={onSearch} onSelect={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));

    expect(await screen.findByText('Stop search is unavailable. Try again.')).toBeTruthy();
  });
});
