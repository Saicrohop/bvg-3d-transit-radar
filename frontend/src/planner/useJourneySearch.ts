import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { MessageKey } from '../i18n'
import { berlinNow, clockToEpochMs, epochMsToGtfsTime } from './berlinTime'
import type { DepartureChoice } from './departureText'
import {
  arrivalBeforeLast,
  arrivalOfLast,
  departureAfterLast,
  departureOfLast,
  firstJourney,
  listedJourneys,
  mainJourneys,
  sameJourney,
  type JourneyItem,
} from './journeyFormat'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import type { JourneySearchResponse, Station, StationJourneySearchRequest } from './types'
import type { useStations } from './useStations'

/** What the person asks for besides the stations and the time. */
export type SearchOptions = { fewerChanges: boolean; withoutBus: boolean }
export const NO_OPTIONS: SearchOptions = { fewerChanges: false, withoutBus: false }

export type SearchQuery = {
  origin?: Station
  destination?: Station
  departure: DepartureChoice
  options: SearchOptions
}
export type SearchResult = {
  response: JourneySearchResponse
  origin: Station
  destination: Station
  /** What it answers. */
  query: SearchQuery
  /** The day and time on the clock that were asked for; for "now", those of the moment of asking. */
  serviceDate: string
  time: string
}
export type SearchError = { key: MessageKey; withCoverageDate: boolean; retryable: boolean }
/** The search for later journeys or, when arriving, earlier ones; `none` once there are no more to find. */
export type MoreState = 'idle' | 'loading' | 'none' | 'failed'
export type PlanClient = Pick<PlannerClient, 'planStationJourneys' | 'planAlternatives' | 'getDepartures'>

const DIRECT_LIMIT = 5
/** After this long the search says that it may take a while and offers to cancel. */
export const SLOW_SEARCH_MS = 5_000

function errorCode(error: unknown): string | null {
  return error instanceof PlannerApiError ? error.code : null
}

export function searchError(error: unknown): SearchError {
  switch (errorCode(error)) {
    case 'service_date_out_of_coverage':
      return { key: 'outOfCoverage', withCoverageDate: true, retryable: false }
    case 'network_unavailable':
      return { key: 'plannerUnavailable', withCoverageDate: false, retryable: true }
    case 'unsupported_frequency_service':
      return { key: 'unsupportedService', withCoverageDate: false, retryable: false }
    case 'snapshot_unavailable':
      return { key: 'scheduleUnavailable', withCoverageDate: false, retryable: false }
    default:
      // internal_error, invalid_response, request_failed, invalid_request, stop_not_found, unknown codes.
      return { key: 'searchFailed', withCoverageDate: false, retryable: true }
  }
}

/** A time of a service day, which the nights the clock changes is not the one on the clock. */
type ServiceTime = { serviceDate: string } & ({ departureAfter: string } | { arrivalBy: string })

function requestAt(
  origin: Station, destination: Station, when: ServiceTime, options: SearchOptions,
): StationJourneySearchRequest {
  return {
    origin_station_id: origin.station_id,
    destination_station_id: destination.station_id,
    service_date: when.serviceDate,
    ...('arrivalBy' in when ? { arrival_by: when.arrivalBy } : { departure_after: when.departureAfter }),
    direct_limit: DIRECT_LIMIT,
    estimated_transfers: true,
    ...(options.fewerChanges && { fewer_changes: true }),
    ...(options.withoutBus && { without_bus: true }),
  }
}

/**
 * What is chosen as time of a service day; "Now" is the minute of `now`. To arrive it is the last
 * second of the minute: an arrival at 09:00:30 is shown as 09:00, so it counts as "by 09:00".
 */
export function serviceTimeOf(departure: DepartureChoice, now: Date): { serviceDate: string; time: string } {
  if (departure.kind === 'now') return epochMsToGtfsTime(Math.floor(now.getTime() / 60_000) * 60_000)
  const minute = clockToEpochMs(departure.serviceDate, departure.time)
  return epochMsToGtfsTime(departure.kind === 'arrive' ? minute + 59_000 : minute)
}

/** What a search sends; "Now" is the minute of `now`, by default the moment of asking. */
export function searchRequest(
  origin: Station, destination: Station, departure: DepartureChoice, options: SearchOptions, now = new Date(),
): StationJourneySearchRequest {
  const { serviceDate, time } = serviceTimeOf(departure, now)
  const when = departure.kind === 'arrive' ? { serviceDate, arrivalBy: time } : { serviceDate, departureAfter: time }
  return requestAt(origin, destination, when, options)
}

/**
 * What to ask for to go on from the journeys passed: the second only when the first brings nothing new.
 * The planner chooses the number of changes of a page from its quickest journey, so where that
 * matters a page starts with the last one listed; from the next minute on it may allow more.
 */
function pagesAfter(passed: JourneyItem[], { departure, options }: SearchQuery): ServiceTime[] {
  if (departure.kind === 'arrive') return [arrivalOfLast(passed), arrivalBeforeLast(passed)]
  return options.fewerChanges ? [departureOfLast(passed), departureAfterLast(passed)] : [departureAfterLast(passed)]
}

/** The journey search and what it shows. The form that asks for it belongs to the caller. */
export function useJourneySearch(
  client: Omit<PlanClient, 'getDepartures'>, stations: ReturnType<typeof useStations>, now: Date,
): {
  coverage: { min: string; max: string } | null
  todayOutOfCoverage: boolean
  searchable(query: SearchQuery): boolean
  search(query: SearchQuery): void
  /** Stops the running search. */
  cancel(): void
  /** Also clears what is shown. */
  invalidate(): void
  searching: boolean
  slow: boolean
  result: SearchResult | null
  alternatives: JourneySearchResponse | null
  /** Journeys added to the main group, later or, when arriving, earlier; and the answers with their alternatives. */
  more: JourneyItem[]
  moreAlternatives: JourneySearchResponse[]
  moreState: MoreState
  loadMore(): void
  error: SearchError | null
  /** Grows by one each time a search ends with a result or an error. */
  settled: number
  selected: JourneyItem | null
  select(item: JourneyItem): void
} {
  /** The running search; each one gets the full time before it is called slow. */
  const [searching, setSearching] = useState<AbortController | null>(null)
  const [slow, setSlow] = useState(false)
  const [result, setResult] = useState<SearchResult | null>(null)
  /** The result again with its alternatives, which take longer to find. */
  const [alternatives, setAlternatives] = useState<JourneySearchResponse | null>(null)
  const [more, setMore] = useState<JourneyItem[]>([])
  const [moreAlternatives, setMoreAlternatives] = useState<JourneySearchResponse[]>([])
  const [moreState, setMoreState] = useState<MoreState>('idle')
  const [error, setError] = useState<SearchError | null>(null)
  const [settled, setSettled] = useState(0)
  const [selected, setSelected] = useState<JourneyItem | null>(null)
  const requestSeq = useRef(0)
  const request = useRef<AbortController | null>(null)

  const { list, reload } = stations
  const coverage = useMemo(
    () => (list ? { min: list.snapshot.calendar_min_date, max: list.snapshot.calendar_max_date } : null),
    [list],
  )
  const today = berlinNow(now).serviceDate
  const todayOutOfCoverage = coverage !== null && (today < coverage.min || today > coverage.max)

  /** Stops the running search, if any; whatever it still answers is ignored. */
  const cancel = useCallback(() => {
    requestSeq.current += 1
    request.current?.abort()
    setSearching(null)
    setSlow(false)
  }, [])

  const invalidate = useCallback(() => {
    cancel()
    setResult(null)
    setAlternatives(null)
    setMore([])
    setMoreAlternatives([])
    setMoreState('idle')
    setError(null)
    setSelected(null)
  }, [cancel])

  useEffect(
    () => () => {
      requestSeq.current += 1
      request.current?.abort()
    },
    [],
  )

  useEffect(() => {
    if (!searching) return
    const timer = setTimeout(() => setSlow(true), SLOW_SEARCH_MS)
    return () => clearTimeout(timer)
  }, [searching])

  const searchable = (query: SearchQuery): query is SearchQuery & { origin: Station; destination: Station } =>
    coverage !== null
    && query.origin !== undefined && query.destination !== undefined
    && query.origin.station_id !== query.destination.station_id
    && !(query.departure.kind === 'now' && todayOutOfCoverage)

  /** A journey from another schedule than the station list means the list is to be refreshed. */
  const reloadIfOtherSchedule = (response: JourneySearchResponse) => {
    if (response.snapshot.schedule_hash !== list?.snapshot.schedule_hash) reload()
  }

  /** Without them the journeys found are still good, so a failure is not shown. */
  const loadAlternatives = async (
    body: StationJourneySearchRequest, signal: AbortSignal, sequence: number,
    keep: (response: JourneySearchResponse) => void,
  ) => {
    try {
      const response = await client.planAlternatives(body, signal)
      if (requestSeq.current === sequence) keep(response)
    } catch {
      // The list and the detail just stay without them.
    }
  }

  /** The next page of the same search; it only adds to the main group. */
  const loadMore = async () => {
    if (!result || !request.current || moreState === 'loading' || moreState === 'none') return
    const { response: found, origin, destination, query, serviceDate } = result
    // The search's own signal: whatever ends the search ends its pages too.
    const { signal } = request.current
    const sequence = requestSeq.current
    const latestFirst = query.departure.kind === 'arrive'
    const main = [...mainJourneys(found, serviceDate, latestFirst), ...more]
    const listed = listedJourneys(found, alternatives, serviceDate, more)
    const notIn = (known: JourneyItem[]) => (item: JourneyItem) => !known.some((one) => sameJourney(one, item))
    setMoreState('loading')
    try {
      let passed = main
      let pages = pagesAfter(passed, query)
      for (let when = pages.shift(); when; when = pages.shift()) {
        const body = requestAt(origin, destination, when, query.options)
        const response = await client.planStationJourneys(body, signal)
        if (requestSeq.current !== sequence) return
        const page = mainJourneys(response, serviceDate, latestFirst)
        const added = page.filter(notIn(listed))
        if (added.length > 0) {
          setMore([...more, ...added])
          setMoreState('idle')
          void loadAlternatives(body, signal, sequence, (answer) => setMoreAlternatives((all) => [...all, answer]))
        }
        reloadIfOtherSchedule(response)
        if (added.length > 0) return
        // Shown already, but in another group: the page got further, so more may come after it. Each
        // is passed once, which bounds the requests: there is one suggestion and a few other ways.
        const further = page.filter(notIn(passed))
        if (further.length > 0) {
          passed = [...passed, ...further]
          pages = pagesAfter(passed, query)
        }
      }
      setMoreState('none')
    } catch (caught) {
      if (requestSeq.current !== sequence) return
      // Outside of the days of the schedule there is nothing more.
      setMoreState(errorCode(caught) === 'service_date_out_of_coverage' ? 'none' : 'failed')
      if (errorCode(caught) === 'stop_not_found') reload()
    }
  }

  /** Takes what to search for, so that it does not depend on state that has not changed yet. */
  const search = async (query: SearchQuery) => {
    if (!searchable(query)) return
    const { origin, destination, departure, options } = query
    const asked = new Date()
    const body = searchRequest(origin, destination, departure, options, asked)
    const { serviceDate, time } = departure.kind === 'now' ? berlinNow(asked) : departure
    invalidate()
    const sequence = requestSeq.current
    const controller = new AbortController()
    request.current = controller
    setSearching(controller)
    try {
      const response = await client.planStationJourneys(body, controller.signal)
      if (requestSeq.current !== sequence) return
      setResult({ response, origin, destination, query, serviceDate, time })
      // Its stops, its map and the way to save it are then in sight without another click.
      const first = firstJourney(response, serviceDate, departure.kind === 'arrive')
      setSelected(first)
      if (first) void loadAlternatives(body, controller.signal, sequence, setAlternatives)
      reloadIfOtherSchedule(response)
    } catch (caught) {
      // A cancelled or superseded search also rejects; it is not an error.
      if (requestSeq.current !== sequence) return
      setError(searchError(caught))
      // A station the server no longer knows means the station list is stale.
      if (errorCode(caught) === 'stop_not_found') reload()
    }
    setSettled((count) => count + 1)
    setSearching(null)
    setSlow(false)
  }

  return {
    coverage,
    todayOutOfCoverage,
    searchable,
    search: (query) => void search(query),
    cancel,
    invalidate,
    searching: searching !== null,
    slow,
    result,
    alternatives,
    more,
    moreAlternatives,
    moreState,
    loadMore: () => void loadMore(),
    error,
    settled,
    selected,
    select: setSelected,
  }
}
