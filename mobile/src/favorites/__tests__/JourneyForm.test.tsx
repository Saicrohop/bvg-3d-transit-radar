import React from 'react';
import { AccessibilityInfo, Modal, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { I18nProvider, type Locale } from '../../i18n';
import type { JourneyDraft } from '../favorites';
import { JourneyForm } from '../JourneyForm';

const DRAFT: JourneyDraft = {
  name: 'U Nollendorfplatz → S+U Alexanderplatz Bhf',
  origin: { stationId: 'de:nollen', name: 'U Nollendorfplatz (Berlin)' },
  destination: { stationId: 'de:alex', name: 'S+U Alexanderplatz Bhf (Berlin)' },
  lines: [
    { agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: 'Pankow' },
    { agencyId: null, mode: 'bus', shortName: null, directionId: null, headsign: null },
  ],
  time: '08:02',
  days: [1, 2, 3, 4, 5],
};

const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');

function setup({ draft = DRAFT, allowReturn = true, locale = 'en' as Locale } = {}) {
  const onSave = jest.fn().mockResolvedValue(true);
  const onCancel = jest.fn();
  render(
    <I18nProvider locale={locale}>
      <JourneyForm label="Save journey" draft={draft} allowReturn={allowReturn} onSave={onSave} onCancel={onCancel} />
    </I18nProvider>,
  );
  return { onSave, onCancel };
}

const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(button(name));
  });
};
const nameField = () => screen.UNSAFE_getByType(TextInput);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const selected = () => DAYS.map((day) => button(day).props.accessibilityState.selected);
const disabled = (name: string) => button(name).props.accessibilityState.disabled;
const requestClose = () => act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());

beforeEach(() => announce.mockClear());
afterEach(() => {
  delete (globalThis as { __mockPickedTime?: string }).__mockPickedTime;
});

describe('JourneyForm', () => {
  it('starts with the draft, under its label, showing the route and its lines', () => {
    setup();

    expect(screen.getByRole('header', { name: 'Save journey' })).toBeTruthy();
    expect(screen.getByLabelText('Save journey')).toBeTruthy();
    expect(screen.getByText('U Nollendorfplatz (Berlin) → S+U Alexanderplatz Bhf (Berlin)')).toBeTruthy();
    expect(screen.getByText('U2 → Pankow')).toBeTruthy();
    expect(screen.getByText('Bus')).toBeTruthy();
    expect(nameField().props).toMatchObject({ value: DRAFT.name, maxLength: 60, accessibilityLabel: 'Name' });
    expect(button('I leave at 08:02')).toBeTruthy();
    for (const short of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) expect(screen.getByText(short)).toBeTruthy();
    expect(selected()).toEqual([true, true, true, true, true, false, false]);
  });

  it.each([
    ['de', 'Mo', 'Montag'],
    ['pt', 'seg.', 'segunda-feira'],
  ] as const)('names the days in %s', (locale, short, long) => {
    setup({ locale });

    expect(button(long)).toBeTruthy();
    expect(screen.getByText(short)).toBeTruthy();
  });

  it.each([
    ['Save', false],
    ['Save and create the return', true],
  ])('hands over the draft as edited on "%s"', async (action, withReturn) => {
    const { onSave } = setup();
    fireEvent.changeText(nameField(), '  Home → Work  ');
    (globalThis as { __mockPickedTime?: string }).__mockPickedTime = '07:30';
    fireEvent.press(button('I leave at 08:02'));
    fireEvent.press(screen.getByTestId('mock-datetimepicker'));
    await press('Saturday');
    await press('Monday');

    await press(action);

    const edited = { ...DRAFT, name: 'Home → Work', time: '07:30', days: [2, 3, 4, 5, 6] };
    expect(onSave.mock.calls).toEqual([[edited, withReturn]]);
  });

  it('keeps a time off the 5-minute grid', async () => {
    const { onSave } = setup();
    await press('Save');

    expect(onSave.mock.calls[0][0].time).toBe('08:02');
  });

  it.each(['', '   '])('goes back to the suggested name when the name is %j', async (name) => {
    const { onSave } = setup();
    fireEvent.changeText(nameField(), name);
    await press('Save');

    expect(onSave.mock.calls[0][0].name).toBe(DRAFT.name);
  });

  it('cuts a long suggested name to 60 characters', async () => {
    const { onSave } = setup({ draft: { ...DRAFT, name: `${'a'.repeat(59)} → b` } });
    expect(nameField().props.value).toBe(`${'a'.repeat(59)} `);
    fireEvent.changeText(nameField(), '');
    await press('Save');

    expect(onSave.mock.calls[0][0].name).toBe('a'.repeat(59));
  });

  it('cannot save without a day, and says why', async () => {
    const { onSave } = setup();
    expect(screen.queryByText('Choose at least one day.')).toBeNull();
    for (const day of DAYS.slice(0, 5)) await press(day);

    expect(screen.getByText('Choose at least one day.')).toBeTruthy();
    expect(disabled('Save')).toBe(true);
    expect(disabled('Save and create the return')).toBe(true);
    await press('Save');
    expect(onSave).not.toHaveBeenCalled();

    await press('Sunday');
    expect(disabled('Save')).toBe(false);
    expect(screen.queryByText('Choose at least one day.')).toBeNull();
  });

  it('cancels without saving, by the button and by the Android back button', async () => {
    const { onSave, onCancel } = setup();
    await press('Cancel');
    requestClose();

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('does not offer the return when it is not allowed', () => {
    setup({ allowReturn: false });

    expect(screen.queryByRole('button', { name: 'Save and create the return' })).toBeNull();
    expect(button('Save')).toBeTruthy();
  });

  it('saves once on a double tap, and ignores every way out while saving', async () => {
    const { onSave, onCancel } = setup();
    let finish!: (saved: boolean) => void;
    onSave.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    act(() => {
      // Both taps before the buttons can have been disabled.
      const { onPress } = screen.UNSAFE_getByProps({ accessibilityLabel: 'Save', accessibilityRole: 'button' }).props;
      onPress();
      onPress();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    for (const name of ['Save', 'Save and create the return', 'Cancel']) expect(disabled(name)).toBe(true);
    requestClose();
    expect(onCancel).not.toHaveBeenCalled();

    await act(async () => finish(true));
  });

  it('stays open after a failed save and announces each failure', async () => {
    const { onSave } = setup();
    onSave.mockResolvedValue(false);
    fireEvent.changeText(nameField(), 'Home');
    expect(screen.queryByText('This could not be saved on this device.')).toBeNull();

    await press('Save');
    expect(screen.getByRole('alert', { name: 'This could not be saved on this device.' })).toBeTruthy();
    await press('Save');

    expect(announce.mock.calls).toEqual([
      ['This could not be saved on this device.'],
      ['This could not be saved on this device.'],
    ]);
    expect(nameField().props.value).toBe('Home');
    expect(disabled('Save')).toBe(false);
  });
});
