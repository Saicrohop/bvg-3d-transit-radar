import React, { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { PlannerClient } from './src/api/plannerClient';
import type { JourneyItem } from './src/components/JourneyList';
import { I18nProvider } from './src/i18n';
import { JourneyDetailScreen } from './src/screens/JourneyDetailScreen';
import { PlanJourneyScreen } from './src/screens/PlanJourneyScreen';
import { APP_BACKGROUND } from './src/theme/modes';
import type { JourneySearchResponse } from './src/types/planner';

const plannerClient = new PlannerClient();

type AppScreen =
  | { screen: 'plan' }
  | { screen: 'detail'; item: JourneyItem; snapshot: JourneySearchResponse['snapshot'] };

export default function App() {
  const [current, setCurrent] = useState<AppScreen>({ screen: 'plan' });
  const onDetail = current.screen === 'detail';

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!onDetail) return false;
      setCurrent({ screen: 'plan' });
      return true;
    });
    return () => subscription.remove();
  }, [onDetail]);

  return (
    <I18nProvider>
      <View style={styles.root}>
        {/* The planning screen stays mounted so its form and results survive the detail view. */}
        <View
          style={onDetail ? styles.hidden : styles.fill}
          accessibilityElementsHidden={onDetail}
          importantForAccessibility={onDetail ? 'no-hide-descendants' : 'auto'}
        >
          <PlanJourneyScreen
            client={plannerClient}
            onOpenJourney={(item, snapshot) => setCurrent({ screen: 'detail', item, snapshot })}
          />
        </View>
        {current.screen === 'detail' ? (
          <JourneyDetailScreen
            item={current.item}
            snapshot={current.snapshot}
            onBack={() => setCurrent({ screen: 'plan' })}
          />
        ) : null}
      </View>
    </I18nProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: APP_BACKGROUND },
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
