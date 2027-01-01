import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import type { SnapshotMetadata } from '../types/planner';

/** The download day in Berlin, in the reader's language; the raw text if it is not a timestamp. */
function formatSnapshotDate(downloadedAt: string, locale: string): string {
  const instant = new Date(downloadedAt);
  if (Number.isNaN(instant.getTime())) return downloadedAt.slice(0, 10);
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Europe/Berlin',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(instant);
}

export function ScheduleNotice({ snapshot, compact }: { snapshot: SnapshotMetadata; compact: boolean }) {
  const { t, locale } = useI18n();
  const hash = compact ? snapshot.schedule_hash.slice(0, 8) : snapshot.schedule_hash;
  const date = formatSnapshotDate(snapshot.downloaded_at, locale);
  return (
    <View style={styles.box} accessibilityRole="summary">
      <Text style={styles.notice}>{t('scheduleNotice')}</Text>
      <Text style={styles.snapshot}>{t('snapshotLine', { hash, date })}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 12, borderRadius: 12, backgroundColor: '#0F2327', gap: 4 },
  notice: { color: '#F2F7F8', fontSize: 14 },
  snapshot: { color: '#A9B7BA', fontSize: 12 },
});
