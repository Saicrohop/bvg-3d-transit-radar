import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';

import { FAVORITES_KEY, parseFavorites, type Favorites } from './favorites';

/**
 * The favourites kept on this device. Call it once, at the top: two copies would not
 * see each other's changes.
 */
export function useFavorites(): {
  /** Null while loading, and for good when storage could not be read. */
  favorites: Favorites | null;
  /** True once reading has failed, to tell that apart from loading. */
  failed: boolean;
  /** Applies the change after the ones still being written; false when it could not be saved. */
  update(change: (current: Favorites) => Favorites): Promise<boolean>;
} {
  const [favorites, setFavorites] = useState<Favorites | null>(null);
  const [failed, setFailed] = useState(false);
  /** What is really stored; null means nothing may be written over it. */
  const stored = useRef<Favorites | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    AsyncStorage.getItem(FAVORITES_KEY).then(
      (text) => {
        if (!mounted.current) return;
        stored.current = parseFavorites(text);
        setFavorites(stored.current);
      },
      // Unread stays null, so that the list on the device is not replaced.
      () => {
        if (mounted.current) setFailed(true);
      },
    );
    return () => {
      mounted.current = false;
    };
  }, []);

  const update = useCallback((change: (current: Favorites) => Favorites) => {
    if (!stored.current) return Promise.resolve(false);
    const result = queue.current.then(async () => {
      // Outside the guard: a bug in a change is not a failure to save.
      const next = change(stored.current!);
      try {
        await AsyncStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        return false;
      }
      stored.current = next;
      if (mounted.current) setFavorites(next);
      return true;
    });
    queue.current = result.catch(() => {});
    return result;
  }, []);

  return { favorites, failed, update };
}
