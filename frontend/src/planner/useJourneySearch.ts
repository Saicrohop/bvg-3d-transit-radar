import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { MessageKey } from '../i18n'
import { berlinNow } from './berlinTime'
import type { DepartureChoice } from './DepartureChooser'
import {
  departureAfterLast,
  firstJourney,
  mainJourneys,
  otherWays,
  sameJourney,
  transferSuggestions,
  type JourneyItem,
} from './journeyFormat'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import type { JourneySearchResponse, Station, StationJourneySearchRequest } from './types'
import type { useStations } from './useStations'

export type SearchQuery = { origin?: Station; destination?: Station; departure: DepartureChoice }
export type SearchResult = {
  response: JourneySearchResponse
  origin: Station
  destination: Station
  serviceDate: string
  departureAfter: string
}
export type SearchError = { key: MessageKey; withCoverageDate: boolean; retryable: boolean }
/** The search for later journeys; `none` once there are no more to find. */
export type LaterState = 'idle' | 'loading' | 'none' | 'failed'
export type PlanClient = Pick<PlannerClient, 'planStationJourneys' | 'planAlternatives'>

const DIRECT_LIMIT = 5
/** After this long the search says that it may take a while and offers to cancel. */
const SLOW_SEARCH_MS = 5_000

function errorCode(error: unknown): string | null {
  return error instanceof PlannerApiError ? error.code : null
}

function searchError(error: unknown): SearchError {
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

/** What a search sends; "Now" is resolved in Europe/Berlin at the moment of asking. */
export function searchRequest(
  origin: Station, destination: Station, departure: DepartureChoice,
): StationJourneySearchRequest {
  const { serviceDate, time } = departure.kind === 'now' ? berlinNow(new Date()) : departure
  return {
    origin_station_id: origin.station_id,
    destination_station_id: destination.station_id,
    service_date: serviceDate,
    departure_after: `${time}:00`,
    direct_limit: DIRECT_LIMIT,
  }
}

/** The journey search and what it shows. The form that asks for it belongs to the caller. */
export function useJourneySearch(client: PlanClient, stations: ReturnType<typeof useStations>, now: Date): {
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
  /** Journeys added after the main group, and the answers with their alternatives. */
  later: JourneyItem[]
  laterAlternatives: JourneySearchResponse[]
  laterState: LaterState
  loadLater(): void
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
  const [later, setLater] = useState<JourneyItem[]>([])
  const [laterAlternatives, setLaterAlternatives] = useState<JourneySearchResponse[]>([])
  const [laterState, setLaterState] = useState<LaterState>('idle')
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
    setLater([])
    setLaterAlternatives([])
    setLaterState('idle')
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

  /** A page of the same search from after the last departure; it only adds to the main group. */
  const loadLater = async () => {
    if (!result || !request.current || laterState === 'loading' || laterState === 'none') return
    const { response: found, origin, destination } = result
    // The search's own signal: whatever ends the search ends its pages too.
    const { signal } = request.current
    const sequence = requestSeq.current
    const main = [...mainJourneys(found, result.serviceDate), ...later]
    const next = departureAfterLast(main)
    const body: StationJourneySearchRequest = {
      origin_station_id: origin.station_id,
      destination_station_id: destination.station_id,
      service_date: next.serviceDate,
      departure_after: next.departureAfter,
      direct_limit: DIRECT_LIMIT,
    }
    setLaterState('loading')
    try {
      const response = await client.planStationJourneys(body, signal)
      if (requestSeq.current !== sequence) return
      const suggested = [...transferSuggestions(found).slice(0, 1), ...otherWays(alternatives)]
      const shown = [...main, ...suggested.map((suggestion) => ({ kind: 'transfer' as const, suggestion }))]
      const added = mainJourneys(response, result.serviceDate)
        .filter((item) => !shown.some((one) => sameJourney(one, item)))
      setLater([...later, ...added])
      setLaterState(added.length > 0 ? 'idle' : 'none')
      if (added.length > 0) {
        void loadAlternatives(body, signal, sequence, (answer) => setLaterAlternatives((all) => [...all, answer]))
      }
      reloadIfOtherSchedule(response)
    } catch (caught) {
      if (requestSeq.current !== sequence) return
      // Past the last day of the schedule there is nothing later.
      setLaterState(errorCode(caught) === 'service_date_out_of_coverage' ? 'none' : 'failed')
      if (errorCode(caught) === 'stop_not_found') reload()
    }
  }

  /** Takes what to search for, so that it does not depend on state that has not changed yet. */
  const search = async (query: SearchQuery) => {
    if (!searchable(query)) return
    const { origin, destination, departure } = query
    const body = searchRequest(origin, destination, departure)
    const { service_date: serviceDate, departure_after: departureAfter } = body
    invalidate()
    const sequence = requestSeq.current
    const controller = new AbortController()
    request.current = controller
    setSearching(controller)
    try {
      const response = await client.planStationJourneys(body, controller.signal)
      if (requestSeq.current !== sequence) return
      setResult({ response, origin, destination, serviceDate, departureAfter })
      // Its stops, its map and the way to save it are then in sight without another click.
      const first = firstJourney(response, serviceDate)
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
    later,
    laterAlternatives,
    laterState,
    loadLater: () => void loadLater(),
    error,
    settled,
    selected,
    select: setSelected,
  }
}
