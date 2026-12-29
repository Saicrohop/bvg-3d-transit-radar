import React, { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { useI18n } from '../i18n';

/** Says, and announces, that a change could not be saved. */
export function NotSaved({ attempt }: {
  /** Counts the failed attempts; 0 says nothing. */
  attempt: number;
}) {
  const { t } = useI18n();
  useEffect(() => {
    // Announced by hand: the text stays the same from one failure to the next.
    if (attempt > 0) AccessibilityInfo.announceForAccessibility(t('notSaved'));
  }, [attempt, t]);
  if (attempt === 0) return null;
  return (
    <Text accessibilityRole="alert" style={styles.alert}>
      {t('notSaved')}
    </Text>
  );
}

const styles = StyleSheet.create({
  alert: { color: '#ffb4ab', fontSize: 14, lineHeight: 20 },
});
