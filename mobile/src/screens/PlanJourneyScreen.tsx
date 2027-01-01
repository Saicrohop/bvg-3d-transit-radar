import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { PlannerApiError } from '../api/plannerClient';
import type { PlannerClient } from '../api/plannerClient';
import { DepartureChooser, type DepartureChoice } from '../components/DepartureChooser';
import { JourneyList, transferSuggestions, type JourneyItem } from '../components/JourneyList';
import { ScheduleNotice } from '../components/ScheduleNotice';
import { StationPicker } from '../components/StationPicker';
import { removeJourney, replaceJourney, toggleStation, type Favorites } from '../favorites/favorites';
import { FavoriteList } from '../favorites/FavoriteList';
import { NotRead } from '../favorites/NotRead';
import { NotSaved } from '../favorites/NotSaved';
import { ReturnHint } from '../favorites/ReturnHint';
import { useI18n, type MessageKey } from '../i18n';
import { currentStationIds } from '../stations/searchStations';
import { APP_BACKGROUND } from '../theme/modes';
import { berlinNow } from '../time/berlinTime';
import { useNow } from '../time/useNow';
import type {
  JourneySearchResponse,
  Station,
  StationJourneySearchRequest,
  StationListResponse,
} from '../types/planner';

/** The way back of a journey just saved: what to search for, and what its form starts with. */
export type ReturnPlan = {
  origin: Station;
  destination: Station;
  serviceDate: string;
  time: string;
  name: string | null;
  days: number[];
};

export type PlanJourneyScreenProps = {
  client: Pick<PlannerClient, 'getStations' | 'planStationJourneys' | 'planAlternatives'>;
  /** The result again with its alternatives; the detail screen shows them too, so the app keeps them. */
  alternatives: JourneySearchResponse | null;
  onAlternatives(alternatives: JourneySearchResponse | null): void;
  /** `route` holds the stations and the date of the search that found the journey. */
  onOpenJourney(
    item: JourneyItem,
    response: JourneySearchResponse,
    route: { origin: Station; destination: Station; serviceDate: string },
  ): void;
  /** Null while they are not loaded. */
  favorites: Favorites | null;
  /** True when they could not be read. */
  favoritesFailed: boolean;
  /** False when the change could not be saved. */
  updateFavorites(change: (current: Favorites) => Favorites): Promise<boolean>;
  /** Set while the way back of a saved journey is chosen; each new object is searched once. */
  returnPlan: ReturnPlan | null;
  onReturnEnd(): void;
};

type SearchError = { key: MessageKey; withCoverageDate: boolean; retryable: boolean };
type SearchResult = {
  response: JourneySearchResponse;
  serviceDate: string;
  departureAfter: string;
  origin: Station;
  destination: Station;
};

type SearchQuery = { origin: Station | undefined; destination: Station | undefined; departure: DepartureChoice };

const DIRECT_LIMIT = 5;
const NO_JOURNEYS: Favorites['journeys'] = [];
/** Automatic station-list retries after a failure: about 90 s, the planner's warm-up time. */
const STATION_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
/** Returning to the app reloads the station list at most this often. */
const STATION_REFRESH_INTERVAL_MS = 10 * 60_000;

function errorCode(error: unknown): string | null {
  return error instanceof PlannerApiError ? error.code : null;
}

function stationsErrorKey(error: unknown): MessageKey {
  switch (errorCode(error)) {
    case 'network_unavailable':
      return 'plannerUnavailable';
    case 'snapshot_unavailable':
      return 'scheduleUnavailable';
    default:
      return 'stationsUnavailable';
  }
}

function searchError(error: unknown): SearchError {
  switch (errorCode(error)) {
    case 'service_date_out_of_coverage':
      return { key: 'outOfCoverage', withCoverageDate: true, retryable: false };
    case 'network_unavailable':
      return { key: 'plannerUnavailable', withCoverageDate: false, retryable: true };
    case 'unsupported_frequency_service':
      return { key: 'unsupportedService', withCoverageDate: false, retryable: false };
    case 'snapshot_unavailable':
      return { key: 'scheduleUnavailable', withCoverageDate: false, retryable: false };
    default:
      // internal_error, invalid_response, request_failed, invalid_request, stop_not_found, unknown codes.
      return { key: 'searchFailed', withCoverageDate: false, retryable: true };
  }
}

/** "Now" is resolved in Europe/Berlin at the moment of searching. */
function resolveDeparture(choice: DepartureChoice): { serviceDate: string; departureAfter: string } {
  const { serviceDate, time } = choice.kind === 'now' ? berlinNow(new Date()) : choice;
  return { serviceDate, departureAfter: `${time}:00` };
}

export function PlanJourneyScreen({
  client,
  alternatives,
  onAlternatives,
  onOpenJourney,
  favorites,
  favoritesFailed,
  updateFavorites,
  returnPlan,
  onReturnEnd,
}: PlanJourneyScreenProps) {
  const { t, locale } = useI18n();
  const now = useNow();

  const [stationList, setStationList] = useState<StationListResponse | null>(null);
  const [stationsError, setStationsError] = useState<MessageKey | null>(null);
  const [origin, setOrigin] = useState<Station | undefined>();
  const [destination, setDestination] = useState<Station | undefined>();
  const [departure, setDeparture] = useState<DepartureChoice>({ kind: 'now' });
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<SearchError | null>(null);
  const [starFailures, setStarFailures] = useState(0);
  const savedIds = favorites?.stations;
  const listed = stationList?.stations ?? null;
  const starred = useMemo(
    () => (savedIds ? new Set(currentStationIds(savedIds, listed)) : null),
    [savedIds, listed],
  );
  const requestSeq = useRef(0);
  const stationsSeq = useRef(0);
  const stationsRetryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastStationsLoad = useRef(0);
  const originField = useRef<React.ComponentRef<typeof View>>(null);
  const appliedPlan = useRef<ReturnPlan | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  /**
   * Bringing the area under the form into view, once per return plan or opened journey:
   * first its search has to settle, so that there is enough below to scroll to.
   */
  const resultsScroll = useRef<'searching' | 'due' | null>(null);

  // Any later save, wherever it was made, takes the star's failure message away.
  useEffect(() => setStarFailures(0), [favorites]);

  /** Loads the station list; after a failure, retries on its own with a growing delay. */
  const loadStations = useCallback(
    (attempt = 0) => {
      const seq = ++stationsSeq.current;
      clearTimeout(stationsRetryTimer.current);
      lastStationsLoad.current = Date.now();
      setStationsError(null);
      client.getStations().then(
        (response) => {
          if (stationsSeq.current === seq) setStationList(response);
        },
        (caught: unknown) => {
          if (stationsSeq.current !== seq) return;
          setStationsError(stationsErrorKey(caught));
          const delay = STATION_RETRY_DELAYS_MS[attempt];
          if (delay !== undefined) {
            stationsRetryTimer.current = setTimeout(() => loadStations(attempt + 1), delay);
          }
        },
      );
    },
    [client],
  );
  /** A manual retry always starts a fresh automatic-retry window. */
  const retryStations = useCallback(() => loadStations(0), [loadStations]);

  useEffect(() => {
    loadStations();
    return () => {
      // Ignore a station response that arrives after unmount, and stop retrying.
      stationsSeq.current += 1;
      clearTimeout(stationsRetryTimer.current);
    };
  }, [loadStations]);

  useEffect(() => {
    // The server may have switched snapshots while the app was in the background.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - lastStationsLoad.current >= STATION_REFRESH_INTERVAL_MS) {
        loadStations();
      }
    });
    return () => subscription.remove();
  }, [loadStations]);

  useEffect(
    () => () => {
      // Ignore a journey response that arrives after unmount.
      requestSeq.current += 1;
    },
    [],
  );

  /** Any change to the form supersedes the in-flight search and clears what is shown. */
  const invalidate = () => {
    requestSeq.current += 1;
    resultsScroll.current = null;
    setSearching(false);
    setResult(null);
    onAlternatives(null);
    setError(null);
  };

  const coverage = useMemo(
    () =>
      stationList
        ? { min: stationList.snapshot.calendar_min_date, max: stationList.snapshot.calendar_max_date }
        : null,
    [stationList],
  );

  const formatDate = (serviceDate: string): string => {
    const [y, m, d] = serviceDate.split('-').map(Number);
    return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(
      new Date(Date.UTC(y, m - 1, d, 12)),
    );
  };

  const today = berlinNow(now).serviceDate;
  const todayOutOfCoverage = coverage !== null && (today < coverage.min || today > coverage.max);
  const nowOutOfCoverage = departure.kind === 'now' && todayOutOfCoverage;

  const searchable = (query: SearchQuery): query is SearchQuery & { origin: Station; destination: Station } =>
    coverage !== null &&
    query.origin !== undefined &&
    query.destination !== undefined &&
    query.origin.station_id !== query.destination.station_id &&
    !(query.departure.kind === 'now' && todayOutOfCoverage);
  const canSearch = !searching && searchable({ origin, destination, departure });

  /** Without them the journeys found are still good, so a failure is not shown. */
  const loadAlternatives = async (request: StationJourneySearchRequest, seq: number) => {
    try {
      const response = await client.planAlternatives(request);
      if (requestSeq.current === seq) onAlternatives(response);
    } catch {
      // The list and the detail just stay without them.
    }
  };

  /** Takes what to search for, so that it does not depend on state that has not changed yet. */
  const search = async (query: SearchQuery) => {
    if (!searchable(query)) return;
    const { serviceDate, departureAfter } = resolveDeparture(query.departure);
    const request: StationJourneySearchRequest = {
      origin_station_id: query.origin.station_id,
      destination_station_id: query.destination.station_id,
      service_date: serviceDate,
      departure_after: departureAfter,
      direct_limit: DIRECT_LIMIT,
    };
    invalidate();
    const seq = requestSeq.current;
    setSearching(true);
    try {
      const response = await client.planStationJourneys(request);
      if (requestSeq.current === seq) {
        if (resultsScroll.current) resultsScroll.current = 'due';
        setResult({ response, serviceDate, departureAfter, origin: query.origin, destination: query.destination });
        if (response.direct_journeys.length > 0 || transferSuggestions(response).length > 0) {
          void loadAlternatives(request, seq);
        }
        // The journey came from another snapshot than the station list: refresh the list.
        if (response.snapshot.schedule_hash !== stationList?.snapshot.schedule_hash) loadStations();
      }
    } catch (caught) {
      if (requestSeq.current === seq) {
        if (resultsScroll.current) resultsScroll.current = 'due';
        setError(searchError(caught));
        // A station the server no longer knows means the station list is stale.
        if (errorCode(caught) === 'stop_not_found') loadStations();
      }
    } finally {
      if (requestSeq.current === seq) setSearching(false);
    }
  };
  const searchForm = () => search({ origin, destination, departure });

  /** Fills the form, searches at once and then brings what it found into view. */
  const searchFor = (query: SearchQuery) => {
    // Also when no search can start, the old one and its results no longer match the form.
    invalidate();
    setOrigin(query.origin);
    setDestination(query.destination);
    setDeparture(query.departure);
    void search(query);
    // After `search`, which drops any earlier wish to scroll.
    if (searchable(query)) resultsScroll.current = 'searching';
  };

  const showResults = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    // No width: the planner is still hidden under the detail screen.
    if (resultsScroll.current !== 'due' || layout.width === 0) return;
    resultsScroll.current = null;
    scroll.current?.scrollTo({ y: layout.y, animated: true });
  };

  useEffect(() => {
    // Remembered by identity, so that a re-render or strict mode does not search again.
    if (!returnPlan || appliedPlan.current === returnPlan) return;
    appliedPlan.current = returnPlan;
    const { origin, destination, serviceDate, time } = returnPlan;
    searchFor({ origin, destination, departure: { kind: 'at', serviceDate, time } });
  }, [returnPlan]);

  /** Searches a saved journey again, leaving now. */
  const openFavorite = (from: Station, to: Station) => {
    onReturnEnd();
    searchFor({ origin: from, destination: to, departure: { kind: 'now' } });
  };

  const focusOrigin = useCallback(() => {
    if (originField.current) AccessibilityInfo.sendAccessibilityEvent(originField.current, 'focus');
  }, []);

  const swap = () => {
    invalidate();
    onReturnEnd();
    setOrigin(destination);
    setDestination(origin);
  };

  /** The star changes only the saved list: what is shown and a running search stay. */
  const toggleStar = async (stationId: string) => {
    const saved = await updateFavorites((current) =>
      toggleStation({ ...current, stations: currentStationIds(current.stations, listed) }, stationId),
    );
    if (!saved) setStarFailures((failures) => failures + 1);
  };

  const snapshot = result?.response.snapshot ?? stationList?.snapshot;
  const buttonLabel = searching ? t('searching') : t('findJourneys');

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        // A person who is scrolling is not pulled away.
        onScrollBeginDrag={() => {
          resultsScroll.current = null;
        }}
      >
        <View style={styles.brandRow}>
          <View style={styles.brandMark} />
          <Text accessibilityRole="header" style={styles.brand}>BERLIN PULSE</Text>
        </View>
        <Text style={styles.subtitle}>{t('scheduledTimes')}</Text>

        {stationList === null && stationsError ? (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.alert}>
              {t(stationsError)}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('retry')} onPress={retryStations} style={styles.retry}>
              <Text style={styles.retryText}>{t('retry')}</Text>
            </Pressable>
          </View>
        ) : null}

        {favoritesFailed ? <NotRead /> : null}
        <FavoriteList
          journeys={favorites?.journeys ?? NO_JOURNEYS}
          stations={listed}
          onOpen={openFavorite}
          onReplace={(journey) => updateFavorites((current) => replaceJourney(current, journey))}
          onRemove={(id) => updateFavorites((current) => removeJourney(current, id))}
          onEmptied={focusOrigin}
        />

        <View style={styles.formCard}>
          <View style={styles.stationRow}>
            <View style={styles.stationFields}>
              <StationPicker
                fieldRef={originField}
                label={t('from')}
                stations={listed}
                loadError={stationsError !== null}
                onRetry={retryStations}
                selected={origin}
                onSelect={(station) => {
                  invalidate();
                  onReturnEnd();
                  setOrigin(station);
                }}
                starred={starred}
                onToggleStar={toggleStar}
              />
              <StationPicker
                label={t('to')}
                stations={listed}
                loadError={stationsError !== null}
                onRetry={retryStations}
                selected={destination}
                onSelect={(station) => {
                  invalidate();
                  onReturnEnd();
                  setDestination(station);
                }}
                starred={starred}
                onToggleStar={toggleStar}
              />
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t('swap')} onPress={swap} style={styles.swap}>
              <Text style={styles.swapText}>⇅</Text>
            </Pressable>
          </View>

          <NotSaved attempt={starFailures} />

          {coverage ? (
            <DepartureChooser
              coverage={coverage}
              value={departure}
              onChange={(choice) => {
                invalidate();
                setDeparture(choice);
              }}
              now={now}
            />
          ) : null}

          {nowOutOfCoverage && coverage ? (
            <View style={styles.errorBox}>
              <Text accessibilityRole="alert" style={styles.alert}>
                {t('nowOutOfCoverage', { date: formatDate(coverage.max) })}
              </Text>
              {/* The planner may have a newer snapshot by now. */}
              <Pressable accessibilityRole="button" accessibilityLabel={t('retry')} onPress={retryStations} style={styles.retry}>
                <Text style={styles.retryText}>{t('retry')}</Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={buttonLabel}
            accessibilityState={{ disabled: !canSearch }}
            disabled={!canSearch}
            onPress={searchForm}
            style={({ pressed }) => [styles.submit, !canSearch && styles.submitDisabled, pressed && styles.pressed]}
          >
            <Text style={styles.submitText}>{buttonLabel}</Text>
          </Pressable>
        </View>

        {/* Always there, so that its position is known: the hint comes first in it. */}
        <View testID="results-area" onLayout={showResults} style={styles.results}>
          <ReturnHint returning={returnPlan} />

          {error ? (
            <View style={styles.errorBox}>
              <Text accessibilityRole="alert" style={styles.alert}>
                {error.withCoverageDate && coverage ? t(error.key, { date: formatDate(coverage.max) }) : t(error.key)}
              </Text>
              {error.retryable ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('retry')} onPress={searchForm} style={styles.retry}>
                  <Text style={styles.retryText}>{t('retry')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {result ? (
            <JourneyList
              response={result.response}
              alternatives={alternatives}
              origin={result.origin}
              now={now}
              searchedServiceDate={result.serviceDate}
              searchedDepartureAfter={result.departureAfter}
              onOpen={(item) =>
                onOpenJourney(item, result.response, {
                  origin: result.origin,
                  destination: result.destination,
                  serviceDate: result.serviceDate,
                })
              }
            />
          ) : null}
        </View>
      </ScrollView>
      {/* Fixed footer: the uncertainty notice stays visible however long the results are. */}
      {snapshot ? (
        <View style={styles.footer}>
          <ScheduleNotice snapshot={snapshot} compact />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: APP_BACKGROUND, flex: 1 },
  content: { gap: 14, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 16 },
  footer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 },
  brandRow: { alignItems: 'center', flexDirection: 'row', gap: 9 },
  brandMark: { backgroundColor: '#b8ff52', borderRadius: 3, height: 12, width: 12 },
  brand: { color: '#f3fff7', fontSize: 13, fontWeight: '900', letterSpacing: 1.6 },
  subtitle: { color: '#C8D3D5', fontSize: 13, marginTop: -8 },
  formCard: { gap: 14 },
  results: { gap: 14 },
  stationRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stationFields: { flex: 1, gap: 8 },
  swap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  swapText: { color: '#F2F7F8', fontSize: 22 },
  alert: { color: '#ffb4ab', fontSize: 14, lineHeight: 20 },
  submit: {
    alignItems: 'center',
    backgroundColor: '#b8ff52',
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 54,
    paddingHorizontal: 16,
  },
  submitDisabled: { opacity: 0.45 },
  submitText: { color: '#102018', fontSize: 16, fontWeight: '900' },
  pressed: { opacity: 0.78 },
  errorBox: { gap: 10 },
  retry: {
    minHeight: 48,
    alignSelf: 'flex-start',
    paddingHorizontal: 20,
    borderRadius: 12,
    justifyContent: 'center',
    backgroundColor: '#24383D',
  },
  retryText: { color: '#F2F7F8', fontSize: 16, fontWeight: '600' },
});
