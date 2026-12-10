import type { Station } from '../../types/planner';
import { normalizeStationName, searchStations } from '../searchStations';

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
