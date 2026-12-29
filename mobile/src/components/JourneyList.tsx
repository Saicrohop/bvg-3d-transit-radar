import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, type MessageKey, type Translator } from '../i18n';
import { departureCountdown, gtfsTimeToEpochMs, type Countdown } from '../time/berlinTime';
import { otherStopName } from '../stations/searchStations';
import type {
  JourneySearchResponse,
  ScheduledJourney,
  Station,
  TransferSuggestion,
  TransitMode,
} from '../types/planner';
import { LineChip } from './LineChip';

export type JourneyItem = (
  | { kind: 'direct'; journey: ScheduledJourney }
  | { kind: 'transfer'; suggestion: TransferSuggestion }
) & {
  /** Service date of the search; day markers ("+1") are relative to it. Defaults to the journey's own date. */
  searchedServiceDate?: string;
};

export type JourneyListProps = {
  response: JourneySearchResponse;
  /** The same search with its other ways, which come later. */
  alternatives?: JourneySearchResponse | null;
  /** The station that was searched from. */
  origin: Station;
  now: Date;
  /** The service date the screen searched for (YYYY-MM-DD). */
  searchedServiceDate: string;
  /** The departure_after the screen searched for ("HH:MM" or "HH:MM:SS"). */
  searchedDepartureAfter: string;
  onOpen(item: JourneyItem): void;
};

function daysBetween(fromDate: string, toDate: string): number {
  const utc = (date: string) => {
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(toDate) - utc(fromDate)) / 86_400_000);
}

/**
 * GTFS times may pass 24:00:00; show HH:MM with a day marker ("+1") relative to
 * `referenceDate` (the searched date). A night trip of the previous service date
 * at 24:40 is 00:40 of the searched date, so it has no marker.
 */
export function formatGtfsTime(time: string, serviceDate?: string, referenceDate?: string): string {
  const [h, m] = time.split(':').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const offset = serviceDate && referenceDate ? daysBetween(referenceDate, serviceDate) : 0;
  const days = Math.floor(h / 24) + offset;
  const base = `${pad(h % 24)}:${pad(m)}`;
  if (days === 0) return base;
  return days > 0 ? `${base} +${days}` : `${base} ${days}`;
}

const MODE_LABEL_KEYS: Record<TransitMode, MessageKey> = {
  u_bahn: 'mode_u_bahn',
  s_bahn: 'mode_s_bahn',
  tram: 'mode_tram',
  bus: 'mode_bus',
  regional: 'mode_regional',
  ferry: 'mode_ferry',
  other: 'mode_other',
};

/** Line chip text: the short name, or the localized mode when the feed has none. */
export function lineLabel(shortName: string | null, mode: TransitMode, t: Translator): string {
  return shortName ?? t(MODE_LABEL_KEYS[mode]);
}

const RAIL_MODES: readonly TransitMode[] = ['u_bahn', 's_bahn', 'regional'];

/** "Platform 2"; German distinguishes a rail "Gleis" from a bus/tram/ferry "Steig". */
export function platformLabel(platform: string | null | undefined, mode: TransitMode, t: Translator): string | null {
  if (!platform) return null;
  return t(RAIL_MODES.includes(mode) ? 'platform' : 'platformStop', { platform });
}

function absoluteDeparture(j: ScheduledJourney): number {
  return gtfsTimeToEpochMs(j.service_date, j.departure_time);
}

/** The journeys with a transfer, by arrival. A "suggestion" of a single leg is not one. */
export function transferSuggestions(response: JourneySearchResponse): TransferSuggestion[] {
  return [response.transfer_suggestion, ...(response.later_transfer_suggestions ?? [])]
    .filter((suggestion) => suggestion !== null)
    .filter((suggestion) => suggestion.legs.length > 1);
}

/** The journeys by other lines, once the alternatives are there. */
export function otherWays(alternatives: JourneySearchResponse | null): TransferSuggestion[] {
  return (alternatives?.other_ways ?? []).filter((way) => way.legs.length > 1);
}

function countdownText(c: Countdown, t: Translator): string | null {
  switch (c.kind) {
    case 'minutes':
      return t('inMinutes', { minutes: c.minutes });
    case 'now':
      return t('departingNow');
    case 'departed':
      return t('departed');
    default:
      return null;
  }
}

function countdownLabel(c: Countdown, t: Translator): string | null {
  return c.kind === 'minutes' ? t('departsInA11y', { minutes: c.minutes }) : countdownText(c, t);
}

type CardProps = {
  chips: { name: string; mode: ScheduledJourney['route_mode']; color: string | null }[];
  headsign: string | null;
  platform: string | null | undefined;
  /** Mode of the boarding leg, for the platform word. */
  platformMode: TransitMode;
  /** Where to board, when it is not at the main stop of the chosen station. */
  stop: string | null;
  serviceDate: string;
  searchedServiceDate: string;
  departure: string;
  arrival: string;
  durationSeconds: number;
  countdown: Countdown;
  onPress(): void;
};

function Card(p: CardProps) {
  const { t } = useI18n();
  const dep = formatGtfsTime(p.departure, p.serviceDate, p.searchedServiceDate);
  const arr = formatGtfsTime(p.arrival, p.serviceDate, p.searchedServiceDate);
  const duration = t('durationMinutes', { minutes: Math.round(p.durationSeconds / 60) });
  const platform = platformLabel(p.platform, p.platformMode, t);
  const stop = p.stop && t('leavesFrom', { stop: p.stop });
  const text = countdownText(p.countdown, t);
  const label = [
    p.chips.map((c) => c.name).join(', '),
    p.headsign,
    `${dep} → ${arr}`,
    duration,
    stop,
    platform,
    countdownLabel(p.countdown, t),
  ]
    .filter((x): x is string => !!x)
    .join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={p.onPress}
      style={[styles.card, p.countdown.kind === 'departed' && styles.departed]}
    >
      <View style={styles.row}>
        <View style={styles.chips}>
          {p.chips.map((c, i) => (
            <LineChip key={`${c.name}-${i}`} name={c.name} mode={c.mode} color={c.color} />
          ))}
        </View>
        {p.headsign ? <Text style={styles.headsign} numberOfLines={1}>{`→ ${p.headsign}`}</Text> : null}
        {text ? <Text style={styles.countdown}>{text}</Text> : null}
      </View>
      <Text style={styles.meta}>
        {[`${dep} → ${arr}`, duration, stop, platform].filter(Boolean).join(' · ')}
      </Text>
    </Pressable>
  );
}

export function JourneyList({ response, alternatives = null, origin, now, searchedServiceDate, searchedDepartureAfter, onOpen }: JourneyListProps) {
  const { t } = useI18n();
  const chip = (name: string | null, mode: TransitMode, color: string | null) => ({
    name: lineLabel(name, mode, t),
    mode,
    color,
  });
  // Before 06:00 the list may mix the previous service date's night trips with today's.
  const direct = [...response.direct_journeys].sort((a, b) => absoluteDeparture(a) - absoluteDeparture(b));
  const suggestions = transferSuggestions(response);

  const suggestionCard = (suggestion: TransferSuggestion) => (
    <Card
      key={suggestion.legs.map((l) => `${l.trip_id}-${l.departure_time}`).join()}
      chips={suggestion.legs.map((l) => chip(l.route_short_name, l.route_mode, l.route_color))}
      headsign={null}
      platform={suggestion.legs[0].from_platform_code}
      platformMode={suggestion.legs[0].route_mode}
      stop={otherStopName(origin, suggestion.legs[0].from_stop_id, suggestion.legs[0].from_stop_name)}
      serviceDate={suggestion.service_date}
      searchedServiceDate={searchedServiceDate}
      departure={suggestion.departure_time}
      arrival={suggestion.arrival_time}
      durationSeconds={suggestion.duration_seconds}
      countdown={departureCountdown(now, suggestion.service_date, suggestion.departure_time)}
      onPress={() => onOpen({ kind: 'transfer', suggestion, searchedServiceDate })}
    />
  );

  const ways = otherWays(alternatives);
  const waysSection =
    ways.length > 0 ? (
      <>
        <Text style={styles.heading} accessibilityRole="header">{t('otherWays')}</Text>
        {ways.map(suggestionCard)}
      </>
    ) : null;

  if (direct.length === 0) {
    return (
      <View style={styles.list}>
        {suggestions.length > 0 ? (
          <>
            <Text style={styles.heading}>{t('noDirectButTransfer')}</Text>
            {suggestions.map(suggestionCard)}
            {waysSection}
          </>
        ) : (
          <Text style={styles.message}>{t('noJourneys', { time: searchedDepartureAfter.slice(0, 5) })}</Text>
        )}
      </View>
    );
  }

  return (
    <View style={styles.list}>
      <Text style={styles.heading} accessibilityRole="header">{t('directJourneys')}</Text>
      {direct.map((j) => (
        <Card
          key={`${j.trip_id}-${j.service_date}-${j.departure_time}`}
          chips={[chip(j.route_short_name, j.route_mode, j.route_color)]}
          headsign={j.trip_headsign}
          platform={j.origin_platform_code}
          platformMode={j.route_mode}
          stop={otherStopName(origin, j.origin_stop_id, j.origin_stop_name)}
          serviceDate={j.service_date}
          searchedServiceDate={searchedServiceDate}
          departure={j.departure_time}
          arrival={j.arrival_time}
          durationSeconds={j.duration_seconds}
          countdown={departureCountdown(now, j.service_date, j.departure_time)}
          onPress={() => onOpen({ kind: 'direct', journey: j, searchedServiceDate })}
        />
      ))}
      {/* Without a multi-leg suggestion nothing is said: a null suggestion only covers 4 hours. */}
      {suggestions.length > 0 ? (
        <>
          <Text style={styles.heading}>{t('transferSuggestion')}</Text>
          {suggestionCard(suggestions[0])}
        </>
      ) : null}
      {waysSection}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  heading: { color: '#F2F7F8', fontSize: 15, fontWeight: '600', marginTop: 8 },
  message: { color: '#C8D3D5', fontSize: 14, padding: 8 },
  card: { minHeight: 56, padding: 12, borderRadius: 12, backgroundColor: '#0F2327', gap: 4, justifyContent: 'center' },
  departed: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', gap: 4 },
  headsign: { flex: 1, color: '#F2F7F8', fontSize: 16 },
  countdown: { color: '#F2F7F8', fontSize: 14, fontWeight: '700' },
  meta: { color: '#C8D3D5', fontSize: 13 },
});
