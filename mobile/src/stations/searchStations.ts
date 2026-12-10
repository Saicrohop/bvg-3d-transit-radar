import type { Station } from '../types/planner';

/**
 * Casefold, strip diacritics, ß -> ss, drop the "S+U " / "S " / "U " prefix
 * and the " (Berlin)" suffix, and collapse whitespace.
 */
export function normalizeStationName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(s\+u|s|u) /, '')
    .replace(/ \(berlin\)$/, '')
    .trim();
}

// Station objects are immutable once downloaded, so each name is normalized
// once and reused on every keystroke.
const normalizedNames = new WeakMap<Station, string>();

function normalizedOf(station: Station): string {
  let value = normalizedNames.get(station);
  if (value === undefined) {
    value = normalizeStationName(station.name);
    normalizedNames.set(station, value);
  }
  return value;
}

function compare(a: Station, b: Station): number {
  const na = normalizedOf(a);
  const nb = normalizedOf(b);
  if (na !== nb) return na < nb ? -1 : 1;
  if (a.station_id === b.station_id) return 0;
  return a.station_id < b.station_id ? -1 : 1;
}

/** True when `query` matches at the start of the name or of any word in it. */
function isPrefixQuality(name: string, query: string): boolean {
  if (name.startsWith(query)) return true;
  for (let i = name.indexOf(query); i !== -1; i = name.indexOf(query, i + 1)) {
    const before = name[i - 1];
    if (before === ' ' || before === '-' || before === ',') return true;
  }
  return false;
}

export function searchStations(stations: Station[], query: string, limit = 200): Station[] {
  const q = normalizeStationName(query);
  if (q === '') {
    return [...stations].sort(compare).slice(0, limit);
  }
  const prefix: Station[] = [];
  const substring: Station[] = [];
  for (const station of stations) {
    const name = normalizedOf(station);
    if (!name.includes(q)) continue;
    (isPrefixQuality(name, q) ? prefix : substring).push(station);
  }
  return [...prefix.sort(compare), ...substring.sort(compare)].slice(0, limit);
}
