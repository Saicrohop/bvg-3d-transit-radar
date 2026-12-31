import { useId, useMemo } from 'react'

import { useI18n } from '../i18n'
import './planner.css'
import { StationField } from './StationField'
import { shownStationName } from './stopName'
import type { Station } from './types'

/** On the home page: a station, or a saved one with a single press, leads to its departures. */
export function DepartureStart({ stations, failed, starred, onToggleStar, onOpen }: {
  /** Null until the first list arrives. */
  stations: Station[] | null
  failed: boolean
  /** Ids of the saved stations, in the order they were saved. */
  starred: ReadonlySet<string>
  onToggleStar(stationId: string): void
  onOpen(station: Station): void
}) {
  const { t } = useI18n()
  const headingId = useId()
  // One that is no longer in the schedule has no departures.
  const shortcuts = useMemo(
    () => [...starred].flatMap((id) => stations?.find((station) => station.station_id === id) ?? []),
    [starred, stations],
  )

  return (
    <section className="planner-departures" aria-labelledby={headingId}>
      <h2 id={headingId} className="planner-heading">{t('departuresOf')}</h2>
      <div className="planner-route">
        <StationField
          label={t('departuresOf')}
          stations={stations}
          failed={failed}
          selected={undefined}
          onSelect={onOpen}
          starred={starred}
          onToggleStar={onToggleStar}
        />
      </div>
      {shortcuts.length > 0 && (
        <div className="planner-shortcuts">
          {shortcuts.map((station) => (
            <button key={station.station_id} type="button" className="planner-choice" onClick={() => onOpen(station)}>
              {shownStationName(station, stations)}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
