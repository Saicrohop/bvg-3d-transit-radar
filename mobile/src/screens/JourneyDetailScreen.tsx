import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { JourneyItem } from '../components/JourneyList';
import { RouteMap } from '../components/RouteMap';
import { ScheduleNotice } from '../components/ScheduleNotice';
import { StopTimeline } from '../components/StopTimeline';
import { useI18n } from '../i18n';
import { journeyItemToMapLegs } from '../map/routeGeoJson';
import { APP_BACKGROUND } from '../theme/modes';
import type { JourneySearchResponse } from '../types/planner';

export type JourneyDetailScreenProps = {
  item: JourneyItem;
  snapshot: JourneySearchResponse['snapshot'];
  onBack(): void;
};

/**
 * Route map on the upper half, a fixed schedule notice, then the scrollable
 * stop timeline. No location features.
 */
export function JourneyDetailScreen({ item, snapshot, onBack }: JourneyDetailScreenProps) {
  const { t } = useI18n();
  const legs = useMemo(() => journeyItemToMapLegs(item), [item]);

  return (
    <View style={styles.screen}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>{`← ${t('back')}`}</Text>
      </Pressable>
      <View style={styles.mapHalf}>
        <RouteMap legs={legs} />
      </View>
      {/* Outside the ScrollView so the uncertainty notice never scrolls away. */}
      <View style={styles.notice}>
        <ScheduleNotice snapshot={snapshot} compact={false} />
      </View>
      <ScrollView style={styles.details} contentContainerStyle={styles.detailsContent}>
        <StopTimeline item={item} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: APP_BACKGROUND },
  back: { minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: 16, alignSelf: 'flex-start' },
  backText: { color: '#F2F7F8', fontSize: 16, fontWeight: '600' },
  mapHalf: { flex: 1 },
  notice: { paddingHorizontal: 16, paddingTop: 12 },
  details: { flex: 1 },
  detailsContent: { padding: 16, gap: 16 },
});
