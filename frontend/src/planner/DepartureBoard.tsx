import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'

import { NotSaved } from '../favorites/NotSaved'
import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { berlinNow } from './berlinTime'
import { currentRows, departureKey, rowModes } from './boardRows'
import { DepartureChooser } from './DepartureChooser'
import { dayOutOfCoverage, type DepartureChoice } from './departureText'
import { boardRowText, lineLabel, timeBeside } from './journeyText'
import { LineChip } from './LineChip'
import './planner.css'
import { findStation, otherStopName } from './searchStations'
import { shownStationName } from './stopName'
import type { BoardRow, Station, TransitMode } from './types'
import { useDepartureBoard } from './useDepartureBoard'
import { SLOW_SEARCH_MS, type PlanClient } from './useJourneySearch'
import type { useStations } from './useStations'

/** More rows than these are only shown when asked for. */
const FIRST_ROWS = 12
/** What was announced is taken away after this long: a screen reader would find it when it is no longer true. */
const ANNOUNCED_MS = 5_000

type Filter = TransitMode | 'all'

/** What the planner makes a row of. */
const rowKey = ({ route_short_name, route_mode, headsign, stop_id }: BoardRow) =>
  JSON.stringify([route_short_name, route_mode, headsign, stop_id])

/** Drawn for the eye, said in one sentence to a screen reader. */
function Row({ ref, focusable, row, stop, day: boardDay, now }: {
  ref: Ref<HTMLLIElement>
  /** Only for the row that gets the focus: any other would take it with a press. */
  focusable: boolean
  row: BoardRow
  /** Where it leaves, when that is not the main stop of the station. */
  stop: string | null
  /** The day that the board is for. */
  day: string
  now: Date
}) {
  const { t, locale } = useI18n()
  const { line, headsign, next, day, later, facts, label } = boardRowText(row, stop, boardDay, now, t, locale)

  return (
    <li ref={ref} className="planner-board-row" tabIndex={focusable ? -1 : undefined}>
      <span className="planner-sr-only">{label}</span>
      <span className="planner-board-line" aria-hidden="true">
        <LineChip name={line} mode={row.route_mode} color={row.route_color} />
      </span>
      {headsign && <span className="planner-board-to" aria-hidden="true">{headsign}</span>}
      <span className="planner-board-next" aria-hidden="true">
        {next}
        {day && <span className="planner-board-day">{day}</span>}
      </span>
      {(facts || later.length > 0) && (
        <span className="planner-board-more" aria-hidden="true">
          {facts && <span className="planner-board-facts">{facts}</span>}
          {later.length > 0 && (
            <span className="planner-board-later">
              {later.map((time, index) => <span key={departureKey(row.departures[index + 1])}>{time}</span>)}
            </span>
          )}
        </span>
      )}
    </li>
  )
}

/** The next departures of a station, in place of the home page. It is mounted anew each time it is opened. */
export function DepartureBoard({
  client, station: opened, stations, starred, starFailures, onToggleStar, coverage, coverageEnd, active, now, onHome,
  onSearchFrom,
}: {
  client: Pick<PlanClient, 'getDepartures'>
  station: Station
  stations: ReturnType<typeof useStations>
  /** Ids of the saved stations. */
  starred: ReadonlySet<string>
  /** Counts the stars that could not be saved; 0 says nothing. */
  starFailures: number
  onToggleStar(stationId: string): void
  coverage: { min: string; max: string } | null
  /** The last day of the schedule, as it is shown. */
  coverageEnd: string
  /** False while another area of the site is shown. */
  active: boolean
  now: Date
  onHome(): void
  onSearchFrom(station: Station): void
}) {
  const { t, locale } = useI18n()
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [departure, setDeparture] = useState<DepartureChoice>({ kind: 'now' })
  const [filter, setFilter] = useState<Filter>('all')
  /** The filters that show all their rows. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<Filter>>(new Set())
  /** The first row that "Show all" added last. By its key: a refresh may move it. */
  const [firstAdded, setFirstAdded] = useState<string | null>(null)

  const { list, reload } = stations
  const listed = list?.stations ?? null
  // A reloaded list may have joined it to another one, or have lost it.
  const found = useMemo(() => findStation(listed, opened.station_id), [listed, opened])
  const station = found ?? opened
  const gone = listed !== null && !found

  // A reloaded schedule may no longer cover the chosen day.
  if (dayOutOfCoverage(departure, coverage)) setDeparture({ kind: 'now' })

  const { board, loading, error, retry } = useDepartureBoard({
    client, station, departure, active: active && !gone, now, reload, scheduleHash: list?.snapshot.schedule_hash,
  })
  const isNow = departure.kind === 'now'
  const rows = useMemo(() => (board && isNow ? currentRows(board, now) : board?.rows ?? []), [board, isNow, now])

  const modes = rowModes(rows)
  // Not while all have left: the next answer may have it again.
  if (filter !== 'all' && rows.length > 0 && !modes.includes(filter)) setFilter('all')
  const chosen = filter === 'all' ? rows : rows.filter((row) => row.route_mode === filter)
  const shown = unfolded.has(filter) ? chosen : chosen.slice(0, FIRST_ROWS)

  /** All that the board had has left, and what comes next is not known yet. */
  const outrun = !loading && !error && board !== null && board.rows.length > 0 && rows.length === 0
  const waiting = loading || outrun
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setSlow(true), SLOW_SEARCH_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
    // Another time is another wait.
  }, [waiting, departure])
  const waitText = t(slow ? 'slowSearch' : 'searching')

  /** The day that the time button says: today with "Now". */
  const dayAt = (at: Date) => (departure.kind === 'now' ? berlinNow(at).serviceDate : departure.serviceDate)
  const summary = (first: BoardRow | undefined, withinTheHour: boolean, at: Date) => {
    if (!first) return t('noDepartures')
    const [{ departure_time, service_date }] = first.departures
    return withinTheHour
      ? boardRowText(first, otherStopName(station, first.stop_id, first.stop_name), dayAt(at), at, t, locale).label
      : t('nextDepartureAt', { time: timeBeside(dayAt(at), departure_time, service_date, locale) })
  }
  /** What a wait led to, while it is announced: a refresh afterwards is not. */
  const [result, setResult] = useState<{ first: BoardRow | undefined; withinTheHour: boolean; at: Date } | null>(null)
  const [waited, setWaited] = useState(loading)
  if (waited !== loading) {
    setWaited(loading)
    setResult(loading || error || outrun || !board ? null : { first: rows[0], withinTheHour: board.within_the_hour, at: now })
  }

  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(null), ANNOUNCED_MS)
    return () => clearTimeout(timer)
  }, [result])

  /** The person pressed "Try again": the button stays while it runs, and with it the focus. */
  const [retrying, setRetrying] = useState(false)
  if (retrying && !loading) setRetrying(false)

  /** Where the focus goes with this render: to the title when it opens, or to a row that was added. */
  const focusOn = useRef<'title' | 'row' | null>('title')
  // Runs before the element is taken away, while it can still have the focus.
  const keepFocus = useCallback((node: HTMLElement | null) => () => {
    if (node?.contains(document.activeElement)) focusOn.current ??= 'title'
  }, [])
  useLayoutEffect(() => {
    const target = focusOn.current
    focusOn.current = null
    // A refresh may be the cause, and it does not scroll.
    if (target === 'title') titleRef.current?.focus({ preventScroll: true })
    else if (target === 'row') listRef.current?.querySelector<HTMLElement>('[tabindex]')?.focus()
  })

  const name = shownStationName(station, listed)
  const isStarred = starred.has(station.station_id)

  return (
    <section className="planner-board" aria-labelledby={titleId}>
      <button type="button" className="planner-home" onClick={onHome}>
        <Icon name="back" />
        {t('home')}
      </button>
      <div className="planner-board-head">
        <h2 ref={titleRef} id={titleId} className="planner-board-title" tabIndex={-1}>{name}</h2>
        {!gone && (
          <button
            ref={keepFocus}
            type="button"
            className="planner-choice planner-star"
            aria-label={t('starStation', { station: name })}
            aria-pressed={isStarred}
            onClick={() => onToggleStar(station.station_id)}
          >
            <Icon name={isStarred ? 'star-filled' : 'star'} />
          </button>
        )}
      </div>
      <NotSaved attempt={starFailures} />

      {gone ? (
        <div className="planner-problem"><p role="alert">{t('boardStationGone')}</p></div>
      ) : (
        // With a key it is not turned into the box above, which would lose the focus unnoticed.
        <div key="body" ref={keepFocus} className="planner-board-body">
          <div className="planner-form-row">
            {coverage && <DepartureChooser coverage={coverage} value={departure} onChange={setDeparture} now={now} />}
            <button type="button" className="planner-choice planner-board-search" onClick={() => onSearchFrom(station)}>
              {t('searchFromHere')}
            </button>
          </div>

          {/* Always rendered, to be announced; who sees the rows needs no word about them. */}
          <p className={loading ? 'planner-message' : 'planner-sr-only'} role="status">
            {loading ? waitText : result ? summary(result.first, result.withinTheHour, result.at) : ''}
          </p>
          {outrun && <p className="planner-message">{waitText}</p>}

          {(error || retrying) && (
            <div className="planner-problem">
              {error && <p role="alert">{t(error.key, error.withCoverageDate ? { date: coverageEnd } : undefined)}</p>}
              {/* Also for an error that a search does not offer it for: here is no other button to ask again. */}
              <button
                ref={keepFocus}
                type="button"
                className="planner-choice"
                // Not `disabled`, which would take the focus away.
                aria-disabled={retrying || undefined}
                aria-busy={retrying || undefined}
                onClick={() => {
                  if (retrying) return
                  setRetrying(true)
                  retry()
                }}
              >
                {t('retry')}
              </button>
            </div>
          )}

          {!loading && board && (board.rows.length === 0 || (rows.length > 0 && !board.within_the_hour)) && (
            // Not read a second time while it is announced above.
            <p className="planner-message" aria-hidden={result !== null || undefined}>{summary(rows[0], false, now)}</p>
          )}

          {modes.length > 1 && (
            <div className="planner-board-modes" role="group" aria-labelledby={titleId}>
              {(['all', ...modes] as const).map((mode) => (
                <button
                  key={mode}
                  ref={keepFocus}
                  type="button"
                  className="planner-choice"
                  aria-pressed={mode === filter}
                  onClick={() => setFilter(mode)}
                >
                  {mode === 'all' ? t('all') : lineLabel(null, mode, t)}
                </button>
              ))}
            </div>
          )}
          {shown.length > 0 && (
            <ul ref={listRef} className="planner-board-rows">
              {shown.map((row) => (
                <Row
                  key={rowKey(row)}
                  ref={keepFocus}
                  focusable={rowKey(row) === firstAdded}
                  row={row}
                  stop={otherStopName(station, row.stop_id, row.stop_name)}
                  day={dayAt(now)}
                  now={now}
                />
              ))}
            </ul>
          )}
          {shown.length < chosen.length && (
            <button
              ref={keepFocus}
              type="button"
              className="planner-choice planner-board-all"
              onClick={() => {
                focusOn.current = 'row'
                setFirstAdded(rowKey(chosen[shown.length]))
                setUnfolded(new Set(unfolded).add(filter))
              }}
            >
              {t('showAll')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
