import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'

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
import { SaveJourney } from '../favorites/SaveJourney'
import { useFavorites } from '../favorites/useFavorites'
import { useNextDepartures } from '../favorites/useNextDepartures'
import { dateLocale, useI18n, type Locale } from '../i18n'
import { Icon } from '../ui/Icon'
import { DepartureBoard } from './DepartureBoard'
import { DepartureStart } from './DepartureStart'
import { dayOutOfCoverage } from './departureText'
import { JourneyActions } from './JourneyActions'
import { JourneyDetail } from './JourneyDetail'
import {
  boardingStopName,
  isLatest,
  listedJourneys,
  nextJourney,
  withMissedConnections,
  type JourneyItem,
} from './journeyFormat'
import { JourneyMapPane } from './JourneyMapPane'
import './planner.css'
import { SearchForm } from './SearchForm'
import { SearchLine } from './SearchLine'
import { SearchOutcome } from './SearchOutcome'
import { currentStationIds, findStation } from './searchStations'
import { tripStep } from './tripStep'
import { TripView } from './TripView'
import type { Station } from './types'
import { NO_OPTIONS, useJourneySearch, type PlanClient, type SearchQuery } from './useJourneySearch'
import { useNow } from './useNow'
import { useReveal } from './useReveal'
import { NEXT_CHANGE_MS, useSoon } from './useSoon'
import type { useStations } from './useStations'

/** While the way back of a saved journey is chosen: what its form starts with. */
type ReturnTrip = { name: string | null; days: number[] }

/** Below this width the map is above the panel (see planner.css). */
const ONE_COLUMN_QUERY = '(max-width: 859px)'
const isOneColumn = () => window.matchMedia?.(ONE_COLUMN_QUERY).matches ?? false
function subscribeToWidth(notify: () => void) {
  const media = window.matchMedia?.(ONE_COLUMN_QUERY)
  media?.addEventListener('change', notify)
  return () => media?.removeEventListener('change', notify)
}

function formatDay(instant: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), { timeZone, day: 'numeric', month: 'long', year: 'numeric' })
    .format(instant)
}

/**
 * The planner: a calm home, from the first search on the results beside a map, and a trip that
 * takes their place. All share one form and one place for the map, which are therefore never
 * mounted anew; only in one column a trip has no map. The departures of a stop take the place of
 * the home page, and have none either.
 */
export function PlanView({ client, stations, active, onTripChange, ref }: {
  client: PlanClient
  stations: ReturnType<typeof useStations>
  /** False while another area of the site is shown; a running search carries on. */
  active: boolean
  /** Called when a trip starts or ends, together with the change of the screen. */
  onTripChange?(running: boolean): void
  /** The planner as a whole, to move the focus here from another area. */
  ref?: Ref<HTMLElement>
}) {
  const { t, locale } = useI18n()
  const now = useNow()
  const { favorites, update } = useFavorites()
  const { list, reload } = stations
  const listed = list?.stations ?? null
  const starred = useMemo(
    () => new Set(currentStationIds(favorites.stations, listed)), [favorites.stations, listed],
  )
  const [starFailures, setStarFailures] = useState(0)
  const [screen, setScreen] = useState<'home' | 'results' | 'board'>('home')
  /** The station whose departures were opened last. */
  const [boardStation, setBoardStation] = useState<Station | null>(null)
  const [query, setQuery] = useState<SearchQuery>({ departure: { kind: 'now' }, options: NO_OPTIONS })
  /** On the results the form is one line until the person opens it. */
  const [editing, setEditing] = useState(false)
  const [returning, setReturning] = useState<ReturnTrip | null>(null)
  /** The journey that is followed, as it was when it started; the results stay behind it. */
  const [trip, setTrip] = useState<JourneyItem | null>(null)
  const oneColumn = useSyncExternalStore(subscribeToWidth, isOneColumn)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const formId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const lineRef = useRef<HTMLButtonElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<HTMLButtonElement>(null)

  const journeys = useJourneySearch(client, stations, now)
  const { coverage, todayOutOfCoverage, searchable, searching, result, alternatives, settled, selected } = journeys
  const { more, moreAlternatives } = journeys
  const { outcomeRef, reveal, forget } = useReveal({ active, searching, settled })
  const { soon: searchSoon, drop: dropSearch, waiting } = useSoon(journeys.search, NEXT_CHANGE_MS)
  const upcoming = useNextDepartures({
    client,
    journeys: favorites.journeys,
    stations: listed,
    options: query.options,
    scheduleHash: list?.snapshot.schedule_hash,
    reload,
    // Only where they are shown, and never beside a search of the person.
    enabled: active && screen === 'home' && !searching && coverage !== null && !todayOutOfCoverage,
    now,
  })

  /** For a button of the outcome that goes away when it is pressed. */
  const focusOutcome = () => outcomeRef.current?.focus({ preventScroll: true })

  const cancelSearch = () => {
    // A search that is stopped leaves nothing to bring into view.
    forget()
    journeys.cancel()
    focusOutcome()
  }

  const showTrip = useCallback((next: JourneyItem | null) => {
    setTrip(next)
    onTripChange?.(next !== null)
  }, [onTripChange])

  /** Any change to the form supersedes the search and clears what is shown. */
  const { invalidate: clearSearch } = journeys
  const invalidate = useCallback(() => {
    dropSearch()
    forget()
    clearSearch()
    showTrip(null)
  }, [dropSearch, forget, clearSearch, showTrip])

  /** For a map that leaves a narrow window during a trip with the focus in it. */
  const focusTripTitle = useCallback(() => {
    bodyRef.current?.querySelector<HTMLElement>('.planner-trip-title')?.focus()
  }, [])

  /** The journey that was followed until now, and where the results were scrolled to when it started. */
  const followed = useRef<JourneyItem | null>(null)
  const scrolled = useRef({ body: 0, panel: 0 })

  const startTrip = (item: JourneyItem) => {
    // A box that is not shown may lose its position.
    scrolled.current = { body: bodyRef.current?.scrollTop ?? 0, panel: panelRef.current?.scrollTop ?? 0 }
    showTrip(item)
  }

  // After a trip the results are as they were, and the focus is where it came from.
  useLayoutEffect(() => {
    const ended = followed.current
    followed.current = trip
    if (trip || !ended) return
    if (bodyRef.current) bodyRef.current.scrollTop = scrolled.current.body
    if (panelRef.current) panelRef.current.scrollTop = scrolled.current.panel
    const outcome = outcomeRef.current
    // Once the journey is over its button goes away, if not now then with the next tick.
    const button = tripStep(ended, new Date()).kind === 'end' ? null : startRef.current
    const head = outcome?.querySelector<HTMLElement>('.planner-journey[data-open] > button')
    ;(button ?? head ?? outcome)?.focus()
  }, [trip, outcomeRef])

  const search = (way: SearchQuery) => {
    if (!searchable(way)) return
    dropSearch()
    forget()
    // The screen first: leaving home stops an automatic request before this one is sent.
    flushSync(() => {
      setScreen('results')
      setEditing(false)
    })
    journeys.search(way)
  }

  /** Searches and then brings the outcome into view. */
  const searchAndReveal = (way: SearchQuery, focusFrom: Element | null, scroll: boolean) => {
    search(way)
    // After `search`, which drops any earlier mark.
    if (searchable(way)) reveal(focusFrom, scroll)
  }

  const editSearch = () => {
    flushSync(() => setEditing(true))
    // Not a field, where a phone would open its keyboard.
    doneRef.current?.focus({ preventScroll: true })
    // The line may have been at an edge. The buttons last: in a low window they matter more.
    formRef.current?.scrollIntoView?.({ block: 'nearest' })
    barRef.current?.scrollIntoView?.({ block: 'nearest' })
  }

  const closeForm = () => {
    // What is wrong with the search is said in the form, so it stays until that is put right.
    if (!searchable(query)) return
    flushSync(() => setEditing(false))
    lineRef.current?.focus({ preventScroll: true })
  }

  const onSubmit = () => {
    // On the results every change was already searched for.
    if (screen === 'results') {
      closeForm()
      return
    }
    if (!searchable(query)) return
    search(query)
    // The form that had the focus is now the line.
    const line = lineRef.current
    line?.focus({ preventScroll: true })
    // In one column the map may push the outcome out of sight.
    if (isOneColumn()) reveal(line, true)
  }

  const onFormKey = (event: KeyboardEvent) => {
    // An open list or choice takes the first Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    if (screen === 'results') closeForm()
  }

  const retry = () => {
    if (!searchable(query)) return
    searchAndReveal(query, outcomeRef.current, isOneColumn())
    focusOutcome()
  }

  /** From the result that says that there is nothing without buses. */
  const allowBus = () => {
    const next = { ...query, options: { ...query.options, withoutBus: false } }
    // Also when no search can start, the old result no longer matches the form.
    invalidate()
    setQuery(next)
    searchAndReveal(next, outcomeRef.current, isOneColumn())
    focusOutcome()
  }

  const onChange = (change: Partial<SearchQuery>) => {
    invalidate()
    const otherStation = 'origin' in change || 'destination' in change
    // With another time or option it is still the way back; with another station it is not.
    if (otherStation) setReturning(null)
    const next = { ...query, ...change }
    setQuery(next)
    // On the results the form is always answered. The view and the focus stay with the form.
    if (screen !== 'results') return
    // Also a form that opened by itself, to say what is wrong, stays while it is used.
    setEditing(true)
    if (otherStation) journeys.search(next)
    else if (searchable(next)) searchSoon(next)
  }

  const goHome = () => {
    // The pressed button goes away, so the focus moves to what this screen starts with.
    flushSync(() => {
      invalidate()
      setReturning(null)
      setScreen('home')
      setEditing(false)
    })
    titleRef.current?.focus()
  }

  const openBoard = (station: Station) => {
    // What could not be saved was said on the other screen, and would be announced again on this one.
    setStarFailures(0)
    // The board itself takes the focus, without scrolling.
    flushSync(() => {
      setBoardStation(station)
      setScreen('board')
    })
    if (panelRef.current) panelRef.current.scrollTop = 0
  }

  const leaveBoard = () => {
    setStarFailures(0)
    goHome()
  }

  /** From the board back to the form, which only lacks where to go; its time and options are its own. */
  const searchFrom = (station: Station) => {
    setStarFailures(0)
    const { destination } = query
    // A list that was loaded again may have joined it to this station.
    const isSame = destination && (findStation(listed, destination.station_id) ?? destination).station_id === station.station_id
    flushSync(() => {
      onChange({ origin: station, ...(isSame && { destination: undefined }) })
      setScreen('home')
    })
    formRef.current?.querySelectorAll('input')[1]?.focus()
  }

  // A reloaded schedule may no longer cover the chosen day.
  const dayDropped = dayOutOfCoverage(query.departure, coverage)
  useEffect(() => {
    if (!dayDropped) return
    invalidate()
    setQuery((current) => ({ ...current, departure: { kind: 'now' } }))
  }, [dayDropped, invalidate])

  /** Stores a change to the favourites; false when it could not be saved. */
  const store = (change: (current: Favorites) => Favorites) => {
    const saved = update(change)
    // A later change that is saved takes the star's failure message away.
    if (saved) setStarFailures(0)
    return saved
  }

  // Saving a station is not a change to the form: the search and its results stay.
  const toggleStar = (stationId: string) => {
    const saved = store((current) => toggleStation(
      { ...current, stations: currentStationIds(current.stations, listed) }, stationId,
    ))
    if (!saved) setStarFailures((failures) => failures + 1)
  }

  /** Searches a saved journey again, leaving now, with the options in use. */
  const openFavorite = (origin: Station, destination: Station) => {
    const way: SearchQuery = { ...query, origin, destination, departure: { kind: 'now' } }
    const pressed = document.activeElement
    // Also when no search can start, the old one and its results no longer match the form.
    invalidate()
    setReturning(null)
    setQuery(way)
    // Beside the map the journeys are in sight, and so are the form and the way home.
    searchAndReveal(way, pressed, isOneColumn())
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

  let draft: JourneyDraft | null = null
  if (selected && query.origin && query.destination) {
    draft = draftOf(selected, query.origin, query.destination, listed)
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
        ...query,
        origin: query.destination,
        destination: query.origin,
        departure: {
          kind: 'at',
          // From the day that was searched: a night journey may belong to the previous service date.
          serviceDate: returnDateOf(
            result.serviceDate, time, journey.days, result.response.snapshot.calendar_max_date, new Date(),
          ),
          time,
        },
      }
      setQuery(way)
      searchAndReveal(way, null, true)
    }
    return true
  }

  /** The answers that say what to take after a missed connection. */
  const missedConnections = alternatives ? [alternatives, ...moreAlternatives] : moreAlternatives
  // An option leaves journeys out, so with one there may be another in time.
  const { fewerChanges, withoutBus } = result?.query.options ?? NO_OPTIONS
  const lastInTime = selected && result?.query.departure.kind === 'arrive' && !fewerChanges && !withoutBus
    && isLatest(selected, listedJourneys(result.response, alternatives, result.serviceDate, more))
    ? result.time : null
  const snapshot = result?.response.snapshot ?? list?.snapshot
  const downloadedAt = snapshot ? new Date(snapshot.downloaded_at) : null
  const scheduleDate =
    downloadedAt && !Number.isNaN(downloadedAt.getTime())
      ? formatDay(downloadedAt, locale, 'Europe/Berlin')
      : snapshot?.downloaded_at.slice(0, 10)
  const coverageEnd = coverage ? formatDay(new Date(`${coverage.max}T12:00:00Z`), locale, 'UTC') : ''

  const { origin, destination } = query
  const line = screen === 'results' && !editing && searchable(query) && origin && destination
    ? { ...query, origin, destination } : null
  const busy = searching || waiting
  // An error that offers no other try leaves the search to this button too.
  const idle = !busy && !result && !journeys.error?.retryable && searchable(query)

  return (
    <section
      ref={ref}
      className="planner planner-view"
      data-screen={trip ? 'trip' : screen}
      aria-label={t('navPlan')}
      tabIndex={-1}
      hidden={!active}
    >
      <div ref={bodyRef} className="planner-body">
        {/* Kept during a trip, so that the results are the same after it. */}
        <div ref={panelRef} className="planner-scroll" hidden={trip !== null}>
          <div className="planner-column">
            {screen === 'board' ? boardStation && (
              <DepartureBoard
                client={client}
                station={boardStation}
                stations={stations}
                starred={starred}
                starFailures={starFailures}
                onToggleStar={toggleStar}
                coverage={coverage}
                coverageEnd={coverageEnd}
                active={active}
                now={now}
                onHome={leaveBoard}
                onSearchFrom={searchFrom}
              />
            ) : screen === 'home' ? (
              <h2 ref={titleRef} className="planner-title" tabIndex={-1}>{t('whereTo')}</h2>
            ) : line ? (
              <SearchLine ref={lineRef} query={line} stations={listed} now={now} onHome={goHome} onEdit={editSearch} />
            ) : (
              <div ref={barRef} className="planner-bar" onKeyDown={onFormKey}>
                <button type="button" className="planner-home" onClick={goHome}>
                  <Icon name="back" />
                  {t('home')}
                </button>
                <button ref={doneRef} type="submit" form={formId} className="planner-done" disabled={!searchable(query)}>
                  {t('done')}
                </button>
              </div>
            )}

            {list === null && stations.error && (
              <div className="planner-problem">
                <p role="alert">{t(stations.error)}</p>
                <button type="button" className="planner-choice" onClick={reload}>{t('retry')}</button>
              </div>
            )}

            <SearchForm
              ref={formRef}
              id={formId}
              hidden={line !== null || screen === 'board'}
              submitButton={screen === 'home'}
              stations={stations}
              starred={starred}
              starFailures={starFailures}
              onToggleStar={toggleStar}
              query={query}
              onChange={onChange}
              onSubmit={onSubmit}
              onKeyDown={onFormKey}
              coverage={coverage}
              coverageEnd={coverageEnd}
              todayOutOfCoverage={todayOutOfCoverage}
              now={now}
              canSearch={searchable(query)}
            />

            {screen === 'home' && (
              <DepartureStart
                stations={listed}
                failed={stations.error !== null}
                starred={starred}
                onToggleStar={toggleStar}
                onOpen={openBoard}
              />
            )}

            {screen === 'home' ? (
              <FavoriteList
                journeys={favorites.journeys}
                stations={listed}
                upcoming={upcoming}
                now={now}
                onOpen={openFavorite}
                onReplace={(journey) => store((current) => replaceJourney(current, journey))}
                onRemove={removeFavorite}
              />
            ) : screen === 'results' && (
              <SearchOutcome
                ref={outcomeRef}
                returning={returning}
                journeys={journeys}
                busy={busy}
                idle={idle}
                coverageEnd={coverageEnd}
                now={now}
                onSelect={(item) => {
                  setEditing(false)
                  journeys.select(item)
                }}
                onCancel={cancelSearch}
                onRetry={retry}
                onAllowBus={allowBus}
              >
                {selected && result && (
                  <JourneyDetail
                    item={selected}
                    next={nextJourney(alternatives ?? result.response, selected, now, more)}
                    lastInTime={lastInTime}
                    alternatives={missedConnections}
                    onStart={tripStep(selected, now).kind === 'end' ? undefined : () => startTrip(selected)}
                    startRef={startRef}
                    actions={(
                      <JourneyActions item={selected} stop={boardingStopName(result.origin, selected)}>
                        {(others) => (draft ? (
                          <SaveJourney
                            draft={draft}
                            stations={listed}
                            allowReturn={returning === null}
                            onSave={saveJourney}
                            between={others}
                          />
                        ) : others)}
                      </JourneyActions>
                    )}
                  />
                )}
              </SearchOutcome>
            )}
          </div>
        </div>

        {trip && result && (
          <TripView
            item={withMissedConnections(trip, missedConnections)}
            stop={boardingStopName(result.origin, trip)}
            onEnd={() => showTrip(null)}
          />
        )}

        {/* The journey itself, not with its missed connections: another object would move the camera. */}
        <JourneyMapPane
          item={trip && oneColumn ? null : trip ?? selected}
          active={active}
          keep={screen === 'results' && !(trip && oneColumn)}
          onRemovedWithFocus={focusTripTitle}
        />
      </div>

      {/* Outside of all that scrolls: always visible, and never over an open list. */}
      <footer className="planner-footer" hidden={trip !== null}>
        <p>{t(screen === 'board' ? 'boardNotice' : 'scheduleNotice')}</p>
        {snapshot && <p>{t('snapshotLine', { date: scheduleDate ?? '' })}</p>}
      </footer>
    </section>
  )
}
