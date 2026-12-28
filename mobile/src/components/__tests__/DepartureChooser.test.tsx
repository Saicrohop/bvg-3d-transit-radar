import React, { useState } from 'react';
import { TextInput } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DepartureChooser, type DepartureChoice } from '../DepartureChooser';
import { I18nProvider } from '../../i18n';

// 2026-12-11 11:02 in Berlin (UTC+1)
const NOW = new Date('2026-12-11T10:02:00Z');

function setup(coverage = { min: '2026-12-01', max: '2026-12-14' }) {
  const calls: DepartureChoice[] = [];
  function Harness() {
    const [value, setValue] = useState<DepartureChoice>({ kind: 'now' });
    return (
      <I18nProvider locale="en">
        <DepartureChooser
          coverage={coverage}
          value={value}
          now={NOW}
          onChange={(v) => {
            calls.push(v);
            setValue(v);
          }}
        />
      </I18nProvider>
    );
  }
  render(<Harness />);
  return calls;
}

describe('DepartureChooser', () => {
  afterEach(() => {
    delete (globalThis as { __mockPickedTime?: string }).__mockPickedTime;
  });

  it('starts on Now with no day strip and no text field', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Now', selected: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tomorrow' })).toBeNull();
    expect(screen.UNSAFE_queryByType(TextInput)).toBeNull();
  });

  it('Other time defaults to today and the next 5 minutes in Berlin', () => {
    const calls = setup();
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    expect(calls).toEqual([{ kind: 'at', serviceDate: '2026-12-11', time: '11:05' }]);
  });

  it('emits tomorrow at 18:30 after picking the day and the time', () => {
    const calls = setup();
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.press(screen.getByRole('button', { name: /^Other time \d\d:\d\d$/ }));
    (globalThis as { __mockPickedTime?: string }).__mockPickedTime = '18:30';
    expect(screen.getByLabelText('mock picker time 24h')).toBeTruthy();
    fireEvent.press(screen.getByTestId('mock-datetimepicker'));
    expect(calls[calls.length - 1]).toEqual({ kind: 'at', serviceDate: '2026-12-12', time: '18:30' });
    expect(screen.queryByTestId('mock-datetimepicker')).toBeNull();
  });

  it('shows Today and Tomorrow labels and disables the day after coverage.max', () => {
    setup({ min: '2026-12-01', max: '2026-12-12' });
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    expect(screen.getByRole('button', { name: 'Today' })).toBeTruthy();
    const after = screen.getByRole('button', { name: /13/ });
    expect(after.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('button', { name: 'Tomorrow' }).props.accessibilityState).not.toMatchObject({
      disabled: true,
    });
  });

  it('returns to Now', () => {
    const calls = setup();
    fireEvent.press(screen.getByRole('button', { name: 'Other time' }));
    fireEvent.press(screen.getByRole('button', { name: 'Now' }));
    expect(calls[calls.length - 1]).toEqual({ kind: 'now' });
  });
});
