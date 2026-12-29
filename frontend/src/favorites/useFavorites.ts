import { useCallback, useEffect, useState } from 'react'

import { EMPTY_FAVORITES, FAVORITES_KEY, parseFavorites, type Favorites } from './favorites'

/** Throws when the browser blocks storage. */
const readStored = () => parseFavorites(localStorage.getItem(FAVORITES_KEY))

function readOrEmpty(): Favorites {
  try {
    return readStored()
  } catch {
    return EMPTY_FAVORITES
  }
}

/** The favourites kept on this device, in step with other tabs. */
export function useFavorites(): {
  favorites: Favorites
  /** Applies the change to what is stored now; false when it could not be saved. */
  update(change: (current: Favorites) => Favorites): boolean
} {
  const [favorites, setFavorites] = useState(readOrEmpty)

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // A null key means that another tab cleared the whole storage.
      if (event.key === FAVORITES_KEY || event.key === null) setFavorites(readOrEmpty())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const update = useCallback((change: (current: Favorites) => Favorites) => {
    let current: Favorites
    try {
      // Read again: another tab may have saved since the last render.
      current = readStored()
    } catch {
      return false
    }
    // Outside the guards: a bug in a change is not a failure to save.
    const next = change(current)
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next))
    } catch {
      return false
    }
    setFavorites(next)
    return true
  }, [])

  return { favorites, update }
}
