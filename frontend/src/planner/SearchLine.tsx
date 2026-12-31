import type { Ref } from 'react'

import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { departureText } from './departureText'
import './planner.css'
import { shownStationName } from './stopName'
import type { Station } from './types'
import type { SearchQuery } from './useJourneySearch'

/** What was searched for in one line, in place of the form; pressing it opens the form again. */
export function SearchLine({ ref, query, stations, now, onHome, onEdit }: {
  /** For the button that opens the form. */
  ref?: Ref<HTMLButtonElement>
  query: SearchQuery & { origin: Station; destination: Station }
  stations: Station[] | null
  now: Date
  onHome(): void
  onEdit(): void
}) {
  const { t, locale } = useI18n()
  const from = shownStationName(query.origin, stations)
  const to = shownStationName(query.destination, stations)
  const time = departureText(query.departure, now, locale, t)

  return (
    <div className="planner-line">
      <button type="button" className="planner-line-home" aria-label={t('home')} title={t('home')} onClick={onHome}>
        <Icon name="back" />
      </button>
      <button
        ref={ref}
        type="button"
        className="planner-line-edit"
        aria-label={t('changeSearch', { from, to, time })}
        onClick={onEdit}
      >
        <span className="planner-line-text">
          <span className="planner-line-way">{from} → {to}</span>
          <span className="planner-line-time">{time}</span>
        </span>
        <Icon name="edit" />
      </button>
    </div>
  )
}
