import { useEffect, useMemo, useRef, useState, type FormEvent, type Ref } from 'react'

import {
  addJourney,
  draftOf,
  removeJourney,
  replaceJourney,
  returnDateOf,
  returnDaysOf,
  returnNameAfter,
  returnTimeOf,
  toggleStation,
  type Favorites,
  type JourneyDraft,
} from '../favorites/favorites'
import { FavoriteList } from '../favorites/FavoriteList'
import { NotSaved } from '../favorites/NotSaved'
import { ReturnHint } from '../favorites/ReturnHint'
import { SaveJourney } from '../favorites/SaveJourney'
import { useFavorites } from '../favorites/useFavorites'
import { dateLocale, useI18n, type Locale, type MessageKey } from '../i18n'
import { Icon } from '../ui/Icon'
import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'
import { berlinNow } from './berlinTime'
import { DepartureChooser, type DepartureChoice } from './DepartureChooser'
import { JourneyDetail } from './JourneyDetail'
import { firstJourney, nextJourney, type JourneyItem } from './journeyFormat'
import { JourneyList } from './JourneyList'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import './planner.css'
import { currentStationIds } from './searchStations'
import { StationField } from './StationField'
import type { JourneySearchResponse, Station, StationJourneySearchRequest } from './types'
import { useNow } from './useNow'
import type { useStations } from './useStations'

type SearchError = { key: MessageKey; withCoverageDate: boolean; retryable: boolean }
type SearchResult = { response: JourneySearchResponse; origin: Station; serviceDate: string; departureAfter: string }
type SearchQuery = { origin: Station | undefined; destination: Station | undefined; departure: DepartureChoice }
/** While the way back of a saved journey is chosen: what its form starts with. */
type ReturnTrip = { name: string | null; days: number[] }
/**
 * A search whose outcome is to be brought into view. `focusFrom` is what had the focus when a
 * saved journey was opened: the outcome takes it from there. The way back has none, its hint
 * keeps the focus.
 */
type Reveal = { focusFrom: Element | null; settled: boolean }

const DIRECT_LIMIT = 5
/** After this long the search says that it may take a while and offers to cancel. */
const SLOW_SEARCH_MS = 5_000
/** Below this width the detail sits under the list (see planner.css). */
const ONE_COLUMN_QUERY = '(max-width: 899px)'
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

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

/** "Now" is resolved in Europe/Berlin at the moment of searching. */
function resolveDeparture(choice: DepartureChoice): { serviceDate: string; departureAfter: string } {
  const { serviceDate, time } = choice.kind === 'now' ? berlinNow(new Date()) : choice
  return { serviceDate, departureAfter: `${time}:00` }
}

function formatDay(instant: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), { timeZone, day: 'numeric', month: 'long', year: 'numeric' })
    .format(instant)
}

export function PlanView({ client, stations, active, ref }: {
  client: Pick<PlannerClient, 'planStationJourneys' | 'planAlternatives'>
  stations: ReturnType<typeof useStations>
  /** False while another area of the site is shown; a running search carries on. */
  active: boolean
  /** The planner as a whole, to move the focus here from another area. */
  ref?: Ref<HTMLElement>
}) {
  const { t, locale } = useI18n()
  const now = useNow()
  const { favorites, update } = useFavorites()
  const listed = stations.list?.stations ?? null
  const starred = useMemo(
    () => new Set(currentStationIds(favorites.stations, listed)), [favorites.stations, listed],
  )
  const [starFailures, setStarFailures] = useState(0)
  const [origin, setOrigin] = useState<Station | undefined>()
  const [destination, setDestination] = useState<Station | undefined>()
  const [departure, setDeparture] = useState<DepartureChoice>({ kind: 'now' })
  /** The running search; each one gets the full time before it is called slow. */
  const [searching, setSearching] = useState<AbortController | null>(null)
  const [slow, setSlow] = useState(false)
  const [result, setResult] = useState<SearchResult | null>(null)
  /** The result again with its alternatives, which take longer to find. */
  const [alternatives, setAlternatives] = useState<JourneySearchResponse | null>(null)
  const [error, setError] = useState<SearchError | null>(null)
  const [selected, setSelected] = useState<JourneyItem | null>(null)
  const [returning, setReturning] = useState<ReturnTrip | null>(null)
  const requestSeq = useRef(0)
  const request = useRef<AbortController | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const outcomeRef = useRef<HTMLDivElement>(null)
  const reveal = useRef<Reveal | null>(null)
  /** True once a card was clicked: a journey that opened by itself does not move the page. */
  const clicked = useRef(false)
  const reducedMotion = usePrefersReducedMotion()

  const { list, reload } = stations
  const coverage = useMemo(
    () => (list ? { min: list.snapshot.calendar_min_date, max: list.snapshot.calendar_max_date } : null),
    [list],
  )

  /** Stops the running search, if any; whatever it still answers is ignored. */
  const abortSearch = () => {
    reveal.current = null
    requestSeq.current += 1
    request.current?.abort()
    setSearching(null)
    setSlow(false)
  }

  /** Any change to the form supersedes the search and clears what is shown. */
  const invalidate = () => {
    abortSearch()
    setResult(null)
    setAlternatives(null)
    setError(null)
    setSelected(null)
  }

  // A reloaded schedule may no longer cover the chosen day.
  const chosenDay = departure.kind === 'at' ? departure.serviceDate : null
  const dayDropped = chosenDay !== null && coverage !== null && (chosenDay < coverage.min || chosenDay > coverage.max)
  useEffect(() => {
    if (!dayDropped) return
    invalidate()
    setDeparture({ kind: 'now' })
  }, [dayDropped])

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

  // In one column the detail is below the list, so bring it to the reader.
  useEffect(() => {
    const detail = detailRef.current
    const byHand = clicked.current
    clicked.current = false
    if (!byHand || !selected || !detail || !window.matchMedia?.(ONE_COLUMN_QUERY).matches) return
    detail.focus({ preventScroll: true })
    detail.scrollIntoView?.({ block: 'start' })
  }, [selected])

  // A person who is scrolling is not pulled away. Not the scroll event: our own call fires it.
  useEffect(() => {
    const drop = () => {
      reveal.current = null
    }
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) drop()
    }
    window.addEventListener('wheel', drop, { passive: true })
    window.addEventListener('touchmove', drop, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', drop)
      window.removeEventListener('touchmove', drop)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // Once the search has settled there is enough below to scroll to; a hidden planner waits.
  useEffect(() => {
    const mark = reveal.current
    const outcome = outcomeRef.current
    if (!active || !mark?.settled || !outcome) return
    reveal.current = null
    const focused = document.activeElement
    if (mark.focusFrom && (focused === mark.focusFrom || focused === document.body)) {
      outcome.focus({ preventScroll: true })
    }
    outcome.scrollIntoView?.({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [result, error, active, reducedMotion])

  const today = berlinNow(now).serviceDate
  const todayOutOfCoverage = coverage !== null && (today < coverage.min || today > coverage.max)
  const nowOutOfCoverage = departure.kind === 'now' && todayOutOfCoverage
  const sameStation = origin !== undefined && origin.station_id === destination?.station_id
  const searchable = (query: SearchQuery): query is SearchQuery & { origin: Station; destination: Station } =>
    coverage !== null
    && query.origin !== undefined && query.destination !== undefined
    && query.origin.station_id !== query.destination.station_id
    && !(query.departure.kind === 'now' && todayOutOfCoverage)
  const canSearch = !searching && searchable({ origin, destination, departure })

  /** Without them the journeys found are still good, so a failure is not shown. */
  const loadAlternatives = async (body: StationJourneySearchRequest, signal: AbortSignal, sequence: number) => {
    try {
      const response = await client.planAlternatives(body, signal)
      if (requestSeq.current === sequence) setAlternatives(response)
    } catch {
      // The list and the detail just stay without them.
    }
  }

  /** Takes what to search for, so that it does not depend on state that has not changed yet. */
  const search = async (query: SearchQuery) => {
    if (!searchable(query)) return
    const { origin, destination, departure } = query
    const { serviceDate, departureAfter } = resolveDeparture(departure)
    const body: StationJourneySearchRequest = {
      origin_station_id: origin.station_id,
      destination_station_id: destination.station_id,
      service_date: serviceDate,
      departure_after: departureAfter,
      direct_limit: DIRECT_LIMIT,
    }
    invalidate()
    const sequence = requestSeq.current
    const controller = new AbortController()
    request.current = controller
    setSearching(controller)
    try {
      const response = await client.planStationJourneys(body, controller.signal)
      if (requestSeq.current !== sequence) return
      if (reveal.current) reveal.current.settled = true
      setResult({ response, origin, serviceDate, departureAfter })
      // Its stops, its map and the way to save it are then in sight without another click.
      const first = firstJourney(response, serviceDate)
      setSelected(first)
      if (first) void loadAlternatives(body, controller.signal, sequence)
      // The journey came from another schedule than the station list: refresh the list.
      if (response.snapshot.schedule_hash !== list?.snapshot.schedule_hash) reload()
    } catch (caught) {
      // A cancelled or superseded search also rejects; it is not an error.
      if (requestSeq.current !== sequence) return
      if (reveal.current) reveal.current.settled = true
      setError(searchError(caught))
      // A station the server no longer knows means the station list is stale.
      if (errorCode(caught) === 'stop_not_found') reload()
    }
    setSearching(null)
    setSlow(false)
  }

  /** Searches and then brings the outcome into view. */
  const searchAndReveal = (way: SearchQuery, focusFrom: Element | null) => {
    void search(way)
    // After `search`, which drops any earlier mark.
    if (searchable(way)) reveal.current = { focusFrom, settled: false }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void search({ origin, destination, departure })
  }

  const swap = () => {
    invalidate()
    setReturning(null)
    setOrigin(destination)
    setDestination(origin)
  }

  /** Stores a change to the favourites; false when it could not be saved. */
  const store = (change: (current: Favorites) => Favorites) => {
    const saved = update(change)
    // A later change that is saved takes the star's failure message away.
    if (saved) setStarFailures(0)
    return saved
  }

  /** Searches a saved journey again, leaving now. */
  const openFavorite = (from: Station, to: Station) => {
    const way: SearchQuery = { origin: from, destination: to, departure: { kind: 'now' } }
    const pressed = document.activeElement
    // Also when no search can start, the old one and its results no longer match the form.
    invalidate()
    setReturning(null)
    setOrigin(way.origin)
    setDestination(way.destination)
    setDeparture(way.departure)
    searchAndReveal(way, pressed)
  }

  // The list moves the focus to its title after a deletion; the last one takes the title with it.
  const removed = useRef(false)
  useEffect(() => {
    if (!removed.current) return
    removed.current = false
    if (favorites.journeys.length === 0) formRef.current?.querySelector('input')?.focus()
  }, [favorites.journeys])

  const removeFavorite = (id: number) => {
    if (!store((current) => removeJourney(current, id))) return false
    removed.current = true
    return true
  }

  const chosenSource = selected && (selected.kind === 'direct' ? selected.journey : selected.suggestion)
  let draft: JourneyDraft | null = null
  if (selected && origin && destination) {
    draft = draftOf(selected, origin, destination)
    if (returning && result) {
      draft = {
        ...draft,
        name: returning.name ?? draft.name,
        days: returnDaysOf(returning.days, selected, result.serviceDate),
      }
    }
  }

  /** False when it could not be saved. */
  const saveJourney = (journey: JourneyDraft, withReturn: boolean) => {
    // Before storing: the draft still holds the suggestion that the form started with.
    const returnName = returnNameAfter(journey.name, draft?.name ?? '')
    if (!store((current) => addJourney(current, journey))) return false
    setReturning(withReturn ? { name: returnName, days: journey.days } : null)
    if (withReturn && result) {
      const time = returnTimeOf(journey.time)
      const way: SearchQuery = {
        origin: destination,
        destination: origin,
        departure: {
          kind: 'at',
          // From the day that was searched: a night journey may belong to the previous service date.
          serviceDate: returnDateOf(
            result.serviceDate, time, journey.days, result.response.snapshot.calendar_max_date, new Date(),
          ),
          time,
        },
      }
      setOrigin(way.origin)
      setDestination(way.destination)
      setDeparture(way.departure)
      searchAndReveal(way, null)
    }
    return true
  }

  const snapshot = result?.response.snapshot ?? list?.snapshot
  const downloadedAt = snapshot ? new Date(snapshot.downloaded_at) : null
  const scheduleDate =
    downloadedAt && !Number.isNaN(downloadedAt.getTime())
      ? formatDay(downloadedAt, locale, 'Europe/Berlin')
      : snapshot?.downloaded_at.slice(0, 10)
  const coverageEnd = coverage ? formatDay(new Date(`${coverage.max}T12:00:00Z`), locale, 'UTC') : ''
  const fieldProps = {
    stations: listed,
    failed: stations.error !== null,
    starred,
    // Saving a station is not a change to the form: the search and its results stay.
    onToggleStar: (stationId: string) => {
      const saved = store((current) => toggleStation(
        { ...current, stations: currentStationIds(current.stations, listed) }, stationId,
      ))
      if (!saved) setStarFailures((failures) => failures + 1)
    },
  }

  return (
    <section ref={ref} className="planner planner-view" aria-label={t('navPlan')} tabIndex={-1} hidden={!active}>
      <div className="planner-columns">
        <div className="planner-column">
          {list === null && stations.error && (
            <div className="planner-problem">
              <p role="alert">{t(stations.error)}</p>
              <button type="button" className="planner-choice" onClick={reload}>{t('retry')}</button>
            </div>
          )}

          <FavoriteList
            journeys={favorites.journeys}
            stations={listed}
            onOpen={openFavorite}
            onReplace={(journey) => store((current) => replaceJourney(current, journey))}
            onRemove={removeFavorite}
          />

          <form ref={formRef} className="planner-form" onSubmit={onSubmit}>
            <div className="planner-route">
              <div className="planner-route-fields">
                <StationField
                  {...fieldProps}
                  label={t('from')}
                  selected={origin}
                  onSelect={(station) => {
                    invalidate()
                    setReturning(null)
                    setOrigin(station)
                  }}
                />
                <StationField
                  {...fieldProps}
                  label={t('to')}
                  selected={destination}
                  onSelect={(station) => {
                    invalidate()
                    setReturning(null)
                    setDestination(station)
                  }}
                />
                <NotSaved attempt={starFailures} />
              </div>
              <button type="button" className="planner-choice planner-swap" aria-label={t('swap')} title={t('swap')} onClick={swap}>
                <Icon name="swap" />
              </button>
            </div>

            {coverage && (
              <DepartureChooser
                coverage={coverage}
                value={departure}
                onChange={(choice) => {
                  invalidate()
                  setDeparture(choice)
                }}
                now={now}
              />
            )}

            {nowOutOfCoverage && (
              <div className="planner-problem">
                <p role="alert">{t('nowOutOfCoverage', { date: coverageEnd })}</p>
                {/* The planner may have a newer schedule by now. */}
                <button type="button" className="planner-choice" onClick={reload}>{t('retry')}</button>
              </div>
            )}
            {sameStation && <p className="planner-message">{t('sameStation')}</p>}

            <button type="submit" className="planner-submit" disabled={!canSearch}>
              {searching ? t('searching') : t('findJourneys')}
            </button>
          </form>

          {/* What a search leads to, from the return hint down; brought into view as one block. */}
          <div ref={outcomeRef} className="planner-outcome" role="group" aria-label={t('findJourneys')} tabIndex={-1}>
            <ReturnHint returning={returning} />

            <div className="planner-progress">
              <p className="planner-message" role="status">{slow ? t('slowSearch') : ''}</p>
              {slow && (
                <button type="button" className="planner-choice" onClick={abortSearch}>{t('cancel')}</button>
              )}
            </div>

            {error && (
              <div className="planner-problem">
                <p role="alert">{t(error.key, error.withCoverageDate ? { date: coverageEnd } : undefined)}</p>
                {error.retryable && (
                  <button
                    type="button"
                    className="planner-choice"
                    onClick={() => void search({ origin, destination, departure })}
                  >
                    {t('retry')}
                  </button>
                )}
              </div>
            )}

            {result && (
              <JourneyList
                response={result.response}
                alternatives={alternatives}
                origin={result.origin}
                now={now}
                searchedServiceDate={result.serviceDate}
                searchedDepartureAfter={result.departureAfter}
                selected={selected}
                onSelect={(item) => {
                  clicked.current = true
                  setSelected(item)
                }}
              />
            )}
          </div>
        </div>

        <div
          ref={detailRef}
          className="planner-column planner-detail"
          role="region"
          aria-label={t('journeyDetailRegion')}
          tabIndex={-1}
        >
          <JourneyDetail
            item={selected}
            next={selected && result && nextJourney(alternatives ?? result.response, selected, now)}
            alternatives={alternatives}
            active={active}
          >
            <SaveJourney
              source={chosenSource}
              draft={draft}
              allowReturn={returning === null}
              onSave={saveJourney}
            />
          </JourneyDetail>
        </div>
      </div>

      {/* Outside the scrolling columns, so the warning stays visible however long the results are. */}
      <footer className="planner-footer">
        <p>{t('scheduleNotice')}</p>
        {snapshot && <p className="planner-footer-date">{t('snapshotLine', { date: scheduleDate ?? '' })}</p>}
      </footer>
    </section>
  )
}
