import type { ReactNode, Ref } from 'react'

import { ReturnHint } from '../favorites/ReturnHint'
import { countText, useI18n } from '../i18n'
import { mainJourneys, suggestionBesideDirect, type JourneyItem } from './journeyFormat'
import { JourneyList } from './JourneyList'
import './planner.css'
import type { useJourneySearch } from './useJourneySearch'

/** What a search leads to, from the return hint down; brought into view as one block. */
export function SearchOutcome({ ref, returning, journeys, busy, idle, coverageEnd, now, onSelect, onCancel, onRetry, children }: {
  ref: Ref<HTMLDivElement>
  /** A new object each time the way back is to be chosen; null otherwise. */
  returning: object | null
  journeys: ReturnType<typeof useJourneySearch>
  /** A search is running or about to start. */
  busy: boolean
  /** Nothing answers the form and nothing is going to, as after a cancelled search. */
  idle: boolean
  /** The last day of the schedule, as it is shown. */
  coverageEnd: string
  now: Date
  onSelect(item: JourneyItem): void
  onCancel(): void
  onRetry(): void
  /** What the open card shows. */
  children: ReactNode
}) {
  const { t, locale } = useI18n()
  const { slow, error, result, alternatives, later, laterState, loadLater, selected } = journeys

  // Of the search alone: what comes later, or a card that opens, must not announce it again.
  const found = result && (
    mainJourneys(result.response, result.serviceDate).length + (suggestionBesideDirect(result.response) ? 1 : 0)
  )

  return (
    <div ref={ref} className="planner-outcome" role="group" aria-label={t('findJourneys')} tabIndex={-1}>
      <ReturnHint returning={returning} />

      {/* Always rendered, to be announced; who sees the journeys needs no count. */}
      <p className="planner-sr-only planner-found" role="status">
        {found === null ? '' : countText(t, locale, 'tripsFound', found)}
      </p>

      <div className="planner-progress">
        <p className="planner-message" role="status">{slow ? t('slowSearch') : busy ? t('searching') : ''}</p>
        {slow && <button type="button" className="planner-choice" onClick={onCancel}>{t('cancel')}</button>}
      </div>

      {idle && <button type="button" className="planner-submit" onClick={onRetry}>{t('findJourneys')}</button>}

      {error && (
        <div className="planner-problem">
          <p role="alert">{t(error.key, error.withCoverageDate ? { date: coverageEnd } : undefined)}</p>
          {error.retryable && (
            <button type="button" className="planner-choice" onClick={onRetry}>{t('retry')}</button>
          )}
        </div>
      )}

      {result && (
        <JourneyList
          response={result.response}
          alternatives={alternatives}
          later={{ items: later, state: laterState, load: loadLater }}
          origin={result.origin}
          now={now}
          searchedServiceDate={result.serviceDate}
          searchedDepartureAfter={result.departureAfter}
          selected={selected}
          onSelect={onSelect}
        >
          {children}
        </JourneyList>
      )}
    </div>
  )
}
