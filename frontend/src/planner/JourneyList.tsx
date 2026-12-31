import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { countText, useI18n } from '../i18n'
import { JourneyCard } from './JourneyCard'
import {
  boardingStopName,
  hasDeparted,
  journeyKey,
  mainJourneys,
  otherWays,
  sameJourney,
  suggestionBesideDirect,
  type JourneyItem,
} from './journeyFormat'
import './planner.css'
import type { JourneySearchResponse, TransferSuggestion } from './types'
import type { MoreState, SearchResult } from './useJourneySearch'

/** The button for later journeys, or when arriving for earlier ones, and what it led to. */
function MoreJourneys({ earlier, withoutBus, count, state, onLoad }: {
  earlier: boolean
  /** The option may be why there are no more, so the message then names it. */
  withoutBus: boolean
  count: number
  state: MoreState
  onLoad(): void
}) {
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

  const none = withoutBus
    ? earlier ? 'noEarlierWithoutBus' : 'noLaterWithoutBus'
    : earlier ? 'noEarlier' : 'noLater'
  const added = before === null ? 0 : count - before
  const message = state === 'loading' ? t('searching')
    : state === 'none' ? t(none)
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
          {t(earlier ? 'earlier' : 'later')}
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

export function JourneyList({ result, alternatives = null, more, now, selected, onSelect, onAllowBus, children }: {
  result: SearchResult
  /** The same search with its other ways, which come later. */
  alternatives?: JourneySearchResponse | null
  /** What the button for more journeys added, and how to ask for more; without it there is none. */
  more?: { items: JourneyItem[]; state: MoreState; load(): void }
  now: Date
  selected: JourneyItem | null
  onSelect(item: JourneyItem): void
  /** Searches again with buses. */
  onAllowBus(): void
  /** What the card of the selected journey shows below its head. */
  children?: ReactNode
}) {
  const { t } = useI18n()
  const { response, origin, query, serviceDate: searchedServiceDate, time } = result
  const arriving = query.departure.kind === 'arrive'
  const hasDirect = response.direct_journeys.length > 0
  const added = more?.items ?? []
  const main = [...mainJourneys(response, searchedServiceDate, arriving), ...added]
  // Later pages may add the other kind than the first search found.
  const mixed = new Set(main.map((item) => item.kind)).size > 1
  const title = mixed ? 'mixedJourneys' : hasDirect ? 'directJourneys' : 'noDirectButTransfer'
  const suggestion = suggestionBesideDirect(response)

  const journeyCard = (item: JourneyItem) => {
    // Not the object: a later page may bring the open journey as another one.
    const open = selected !== null && sameJourney(selected, item)
    return (
      <JourneyCard item={item} stop={boardingStopName(origin, item)} now={now} open={open} onClick={() => onSelect(item)}>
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
        {/* No live region of its own: SearchOutcome announces how many were found. */}
        <p className="planner-message">
          {query.options.withoutBus
            ? t('noneWithoutBus')
            : t(arriving ? 'noJourneysBy' : 'noJourneys', { time })}
        </p>
        {query.options.withoutBus && (
          <button type="button" className="planner-choice" onClick={onAllowBus}>{t('allowBus')}</button>
        )}
      </div>
    )
  }

  const allLeft = arriving && [...above, ...ways].every((item) => hasDeparted(item, now))

  return (
    <div className="planner-results">
      <p className="planner-message">{t('scheduledTimes')}</p>
      {allLeft && <p className="planner-message">{t('allLeft')}</p>}
      <h2 className="planner-heading">{t(title)}</h2>
      {cards(main)}
      {more && (
        <MoreJourneys
          earlier={arriving}
          withoutBus={query.options.withoutBus}
          count={added.length}
          state={more.state}
          onLoad={more.load}
        />
      )}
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
