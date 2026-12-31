import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useI18n, type Translator } from '../i18n';
import { lineColor } from '../theme/modes';
import type { ScheduledTransfer, TransitMode } from '../types/planner';
import { formatGtfsTime, lineLabel, platformLabel, type JourneyItem } from './JourneyList';
import { LineChip } from './LineChip';
import { missedConnectionText } from './nextJourney';

type TimelineStop = { key: string; name: string; time: string; platform: string | null };

type DayContext = { serviceDate: string; searchedServiceDate: string | undefined };

type TimelineLeg = {
  key: string;
  lineName: string | null;
  mode: TransitMode;
  color: string | null;
  headsign: string | null;
  stops: TimelineStop[];
};

type LegSource = {
  trip_id: string;
  route_short_name: string | null;
  trip_headsign: string | null;
  route_mode: TransitMode;
  route_color: string | null;
  from: { name: string; time: string; platform: string | null | undefined };
  to: { name: string; time: string; platform: string | null | undefined };
  path_stops: { stop_id: string; stop_name: string; arrival_time: string; departure_time: string }[];
};

/**
 * Stops of one leg with their scheduled times: departure for boarding and
 * intermediate stops, arrival for the alighting stop. Without path_stops the
 * leg falls back to its boarding and alighting stops.
 */
function toTimelineLeg(leg: LegSource, index: number): TimelineLeg {
  const last = leg.path_stops.length - 1;
  const stops: TimelineStop[] =
    leg.path_stops.length > 0
      ? leg.path_stops.map((s, i) => ({
          key: `${s.stop_id}-${i}`,
          name: s.stop_name,
          time: i === last ? s.arrival_time : s.departure_time,
          platform: (i === 0 ? leg.from.platform : i === last ? leg.to.platform : null) ?? null,
        }))
      : [
          { key: 'from', name: leg.from.name, time: leg.from.time, platform: leg.from.platform ?? null },
          { key: 'to', name: leg.to.name, time: leg.to.time, platform: leg.to.platform ?? null },
        ];
  return {
    key: `${leg.trip_id}-${index}`,
    lineName: leg.route_short_name,
    mode: leg.route_mode,
    color: leg.route_color,
    headsign: leg.trip_headsign,
    stops,
  };
}

function dayContextOf(item: JourneyItem): DayContext {
  const serviceDate = item.kind === 'direct' ? item.journey.service_date : item.suggestion.service_date;
  return { serviceDate, searchedServiceDate: item.searchedServiceDate };
}

function timelineOf(item: JourneyItem): { legs: TimelineLeg[]; transfers: ScheduledTransfer[] } {
  if (item.kind === 'direct') {
    const j = item.journey;
    const leg = toTimelineLeg(
      {
        ...j,
        from: { name: j.origin_stop_name, time: j.departure_time, platform: j.origin_platform_code },
        to: { name: j.destination_stop_name, time: j.arrival_time, platform: j.destination_platform_code },
      },
      0,
    );
    return { legs: [leg], transfers: [] };
  }
  const legs = item.suggestion.legs.map((l, i) =>
    toTimelineLeg(
      {
        ...l,
        from: { name: l.from_stop_name, time: l.departure_time, platform: l.from_platform_code },
        to: { name: l.to_stop_name, time: l.arrival_time, platform: l.to_platform_code },
      },
      i,
    ),
  );
  return { legs, transfers: item.suggestion.transfers };
}

/** "Transfer at X, scheduled gap N min[, walk about M min (timetable data)]"; never an accessibility claim. */
function transferLines(transfer: ScheduledTransfer, t: Translator): string[] {
  const lines = [
    t('transferAt', { station: transfer.from_stop_name }),
    t('scheduledGap', { minutes: Math.floor(transfer.scheduled_gap_seconds / 60) }),
  ];
  if (transfer.pathway_traversal_seconds !== null) {
    lines.push(t('pathwayWalk', { minutes: Math.max(1, Math.ceil(transfer.pathway_traversal_seconds / 60)) }));
  }
  return lines;
}

export function StopTimeline({ item }: { item: JourneyItem }) {
  const { t } = useI18n();
  const { legs, transfers } = timelineOf(item);
  const day = dayContextOf(item);

  return (
    <View style={styles.timeline}>
      {legs.map((leg, legIndex) => {
        const transfer = legIndex > 0 ? transfers[legIndex - 1] : undefined;
        const line = lineLabel(leg.lineName, leg.mode, t);
        const transferText = transfer ? transferLines(transfer, t) : null;
        const missed = transfer
          ? missedConnectionText(transfer, line, day.searchedServiceDate ?? day.serviceDate, t)
          : null;
        const rail = lineColor(leg.mode, leg.color);
        return (
          <View key={leg.key} style={styles.leg}>
            {transferText ? (
              <View style={styles.transfer} accessible accessibilityLabel={[...transferText, missed].filter(Boolean).join(', ')}>
                <Text style={styles.transferTitle}>{transferText[0]}</Text>
                {transferText.slice(1).map((line) => (
                  <Text key={line} style={styles.transferGap}>
                    {line}
                  </Text>
                ))}
                {missed ? <Text style={styles.missedConnection}>{missed}</Text> : null}
              </View>
            ) : null}
            <View style={styles.legHeader}>
              <LineChip name={line} mode={leg.mode} color={leg.color} />
              {leg.headsign ? (
                <Text style={styles.headsign} numberOfLines={1}>{`→ ${leg.headsign}`}</Text>
              ) : null}
            </View>
            {leg.stops.map((stop, stopIndex) => {
              const time = formatGtfsTime(stop.time, day.serviceDate, day.searchedServiceDate);
              const platform = platformLabel(stop.platform, leg.mode, t);
              const endpoint = stopIndex === 0 || stopIndex === leg.stops.length - 1;
              return (
                <View
                  key={stop.key}
                  style={styles.stop}
                  accessible
                  accessibilityLabel={[time, stop.name, platform].filter(Boolean).join(', ')}
                >
                  <Text style={[styles.time, endpoint && styles.endpointText]}>{time}</Text>
                  <View style={[styles.dot, { borderColor: rail }, endpoint && { backgroundColor: rail }]} />
                  <View style={styles.stopText}>
                    <Text style={[styles.name, endpoint && styles.endpointText]}>{stop.name}</Text>
                    {platform ? <Text style={styles.platform}>{platform}</Text> : null}
                  </View>
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  timeline: { gap: 12 },
  leg: { gap: 4 },
  legHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  headsign: { flex: 1, color: '#F2F7F8', fontSize: 15 },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  time: { width: 64, color: '#C8D3D5', fontSize: 14, fontVariant: ['tabular-nums'] },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  stopText: { flex: 1 },
  name: { color: '#C8D3D5', fontSize: 14 },
  endpointText: { color: '#F2F7F8', fontWeight: '600' },
  platform: { color: '#A9B7BA', fontSize: 12 },
  transfer: { padding: 10, borderRadius: 10, backgroundColor: '#0F2327', gap: 2 },
  transferTitle: { color: '#F2F7F8', fontSize: 14, fontWeight: '600' },
  transferGap: { color: '#C8D3D5', fontSize: 13 },
  missedConnection: { color: '#F2F7F8', fontSize: 13, lineHeight: 18, marginTop: 4 },
});
