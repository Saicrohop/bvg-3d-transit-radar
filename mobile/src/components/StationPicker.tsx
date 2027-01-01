import React, { useCallback, useMemo, useState, type Ref } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useI18n } from '../i18n';
import { normalizeStationName, searchStations } from '../stations/searchStations';
import { APP_BACKGROUND, MODE_ORDER } from '../theme/modes';
import { LineChip } from './LineChip';
import type { Station, StationLine } from '../types/planner';

const MAX_CHIPS = 6;

export type StationPickerProps = {
  label: string;
  stations: Station[] | null;
  loadError: boolean;
  onRetry(): void;
  selected?: Station;
  onSelect(station: Station): void;
  /** Ids of the saved stations, listed first; null while they are not loaded. */
  starred: ReadonlySet<string> | null;
  onToggleStar(stationId: string): void;
  /** The field itself, to move the accessibility focus to it. */
  fieldRef?: Ref<React.ComponentRef<typeof View>>;
};

function orderedLines(lines: StationLine[]): StationLine[] {
  // Array.prototype.sort is stable, so the given order is kept within a mode.
  return [...lines].sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode));
}

function LineChips({ lines }: { lines: StationLine[] }) {
  const ordered = useMemo(() => orderedLines(lines), [lines]);
  const shown = ordered.slice(0, MAX_CHIPS);
  const extra = ordered.length - shown.length;
  return (
    <View style={styles.chips}>
      {shown.map((line, index) => {
        return <LineChip key={`${line.short_name}-${index}`} name={line.short_name} mode={line.mode} color={line.color} />;
      })}
      {extra > 0 && (
        <View style={[styles.chip, styles.moreChip]}>
          <Text style={[styles.chipText, { color: '#E6EDEE' }]}>{`+${extra}`}</Text>
        </View>
      )}
    </View>
  );
}

function describe(station: Station): string {
  const names = orderedLines(station.lines).map((l) => l.short_name).join(', ');
  return names === '' ? station.name : `${station.name}, ${names}`;
}

export function StationPicker({
  label,
  stations,
  loadError,
  onRetry,
  selected,
  onSelect,
  starred,
  onToggleStar,
  fieldRef,
}: StationPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  // The full sorted list is computed when the picker first needs it, then kept for the
  // same station list and saved set: not while closed, and not again on every close.
  const sortAll = useMemo(() => {
    let sorted: Station[] | undefined;
    return () => (sorted ??= searchStations(stations ?? [], '', undefined, starred ?? undefined));
  }, [stations, starred]);
  const results = useMemo(() => {
    if (!open || stations === null) return [];
    return normalizeStationName(query) === ''
      ? sortAll()
      : searchStations(stations, query, undefined, starred ?? undefined);
  }, [open, stations, query, starred, sortAll]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const choose = useCallback(
    (station: Station) => {
      onSelect(station);
      close();
    },
    [onSelect, close],
  );

  const renderItem = useCallback(
    ({ item }: { item: Station }) => {
      const saved = starred?.has(item.station_id) ?? false;
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={saved ? `${describe(item)}, ${t('savedStation')}` : describe(item)}
          onPress={() => choose(item)}
          style={styles.row}
        >
          <Text style={styles.rowName}>{saved ? `★ ${item.name}` : item.name}</Text>
          <LineChips lines={item.lines} />
        </Pressable>
      );
    },
    [choose, starred, t],
  );

  let body: React.ReactNode;
  if (stations === null && loadError) {
    body = (
      <View style={styles.center}>
        <Text style={styles.message}>{t('stationsUnavailable')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('retry')} onPress={onRetry} style={styles.retry}>
          <Text style={styles.retryText}>{t('retry')}</Text>
        </Pressable>
      </View>
    );
  } else if (stations === null) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel={t('searching')} color="#E6EDEE" />
      </View>
    );
  } else {
    body = (
      <FlatList
        data={results}
        keyExtractor={(item) => item.station_id}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        ListEmptyComponent={<Text style={styles.message}>{t('noStationMatch')}</Text>}
      />
    );
  }

  const selectedSaved = selected !== undefined && (starred?.has(selected.station_id) ?? false);

  return (
    <>
      <View style={styles.fieldRow}>
        <Pressable
          ref={fieldRef}
          accessibilityRole="button"
          accessibilityLabel={selected ? `${label}: ${selected.name}` : label}
          accessibilityHint={selected ? describe(selected) : undefined}
          onPress={() => setOpen(true)}
          style={styles.field}
        >
          <Text style={styles.fieldLabel}>{label}</Text>
          {selected ? (
            <>
              <Text style={styles.fieldValue}>{selected.name}</Text>
              <LineChips lines={selected.lines} />
            </>
          ) : (
            <Text style={styles.placeholder}>{t('searchStation')}</Text>
          )}
        </Pressable>
        {selected ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('starStation', { station: selected.name })}
            accessibilityState={{ selected: selectedSaved, disabled: starred === null }}
            disabled={starred === null}
            onPress={() => onToggleStar(selected.station_id)}
            style={[styles.star, starred === null && styles.starDisabled]}
          >
            <Text style={styles.starText}>{selectedSaved ? '★' : '☆'}</Text>
          </Pressable>
        ) : null}
      </View>
      <Modal visible={open} animationType="slide" onRequestClose={close}>
        <View style={styles.screen}>
          <View style={styles.header}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={close} style={styles.back}>
              <Text style={styles.backText}>{'‹'}</Text>
            </Pressable>
            <TextInput
              accessibilityLabel={t('searchStation')}
              placeholder={t('searchStation')}
              placeholderTextColor="#8FA3A8"
              value={query}
              onChangeText={setQuery}
              autoFocus
              autoCorrect={false}
              autoCapitalize="none"
              style={styles.input}
            />
          </View>
          {body}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  star: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  starDisabled: { opacity: 0.45 },
  starText: { color: '#F2F7F8', fontSize: 22 },
  field: {
    flex: 1,
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#0F2327',
    gap: 4,
  },
  fieldLabel: { color: '#A9B7BA', fontSize: 12 },
  fieldValue: { color: '#F2F7F8', fontSize: 17, fontWeight: '600' },
  placeholder: { color: '#8FA3A8', fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  chip: { minWidth: 28, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, alignItems: 'center' },
  moreChip: { backgroundColor: '#24383D' },
  chipText: { fontSize: 12, fontWeight: '700' },
  screen: { flex: 1, backgroundColor: APP_BACKGROUND },
  header: { flexDirection: 'row', alignItems: 'center', padding: 8, gap: 8 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  backText: { color: '#F2F7F8', fontSize: 32 },
  input: {
    flex: 1,
    minHeight: 48,
    color: '#F2F7F8',
    fontSize: 17,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#0F2327',
  },
  row: { minHeight: 56, paddingHorizontal: 16, paddingVertical: 10, gap: 6, justifyContent: 'center' },
  rowName: { color: '#F2F7F8', fontSize: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  message: { color: '#C8D3D5', fontSize: 15, textAlign: 'center', padding: 24 },
  retry: {
    minHeight: 48,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#24383D',
  },
  retryText: { color: '#F2F7F8', fontSize: 16, fontWeight: '600' },
});
