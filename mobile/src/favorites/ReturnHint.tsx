import React, { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { useI18n } from '../i18n';

/** Says, and announces, that the search is now for the way back. */
export function ReturnHint({ returning }: {
  /** A new object each time a return begins; null otherwise. */
  returning: object | null;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (returning) AccessibilityInfo.announceForAccessibility(t('chooseReturn'));
  }, [returning, t]);
  if (!returning) return null;
  return <Text style={styles.hint}>{t('chooseReturn')}</Text>;
}

const styles = StyleSheet.create({
  hint: { color: '#F2F7F8', fontSize: 15, lineHeight: 22 },
});
