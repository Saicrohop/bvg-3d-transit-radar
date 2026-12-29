import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { lineColor, readableTextColor } from '../theme/modes';
import type { TransitMode } from '../types/planner';

export function LineChip({ name, mode, color }: { name: string; mode: TransitMode; color: string | null }) {
  const fill = lineColor(mode, color);
  return (
    <View style={[styles.chip, { backgroundColor: fill }]}>
      <Text style={[styles.text, { color: readableTextColor(fill) }]}>{name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { minWidth: 28, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, alignItems: 'center' },
  text: { fontSize: 12, fontWeight: '700' },
});
