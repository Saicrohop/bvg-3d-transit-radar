import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { countText, useI18n } from '../i18n'
import { JourneyCard } from './JourneyCard'
import {
  journeyKey,
  mainJourneys,
  otherWays,
  sameJourney,
  transferSuggestions,
  type JourneyItem,
} from './journeyFormat'
import './planner.css'
import { otherStopName } from './searchStations'
import type { JourneySearchResponse, Station, TransferSuggestion } from './types'
import type { LaterState } from './useJourneySearch'

/** The button for later journeys, and what it led to. */
function LaterJourneys({ count, state, onLoad }: { count: number; state: LaterState; onLoad(): void }) {
  const { t, locale } = useI18n()
  /** How many there were when the button was last pressed. */
  const [before, setBefore] = useState<number | null>(null)
  const messageRef = useRef<HTMLParagraphElement>(null)
  const hadFocus = useRef(false)
  // Runs before the button is taken away, while it can still have the focus.
  const buttonRef = useCallback((node: HTMLButtonElement) => () => {
    hadFocus.current = document.activeElement === node
  }, [])

  useLayoutEffect(() => {
    if (state === 'none' && hadFocus.current) messageRef.current?.focus({ preventScroll: true })
  }, [state])

  const added = before === null ? 0 : count - before
  const message = state === 'loading' ? t('searching')
    : state === 'none' ? t('noLater')
      : added > 0 ? countText(t, locale, 'tripsFound', added) : ''

  return (
    <div className="planner-later">
      {state !== 'none' && (
        <button
          ref={buttonRef}
          type="button"
          className="planner-choice"
          // Not `disabled`, which would take the focus away.
          aria-disabled={state === 'loading' || undefined}
          aria-busy={state === 'loading' || undefined}
          onClick={() => {
            setBefore(count)
            onLoad()
          }}
        >
          {t('later')}
        </button>
      )}
      {state === 'failed' && (
        <div className="planner-problem"><p role="alert">{t('searchFailed')}</p></div>
      )}
      {/* Always rendered, to be announced; the count of new ones is not also to be seen. */}
      <p
        ref={messageRef}
        className={state === 'loading' || state === 'none' ? 'planner-message' : 'planner-sr-only'}
        role="status"
        tabIndex={-1}
      >
        {message}
      </p>
    </div>
  )
}

export function JourneyList({ response, alternatives = null, later, origin, now, searchedServiceDate, searchedDepartureAfter, selected, onSelect, children }: {
  response: JourneySearchResponse
  /** The same search with its other ways, which come later. */
  alternatives?: JourneySearchResponse | null
  /** What the button for later journeys added, and how to ask for more; without it there is none. */
  later?: { items: JourneyItem[]; state: LaterState; load(): void }
  /** The station that was searched from. */
  origin: Station
  now: Date
  /** The service date that was searched for (YYYY-MM-DD). */
  searchedServiceDate: string
  /** The departure_after that was searched for ("HH:MM:SS"). */
  searchedDepartureAfter: string
  selected: JourneyItem | null
  onSelect(item: JourneyItem): void
  /** What the card of the selected journey shows below its head. */
  children?: ReactNode
}) {
  const { t } = useI18n()
  const hasDirect = response.direct_journeys.length > 0
  const added = later?.items ?? []
  const main = [...mainJourneys(response, searchedServiceDate), ...added]
  // Later pages may add the other kind than the first search found.
  const mixed = new Set(main.map((item) => item.kind)).size > 1
  const title = mixed ? 'mixedJourneys' : hasDirect ? 'directJourneys' : 'noDirectButTransfer'
  // Without direct journeys the suggestions are the main group itself.
  const suggestion = hasDirect ? transferSuggestions(response).at(0) : undefined

  const journeyCard = (item: JourneyItem) => {
    const first = item.kind === 'direct' ? item.journey : item.suggestion.legs[0]
    const stop = 'from_stop_id' in first
      ? otherStopName(origin, first.from_stop_id, first.from_stop_name)
      : otherStopName(origin, first.origin_stop_id, first.origin_stop_name)
    // Not the object: a later page may bring the open journey as another one.
    const open = selected !== null && sameJourney(selected, item)
    return (
      <JourneyCard item={item} stop={stop} now={now} open={open} onClick={() => onSelect(item)}>
        {children}
      </JourneyCard>
    )
  }

  const cards = (items: JourneyItem[]) => (
    <ul className="planner-cards">
      {items.map((item) => <li key={journeyKey(item)}>{journeyCard(item)}</li>)}
    </ul>
  )

  const suggested = (suggestion: TransferSuggestion): JourneyItem =>
    ({ kind: 'transfer', suggestion, searchedServiceDate })

  // A way that is already listed above is not shown twice, so that only one card can be open.
  const above = suggestion ? [...main, suggested(suggestion)] : main
  const ways = otherWays(alternatives)
    .map(suggested)
    .filter((way) => !above.some((item) => sameJourney(item, way)))

  if (main.length === 0) {
    return (
      <div className="planner-results">
        <p className="planner-message" role="status">
          {t('noJourneys', { time: searchedDepartureAfter.slice(0, 5) })}
        </p>
      </div>
    )
  }

  return (
    <div className="planner-results">
      <p className="planner-message">{t('scheduledTimes')}</p>
      <h2 className="planner-heading">{t(title)}</h2>
      {cards(main)}
      {later && <LaterJourneys count={added.length} state={later.state} onLoad={later.load} />}
      {/* Without a multi-leg suggestion nothing is said: a null suggestion only covers 4 hours. */}
      {suggestion && (
        <>
          <h2 className="planner-heading">{t('transferSuggestion')}</h2>
          {journeyCard(suggested(suggestion))}
        </>
      )}
      {ways.length > 0 && (
        <>
          <h2 className="planner-heading">{t('otherWays')}</h2>
          {cards(ways)}
        </>
      )}
    </div>
  )
}
