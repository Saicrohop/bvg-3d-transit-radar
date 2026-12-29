import { useI18n } from '../i18n'
import { departureCountdown } from './berlinTime'
import { displayedMinutes, formatGtfsTime, otherWays, sortDirect, transferSuggestions, type JourneyItem } from './journeyFormat'
import { countdownLabel, countdownText, lineLabel, platformLabel } from './journeyText'
import { LineChip } from './LineChip'
import './planner.css'
import { otherStopName } from './searchStations'
import type { JourneySearchResponse, Station, TransferSuggestion, TransitMode } from './types'

type CardLine = { name: string | null; mode: TransitMode; color: string | null }

function JourneyCard({ lines, headsign, platform, stop, serviceDate, searchedServiceDate, departure, arrival, durationSeconds, now, pressed, onClick }: {
  /** The first line is the boarding one; its mode picks the platform word. */
  lines: CardLine[]
  headsign: string | null
  platform: string | null | undefined
  /** Where to board, when it is not at the main stop of the chosen station. */
  stop: string | null
  serviceDate: string
  searchedServiceDate: string
  departure: string
  arrival: string
  durationSeconds: number
  now: Date
  pressed: boolean
  onClick(): void
}) {
  const { t, locale } = useI18n()
  const countdown = departureCountdown(now, serviceDate, departure)
  const names = lines.map((line) => lineLabel(line.name, line.mode, t))
  const times = `${formatGtfsTime(departure, serviceDate, searchedServiceDate)} → ${formatGtfsTime(arrival, serviceDate, searchedServiceDate)}`
  const duration = t('durationMinutes', { minutes: displayedMinutes(departure, arrival, Math.round(durationSeconds / 60)) })
  const platformText = platformLabel(platform, lines[0].mode, t)
  const stopText = stop && t('leavesFrom', { stop })
  const soon = countdownText(countdown, t)
  const label = [names.join(', '), headsign, times, duration, stopText, platformText, countdownLabel(countdown, t, locale)]
    .filter(Boolean)
    .join(', ')

  return (
    <button
      type="button"
      className={countdown.kind === 'departed' ? 'planner-card planner-card-departed' : 'planner-card'}
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
    >
      <span className="planner-card-row">
        <span className="planner-chips">
          {lines.map((line, index) => (
            <LineChip key={`${names[index]}-${index}`} name={names[index]} mode={line.mode} color={line.color} />
          ))}
        </span>
        {headsign && <span className="planner-card-headsign">{`→ ${headsign}`}</span>}
        {soon && <span className="planner-card-countdown">{soon}</span>}
      </span>
      <span className="planner-card-meta">{[times, duration, stopText, platformText].filter(Boolean).join(' · ')}</span>
    </button>
  )
}

export function JourneyList({ response, alternatives = null, origin, now, searchedServiceDate, searchedDepartureAfter, selected, onSelect }: {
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
}) {
  const { t } = useI18n()
  const direct = sortDirect(response.direct_journeys)
  const suggestions = transferSuggestions(response)

  const suggestionCard = (suggestion: TransferSuggestion) => (
    <JourneyCard
      lines={suggestion.legs.map((leg) => ({ name: leg.route_short_name, mode: leg.route_mode, color: leg.route_color }))}
      headsign={null}
      platform={suggestion.legs[0].from_platform_code}
      stop={otherStopName(origin, suggestion.legs[0].from_stop_id, suggestion.legs[0].from_stop_name)}
      serviceDate={suggestion.service_date}
      searchedServiceDate={searchedServiceDate}
      departure={suggestion.departure_time}
      arrival={suggestion.arrival_time}
      durationSeconds={suggestion.duration_seconds}
      now={now}
      pressed={selected?.kind === 'transfer' && selected.suggestion === suggestion}
      onClick={() => onSelect({ kind: 'transfer', suggestion, searchedServiceDate })}
    />
  )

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
              lines={[{ name: journey.route_short_name, mode: journey.route_mode, color: journey.route_color }]}
              headsign={journey.trip_headsign}
              platform={journey.origin_platform_code}
              stop={otherStopName(origin, journey.origin_stop_id, journey.origin_stop_name)}
              serviceDate={journey.service_date}
              searchedServiceDate={searchedServiceDate}
              departure={journey.departure_time}
              arrival={journey.arrival_time}
              durationSeconds={journey.duration_seconds}
              now={now}
              pressed={selected?.kind === 'direct' && selected.journey === journey}
              onClick={() => onSelect({ kind: 'direct', journey, searchedServiceDate })}
            />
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
