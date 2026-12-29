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

const NONE: ReadonlySet<string> = new Set();

/** Saved stations first, keeping the order inside each of the two groups. */
function starredFirst(stations: Station[], starred: ReadonlySet<string>): Station[] {
  if (starred.size === 0) return stations;
  const saved = (station: Station) => Number(starred.has(station.station_id));
  return stations.sort((a, b) => saved(b) - saved(a));
}

export function searchStations(
  stations: Station[],
  query: string,
  limit = 200,
  starred: ReadonlySet<string> = NONE,
): Station[] {
  const q = normalizeStationName(query);
  let ordered: Station[];
  if (q === '') {
    ordered = starredFirst([...stations].sort(compare), starred);
  } else {
    const prefix: Station[] = [];
    const substring: Station[] = [];
    for (const station of stations) {
      const name = normalizedOf(station);
      if (!name.includes(q)) continue;
      (isPrefixQuality(name, q) ? prefix : substring).push(station);
    }
    ordered = [...starredFirst(prefix.sort(compare), starred), ...starredFirst(substring.sort(compare), starred)];
  }
  if (ordered.length <= limit) return ordered;
  // The limit never cuts a saved station: the others share the room that is left.
  let room = limit - ordered.filter((station) => starred.has(station.station_id)).length;
  return ordered.filter((station) => starred.has(station.station_id) || room-- > 0);
}
