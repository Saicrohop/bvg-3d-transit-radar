import React, { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { useI18n } from '../i18n';

/** Says, and announces, that the saved list could not be read. */
export function NotRead() {
  const { t } = useI18n();
  useEffect(() => {
    // Announced by hand: an alert that appears is not read out on its own.
    AccessibilityInfo.announceForAccessibility(t('notRead'));
  }, [t]);
  return (
    <Text accessibilityRole="alert" style={styles.alert}>
      {t('notRead')}
    </Text>
  );
}

const styles = StyleSheet.create({
  alert: { color: '#ffb4ab', fontSize: 14, lineHeight: 20 },
});
