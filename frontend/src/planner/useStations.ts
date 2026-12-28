import { useCallback, useEffect, useRef, useState } from 'react'

import type { MessageKey } from '../i18n'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import type { StationListResponse } from './types'

// The planner may take over a minute to warm up, so the site keeps asking.
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]
/** Returning to the tab reloads the station list at most this often. */
const REFRESH_INTERVAL_MS = 10 * 60_000

function stationsErrorKey(error: unknown): MessageKey {
  switch (error instanceof PlannerApiError ? error.code : null) {
    case 'network_unavailable':
      return 'plannerUnavailable'
    case 'snapshot_unavailable':
      return 'scheduleUnavailable'
    default:
      return 'stationsUnavailable'
  }
}

/**
 * Station list with automatic retries. `client` must keep its identity between
 * renders: a new one starts a new load.
 */
export function useStations(client: Pick<PlannerClient, 'getStations'>): {
  list: StationListResponse | null
  error: MessageKey | null
  reload(): void
} {
  const [list, setList] = useState<StationListResponse | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const sequence = useRef(0)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastLoad = useRef(0)

  /** Loads the list; after a failure, retries on its own with a growing delay. */
  const load = useCallback(
    function load(attempt: number) {
      const current = ++sequence.current
      clearTimeout(retryTimer.current)
      lastLoad.current = Date.now()
      // Automatic retries keep the message on screen until one of them succeeds.
      if (attempt === 0) setError(null)
      client.getStations().then(
        (response) => {
          if (sequence.current !== current) return
          setList(response)
          setError(null)
        },
        (caught: unknown) => {
          if (sequence.current !== current) return
          setError(stationsErrorKey(caught))
          const delay = RETRY_DELAYS_MS[attempt]
          if (delay !== undefined) retryTimer.current = setTimeout(() => load(attempt + 1), delay)
        },
      )
    },
    [client],
  )

  /** A manual reload always starts a fresh automatic-retry window. */
  const reload = useCallback(() => load(0), [load])

  useEffect(() => {
    load(0)
    return () => {
      // Ignore a response that arrives after unmount, and stop retrying.
      sequence.current += 1
      clearTimeout(retryTimer.current)
    }
  }, [load])

  useEffect(() => {
    // The planner may have switched schedules while the tab was in the background.
    const refresh = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad.current >= REFRESH_INTERVAL_MS) load(0)
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [load])

  return { list, error, reload }
}
