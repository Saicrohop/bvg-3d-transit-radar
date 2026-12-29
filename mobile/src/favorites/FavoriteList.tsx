import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { lineLabel } from '../components/JourneyList';
import { LineChip } from '../components/LineChip';
import { useI18n } from '../i18n';
import type { Station } from '../types/planner';
import type { FavoriteJourney } from './favorites';
import { JourneyForm } from './JourneyForm';
import { NotSaved } from './NotSaved';
import { weekdayName } from './weekdays';

export type FavoriteListProps = {
  journeys: FavoriteJourney[];
  /** Null until the first station list arrives. */
  stations: Station[] | null;
  onOpen(origin: Station, destination: Station): void;
  /** False when it could not be saved. */
  onReplace(journey: FavoriteJourney): Promise<boolean>;
  /** False when it could not be saved. */
  onRemove(id: number): Promise<boolean>;
  /** The last journey was deleted, and the list with its title is gone. */
  onEmptied(): void;
};

type Mode = 'view' | 'edit' | 'confirm';

function Action({ text, onPress, disabled = false }: { text: string; onPress(): void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, disabled && styles.disabled]}
    >
      <Text style={styles.actionText}>{text}</Text>
    </Pressable>
  );
}

function FavoriteCard({ journey, stations, mode, failures, busy, onOpen, onMode, onReplace, onRemove }: {
  journey: FavoriteJourney;
  stations: Station[] | null;
  mode: Mode;
  failures: number;
  /** True while a deletion is being saved. */
  busy: boolean;
  onOpen(origin: Station, destination: Station): void;
  onMode(mode: Mode): void;
  onReplace(journey: FavoriteJourney): Promise<boolean>;
  onRemove(): void;
}) {
  const { t, locale } = useI18n();
  const name = { name: journey.name };
  // By id only: another station with the same name is not the saved one.
  const find = (stationId: string) => stations?.find((station) => station.station_id === stationId);
  const origin = find(journey.origin.stationId);
  const destination = find(journey.destination.stationId);
  const gone = stations !== null && (!origin || !destination);
  const days = (width: 'short' | 'long') => journey.days.map((day) => weekdayName(day, width, locale)).join(', ');

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.name}>{journey.name}</Text>
      <Text style={styles.text}>{`${journey.origin.name} → ${journey.destination.name}`}</Text>
      <View style={styles.chips}>
        {journey.lines.map((line, index) => (
          <LineChip key={index} name={lineLabel(line.shortName, line.mode, t)} mode={line.mode} color={null} />
        ))}
      </View>
      <Text style={styles.text}>{`${t('leaveAt')} ${journey.time}`}</Text>
      <Text accessibilityLabel={`${t('travelDays')}: ${days('long')}`} style={styles.text}>{days('short')}</Text>
      {gone ? <Text style={styles.gone}>{t('stationGone')}</Text> : null}

      {mode === 'confirm' ? (
        <View style={styles.actions}>
          <Text accessibilityLiveRegion="polite" style={styles.question}>{t('confirmDelete', name)}</Text>
          <Action text={t('delete')} onPress={onRemove} disabled={busy} />
          <Action text={t('cancel')} onPress={() => onMode('view')} disabled={busy} />
        </View>
      ) : (
        <View style={styles.actions}>
          {gone ? null : (
            <Action
              text={t('openFavorite', name)}
              disabled={stations === null}
              onPress={() => {
                if (origin && destination) onOpen(origin, destination);
              }}
            />
          )}
          <Action text={t('editFavorite', name)} onPress={() => onMode('edit')} disabled={busy} />
          <Action text={t('deleteFavorite', name)} onPress={() => onMode('confirm')} disabled={busy} />
        </View>
      )}
      <NotSaved attempt={failures} />

      {mode === 'edit' ? (
        <JourneyForm
          label={t('editFavorite', name)}
          draft={journey}
          allowReturn={false}
          onSave={(draft) => onReplace({ ...draft, id: journey.id })}
          onCancel={() => onMode('view')}
        />
      ) : null}
    </View>
  );
}

/** The saved journeys, in the order they were saved; storing changes is up to the caller. */
export function FavoriteList({ journeys, stations, onOpen, onReplace, onRemove, onEmptied }: FavoriteListProps) {
  const { t } = useI18n();
  const titleRef = useRef<React.ComponentRef<typeof Text>>(null);
  /** The one card that is being edited or asks to be deleted. */
  const [active, setActive] = useState<{ id: number; mode: Mode; failures: number } | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** The journey being deleted, until the list shows that it is gone. */
  const removed = useRef<number | null>(null);
  /** Set at once, so that a second tap before the next render does not delete again. */
  const busy = useRef(false);

  // The saved list can arrive before or after `onRemove` resolves; either way it is seen here.
  useEffect(() => {
    if (removed.current === null || journeys.some((journey) => journey.id === removed.current)) return;
    removed.current = null;
    if (journeys.length === 0) onEmptied();
    else if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, [journeys, onEmptied]);

  if (journeys.length === 0) return null;

  const close = (id: number) => setActive((current) => (current?.id === id ? null : current));

  const remove = async (id: number) => {
    if (busy.current) return;
    busy.current = true;
    removed.current = id;
    setDeleting(true);
    try {
      if (await onRemove(id)) {
        close(id);
      } else {
        removed.current = null;
        setActive((current) => current && { ...current, failures: current.failures + 1 });
      }
    } finally {
      busy.current = false;
      setDeleting(false);
    }
  };

  return (
    <View style={styles.list}>
      <Text ref={titleRef} accessibilityRole="header" style={styles.title}>{t('favorites')}</Text>
      {journeys.map((journey) => (
        <FavoriteCard
          key={journey.id}
          journey={journey}
          stations={stations}
          mode={active?.id === journey.id ? active.mode : 'view'}
          failures={active?.id === journey.id ? active.failures : 0}
          busy={deleting}
          onOpen={onOpen}
          onMode={(mode) => setActive(mode === 'view' ? null : { id: journey.id, mode, failures: 0 })}
          onReplace={async (changed) => {
            const saved = await onReplace(changed);
            if (saved) close(journey.id);
            return saved;
          }}
          onRemove={() => void remove(journey.id)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  title: { color: '#F2F7F8', fontSize: 18, fontWeight: '700' },
  card: { gap: 8, padding: 14, borderRadius: 14, backgroundColor: '#0F2327' },
  name: { color: '#F2F7F8', fontSize: 16, fontWeight: '700' },
  text: { color: '#C8D3D5', fontSize: 14, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  gone: { color: '#ffb4ab', fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  question: { width: '100%', color: '#F2F7F8', fontSize: 15 },
  action: {
    minHeight: 48,
    minWidth: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#24383D',
  },
  actionText: { color: '#F2F7F8', fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.45 },
});
