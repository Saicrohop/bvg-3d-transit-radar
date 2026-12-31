import { twoLegSuggestionFixture } from '../../screens/__tests__/fixtures/transferJourneyFixture';
import { directJourneyFixture } from '../../screens/__tests__/fixtures/journeyFixtures';
import type { JourneySearchResponse, ScheduledJourney, TransferSuggestion } from '../../types/planner';
import type { JourneyItem } from '../JourneyList';
import { nextJourney } from '../nextJourney';

describe('nextJourney', () => {
  const DAY = '2026-11-03';
  // 08:00 in Berlin on that day.
  const EIGHT = new Date('2026-11-03T07:00:00Z');
  const direct = (departure_time: string, arrival_time: string, service_date = DAY): ScheduledJourney => ({
    ...directJourneyFixture.direct_journeys[0], trip_id: departure_time, service_date, departure_time, arrival_time,
  });
  const change = (departure_time: string, arrival_time: string): TransferSuggestion => ({
    ...twoLegSuggestionFixture, service_date: DAY, departure_time, arrival_time,
  });
  const answer = (direct_journeys: ScheduledJourney[], ...changes: TransferSuggestion[]): JourneySearchResponse => ({
    ...directJourneyFixture,
    direct_journeys,
    transfer_suggestion: changes[0] ?? null,
    later_transfer_suggestions: changes.slice(1),
  });
  const directOf = (journey: ScheduledJourney): JourneyItem => ({ kind: 'direct', journey, searchedServiceDate: DAY });
  const changeOf = (suggestion: TransferSuggestion): JourneyItem =>
    ({ kind: 'transfer', suggestion, searchedServiceDate: DAY });

  it('gives the journey with a transfer that leaves after the chosen one', () => {
    const [a, b, c] = [change('08:02:00', '08:15:00'), change('08:07:00', '08:20:00'), change('08:12:00', '08:25:00')];
    const response = answer([], a, b, c);

    expect(nextJourney(response, changeOf(a), EIGHT)).toEqual(changeOf(b));
    expect(nextJourney(response, changeOf(b), EIGHT)).toEqual(changeOf(c));
    expect(nextJourney(response, changeOf(c), EIGHT)).toBeNull();
  });

  it('gives the one that arrives first, not a slower one that leaves before it', () => {
    const [chosen, slow, fast] = [direct('08:02:00', '08:18:00'), direct('08:05:00', '08:40:00'), direct('08:10:00', '08:26:00')];

    expect(nextJourney(answer([chosen, slow, fast]), directOf(chosen), EIGHT)).toEqual(directOf(fast));
  });

  it('compares direct journeys with the one with a transfer', () => {
    const [chosen, later] = [direct('08:02:00', '08:18:00'), direct('08:22:00', '08:38:00')];
    const viaChange = change('08:05:00', '08:25:00');
    const response = answer([chosen, later], viaChange);

    expect(nextJourney(response, directOf(chosen), EIGHT)).toEqual(changeOf(viaChange));
    expect(nextJourney(response, changeOf(viaChange), EIGHT)).toEqual(directOf(later));
  });

  it('leaves out journeys that have departed by now', () => {
    const [a, b, c] = [change('08:02:00', '08:15:00'), change('08:07:00', '08:20:00'), change('08:12:00', '08:25:00')];
    const eightTen = new Date('2026-11-03T07:10:00Z');

    expect(nextJourney(answer([], a, b, c), changeOf(a), eightTen)).toEqual(changeOf(c));
  });

  it('orders a night journey of the previous service date by its real time', () => {
    const night = direct('24:40:00', '25:00:00', '2026-11-02');
    const morning = direct('01:10:00', '01:30:00');

    expect(nextJourney(answer([morning, night]), directOf(night), new Date('2026-11-02T23:30:00Z')))
      .toEqual(directOf(morning));
  });
});
