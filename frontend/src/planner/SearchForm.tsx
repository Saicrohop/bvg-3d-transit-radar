import type { FormEvent, Ref } from 'react'

import { NotSaved } from '../favorites/NotSaved'
import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { DepartureChooser } from './DepartureChooser'
import './planner.css'
import { StationField } from './StationField'
import type { SearchQuery } from './useJourneySearch'
import type { useStations } from './useStations'

/** Where from, where to and when. It is the same form on every screen, so it keeps its state. */
export function SearchForm({
  ref, stations, starred, starFailures, onToggleStar, query, onChange, onSubmit,
  coverage, coverageEnd, todayOutOfCoverage, now, searching, canSearch,
}: {
  ref?: Ref<HTMLFormElement>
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
  coverage: { min: string; max: string } | null
  /** The last day of the schedule, as it is shown. */
  coverageEnd: string
  todayOutOfCoverage: boolean
  now: Date
  searching: boolean
  /** Whether there is something to search for. */
  canSearch: boolean
}) {
  const { t } = useI18n()
  const { origin, destination, departure } = query
  const fieldProps = {
    stations: stations.list?.stations ?? null,
    failed: stations.error !== null,
    starred,
    onToggleStar,
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!searching) onSubmit()
  }

  return (
    <form ref={ref} className="planner-form" onSubmit={submit}>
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
          <DepartureChooser
            coverage={coverage}
            value={departure}
            onChange={(choice) => onChange({ departure: choice })}
            now={now}
          />
        )}
        <button
          type="submit"
          className="planner-submit"
          disabled={!searching && !canSearch}
          // While it searches not `disabled`, which would take the focus away.
          aria-disabled={searching || undefined}
        >
          {t(searching ? 'searching' : 'findJourneys')}
        </button>
      </div>
    </form>
  )
}
