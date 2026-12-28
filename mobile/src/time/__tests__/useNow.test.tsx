import React from 'react';
import { AppState, Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { useNow } from '../useNow';

type Listener = (state: string) => void;

function Probe() {
  const now = useNow();
  return <Text testID="now">{String(now.getTime())}</Text>;
}

describe('useNow', () => {
  let listeners: Listener[];
  let removed: number;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    listeners = [];
    removed = 0;
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, l: Listener) => {
      listeners.push(l);
      return { remove: () => { removed += 1; } };
    }) as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const value = (r: ReturnType<typeof render>) => Number(r.getByTestId('now').props.children);

  it('ticks every 30 seconds while active', () => {
    const r = render(<Probe />);
    const start = value(r);
    act(() => { jest.advanceTimersByTime(29_000); });
    expect(value(r)).toBe(start);
    act(() => { jest.advanceTimersByTime(1_000); });
    expect(value(r)).toBe(start + 30_000);
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(value(r)).toBe(start + 60_000);
  });

  it('stops ticking in the background and refreshes on return', () => {
    const r = render(<Probe />);
    const start = value(r);
    act(() => { listeners.forEach((l) => l('background')); });
    act(() => { jest.advanceTimersByTime(120_000); });
    expect(value(r)).toBe(start);
    act(() => { listeners.forEach((l) => l('active')); });
    expect(value(r)).toBe(start + 120_000);
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(value(r)).toBe(start + 150_000);
  });

  it('removes the AppState listener on unmount', () => {
    const r = render(<Probe />);
    r.unmount();
    expect(removed).toBe(1);
  });
});
