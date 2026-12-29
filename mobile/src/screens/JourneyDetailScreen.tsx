import React, { useMemo, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { JourneyItem } from '../components/JourneyList';
import { missedText, nextJourney, withMissedConnections } from '../components/nextJourney';
import { RouteMap } from '../components/RouteMap';
import { ScheduleNotice } from '../components/ScheduleNotice';
import { StopTimeline } from '../components/StopTimeline';
import type { JourneyDraft } from '../favorites/favorites';
import { JourneyForm } from '../favorites/JourneyForm';
import { useI18n } from '../i18n';
import { journeyItemToMapLegs } from '../map/routeGeoJson';
import { APP_BACKGROUND } from '../theme/modes';
import { useNow } from '../time/useNow';
import type { JourneySearchResponse } from '../types/planner';

export type JourneyDetailScreenProps = {
  item: JourneyItem;
  /** The search that found the journey. */
  response: JourneySearchResponse;
  /** The same search with its alternatives, which may arrive while this screen is open. */
  alternatives?: JourneySearchResponse | null;
  onBack(): void;
  /** What the save form starts with. */
  draft: JourneyDraft;
  /** False while the saved list is not loaded. */
  canSave: boolean;
  /** False while a return is being chosen. */
  allowReturn: boolean;
  /** False when the journey could not be saved. */
  onSave(draft: JourneyDraft, withReturn: boolean): Promise<boolean>;
};

/**
 * Route map on the upper half, a fixed schedule notice, then the scrollable
 * stop timeline. No location features.
 */
export function JourneyDetailScreen({ item, response, alternatives = null, onBack, draft, canSave, allowReturn, onSave }: JourneyDetailScreenProps) {
  const { t } = useI18n();
  const now = useNow();
  const next = nextJourney(alternatives ?? response, item, now);
  const legs = useMemo(() => journeyItemToMapLegs(item), [item]);
  const [saveState, setSaveState] = useState<'closed' | 'open' | 'saved'>('closed');

  const save = async (journey: JourneyDraft, withReturn: boolean) => {
    const saved = await onSave(journey, withReturn);
    // With the return, the planner takes over and its hint says what happened.
    if (saved && !withReturn) {
      setSaveState('saved');
      AccessibilityInfo.announceForAccessibility(t('journeySaved'));
    }
    return saved;
  };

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
        <ScheduleNotice snapshot={response.snapshot} compact={false} />
      </View>
      <ScrollView style={styles.details} contentContainerStyle={styles.detailsContent}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('saveJourney')}
          accessibilityState={{ disabled: !canSave }}
          disabled={!canSave}
          onPress={() => setSaveState('open')}
          style={[styles.save, !canSave && styles.saveDisabled]}
        >
          <Text style={styles.backText}>{t('saveJourney')}</Text>
        </Pressable>
        {saveState === 'saved' ? <Text style={styles.saved}>{t('journeySaved')}</Text> : null}
        {next ? <Text style={styles.missed}>{missedText(item, next, t)}</Text> : null}
        {/* Only the stops: the map stays as it is when the alternatives arrive. */}
        <StopTimeline item={withMissedConnections(item, alternatives)} />
      </ScrollView>
      {saveState === 'open' ? (
        <JourneyForm
          label={t('saveJourney')}
          draft={draft}
          allowReturn={allowReturn}
          onSave={save}
          onCancel={() => setSaveState('closed')}
        />
      ) : null}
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
  save: {
    minHeight: 48,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: '#24383D',
  },
  saveDisabled: { opacity: 0.45 },
  missed: { color: '#F2F7F8', fontSize: 14, fontWeight: '600', lineHeight: 20 },
  saved: { color: '#C8D3D5', fontSize: 14, lineHeight: 20 },
});
