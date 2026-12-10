import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import type { SnapshotMetadata } from '../types/planner';

export function ScheduleNotice({ snapshot, compact }: { snapshot: SnapshotMetadata; compact: boolean }) {
  const { t } = useI18n();
  const hash = compact ? snapshot.schedule_hash.slice(0, 8) : snapshot.schedule_hash;
  const date = snapshot.downloaded_at.slice(0, 10);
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
