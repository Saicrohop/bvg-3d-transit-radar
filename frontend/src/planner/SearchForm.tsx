import type { FormEvent, KeyboardEvent, Ref } from 'react'

import { NotSaved } from '../favorites/NotSaved'
import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { DepartureChooser } from './DepartureChooser'
import './planner.css'
import { SearchOptionsRow } from './SearchOptionsRow'
import { StationField } from './StationField'
import type { SearchQuery } from './useJourneySearch'
import type { useStations } from './useStations'

/** Where from, where to, when and with which options. It is the same form on every screen, so it keeps its state. */
export function SearchForm({
  ref, id, hidden, submitButton, stations, starred, starFailures, onToggleStar, query, onChange, onSubmit, onKeyDown,
  coverage, coverageEnd, todayOutOfCoverage, now, canSearch,
}: {
  ref?: Ref<HTMLFormElement>
  /** For a submit button outside of the form. */
  id: string
  hidden: boolean
  /** Whether it has its own button to search. */
  submitButton: boolean
  stations: ReturnType<typeof useStations>
  /** Ids of the saved stations. */
  starred: ReadonlySet<string>
  /** Counts the stars that could not be saved; 0 says nothing. */
  starFailures: number
  onToggleStar(stationId: string): void
  query: SearchQuery
  /** Only what changes. */
  onChange(change: Partial<SearchQuery>): void
  onSubmit(): void
  onKeyDown(event: KeyboardEvent): void
  coverage: { min: string; max: string } | null
  /** The last day of the schedule, as it is shown. */
  coverageEnd: string
  todayOutOfCoverage: boolean
  now: Date
  /** Whether there is something to search for. */
  canSearch: boolean
}) {
  const { t } = useI18n()
  const { origin, destination, departure, options } = query
  const fieldProps = {
    stations: stations.list?.stations ?? null,
    failed: stations.error !== null,
    starred,
    onToggleStar,
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit()
  }

  return (
    <form ref={ref} id={id} className="planner-form" hidden={hidden} onSubmit={submit} onKeyDown={onKeyDown}>
      <div className="planner-route">
        <StationField
          {...fieldProps}
          label={t('from')}
          selected={origin}
          onSelect={(station) => onChange({ origin: station })}
        />
        <StationField
          {...fieldProps}
          label={t('to')}
          selected={destination}
          onSelect={(station) => onChange({ destination: station })}
        />
        <button
          type="button"
          className="planner-swap"
          aria-label={t('swap')}
          title={t('swap')}
          onClick={() => onChange({ origin: destination, destination: origin })}
        >
          <Icon name="swap" />
        </button>
      </div>
      <NotSaved attempt={starFailures} />

      {departure.kind === 'now' && todayOutOfCoverage && (
        <div className="planner-problem">
          <p role="alert">{t('nowOutOfCoverage', { date: coverageEnd })}</p>
          {/* The planner may have a newer schedule by now. */}
          <button type="button" className="planner-choice" onClick={stations.reload}>{t('retry')}</button>
        </div>
      )}
      {origin && origin.station_id === destination?.station_id && (
        <p className="planner-message">{t('sameStation')}</p>
      )}

      <div className="planner-form-row">
        {coverage && (
          <>
            <DepartureChooser
              coverage={coverage}
              arrival
              value={departure}
              onChange={(choice) => onChange({ departure: choice })}
              now={now}
            />
            <SearchOptionsRow value={options} onChange={(next) => onChange({ options: next })} />
          </>
        )}
        {submitButton && (
          <button type="submit" className="planner-submit" disabled={!canSearch}>{t('findJourneys')}</button>
        )}
      </div>
    </form>
  )
}
