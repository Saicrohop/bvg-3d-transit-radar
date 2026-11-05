import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { StopMatch } from '../types/planner';

interface StopSearchFieldProps {
  label: string;
  selectedStop?: StopMatch;
  onSearch: (query: string) => Promise<StopMatch[]>;
  onSelect: (stop: StopMatch) => void;
  onInputChange?: (query: string) => void;
}

const locationTypeDetails: Record<number, string> = {
  1: 'Station group · choose a platform below',
  2: 'Entrance/exit · not selectable',
  3: 'Generic station node · not selectable',
  4: 'Boarding area · not selectable',
};

export function StopSearchField({ label, selectedStop, onSearch, onSelect, onInputChange }: StopSearchFieldProps) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<StopMatch[]>([]);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);

  const searchManually = async () => {
    const version = ++requestVersion.current;
    const trimmedQuery = query.trim();
    if (trimmedQuery.length < 2 || trimmedQuery.length > 80) {
      setError('Enter a stop name between 2 and 80 characters.');
      return;
    }
    setError('');
    try {
      const results = await onSearch(trimmedQuery);
      if (version === requestVersion.current) setMatches(results);
    } catch {
      if (version !== requestVersion.current) return;
      setMatches([]);
      setError('Stop search is unavailable. Try again.');
    }
  };

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {selectedStop ? (
        <View accessibilityLiveRegion="polite" style={styles.selection}>
          <Text style={styles.selectionName}>{selectedStop.stop_name}</Text>
          <Text style={styles.selectionDetail}>
            {selectedStop.platform_code ? `Platform ${selectedStop.platform_code} · ` : ''}
            Stop ID {selectedStop.stop_id}
          </Text>
        </View>
      ) : null}
      <TextInput
        accessibilityLabel={`${label} stop name`}
        autoCapitalize="words"
        autoCorrect={false}
        onChangeText={(value) => {
          requestVersion.current += 1;
          setQuery(value);
          setMatches([]);
          setError('');
          onInputChange?.(value);
        }}
        placeholder="Search stop name"
        placeholderTextColor="#91a4a6"
        returnKeyType="search"
        style={styles.input}
        value={query}
      />
      <Pressable
        accessibilityRole="button"
        onPress={searchManually}
        style={({ pressed }) => [styles.searchButton, pressed && styles.pressed]}
      >
        <Text style={styles.searchButtonText}>Search {label.toLowerCase()} stops</Text>
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {matches.filter((stop) => stop.stop_id !== selectedStop?.stop_id).map((stop) => {
        if (stop.location_type !== 0) {
          return (
            <View key={stop.stop_id} accessibilityRole="header" style={styles.parentMatch}>
              <Text style={styles.matchName}>{stop.stop_name}</Text>
              <Text style={styles.matchDetail}>
                {locationTypeDetails[stop.location_type] ?? `Location type ${stop.location_type} · not selectable`}
              </Text>
            </View>
          );
        }

        const accessibleName = `${stop.stop_name}, platform ${stop.platform_code ?? 'not specified'}, stop ID ${stop.stop_id}`;
        return (
          <Pressable
            key={stop.stop_id}
            accessibilityLabel={accessibleName}
            accessibilityRole="button"
            onPress={() => onSelect(stop)}
            style={({ pressed }) => [styles.match, pressed && styles.pressed]}
          >
            <Text style={styles.matchName}>{stop.stop_name}</Text>
            <Text style={styles.matchDetail}>
              {stop.platform_code ? `Platform ${stop.platform_code} · ` : ''}Stop ID {stop.stop_id}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 9 },
  label: { color: '#d8e6e2', fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  input: {
    backgroundColor: '#101f22',
    borderColor: '#2b4647',
    borderRadius: 12,
    borderWidth: 1,
    color: '#f3fff7',
    fontSize: 16,
    minHeight: 50,
    paddingHorizontal: 14,
  },
  searchButton: {
    alignItems: 'center',
    backgroundColor: '#b8ff52',
    borderRadius: 12,
    minHeight: 46,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  searchButtonText: { color: '#102018', fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.78 },
  error: { color: '#ffb4ab', fontSize: 13 },
  selection: {
    backgroundColor: '#142629',
    borderColor: '#b8ff52',
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  selectionName: { color: '#f3fff7', fontSize: 15, fontWeight: '700' },
  selectionDetail: { color: '#b8c8c5', fontSize: 12, marginTop: 3 },
  match: {
    backgroundColor: '#101f22',
    borderColor: '#2b4647',
    borderRadius: 12,
    borderWidth: 1,
    padding: 13,
  },
  parentMatch: {
    backgroundColor: '#142629',
    borderColor: '#385152',
    borderRadius: 12,
    borderWidth: 1,
    padding: 13,
  },
  matchName: { color: '#f3fff7', fontSize: 14, fontWeight: '700' },
  matchDetail: { color: '#b8c8c5', fontSize: 12, marginTop: 4 },
});
