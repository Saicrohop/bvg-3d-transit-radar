import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Current time, refreshed every `intervalMs` while the app is active. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      setNow(new Date());
      timer = setInterval(() => setNow(new Date()), intervalMs);
    };

    if (AppState.currentState === 'active') start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
      else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [intervalMs]);

  return now;
}
