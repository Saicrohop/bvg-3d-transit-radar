import React from 'react';
import { AccessibilityInfo, Modal, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { I18nProvider } from '../../i18n';
import type { Station } from '../../types/planner';
import type { FavoriteJourney } from '../favorites';
import { FavoriteList, type FavoriteListProps } from '../FavoriteList';

const station = (station_id: string, name: string): Station => ({ station_id, name, child_stop_ids: [], lines: [] });
const HOME = station('de:home', 'U Nollendorfplatz (Berlin)');
const WORK = station('de:work', 'S+U Alexanderplatz Bhf (Berlin)');

const journey = (id: number, name: string, over: Partial<FavoriteJourney> = {}): FavoriteJourney => ({
  id,
  name,
  origin: { stationId: HOME.station_id, name: HOME.name },
  destination: { stationId: WORK.station_id, name: WORK.name },
  lines: [
    { agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: 'Pankow' },
    { agencyId: null, mode: 'bus', shortName: null, directionId: null, headsign: null },
  ],
  time: '08:02',
  days: [1, 3],
  ...over,
});
const COMMUTE = journey(1, 'Home → Work');
const BACK = journey(2, 'Work → Home');

function setup(over: Partial<FavoriteListProps> = {}) {
  const props: FavoriteListProps = {
    journeys: [COMMUTE, BACK],
    stations: [HOME, WORK],
    onOpen: jest.fn(),
    onReplace: jest.fn().mockResolvedValue(true),
    onRemove: jest.fn().mockResolvedValue(true),
    onEmptied: jest.fn(),
    ...over,
  };
  const element = (next: FavoriteListProps) => (
    <I18nProvider locale="en">
      <FavoriteList {...next} />
    </I18nProvider>
  );
  const view = render(element(props));
  return { props, update: (change: Partial<FavoriteListProps>) => view.rerender(element({ ...props, ...change })) };
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) =>
  act(async () => {
    fireEvent.press(button(name));
  });
const disabled = (name: string) => button(name).props.accessibilityState?.disabled ?? false;
const NOT_SAVED = 'This could not be saved on this device.';
const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);

beforeEach(() => jest.clearAllMocks());

describe('FavoriteList', () => {
  it('shows nothing without saved journeys', () => {
    setup({ journeys: [] });
    expect(screen.queryByText('Saved journeys')).toBeNull();
  });

  it('shows each journey with its stations, lines, time and days', () => {
    setup({ journeys: [COMMUTE] });
    expect(screen.getByRole('header', { name: 'Saved journeys' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Home → Work' })).toBeTruthy();
    expect(screen.getByText('U Nollendorfplatz (Berlin) → S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.getByText('U2')).toBeTruthy();
    expect(screen.getByText('Bus')).toBeTruthy();
    expect(screen.getByText('I leave at 08:02')).toBeTruthy();
    expect(screen.getByText('Mon, Wed').props.accessibilityLabel).toBe('Days: Monday, Wednesday');
  });

  it('opens with the stations found by their ids', async () => {
    const renamed = station(HOME.station_id, 'U Nollendorfplatz neu (Berlin)');
    const { props } = setup({ journeys: [COMMUTE], stations: [WORK, renamed] });
    await press('Find journeys for Home → Work');
    expect(props.onOpen).toHaveBeenCalledWith(renamed, WORK);
  });

  it('opens with the station that the saved one was joined to', async () => {
    const joined = { ...station('de:main', 'S+U Main (Berlin)'), other_station_ids: [HOME.station_id] };
    const { props } = setup({ journeys: [COMMUTE], stations: [WORK, joined] });
    await press('Find journeys for Home → Work');
    expect(props.onOpen).toHaveBeenCalledWith(joined, WORK);
  });

  it('says when a station is gone, never taking one with the same name', async () => {
    const { props } = setup({ journeys: [COMMUTE], stations: [WORK, station('de:other', HOME.name)] });
    expect(
      screen.getByText('A station of this journey is no longer in the schedule. Delete it and save it again.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Find journeys for/ })).toBeNull();
    await press('Delete Home → Work');
    await press('Delete');
    expect(props.onRemove).toHaveBeenCalledWith(1);
  });

  it('cannot open while the station list loads, but can edit and delete', async () => {
    const { props } = setup({ journeys: [COMMUTE], stations: null });
    expect(disabled('Find journeys for Home → Work')).toBe(true);
    await press('Find journeys for Home → Work');
    expect(props.onOpen).not.toHaveBeenCalled();
    expect(screen.queryByText(/no longer in the schedule/)).toBeNull();
    expect(disabled('Edit Home → Work')).toBe(false);
    expect(disabled('Delete Home → Work')).toBe(false);
  });

  it('edits a journey in the form, keeping its id', async () => {
    const { props } = setup();
    await press('Edit Home → Work');
    expect(screen.getByRole('header', { name: 'Edit Home → Work' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save and create the return' })).toBeNull();
    fireEvent.changeText(screen.UNSAFE_getByType(TextInput), 'Office');
    await press('Save');

    expect(props.onReplace).toHaveBeenCalledWith({ ...COMMUTE, name: 'Office' });
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('keeps the form after a failed edit, saying so once', async () => {
    setup({ onReplace: jest.fn().mockResolvedValue(false) });
    await press('Edit Home → Work');
    await press('Save');

    expect(screen.getAllByText(NOT_SAVED)).toHaveLength(1);
    await act(async () => screen.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it('asks inside the card before deleting, one card at a time', async () => {
    const { props } = setup();
    await press('Delete Home → Work');
    expect(screen.getByText('Delete Home → Work?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Find journeys for Home → Work' })).toBeNull();
    await press('Delete Work → Home');
    expect(screen.queryByText('Delete Home → Work?')).toBeNull();
    expect(screen.getByText('Delete Work → Home?')).toBeTruthy();
    await press('Cancel');

    expect(screen.queryByText(/\?$/)).toBeNull();
    expect(button('Find journeys for Work → Home')).toBeTruthy();
    expect(props.onRemove).not.toHaveBeenCalled();
  });

  it('keeps the card and says so after a failed deletion', async () => {
    setup({ onRemove: jest.fn().mockResolvedValue(false) });
    await press('Delete Home → Work');
    await press('Delete');

    expect(screen.getByRole('alert', { name: NOT_SAVED })).toBeTruthy();
    expect(screen.getByText('Delete Home → Work?')).toBeTruthy();
    expect(disabled('Delete')).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    await press('Cancel');
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it('blocks the buttons while a deletion runs, and deletes once', async () => {
    let finish!: (saved: boolean) => void;
    const onRemove = jest.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    setup({ onRemove });
    await press('Delete Home → Work');
    act(() => {
      const { onPress } = screen.UNSAFE_getByProps({ accessibilityLabel: 'Delete', accessibilityRole: 'button' }).props;
      onPress();
      onPress();
    });

    expect(onRemove).toHaveBeenCalledTimes(1);
    for (const name of ['Delete', 'Cancel', 'Edit Work → Home', 'Delete Work → Home']) expect(disabled(name)).toBe(true);
    await act(async () => finish(true));
    expect(disabled('Delete Work → Home')).toBe(false);
  });

  it('moves the accessibility focus to the title once the journey is gone', async () => {
    const { update } = setup();
    await press('Delete Home → Work');
    await press('Delete');
    expect(focus).not.toHaveBeenCalled();
    update({ journeys: [BACK] });

    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus.mock.calls[0]).toEqual([expect.anything(), 'focus']);
    expect((focus.mock.calls[0][0] as unknown as { props: { children: string } }).props.children).toBe('Saved journeys');
  });

  it('tells the caller when the last journey is gone, also if that shows before the save resolves', async () => {
    let finish!: (saved: boolean) => void;
    const { props, update } = setup({
      journeys: [COMMUTE],
      onRemove: jest.fn(() => new Promise<boolean>((resolve) => (finish = resolve))),
    });
    await press('Delete Home → Work');
    await press('Delete');
    update({ journeys: [] });
    await act(async () => finish(true));

    expect(props.onEmptied).toHaveBeenCalledTimes(1);
  });
});
