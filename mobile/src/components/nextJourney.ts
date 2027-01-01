// What to take if a journey or one of its connections is missed; the same rules as the site's journeyFormat.ts and journeyText.ts.
import type { Translator } from '../i18n';
import { departureCountdown, gtfsTimeToEpochMs } from '../time/berlinTime';
import type { JourneySearchResponse, ScheduledTransfer, TransferSuggestion } from '../types/planner';
import {
  formatGtfsTime,
  lineLabel,
  otherWays,
  platformLabel,
  transferSuggestions,
  type JourneyItem,
} from './JourneyList';

type JourneyTimes = { service_date: string; departure_time: string; arrival_time: string };

function timesOf(item: JourneyItem): JourneyTimes {
  return item.kind === 'direct' ? item.journey : item.suggestion;
}

function departureOf(item: JourneyItem): number {
  return gtfsTimeToEpochMs(timesOf(item).service_date, timesOf(item).departure_time);
}

function arrivalOf(item: JourneyItem): number {
  return gtfsTimeToEpochMs(timesOf(item).service_date, timesOf(item).arrival_time);
}

/**
 * Of the journeys found that leave after `item` and have not departed by `now`, the one
 * that arrives first. Null when the search found none.
 */
export function nextJourney(response: JourneySearchResponse, item: JourneyItem, now: Date): JourneyItem | null {
  const { searchedServiceDate } = item;
  const found: JourneyItem[] = [
    ...response.direct_journeys.map((journey) => ({ kind: 'direct' as const, journey, searchedServiceDate })),
    ...[...transferSuggestions(response), ...otherWays(response)].map((suggestion) => ({
      kind: 'transfer' as const,
      suggestion,
      searchedServiceDate,
    })),
  ];
  const [next] = found
    .filter((one) => departureOf(one) > departureOf(item))
    .filter((one) => departureCountdown(now, timesOf(one).service_date, timesOf(one).departure_time).kind !== 'departed')
    .sort((a, b) => arrivalOf(a) - arrivalOf(b) || departureOf(a) - departureOf(b));
  return next ?? null;
}

/** "If you miss it: U2 + S2 at 20:02, arrives 20:15 (5 min later)", in scheduled times. */
export function missedText(item: JourneyItem, next: JourneyItem, t: Translator): string {
  const { service_date, departure_time, arrival_time } = timesOf(next);
  const minutes = Math.floor(arrivalOf(next) / 60_000) - Math.floor(arrivalOf(item) / 60_000);
  const legs = next.kind === 'direct' ? [next.journey] : next.suggestion.legs;
  return t(minutes > 0 ? 'ifMissedLater' : 'ifMissed', {
    lines: legs.map((leg) => lineLabel(leg.route_short_name, leg.route_mode, t)).join(' + '),
    departure: formatGtfsTime(departure_time, service_date, next.searchedServiceDate),
    arrival: formatGtfsTime(arrival_time, service_date, next.searchedServiceDate),
    minutes,
  });
}

/** The same journey with what to take after each missed connection, once that is known. */
export function withMissedConnections(item: JourneyItem, alternatives: JourneySearchResponse | null): JourneyItem {
  if (item.kind === 'direct' || !alternatives) return item;
  const rides = ({ service_date, legs }: TransferSuggestion) =>
    [service_date, ...legs.map((leg) => `${leg.trip_id}-${leg.departure_time}`)].join();
  const suggestion = transferSuggestions(alternatives).find((one) => rides(one) === rides(item.suggestion));
  return suggestion ? { ...item, suggestion } : item;
}

/** "If you miss the S25: S2 at 20:14, arrives 20:15 · from another stop"; null while it is not known. */
export function missedConnectionText(
  transfer: ScheduledTransfer,
  line: string,
  searchedServiceDate: string | undefined,
  t: Translator,
): string | null {
  const after = transfer.if_missed;
  if (after === undefined) return null;
  if (after === null) return t('ifMissedNothing', { line });
  const text = t('ifMissedConnection', {
    line,
    lines: after.lines.map((one) => lineLabel(one.route_short_name, one.route_mode, t)).join(' + '),
    departure: formatGtfsTime(after.departure_time, after.service_date, searchedServiceDate),
    arrival: formatGtfsTime(after.arrival_time, after.service_date, searchedServiceDate),
  });
  if (after.from_stop_id === transfer.to_stop_id) return text;
  const stop = after.from_stop_name === transfer.to_stop_name ? null : t('leavesFrom', { stop: after.from_stop_name });
  return [text, stop, platformLabel(after.from_platform_code, after.lines[0].route_mode, t)].filter(Boolean).join(' · ');
}
