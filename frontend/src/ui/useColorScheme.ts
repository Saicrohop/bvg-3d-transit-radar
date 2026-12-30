import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-color-scheme: dark)'

function subscribe(notify: () => void) {
  const media = window.matchMedia?.(QUERY)
  media?.addEventListener('change', notify)
  return () => media?.removeEventListener('change', notify)
}

function getScheme(): 'light' | 'dark' {
  return window.matchMedia?.(QUERY).matches ? 'dark' : 'light'
}

/** The scheme of the system, for what CSS cannot colour, such as the map. */
export function useColorScheme() {
  return useSyncExternalStore(subscribe, getScheme, () => 'light' as const)
}
