import { useEffect, useRef, useState } from 'react'

import { usePageVisibility } from '../ui/usePageVisibility'
import { firstLeavesAt } from './boardRows'
import type { DepartureChoice } from './departureText'
import { PlannerApiError } from './plannerClient'
import type { DepartureBoardResponse, Station } from './types'
import { searchError, serviceTimeOf, type PlanClient, type SearchError } from './useJourneySearch'
import { NEXT_CHANGE_MS, useSoon } from './useSoon'

/** From one request to the next that nobody asked for, also after a failure. */
const REFRESH_PAUSE_MS = 60_000
/** A board without rows has no departure to wait for. */
const EMPTY_PAUSE_MS = 5 * 60_000

type Shown = {
  /** The station and time it is for. */
  key: string
  board: DepartureBoardResponse | null
  loading: boolean
  error: SearchError | null
}

const nothingYet = (key: string): Shown => ({ key, board: null, loading: true, error: null })

/**
 * The departures of a station as the planner gave them; with "now" what has left is still among
 * them (see `currentRows`), and the board is asked for again once something has.
 */
export function useDepartureBoard({ client, station, departure, active, now, reload, scheduleHash }: {
  client: Pick<PlanClient, 'getDepartures'>
  station: Station
  departure: DepartureChoice
  /** False while another area of the site is shown: the board then only stays as it is. */
  active: boolean
  /** The time that the screen shows. When it changes the clock is looked at again, as after a sleep. */
  now: Date
  /** The schedule of the station list, and how to load the list anew. */
  reload(): void
  scheduleHash: string | undefined
}): {
  board: DepartureBoardResponse | null
  /** The person waits for a board, the first one or after `retry`; not while it refreshes by itself. */
  loading: boolean
  /** Also beside a board, when its refresh failed. */
  error: SearchError | null
  retry(): void
} {
  const { station_id } = station
  const key = [station_id, ...(departure.kind === 'now' ? ['now'] : [departure.serviceDate, departure.time])].join()
  const [shown, setShown] = useState(() => nothingYet(key))
  // While rendering, so that no board is ever shown under another station or time.
  if (shown.key !== key) setShown(nothingYet(key))

  const visible = usePageVisibility()
  const running = useRef<AbortController | null>(null)
  const askedAt = useRef(-Infinity)
  const askedStation = useRef<string | null>(null)
  /** For what is needed only when an answer comes. */
  const latest = useRef({ reload, scheduleHash })
  latest.current = { reload, scheduleHash }
  /** For what the list was already loaded again. */
  const reloadedFor = useRef(new Set<string>())

  const reloadOnce = (reason: string) => {
    if (reloadedFor.current.has(reason)) return
    reloadedFor.current.add(reason)
    latest.current.reload()
  }

  const ask = async () => {
    const controller = new AbortController()
    const { signal } = controller
    running.current = controller
    // Not sent yet when React, in development, takes the effects down right after mounting.
    await Promise.resolve()
    if (signal.aborted) return
    askedStation.current = station_id
    askedAt.current = Date.now()
    const { serviceDate, time } = serviceTimeOf(departure, new Date(askedAt.current))
    const finish = (change: Partial<Shown>) => {
      running.current = null
      setShown((current) => (current.key === key ? { ...current, loading: false, ...change } : current))
    }
    try {
      const board = await client.getDepartures({ station_id, service_date: serviceDate, departure_after: time }, signal)
      if (signal.aborted) return
      finish({ board, error: null })
      const { schedule_hash } = board.snapshot
      if (schedule_hash !== latest.current.scheduleHash) reloadOnce(schedule_hash)
    } catch (caught) {
      // An aborted request also rejects; it is not an error.
      if (signal.aborted) return
      finish({ error: searchError(caught) })
      // A station the planner no longer knows means that the list is stale.
      if (caught instanceof PlannerApiError && caught.code === 'stop_not_found') {
        reloadOnce(`without the station: ${latest.current.scheduleHash}`)
      }
    }
  }

  /** That of the latest render, for the effects. */
  const askNow = useRef(ask)
  askNow.current = ask
  const { soon: askSoon, drop: dropAsk } = useSoon<void>(() => void ask(), NEXT_CHANGE_MS)

  useEffect(() => {
    if (askedStation.current === station_id) askSoon()
    else void askNow.current()
    return () => {
      dropAsk()
      running.current?.abort()
      running.current = null
    }
    // The key stands for the station and the time, which may come in new objects.
  }, [key, station_id, askSoon, dropAsk])

  const { board } = shown
  const refreshes = departure.kind === 'now' && active && visible
  useEffect(() => {
    if (!refreshes || !board || running.current) return
    const outdatedAt = firstLeavesAt(board) ?? askedAt.current + EMPTY_PAUSE_MS
    const dueAt = Math.max(outdatedAt, askedAt.current + REFRESH_PAUSE_MS)
    let timer: ReturnType<typeof setTimeout> | undefined
    const askWhenDue = () => {
      const left = dueAt - Date.now()
      // Asked too early, the board would still have what is about to leave.
      if (left > 0) timer = setTimeout(askWhenDue, left)
      else void askNow.current()
    }
    askWhenDue()
    return () => clearTimeout(timer)
    // `shown` changes after each answer and failure, from which the next request is planned.
  }, [refreshes, board, shown, now])

  const retry = () => {
    if (shown.loading) return
    setShown({ ...shown, loading: true, error: null })
    // A refresh that runs already is the next try.
    if (!running.current) void ask()
  }

  return { board, loading: shown.loading, error: shown.error, retry }
}
