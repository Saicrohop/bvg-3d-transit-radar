import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { JourneySearchResponse } from '../types/planner';

const SCHEDULE_UNCERTAINTY = 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.';

interface JourneyResultsScreenProps {
  response: JourneySearchResponse;
}

function departureSeconds(time: string): number {
  const [hours, minutes, seconds] = time.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

function displayScheduledTime(time: string): string {
  const match = /^(\d{1,3}):([0-5]\d):[0-5]\d$/.exec(time);
  if (!match) return time;

  const hour = Number(match[1]);
  if (hour < 24) return `${match[1].padStart(2, '0')}:${match[2]}`;

  const dayOffset = Math.floor(hour / 24);
  return `${match[1]}:${match[2]} (+${dayOffset} day${dayOffset === 1 ? '' : 's'})`;
}

export function JourneyResultsScreen({ response }: JourneyResultsScreenProps) {
  const directJourneys = [...response.direct_journeys].sort(
    (first, second) => departureSeconds(first.departure_time) - departureSeconds(second.departure_time),
  );

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.warningCard}>
        <Text style={styles.eyebrow}>GTFS STATIC SCHEDULE</Text>
        <Text style={styles.warning}>{SCHEDULE_UNCERTAINTY}</Text>
        <Text style={styles.snapshot}>Schedule hash · {response.snapshot.schedule_hash}</Text>
        <Text style={styles.snapshot}>Downloaded · {response.snapshot.downloaded_at}</Text>
      </View>

      <Text accessibilityRole="header" style={styles.sectionTitle}>Direct scheduled journeys</Text>
      {directJourneys.length === 0 ? (
        <Text style={styles.emptyState}>No scheduled journeys found for this date.</Text>
      ) : null}
      {directJourneys.map((journey) => (
        <View key={journey.trip_id} style={styles.journeyCard}>
          <Text style={styles.route}>{journey.route_short_name ?? 'Scheduled service'}</Text>
          <Text style={styles.destination}>{journey.trip_headsign ?? journey.destination_stop_name}</Text>
          <Text style={styles.snapshot}>Service date · {journey.service_date}</Text>
          <Text style={styles.stops}>
            {journey.origin_stop_name}
            {journey.origin_platform_code ? ` · Platform ${journey.origin_platform_code}` : ''}
            {' → '}
            {journey.destination_stop_name}
            {journey.destination_platform_code ? ` · Platform ${journey.destination_platform_code}` : ''}
          </Text>
          <Text style={styles.time}>
            {displayScheduledTime(journey.departure_time)} → {displayScheduledTime(journey.arrival_time)}
          </Text>
        </View>
      ))}
      {response.transfer_suggestion && response.transfer_suggestion.legs.length > 1 ? (
        <View style={styles.suggestionSection}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            One scheduled suggestion with transfers
          </Text>
          <Text style={styles.suggestionNote}>
            One non-exhaustive suggestion. This is not a complete list.
          </Text>
          <Text style={styles.snapshot}>Service date · {response.transfer_suggestion.service_date}</Text>
          {response.transfer_suggestion.legs.map((leg) => (
            <View key={leg.trip_id} style={styles.journeyCard}>
              <Text style={styles.route}>{leg.route_short_name ?? 'Scheduled service'}</Text>
              <Text style={styles.destination}>{leg.trip_headsign ?? leg.to_stop_name}</Text>
              <Text style={styles.stops}>
                {leg.from_stop_name}
                {leg.from_platform_code ? ` · Platform ${leg.from_platform_code}` : ''}
                {' → '}
                {leg.to_stop_name}
                {leg.to_platform_code ? ` · Platform ${leg.to_platform_code}` : ''}
              </Text>
              <Text style={styles.time}>
                {displayScheduledTime(leg.departure_time)} → {displayScheduledTime(leg.arrival_time)}
              </Text>
            </View>
          ))}
          {response.transfer_suggestion.transfers.map((transfer, index) => (
            <Text key={`${transfer.from_stop_id}-${index}`} style={styles.transfer}>
              Transfer at {transfer.from_stop_name} → {transfer.to_stop_name}
            </Text>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16, paddingBottom: 32 },
  suggestionSection: { gap: 10 },
  suggestionNote: { color: '#b8c8c5', fontSize: 13, lineHeight: 19 },
  transfer: { color: '#d8e6e2', fontSize: 13, lineHeight: 19 },
  warningCard: {
    backgroundColor: '#172a2c',
    borderColor: '#b8ff52',
    borderRadius: 18,
    borderWidth: 1,
    gap: 8,
    padding: 16,
  },
  eyebrow: { color: '#b8ff52', fontSize: 11, fontWeight: '800', letterSpacing: 1.3 },
  warning: { color: '#f3fff7', fontSize: 15, fontWeight: '600', lineHeight: 22 },
  snapshot: { color: '#b8c8c5', fontSize: 12 },
  sectionTitle: { color: '#f3fff7', fontSize: 18, fontWeight: '800' },
  emptyState: { color: '#d8e6e2', fontSize: 15, lineHeight: 22 },
  journeyCard: {
    backgroundColor: '#101f22',
    borderColor: '#2b4647',
    borderRadius: 16,
    borderWidth: 1,
    gap: 7,
    padding: 16,
  },
  route: { color: '#b8ff52', fontSize: 20, fontWeight: '900' },
  destination: { color: '#f3fff7', fontSize: 15, fontWeight: '700' },
  stops: { color: '#b8c8c5', fontSize: 13, lineHeight: 19 },
  time: { color: '#f3fff7', fontSize: 16, fontWeight: '800' },
});
