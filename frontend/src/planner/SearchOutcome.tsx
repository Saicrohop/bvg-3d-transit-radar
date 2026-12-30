import type { ReactNode, Ref } from 'react'

import { ReturnHint } from '../favorites/ReturnHint'
import { useI18n } from '../i18n'
import { JourneyList } from './JourneyList'
import './planner.css'
import type { useJourneySearch } from './useJourneySearch'

/** What a search leads to, from the return hint down; brought into view as one block. */
export function SearchOutcome({ ref, returning, journeys, coverageEnd, now, onCancel, onRetry, children }: {
  ref: Ref<HTMLDivElement>
  /** A new object each time the way back is to be chosen; null otherwise. */
  returning: object | null
  journeys: ReturnType<typeof useJourneySearch>
  /** The last day of the schedule, as it is shown. */
  coverageEnd: string
  now: Date
  onCancel(): void
  onRetry(): void
  /** What the open card shows. */
  children: ReactNode
}) {
  const { t } = useI18n()
  const { slow, error, result, alternatives, later, laterState, loadLater, selected, select } = journeys

  return (
    <div ref={ref} className="planner-outcome" role="group" aria-label={t('findJourneys')} tabIndex={-1}>
      <ReturnHint returning={returning} />

      <div className="planner-progress">
        <p className="planner-message" role="status">{slow ? t('slowSearch') : ''}</p>
        {slow && <button type="button" className="planner-choice" onClick={onCancel}>{t('cancel')}</button>}
      </div>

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
          onSelect={select}
        >
          {children}
        </JourneyList>
      )}
    </div>
  )
}
