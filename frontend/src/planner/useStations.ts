import { useCallback, useEffect, useRef, useState } from 'react'

import type { MessageKey } from '../i18n'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import type { StationListResponse } from './types'

// Waits before the automatic retries. Without any list, the last one repeats until
// a list loads: the planner takes over a minute to warm up and may be started later.
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]
const ENDLESS_RETRY_DELAY_MS = 30_000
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
  const hasList = useRef(false)
  /** Automatic retries since the page or the reader last asked for the list. */
  const retries = useRef(0)
  /** Identifies the running request; the answer to any other one is ignored. */
  const running = useRef<object | null>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastLoad = useRef(0)

  /** Asks for the list now, instead of at the scheduled retry. Never runs two requests at once. */
  const request = useCallback(
    function request() {
      if (running.current) return
      clearTimeout(retryTimer.current)
      const current = {}
      running.current = current
      lastLoad.current = Date.now()
      client.getStations().then(
        (response) => {
          if (running.current !== current) return
          running.current = null
          hasList.current = true
          setList(response)
          setError(null)
        },
        (caught: unknown) => {
          if (running.current !== current) return
          running.current = null
          // The message stays on screen until a retry succeeds or fails for another reason.
          setError(stationsErrorKey(caught))
          const delay = RETRY_DELAYS_MS[retries.current] ?? (hasList.current ? undefined : ENDLESS_RETRY_DELAY_MS)
          retries.current += 1
          if (delay !== undefined) retryTimer.current = setTimeout(request, delay)
        },
      )
    },
    [client],
  )

  /** Starts a fresh automatic-retry window. */
  const reload = useCallback(() => {
    retries.current = 0
    setError(null)
    request()
  }, [request])

  useEffect(() => {
    reload()
    return () => {
      // Ignore a response that arrives after unmount, and stop retrying.
      running.current = null
      clearTimeout(retryTimer.current)
    }
  }, [reload])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      // The reader may have just started the planner in another window.
      if (!hasList.current) request()
      // The planner may have switched schedules while the tab was in the background.
      else if (Date.now() - lastLoad.current >= REFRESH_INTERVAL_MS) reload()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [reload, request])

  return { list, error, reload }
}
