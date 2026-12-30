import type { ReactNode } from 'react'

import { useI18n } from '../i18n'
import { JourneyCard } from './JourneyCard'
import { otherWays, sortDirect, transferSuggestions, type JourneyItem } from './journeyFormat'
import './planner.css'
import { otherStopName } from './searchStations'
import type { JourneySearchResponse, Station, TransferSuggestion } from './types'

export function JourneyList({ response, alternatives = null, origin, now, searchedServiceDate, searchedDepartureAfter, selected, onSelect, children }: {
  response: JourneySearchResponse
  /** The same search with its other ways, which come later. */
  alternatives?: JourneySearchResponse | null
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
  const direct = sortDirect(response.direct_journeys)
  const suggestions = transferSuggestions(response)

  const suggestionCard = (suggestion: TransferSuggestion) => {
    const item: JourneyItem = { kind: 'transfer', suggestion, searchedServiceDate }
    return (
      <JourneyCard
        item={item}
        stop={otherStopName(origin, suggestion.legs[0].from_stop_id, suggestion.legs[0].from_stop_name)}
        now={now}
        open={selected?.kind === 'transfer' && selected.suggestion === suggestion}
        onClick={() => onSelect(item)}
      >
        {children}
      </JourneyCard>
    )
  }

  const suggestionCards = (listed: TransferSuggestion[]) => (
    <ul className="planner-cards">
      {listed.map((suggestion) => (
        <li key={suggestion.legs.map((leg) => `${leg.trip_id}-${leg.departure_time}`).join()}>
          {suggestionCard(suggestion)}
        </li>
      ))}
    </ul>
  )

  const ways = otherWays(alternatives)
  const waysSection = ways.length > 0 && (
    <>
      <h2 className="planner-heading">{t('otherWays')}</h2>
      {suggestionCards(ways)}
    </>
  )

  if (direct.length === 0) {
    return (
      <div className="planner-results">
        {suggestions.length > 0 ? (
          <>
            <p className="planner-message">{t('scheduledTimes')}</p>
            <h2 className="planner-heading">{t('noDirectButTransfer')}</h2>
            {suggestionCards(suggestions)}
            {waysSection}
          </>
        ) : (
          <p className="planner-message" role="status">
            {t('noJourneys', { time: searchedDepartureAfter.slice(0, 5) })}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="planner-results">
      <p className="planner-message">{t('scheduledTimes')}</p>
      <h2 className="planner-heading">{t('directJourneys')}</h2>
      <ul className="planner-cards">
        {direct.map((journey) => (
          <li key={`${journey.trip_id}-${journey.service_date}-${journey.departure_time}`}>
            <JourneyCard
              item={{ kind: 'direct', journey, searchedServiceDate }}
              stop={otherStopName(origin, journey.origin_stop_id, journey.origin_stop_name)}
              now={now}
              open={selected?.kind === 'direct' && selected.journey === journey}
              onClick={() => onSelect({ kind: 'direct', journey, searchedServiceDate })}
            >
              {children}
            </JourneyCard>
          </li>
        ))}
      </ul>
      {/* Without a multi-leg suggestion nothing is said: a null suggestion only covers 4 hours. */}
      {suggestions.length > 0 && (
        <>
          <h2 className="planner-heading">{t('transferSuggestion')}</h2>
          {suggestionCard(suggestions[0])}
        </>
      )}
      {waysSection}
    </div>
  )
}
