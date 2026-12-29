// What to take if a journey is missed; the same rules as the site's journeyFormat.ts and journeyText.ts.
import type { Translator } from '../i18n';
import { departureCountdown, gtfsTimeToEpochMs } from '../time/berlinTime';
import type { JourneySearchResponse } from '../types/planner';
import { formatGtfsTime, lineLabel, transferSuggestions, type JourneyItem } from './JourneyList';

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
    ...transferSuggestions(response).map((suggestion) => ({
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
