import { useLayoutEffect, useReducer, useRef, useState } from 'react'

import { berlinNow } from '../planner/berlinTime'
import { upcomingJourney, type JourneyItem } from '../planner/journeyFormat'
import { PlannerApiError, type PlannerClient } from '../planner/plannerClient'
import { findStation } from '../planner/searchStations'
import type { JourneySearchResponse, Station } from '../planner/types'
import { searchRequest, type SearchOptions } from '../planner/useJourneySearch'
import { NEXT_CHANGE_MS } from '../planner/useSoon'
import { usePageVisibility } from '../ui/usePageVisibility'
import type { FavoriteJourney } from './favorites'

/** Only the first saved journeys are asked for: the planner answers one search at a time. */
const LIMIT = 4
/** A slower planner is left alone, so that it stays free for the person. */
const SLOW_MS = 5_000
/** After a failure, or an answer with nothing to show, before the same is asked again. */
const PAUSE_MS = 5 * 60_000
/**
 * The planner goes on computing an aborted search. So soon after coming back, or after a change of
 * the options that stopped a request, a slow answer may only be waiting behind that one.
 */
const BUSY_MS = 30_000

type Wanted = { id: number; key: string; origin: Station; destination: Station }
type Answer = {
  /** The stations and options it was asked for. */
  key: string
  /** Null after a failure. */
  response: JourneySearchResponse | null
  /** The day on the clock when it was asked for. */
  serviceDate: string
  askedAt: number
  /** It had nothing to show when it arrived. */
  empty: boolean
}

function wantedOf(journeys: FavoriteJourney[], stations: Station[] | null, options: SearchOptions): Wanted[] {
  const { fewerChanges, withoutBus } = options
  return journeys.slice(0, LIMIT).flatMap((journey) => {
    const origin = findStation(stations, journey.origin.stationId)
    const destination = findStation(stations, journey.destination.stationId)
    // Two saved stations may since have been joined into one.
    if (!origin || !destination || origin === destination) return []
    const key = [origin.station_id, destination.station_id, fewerChanges, withoutBus].join('>')
    return [{ id: journey.id, key, origin, destination }]
  })
}

/**
 * The next departure of the first saved journeys, by journey id. They are asked for one at a
 * time while `enabled` and the page is visible, and a moment after the last change of the options;
 * what is known is also returned otherwise.
 */
export function useNextDepartures({ client, journeys, stations, options, scheduleHash, reload, enabled, now }: {
  client: Pick<PlannerClient, 'planStationJourneys'>
  journeys: FavoriteJourney[]
  stations: Station[] | null
  /** As for the person's own searches. */
  options: SearchOptions
  /** The schedule of the station list, and how to load the list anew. */
  scheduleHash: string | undefined
  reload(): void
  enabled: boolean
  now: Date
}): Map<number, JourneyItem> {
  const [answers, setAnswers] = useState<ReadonlyMap<number, Answer>>(new Map())
  const visible = usePageVisibility()
  const running = useRef<{ id: number; key: string; controller: AbortController } | null>(null)
  const tooSlow = useRef(false)
  const pausedUntil = useRef(0)
  /** Allowed to ask: enabled and the page visible. */
  const wasOn = useRef(false)
  const hasBeenOn = useRef(false)
  /** The last return, or change of the options that stopped a request. */
  const busySince = useRef(-Infinity)
  const askedFor = useRef(options)
  /** Runs after a change of the options, until the next one is no longer to be expected. */
  const optionsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [, renderAgain] = useReducer((count: number) => count + 1, 0)
  /** The other schedules for which the list was already asked for again. */
  const reloadedFor = useRef(new Set<string>())

  const wanted = wantedOf(journeys, stations, options)
  const upcoming = new Map<number, JourneyItem>()
  for (const { id, key } of wanted) {
    const answer = answers.get(id)
    if (answer?.key !== key || !answer.response) continue
    const next = upcomingJourney(answer.response, answer.serviceDate, now)
    if (next) upcoming.set(id, next)
  }

  const isDue = ({ id, key }: Wanted) => {
    const answer = answers.get(id)
    if (answer?.key !== key) return true
    if (upcoming.has(id)) return false
    // Once all that it showed has left, there is something new to ask for.
    return !answer.empty || now.getTime() - answer.askedAt >= PAUSE_MS
  }

  const ask = async ({ id, key, origin, destination }: Wanted) => {
    const controller = new AbortController()
    const { signal } = controller
    running.current = { id, key, controller }
    // Not sent yet when React, in development, takes the effects down right after mounting.
    await Promise.resolve()
    if (signal.aborted) return
    const askedAt = Date.now()
    const body = searchRequest(origin, destination, { kind: 'now' }, options, new Date(askedAt))
    const maybeBusy = askedAt - busySince.current < BUSY_MS
    const timer = setTimeout(() => {
      if (maybeBusy) pausedUntil.current = Date.now() + PAUSE_MS
      else tooSlow.current = true
      controller.abort()
      running.current = null
    }, SLOW_MS)
    signal.addEventListener('abort', () => clearTimeout(timer))
    let response: JourneySearchResponse | null = null
    try {
      response = await client.planStationJourneys(body, signal)
    } catch (error) {
      if (!signal.aborted && error instanceof PlannerApiError && error.code === 'network_unavailable') {
        pausedUntil.current = Date.now() + PAUSE_MS
      }
    }
    clearTimeout(timer)
    if (signal.aborted) return
    running.current = null
    const answered = response?.snapshot.schedule_hash
    if (answered && answered !== scheduleHash && !reloadedFor.current.has(answered)) {
      reloadedFor.current.add(answered)
      reload()
    }
    const { serviceDate } = berlinNow(new Date(askedAt))
    const empty = !response || !upcomingJourney(response, serviceDate, new Date())
    setAnswers((all) => new Map(all).set(id, { key, response, serviceDate, askedAt, empty }))
  }

  // After every render, and before the person's own search is sent: a layout effect.
  useLayoutEffect(() => {
    const on = enabled && visible
    if (on && !wasOn.current && hasBeenOn.current) busySince.current = Date.now()
    wasOn.current = on
    hasBeenOn.current ||= on
    const { fewerChanges, withoutBus } = askedFor.current
    const otherOptions = options.fewerChanges !== fewerChanges || options.withoutBus !== withoutBus
    askedFor.current = options
    if (otherOptions) {
      clearTimeout(optionsTimer.current)
      optionsTimer.current = setTimeout(() => {
        optionsTimer.current = undefined
        renderAgain()
      }, NEXT_CHANGE_MS)
    }
    const current = running.current
    if (current && !(on && wanted.some((one) => one.id === current.id && one.key === current.key))) {
      current.controller.abort()
      running.current = null
      if (otherOptions) busySince.current = Date.now()
    }
    if (!on || optionsTimer.current !== undefined || running.current || tooSlow.current || now.getTime() < pausedUntil.current) return
    const next = wanted.find(isDue)
    if (next) void ask(next)
  })

  useLayoutEffect(
    () => () => {
      running.current?.controller.abort()
      running.current = null
      clearTimeout(optionsTimer.current)
      optionsTimer.current = undefined
    },
    [],
  )

  return upcoming
}
