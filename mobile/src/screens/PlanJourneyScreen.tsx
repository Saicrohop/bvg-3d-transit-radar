import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { StopSearchField } from '../components/StopSearchField';
import { JourneyResultsScreen } from './JourneyResultsScreen';
import { PlannerApiError } from '../api/plannerClient';
import type { PlannerClient } from '../api/plannerClient';
import type { JourneySearchRequest, JourneySearchResponse, StopMatch } from '../types/planner';

interface PlanJourneyScreenProps {
  client: Pick<PlannerClient, 'searchStops' | 'planJourneys'>;
}

function isValidServiceDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function normalizePlannerTime(value: string): string | null {
  const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match) return null;
  return `${match[1]}:${match[2]}:${match[3] ?? '00'}`;
}

function journeyRequestErrorMessage(error: unknown): string {
  if (error instanceof PlannerApiError && error.code === 'service_date_out_of_coverage') {
    return 'This date is outside the available schedule coverage.';
  }
  if (error instanceof PlannerApiError && error.code === 'unsupported_frequency_service') {
    return 'This scheduled service type is not supported.';
  }
  if (error instanceof PlannerApiError && error.code === 'snapshot_unavailable') {
    return 'Schedule data is unavailable.';
  }
  return 'Journey search is unavailable. Try again.';
}

export function PlanJourneyScreen({ client }: PlanJourneyScreenProps) {
  const [origin, setOrigin] = useState<StopMatch | undefined>();
  const [destination, setDestination] = useState<StopMatch | undefined>();
  const [serviceDate, setServiceDate] = useState('');
  const [departureTime, setDepartureTime] = useState('');
  const [formError, setFormError] = useState('');
  const [isPlanning, setIsPlanning] = useState(false);
  const [journeyResponse, setJourneyResponse] = useState<JourneySearchResponse | null>(null);
  const requestVersion = useRef(0);

  const invalidateJourneyResults = () => {
    requestVersion.current += 1;
    setJourneyResponse(null);
    setIsPlanning(false);
  };

  const updateOriginQuery = () => {
    invalidateJourneyResults();
    setOrigin(undefined);
  };

  const updateDestinationQuery = () => {
    invalidateJourneyResults();
    setDestination(undefined);
  };

  const submitJourneySearch = async () => {
    if (!origin || !destination) {
      setFormError('Choose an origin and destination stop from the search results.');
      return;
    }
    if (!isValidServiceDate(serviceDate)) {
      setFormError('Enter a real service date as YYYY-MM-DD.');
      return;
    }
    const normalizedTime = normalizePlannerTime(departureTime);
    if (!normalizedTime) {
      setFormError('Enter a valid departure time such as 08:00 or 26:10.');
      return;
    }
    setFormError('');
    const request: JourneySearchRequest = {
      origin_stop_id: origin.stop_id,
      destination_stop_id: destination.stop_id,
      service_date: serviceDate,
      departure_after: normalizedTime,
      direct_limit: 5,
    };
    const currentRequestVersion = ++requestVersion.current;
    setJourneyResponse(null);
    setIsPlanning(true);
    try {
      const response = await client.planJourneys(request);
      if (requestVersion.current === currentRequestVersion) setJourneyResponse(response);
    } catch (error) {
      if (requestVersion.current === currentRequestVersion) {
        setJourneyResponse(null);
        setFormError(journeyRequestErrorMessage(error));
      }
    } finally {
      if (requestVersion.current === currentRequestVersion) setIsPlanning(false);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brandRow}>
          <View style={styles.brandMark} />
          <Text style={styles.brand}>BERLIN PULSE</Text>
          <Text style={styles.brandTag}>STATIC PLANNER</Text>
        </View>
        <Text accessibilityRole="header" style={styles.title}>Plan your journey</Text>
        <Text style={styles.subtitle}>Scheduled routes, looked up by stop name.</Text>

        <View style={styles.formCard}>
          <Text style={styles.privacyNote}>Choose stops by name. Device location is not used.</Text>
          {formError ? <Text accessibilityRole="alert" style={styles.formError}>{formError}</Text> : null}
          <StopSearchField
            label="Origin"
            selectedStop={origin}
            onSearch={async (query) => (await client.searchStops(query)).matches}
            onSelect={(stop) => {
              invalidateJourneyResults();
              setOrigin(stop);
            }}
            onInputChange={updateOriginQuery}
          />
          <StopSearchField
            label="Destination"
            selectedStop={destination}
            onSearch={async (query) => (await client.searchStops(query)).matches}
            onSelect={(stop) => {
              invalidateJourneyResults();
              setDestination(stop);
            }}
            onInputChange={updateDestinationQuery}
          />
          <View style={styles.timeRow}>
            <View style={styles.timeField}>
              <Text style={styles.fieldLabel}>SERVICE DATE</Text>
              <TextInput
                accessibilityLabel="Service date (YYYY-MM-DD)"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="numbers-and-punctuation"
                placeholder="YYYY-MM-DD"
                placeholderTextColor="#91a4a6"
                onChangeText={(value) => {
                  invalidateJourneyResults();
                  setServiceDate(value);
                }}
                style={styles.timeInput}
                value={serviceDate}
              />
            </View>
            <View style={styles.timeField}>
              <Text style={styles.fieldLabel}>DEPART AFTER</Text>
              <TextInput
                accessibilityLabel="Departure time (Europe/Berlin)"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="numbers-and-punctuation"
                placeholder="08:00"
                placeholderTextColor="#91a4a6"
                onChangeText={(value) => {
                  invalidateJourneyResults();
                  setDepartureTime(value);
                }}
                style={styles.timeInput}
                value={departureTime}
              />
            </View>
          </View>
          <Text style={styles.timeHint}>Service date and schedule times use Europe/Berlin.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isPlanning }}
            disabled={isPlanning}
            onPress={submitJourneySearch}
            style={({ pressed }) => [styles.submitButton, pressed && styles.pressed]}
          >
            <Text style={styles.submitButtonText}>
              {isPlanning ? 'Searching schedules…' : 'Find scheduled journeys'}
            </Text>
          </Pressable>
        </View>
        {journeyResponse ? <JourneyResultsScreen response={journeyResponse} /> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#071316', flex: 1 },
  content: { gap: 14, paddingHorizontal: 20, paddingTop: 28, paddingBottom: 36 },
  brandRow: { alignItems: 'center', flexDirection: 'row', gap: 9, marginBottom: 10 },
  brandMark: { backgroundColor: '#b8ff52', borderRadius: 3, height: 12, width: 12 },
  brand: { color: '#f3fff7', fontSize: 13, fontWeight: '900', letterSpacing: 1.6 },
  brandTag: { color: '#91a4a6', fontSize: 10, fontWeight: '700', marginLeft: 'auto', letterSpacing: 1 },
  title: { color: '#f3fff7', fontSize: 30, fontWeight: '900', letterSpacing: -0.8 },
  subtitle: { color: '#b8c8c5', fontSize: 15, lineHeight: 22, marginBottom: 8 },
  formCard: {
    backgroundColor: '#0d1c1f',
    borderColor: '#203638',
    borderRadius: 22,
    borderWidth: 1,
    gap: 18,
    padding: 16,
  },
  privacyNote: { color: '#b8c8c5', fontSize: 13, lineHeight: 19 },
  formError: { color: '#ffb4ab', fontSize: 13, lineHeight: 19 },
  timeRow: { flexDirection: 'row', gap: 12 },
  timeField: { flex: 1, gap: 8 },
  fieldLabel: { color: '#d8e6e2', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  timeInput: {
    backgroundColor: '#101f22',
    borderColor: '#2b4647',
    borderRadius: 12,
    borderWidth: 1,
    color: '#f3fff7',
    fontSize: 15,
    minHeight: 50,
    paddingHorizontal: 12,
  },
  timeHint: { color: '#91a4a6', fontSize: 12, lineHeight: 18 },
  submitButton: {
    alignItems: 'center',
    backgroundColor: '#b8ff52',
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 54,
    paddingHorizontal: 16,
  },
  submitButtonText: { color: '#102018', fontSize: 16, fontWeight: '900' },
  pressed: { opacity: 0.78 },
});
