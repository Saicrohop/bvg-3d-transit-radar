import type { JourneyItem } from '../../components/JourneyList';
import { transferItem } from '../../screens/__tests__/fixtures/detailFixtures';
import { directJourneyFixture } from '../../screens/__tests__/fixtures/journeyFixtures';
import { twoLegSuggestionFixture } from '../../screens/__tests__/fixtures/transferJourneyFixture';
import type { Station } from '../../types/planner';
import {
  addJourney,
  draftOf,
  EMPTY_FAVORITES,
  FAVORITES_KEY,
  NAME_LIMIT,
  parseFavorites,
  removeJourney,
  replaceJourney,
  returnNameAfter,
  returnNameOf,
  returnTimeOf,
  toggleStation,
  type Favorites,
  type JourneyDraft,
} from '../favorites';

const station = (station_id: string, name: string): Station => ({ station_id, name, child_stop_ids: [], lines: [] });
const origin = station('de:11000:900056102', 'U Nollendorfplatz (Berlin)');
const destination = station('de:11000:900100003', 'S+U Alexanderplatz Bhf (Berlin)');

const directItem: JourneyItem = { kind: 'direct', journey: directJourneyFixture.direct_journeys[0] };

const directAt = (service_date: string, departure_time: string): JourneyItem => ({
  kind: 'direct',
  journey: { ...directJourneyFixture.direct_journeys[0], service_date, departure_time },
});

const draft: JourneyDraft = {
  name: 'Casa → Trabalho',
  origin: { stationId: 'a', name: 'A' },
  destination: { stationId: 'b', name: 'B' },
  lines: [{ agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 0, headsign: 'Pankow' }],
  time: '08:00',
  days: [1, 2, 3, 4, 5],
};

// The stored format, version 1. The app's tests must read this same text.
const STORED =
  '{"version":1,"nextId":3,"journeys":[{"id":2,"name":"Casa → Trabalho",' +
  '"origin":{"stationId":"a","name":"A"},"destination":{"stationId":"b","name":"B"},' +
  '"lines":[{"agencyId":"796","mode":"u_bahn","shortName":"U2","directionId":0,"headsign":"Pankow"}],' +
  '"time":"08:00","days":[1,2,3,4,5]}],"stations":["de:11000:900056102"]}';

const stored: Favorites = {
  version: 1,
  nextId: 3,
  journeys: [{ ...draft, id: 2 }],
  stations: ['de:11000:900056102'],
};

const parseJourneys = (...journeys: unknown[]) =>
  parseFavorites(JSON.stringify({ version: 1, nextId: 1, journeys, stations: [] })).journeys;

describe('draftOf', () => {
  it('names the journey without the city and keeps the stations as they are', () => {
    expect(draftOf(directItem, origin, destination)).toEqual({
      name: 'U Nollendorfplatz → S+U Alexanderplatz Bhf',
      origin: { stationId: origin.station_id, name: origin.name },
      destination: { stationId: destination.station_id, name: destination.name },
      lines: [
        {
          agencyId: null,
          mode: 'u_bahn',
          shortName: 'U2',
          directionId: 1,
          headsign: 'S+U Alexanderplatz Bhf (Berlin)',
        },
      ],
      time: '08:02',
      days: [1, 2, 3, 4, 5],
    });
  });

  it('keeps one line per leg, in order, with null for what the planner did not send', () => {
    const suggestion = {
      ...twoLegSuggestionFixture,
      legs: [
        { ...twoLegSuggestionFixture.legs[0], agency_id: '796', direction_id: 0 },
        twoLegSuggestionFixture.legs[1],
      ],
    };
    const result = draftOf({ kind: 'transfer', suggestion }, origin, destination);
    expect(result.lines).toEqual([
      { agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 0, headsign: 'Potsdamer Platz' },
      { agencyId: null, mode: 's_bahn', shortName: 'S1', directionId: null, headsign: 'Oranienburg' },
    ]);
    expect(result.time).toBe('08:02');
  });

  it('uses the departure of the suggestion for a transfer', () => {
    expect(draftOf(transferItem, origin, destination)).toMatchObject({ time: '23:52', days: [1, 2, 3, 4, 5] });
  });

  it('takes time and weekday from the real departure of a night trip', () => {
    // Service of Monday 2026-11-02: leaves on Tuesday.
    expect(draftOf(directAt('2026-11-02', '24:40:00'), origin, destination)).toMatchObject({
      time: '00:40',
      days: [1, 2, 3, 4, 5],
    });
    // Service of Friday 2026-11-06: leaves on Saturday.
    expect(draftOf(directAt('2026-11-06', '24:40:00'), origin, destination)).toMatchObject({
      time: '00:40',
      days: [6],
    });
  });

  it('suggests only the day itself for a weekend departure', () => {
    expect(draftOf(directAt('2026-11-08', '09:00:00'), origin, destination).days).toEqual([7]);
  });
});

describe('return journey', () => {
  it('swaps the two parts of the name', () => {
    expect(returnNameOf('Casa → Trabalho')).toBe('Trabalho → Casa');
  });

  it('has no suggestion unless there are exactly two parts', () => {
    expect(returnNameOf('Trabalho')).toBeNull();
    expect(returnNameOf('A → B → C')).toBeNull();
    expect(returnNameOf('A → ')).toBeNull();
  });

  it('takes the name the person typed, but not a suggestion cut by the limit', () => {
    expect(NAME_LIMIT).toBe(60);
    expect(returnNameAfter('Casa → Trabalho', 'A → B')).toBe('Trabalho → Casa');
    const long = `${'A'.repeat(40)} → ${'B'.repeat(40)}`;
    expect(returnNameAfter(long.slice(0, NAME_LIMIT), long)).toBeNull();
    expect(returnNameAfter('Casa → Trabalho', long)).toBe('Trabalho → Casa');
  });

  it('suggests the evening after a morning trip and the morning otherwise', () => {
    expect(returnTimeOf('11:59')).toBe('17:00');
    expect(returnTimeOf('00:40')).toBe('17:00');
    expect(returnTimeOf('12:00')).toBe('08:00');
    expect(returnTimeOf('18:30')).toBe('08:00');
  });
});

describe('changes', () => {
  it('starts empty under its own key', () => {
    expect(FAVORITES_KEY).toBe('berlin-pulse-favorites');
    expect(EMPTY_FAVORITES).toEqual({ version: 1, nextId: 1, journeys: [], stations: [] });
  });

  it('numbers journeys and never reuses a number', () => {
    const two = addJourney(addJourney(EMPTY_FAVORITES, draft), draft);
    expect(two.journeys.map((j) => j.id)).toEqual([1, 2]);
    expect(two.nextId).toBe(3);
    const after = addJourney(removeJourney(two, 2), draft);
    expect(after.journeys.map((j) => j.id)).toEqual([1, 3]);
    expect(EMPTY_FAVORITES.journeys).toEqual([]);
  });

  it('replaces the journey with the same id and ignores an unknown one', () => {
    const one = addJourney(EMPTY_FAVORITES, draft);
    const changed = { ...one.journeys[0], time: '09:15' };
    expect(replaceJourney(one, changed).journeys).toEqual([changed]);
    expect(replaceJourney(one, { ...changed, id: 9 })).toEqual(one);
  });

  it('adds and removes a saved station', () => {
    const on = toggleStation(toggleStation(EMPTY_FAVORITES, 'a'), 'b');
    expect(on.stations).toEqual(['a', 'b']);
    expect(toggleStation(on, 'a').stations).toEqual(['b']);
  });
});

describe('parseFavorites', () => {
  it('reads the stored format and writes it back unchanged', () => {
    expect(parseFavorites(STORED)).toEqual(stored);
    expect(JSON.stringify(parseFavorites(STORED))).toBe(STORED);
    const made = toggleStation(addJourney(EMPTY_FAVORITES, draftOf(directItem, origin, destination)), 'a');
    expect(parseFavorites(JSON.stringify(made))).toEqual(made);
  });

  it.each([
    null,
    '',
    'not json',
    'null',
    '7',
    '[]',
    '{"journeys":[],"stations":["a"]}',
    '{"version":2,"nextId":1,"journeys":[],"stations":["a"]}',
  ])('is empty for %j', (text) => {
    expect(parseFavorites(text)).toEqual(EMPTY_FAVORITES);
  });

  it('accepts lists that are not there', () => {
    expect(parseFavorites('{"version":1,"journeys":{},"stations":"a"}')).toEqual(EMPTY_FAVORITES);
  });

  const good = { ...draft, id: 1 };
  const line = draft.lines[0];
  it.each<[string, unknown]>([
    ['not an object', 'x'],
    ['null', null],
    ['no id', { ...good, id: undefined }],
    ['a text id', { ...good, id: '2' }],
    ['a fractional id', { ...good, id: 1.5 }],
    ['an empty name', { ...good, name: '' }],
    ['a number as name', { ...good, name: 3 }],
    ['no origin', { ...good, origin: undefined }],
    ['a station without name', { ...good, destination: { stationId: 'b' } }],
    ['an empty station id', { ...good, origin: { stationId: '', name: 'A' } }],
    ['no lines', { ...good, lines: [] }],
    ['lines that are not a list', { ...good, lines: {} }],
    ['an unknown mode', { ...good, lines: [{ ...line, mode: 'plane' }] }],
    ['a missing line field', { ...good, lines: [{ ...line, headsign: undefined }] }],
    ['a number as agency', { ...good, lines: [{ ...line, agencyId: 796 }] }],
    ['a number as line name', { ...good, lines: [{ ...line, shortName: 2 }] }],
    ['a text direction', { ...good, lines: [{ ...line, directionId: '0' }] }],
    ['no days', { ...good, days: [] }],
    ['day 8', { ...good, days: [8] }],
    ['day 0', { ...good, days: [0] }],
    ['a text day', { ...good, days: ['1'] }],
    ['hour 25', { ...good, time: '25:00' }],
    ['a short time', { ...good, time: '8:00' }],
    ['minute 60', { ...good, time: '08:60' }],
  ])('drops a journey with %s and keeps the others', (_, bad) => {
    expect(parseJourneys(bad, { ...draft, id: 5 })).toEqual([{ ...draft, id: 5 }]);
  });

  it('drops unknown fields, repeated ids and repeated days', () => {
    const extra = {
      ...draft,
      id: 1,
      note: 'x',
      origin: { ...draft.origin, lat: 1 },
      lines: [{ ...draft.lines[0], color: 'red' }],
      days: [5, 1, 5],
    };
    expect(parseJourneys(extra, { ...draft, id: 1, name: 'Second' })).toEqual([
      { ...draft, id: 1, days: [1, 5] },
    ]);
  });

  it('drops repeated and non-text station ids', () => {
    expect(parseFavorites('{"version":1,"stations":["a",1,null,"a","b"]}').stations).toEqual(['a', 'b']);
  });

  it('never lets the next id fall on a stored one', () => {
    const next = (nextId: unknown) =>
      parseFavorites(JSON.stringify({ version: 1, nextId, journeys: [{ ...draft, id: 4 }] })).nextId;
    expect(next(2)).toBe(5);
    expect(next('9')).toBe(5);
    expect(next(undefined)).toBe(5);
    expect(next(9)).toBe(9);
  });
});
