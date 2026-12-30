import { useEffect, useId, useRef, useState } from 'react'

import { useI18n } from '../i18n'
import { departureCountdown } from '../planner/berlinTime'
import { formatGtfsTime, timelineOf, timesOf, type JourneyItem } from '../planner/journeyFormat'
import { JourneyRibbon } from '../planner/JourneyRibbon'
import { countdownLabel, countdownText, journeyFacts, lineLabel } from '../planner/journeyText'
import { LineChip } from '../planner/LineChip'
import '../planner/planner.css'
import { findStation } from '../planner/searchStations'
import { shownPair } from '../planner/stopName'
import type { Station } from '../planner/types'
import { Icon } from '../ui/Icon'
import type { FavoriteJourney } from './favorites'
import { JourneyForm } from './JourneyForm'
import { NotSaved } from './NotSaved'
import { weekdayName } from './weekdays'

type Mode = 'view' | 'edit' | 'confirm'

/** The next departure of a card: drawn for the eye, said in one sentence to a screen reader. */
function NextDeparture({ id, item, now }: { id: string; item: JourneyItem; now: Date }) {
  const { t, locale } = useI18n()
  const { service_date, departure_time, arrival_time } = timesOf(item)
  const countdown = departureCountdown(now, service_date, departure_time)
  const soon = countdownText(countdown, t, locale)
  const time = (value: string) => formatGtfsTime(value, service_date, item.searchedServiceDate)
  const times = `${time(departure_time)} – ${time(arrival_time)}`
  const facts = journeyFacts(item, t, locale)
  const lines = timelineOf(item).legs.map((leg) => lineLabel(leg.lineName, leg.mode, t))
  const spoken = [lines.join(', '), times, facts, countdownLabel(countdown, t, locale)].filter(Boolean).join(', ')

  return (
    <div className="planner-favorite-departure">
      {/* Without a countdown the times are the headline. */}
      <span className="planner-card-headline" aria-hidden="true">{soon ?? times}</span>
      <JourneyRibbon item={item} />
      <span className="planner-card-facts" aria-hidden="true">{soon ? `${times}, ${facts}` : facts}</span>
      {/* Not a live region: the passing minutes are not announced. */}
      <span id={id} className="planner-sr-only">{spoken}</span>
    </div>
  )
}

function FavoriteCard({ journey, stations, departure, now, mode, failures, onOpen, onMode, onReplace, onRemove }: {
  journey: FavoriteJourney
  stations: Station[] | null
  /** The next journey, once it is known. */
  departure: JourneyItem | undefined
  now: Date
  mode: Mode
  failures: number
  onOpen(origin: Station, destination: Station): void
  onMode(mode: Mode): void
  /** False when it could not be saved; the form then stays. */
  onReplace(journey: FavoriteJourney): boolean
  onRemove(): void
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const editRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  /** The button that gets the focus back; not set when another card takes over. */
  const refocus = useRef<typeof editRef | null>(null)

  useEffect(() => {
    if (mode === 'confirm') cancelRef.current?.focus()
    if (mode !== 'view') return
    refocus.current?.current?.focus()
    refocus.current = null
  }, [mode])

  const name = { name: journey.name }
  // By id only: another station with the same name is not the saved one.
  const origin = findStation(stations, journey.origin.stationId)
  const destination = findStation(stations, journey.destination.stationId)
  const gone = stations !== null && (!origin || !destination)
  const shown = shownPair(journey.origin, journey.destination, stations)
  const days = (width: 'short' | 'long') => journey.days.map((day) => weekdayName(day, width, locale)).join(', ')

  return (
    <article className="planner-favorite" aria-labelledby={`${id}-name`}>
      <h3 id={`${id}-name`}>{journey.name}</h3>
      {mode === 'view' && (
        <>
          {!gone && (
            // Lies over the whole card; what the card says stays readable outside of it.
            <button
              type="button"
              className="planner-favorite-open"
              aria-label={t('openFavorite', name)}
              aria-describedby={departure && `${id}-departure`}
              disabled={stations === null}
              onClick={() => {
                if (origin && destination) onOpen(origin, destination)
              }}
            />
          )}
          <div className="planner-favorite-actions">
            <button
              ref={editRef}
              type="button"
              className="planner-icon-button"
              aria-label={t('editFavorite', name)}
              title={t('editFavorite', name)}
              onClick={() => onMode('edit')}
            >
              <Icon name="edit" />
            </button>
            <button
              ref={deleteRef}
              type="button"
              className="planner-icon-button"
              aria-label={t('deleteFavorite', name)}
              title={t('deleteFavorite', name)}
              onClick={() => onMode('confirm')}
            >
              <Icon name="delete" />
            </button>
          </div>
        </>
      )}
      {mode === 'edit' ? (
        <JourneyForm
          label={t('editFavorite', name)}
          draft={journey}
          names={shown}
          allowReturn={false}
          onSave={(draft) => {
            if (onReplace({ ...draft, id: journey.id })) refocus.current = editRef
          }}
          onCancel={() => {
            refocus.current = editRef
            onMode('view')
          }}
        />
      ) : (
        <>
          <p>{shown.join(' → ')}</p>
          {departure ? (
            <NextDeparture id={`${id}-departure`} item={departure} now={now} />
          ) : (
            <ul className="planner-chips">
              {journey.lines.map((line, index) => (
                <li key={index}>
                  <LineChip name={lineLabel(line.shortName, line.mode, t)} mode={line.mode} color={null} />
                </li>
              ))}
            </ul>
          )}
          <p>{`${t('leaveAt')} ${journey.time}`}</p>
          <p>
            <span aria-hidden="true">{days('short')}</span>
            <span className="planner-sr-only">{`${t('travelDays')}: ${days('long')}`}</span>
          </p>
          {gone && <p className="planner-message">{t('stationGone')}</p>}
          {mode === 'confirm' && (
            <div className="planner-favorite-confirm" role="group" aria-labelledby={`${id}-question`}>
              <p id={`${id}-question`}>{t('confirmDelete', name)}</p>
              <div className="planner-save-actions">
                <button type="button" className="planner-choice" onClick={onRemove}>{t('delete')}</button>
                <button
                  ref={cancelRef}
                  type="button"
                  className="planner-choice"
                  onClick={() => {
                    refocus.current = deleteRef
                    onMode('view')
                  }}
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      <NotSaved attempt={failures} />
    </article>
  )
}

/** The saved journeys, in the order they were saved; storing changes is up to the caller. */
export function FavoriteList({ journeys, stations, upcoming, now, onOpen, onReplace, onRemove }: {
  journeys: FavoriteJourney[]
  /** Null until the first station list arrives. */
  stations: Station[] | null
  /** The next departure of those journeys that have one, by id. */
  upcoming: Map<number, JourneyItem>
  now: Date
  onOpen(origin: Station, destination: Station): void
  /** False when it could not be saved. */
  onReplace(journey: FavoriteJourney): boolean
  /** False when it could not be saved. */
  onRemove(id: number): boolean
}) {
  const { t } = useI18n()
  const headingId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const removed = useRef(false)
  /** The one card that is being edited or asks to be deleted. */
  const [active, setActive] = useState<{ id: number; mode: Mode; failures: number } | null>(null)
  // Another tab may have removed it; its id can come back for another journey.
  if (active && !journeys.some((journey) => journey.id === active.id)) setActive(null)

  useEffect(() => {
    if (!removed.current) return
    removed.current = false
    titleRef.current?.focus()
  }, [journeys])

  if (journeys.length === 0) return null

  const failed = () => setActive((current) => current && { ...current, failures: current.failures + 1 })

  return (
    <section className="planner-favorites" aria-labelledby={headingId}>
      <h2 ref={titleRef} id={headingId} className="planner-heading" tabIndex={-1}>{t('favorites')}</h2>
      <ul className="planner-favorite-cards">
        {journeys.map((journey) => (
          <li key={journey.id}>
            <FavoriteCard
              journey={journey}
              stations={stations}
              departure={upcoming.get(journey.id)}
              now={now}
              mode={active?.id === journey.id ? active.mode : 'view'}
              failures={active?.id === journey.id ? active.failures : 0}
              onOpen={onOpen}
              onMode={(mode) => setActive(mode === 'view' ? null : { id: journey.id, mode, failures: 0 })}
              onReplace={(changed) => {
                const saved = onReplace(changed)
                if (saved) setActive(null)
                else failed()
                return saved
              }}
              onRemove={() => {
                if (!onRemove(journey.id)) return failed()
                removed.current = true
                setActive(null)
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
