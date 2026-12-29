import React, { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { PlannerClient } from './src/api/plannerClient';
import type { JourneyItem } from './src/components/JourneyList';
import {
  addJourney,
  draftOf,
  returnDateOf,
  returnDaysOf,
  returnNameAfter,
  returnTimeOf,
  type JourneyDraft,
} from './src/favorites/favorites';
import { useFavorites } from './src/favorites/useFavorites';
import { I18nProvider } from './src/i18n';
import { JourneyDetailScreen } from './src/screens/JourneyDetailScreen';
import { PlanJourneyScreen, type ReturnPlan } from './src/screens/PlanJourneyScreen';
import { APP_BACKGROUND } from './src/theme/modes';
import type { JourneySearchResponse, Station } from './src/types/planner';

const plannerClient = new PlannerClient();

type AppScreen =
  | { screen: 'plan' }
  | {
      screen: 'detail';
      item: JourneyItem;
      response: JourneySearchResponse;
      /** The stations and the date of the search that found the journey. */
      route: { origin: Station; destination: Station; serviceDate: string };
    };

export default function App() {
  const [current, setCurrent] = useState<AppScreen>({ screen: 'plan' });
  const onDetail = current.screen === 'detail';
  // The one copy of the saved list: both screens read and change it.
  const { favorites, failed, update } = useFavorites();
  // Kept here because they may arrive after a journey was opened.
  const [alternatives, setAlternatives] = useState<JourneySearchResponse | null>(null);
  const [returnPlan, setReturnPlan] = useState<ReturnPlan | null>(null);

  let draft: JourneyDraft | null = null;
  if (current.screen === 'detail') {
    draft = draftOf(current.item, current.route.origin, current.route.destination);
    if (returnPlan) {
      const days = returnDaysOf(returnPlan.days, current.item, current.route.serviceDate);
      draft = { ...draft, name: returnPlan.name ?? draft.name, days };
    }
  }

  /** False when it could not be saved. */
  const saveJourney = async (journey: JourneyDraft, withReturn: boolean) => {
    if (current.screen !== 'detail') return false;
    const { origin, destination, serviceDate } = current.route;
    // Before storing: the draft still holds the suggestion that the form started with.
    const name = returnNameAfter(journey.name, draft?.name ?? '');
    if (!(await update((saved) => addJourney(saved, journey)))) return false;
    if (!withReturn) {
      setReturnPlan(null);
      return true;
    }
    const time = returnTimeOf(journey.time);
    const lastDate = current.response.snapshot.calendar_max_date;
    // From the day that was searched: a night journey may belong to the previous service date.
    const date = returnDateOf(serviceDate, time, journey.days, lastDate, new Date());
    setReturnPlan({ origin: destination, destination: origin, serviceDate: date, time, name, days: journey.days });
    setCurrent({ screen: 'plan' });
    return true;
  };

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
            alternatives={alternatives}
            onAlternatives={setAlternatives}
            onOpenJourney={(item, response, route) => setCurrent({ screen: 'detail', item, response, route })}
            favorites={favorites}
            favoritesFailed={failed}
            updateFavorites={update}
            returnPlan={returnPlan}
            onReturnEnd={() => setReturnPlan(null)}
          />
        </View>
        {current.screen === 'detail' && draft ? (
          <JourneyDetailScreen
            item={current.item}
            response={current.response}
            alternatives={alternatives}
            onBack={() => setCurrent({ screen: 'plan' })}
            draft={draft}
            canSave={favorites !== null}
            allowReturn={returnPlan === null}
            onSave={saveJourney}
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
