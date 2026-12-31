import type { Station } from '../../types/planner';
import { currentStationIds, findStation, normalizeStationName, otherStopName, searchStations } from '../searchStations';

const st = (station_id: string, name: string): Station => ({
  station_id,
  name,
  child_stop_ids: [],
  lines: [],
});

describe('normalizeStationName', () => {
  it.each([
    ['S+U Alexanderplatz Bhf (Berlin)', 'alexanderplatz bhf'],
    ['U Nollendorfplatz (Berlin)', 'nollendorfplatz'],
    ['S Südkreuz Bhf (Berlin)', 'sudkreuz bhf'],
    ['Alexanderstr. (Berlin)', 'alexanderstr.'],
    ['Potsdam, Hauptbahnhof', 'potsdam, hauptbahnhof'],
    ['Große  Straße', 'grosse strasse'],
    ['  Café   Été ', 'cafe ete'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeStationName(input)).toBe(expected);
  });
});

describe('searchStations', () => {
  const alex = st('1', 'S+U Alexanderplatz Bhf (Berlin)');
  const alexStr = st('2', 'Alexanderstr. (Berlin)');
  const hbf = st('3', 'Potsdam, Hauptbahnhof');
  const strasse = st('4', 'Hauptstraße (Berlin)');
  const nolle = st('5', 'U Nollendorfplatz (Berlin)');
  const all = [alexStr, nolle, hbf, strasse, alex];

  it('ranks alexanderplatz before alexanderstr for the query "alexanderplatz"', () => {
    expect(searchStations(all, 'alexanderplatz')).toEqual([alex]);
    expect(searchStations(all, 'alexander').map((s) => s.station_id)).toEqual(['1', '2']);
  });

  it('matches ß with ss', () => {
    expect(searchStations(all, 'strasse')).toEqual([strasse]);
    expect(searchStations(all, 'hauptstrasse')).toEqual([strasse]);
  });

  it('treats accented and plain letters as equivalent', () => {
    const cafe = st('9', 'Café Platz');
    expect(searchStations([cafe], 'cafe')).toEqual([cafe]);
    expect(searchStations([cafe], 'café')).toEqual([cafe]);
    expect(searchStations([st('8', 'Élysée')], 'e').length).toBe(1);
    expect(searchStations([st('8', 'Élysée')], 'é').length).toBe(1);
  });

  it('ranks prefix and word-start matches before plain substrings', () => {
    const sub = st('10', 'Am Hauptbahnhofplatz');
    const sub2 = st('11', 'Neuhauptbahnhof');
    const result = searchStations([sub2, sub, hbf], 'hauptbahnhof');
    expect(result.map((s) => s.station_id)).toEqual(['10', '3', '11']);
  });

  it('breaks ties by normalized name and then station_id', () => {
    const a2 = st('b', 'Dorf');
    const a1 = st('a', 'Dorf');
    expect(searchStations([a2, a1], 'dorf').map((s) => s.station_id)).toEqual(['a', 'b']);
  });

  it('returns all stations sorted by normalized name for an empty or blank query', () => {
    const expected = all.length;
    const r = searchStations(all, '');
    expect(r.length).toBe(expected);
    expect(r.map((s) => s.station_id)).toEqual(['1', '2', '4', '5', '3']);
    expect(searchStations(all, '   ')).toEqual(r);
  });

  it('respects the limit', () => {
    expect(searchStations(all, '', 2)).toHaveLength(2);
    expect(searchStations(all, 'a', 1)).toHaveLength(1);
  });

  it('does not mutate the input array', () => {
    const copy = [...all];
    searchStations(all, '');
    expect(all).toEqual(copy);
  });
});

describe('searchStations with saved stations', () => {
  const at = (station_id: string, name: string) => ({ station_id, name, child_stop_ids: [], lines: [] });
  const alex = at('1', 'S+U Alexanderplatz Bhf (Berlin)');
  const alexStr = at('2', 'Alexanderstr. (Berlin)');
  const hbf = at('3', 'Potsdam, Hauptbahnhof');
  const strasse = at('4', 'Hauptstraße (Berlin)');
  const nolle = at('5', 'U Nollendorfplatz (Berlin)');
  const inside = at('6', 'Neualexweg');
  const all = [alexStr, nolle, hbf, strasse, alex];
  const ids = (result: { station_id: string }[]) => result.map((s) => s.station_id);

  it('puts saved stations first, each group by name, without text', () => {
    expect(ids(searchStations(all, '', 200, new Set(['3', '5'])))).toEqual(['5', '3', '1', '2', '4']);
  });

  it('puts a saved station first only among matches of the same quality', () => {
    const list = [inside, alexStr, alex];
    expect(ids(searchStations(list, 'alex', 200, new Set(['6'])))).toEqual(['1', '2', '6']);
    expect(ids(searchStations(list, 'alex', 200, new Set(['2'])))).toEqual(['2', '1', '6']);
  });

  it('never lets the limit cut a saved station that matches', () => {
    const list = [alex, alexStr, inside];
    expect(ids(searchStations(list, 'alex', 2, new Set(['6'])))).toEqual(['1', '6']);
    expect(ids(searchStations(list, 'alex', 1, new Set(['2', '6'])))).toEqual(['2', '6']);
    expect(ids(searchStations(all, '', 1, new Set(['3'])))).toEqual(['3']);
  });
});

describe('joined stations', () => {
  const alex: Station = {
    ...st('de:1:3', 'S+U Alexanderplatz Bhf (Berlin)'),
    other_station_ids: ['de:1:5', 'de:1:6'],
    other_names: ['S+U Alexanderplatz Bhf/Grunerstr. (Berlin)', 'U Alexanderplatz (Berlin) [Tram]'],
  };
  const gruner = st('de:1:9', 'Grunerstr. (Berlin)');

  it('is also found by the names of its other stops, after the stations named so', () => {
    expect(searchStations([alex, gruner], 'grunerstr')).toEqual([gruner, alex]);
  });

  it('is found by its own id and by the ids saved before it was joined', () => {
    expect(findStation([gruner, alex], 'de:1:3')).toBe(alex);
    expect(findStation([gruner, alex], 'de:1:5')).toBe(alex);
    expect(findStation([gruner, alex], 'de:1:7')).toBeUndefined();
    expect(findStation(null, 'de:1:3')).toBeUndefined();
  });

  it('counts once among the saved stations, while unknown ids stay', () => {
    expect(currentStationIds(['de:1:5', 'de:1:7', 'de:1:3'], [alex])).toEqual(['de:1:3', 'de:1:7']);
    expect(currentStationIds(['de:1:5'], null)).toEqual(['de:1:5']);
  });

  it('names the stop only when it is another one than the main stop', () => {
    expect(otherStopName(alex, 'de:1:5::2', 'U Alexanderplatz (Berlin) [Tram]')).toBe('U Alexanderplatz [Tram]');
    expect(otherStopName(alex, 'de:1:3::2', 'S+U Alexanderplatz (Berlin)')).toBeNull();
    // Another area whose id only starts alike, and a joined stop of the same name.
    expect(otherStopName(alex, 'de:1:55::2', 'Elsewhere')).toBeNull();
    expect(otherStopName(alex, 'de:1:6::1', alex.name)).toBeNull();
  });
});
