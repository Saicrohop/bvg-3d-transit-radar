// Saved journeys and stations: the format, a safe reader and the changes.
// No React, DOM or storage here: the site keeps a copy of this module.
import { berlinNow, gtfsTimeToEpochMs } from '../time/berlinTime';
import type { JourneyItem } from '../components/JourneyList';
import type { ScheduledJourney, ScheduledLeg, Station, TransitMode } from '../types/planner';

export const FAVORITES_KEY = 'berlin-pulse-favorites';

export type FavoriteLine = {
  agencyId: string | null;
  mode: TransitMode;
  shortName: string | null;
  directionId: number | null;
  headsign: string | null;
};
export type SavedStation = { stationId: string; name: string; };
/** `time` is HH:MM in Berlin; `days` runs from 1 (Monday) to 7 (Sunday). */
export type JourneyDraft = {
  name: string;
  origin: SavedStation;
  destination: SavedStation;
  lines: FavoriteLine[];
  time: string;
  days: number[];
};
export type FavoriteJourney = JourneyDraft & { id: number; };
export type Favorites = { version: 1; nextId: number; journeys: FavoriteJourney[]; stations: string[]; };

export const EMPTY_FAVORITES: Favorites = { version: 1, nextId: 1, journeys: [], stations: [] };

/** Longest name of a saved journey. */
export const NAME_LIMIT = 60;
const SEPARATOR = ' → ';
const WORKDAYS = [1, 2, 3, 4, 5];
// A record, so that a new mode cannot be forgotten here.
const MODES: Record<TransitMode, true> = {
  u_bahn: true,
  s_bahn: true,
  tram: true,
  bus: true,
  regional: true,
  ferry: true,
  other: true,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isDay = (value: unknown): value is number => isId(value) && value <= 7;
const isMode = (value: unknown): value is TransitMode => typeof value === 'string' && Object.hasOwn(MODES, value);

function parseStation(value: unknown): SavedStation | null {
  if (!isRecord(value)) return null;
  const { stationId, name } = value;
  return isText(stationId) && isText(name) ? { stationId, name } : null;
}

function parseLine(value: unknown): FavoriteLine | null {
  if (!isRecord(value)) return null;
  const { agencyId, mode, shortName, directionId, headsign } = value;
  if (!isTextOrNull(agencyId) || !isMode(mode) || !isTextOrNull(shortName) || !isTextOrNull(headsign)) return null;
  if (directionId !== null && !Number.isSafeInteger(directionId)) return null;
  return { agencyId, mode, shortName, directionId: directionId as number | null, headsign };
}

function parseJourney(value: unknown): FavoriteJourney | null {
  if (!isRecord(value)) return null;
  const { id, name, time, days } = value;
  const origin = parseStation(value.origin);
  const destination = parseStation(value.destination);
  if (!isId(id) || !isText(name) || !origin || !destination) return null;
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  if (!Array.isArray(days) || days.length === 0 || !days.every(isDay)) return null;
  if (!Array.isArray(value.lines) || value.lines.length === 0) return null;
  const lines = value.lines.map(parseLine);
  if (!lines.every((line) => line !== null)) return null;
  return { id, name, origin, destination, lines, time, days: [...new Set(days)].sort((a, b) => a - b) };
}

/** Reads stored text, which may be anything: bad items are dropped, the good ones stay. */
export function parseFavorites(text: string | null): Favorites {
  let data: unknown;
  try {
    data = JSON.parse(text ?? 'null');
  } catch {
    return EMPTY_FAVORITES;
  }
  if (!isRecord(data) || data.version !== 1) return EMPTY_FAVORITES;

  const journeys: FavoriteJourney[] = [];
  for (const item of Array.isArray(data.journeys) ? data.journeys : []) {
    const journey = parseJourney(item);
    if (journey && !journeys.some((other) => other.id === journey.id)) journeys.push(journey);
  }
  const stations = Array.isArray(data.stations) ? [...new Set(data.stations.filter(isText))] : [];
  const nextId = Math.max(isId(data.nextId) ? data.nextId : 1, ...journeys.map((journey) => journey.id + 1));
  return { version: 1, nextId, journeys, stations };
}

function lineOf(leg: ScheduledJourney | ScheduledLeg): FavoriteLine {
  return {
    agencyId: leg.agency_id ?? null,
    mode: leg.route_mode,
    shortName: leg.route_short_name,
    directionId: leg.direction_id ?? null,
    headsign: leg.trip_headsign,
  };
}

/** What the save form starts with for a chosen journey. */
export function draftOf(item: JourneyItem, origin: Station, destination: Station): JourneyDraft {
  const source = item.kind === 'direct' ? item.journey : item.suggestion;
  // Time and weekday of the real departure: 24:40 of Monday's service is Tuesday 00:40.
  const departure = berlinNow(new Date(gtfsTimeToEpochMs(source.service_date, source.departure_time)));
  const [y, m, d] = departure.serviceDate.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
  const short = (name: string) => name.replace(/ \(Berlin\)$/, '');
  return {
    name: `${short(origin.name)}${SEPARATOR}${short(destination.name)}`,
    origin: { stationId: origin.station_id, name: origin.name },
    destination: { stationId: destination.station_id, name: destination.name },
    lines: item.kind === 'direct' ? [lineOf(item.journey)] : item.suggestion.legs.map(lineOf),
    time: departure.time,
    days: weekday <= 5 ? [...WORKDAYS] : [weekday],
  };
}

/** The name of the way back, when the name has the form "A → B". */
export function returnNameOf(name: string): string | null {
  const parts = name.split(SEPARATOR);
  return parts.length === 2 && parts[0] && parts[1] ? `${parts[1]}${SEPARATOR}${parts[0]}` : null;
}

/**
 * The way back's name after `name` was saved where `suggested` was offered. A suggestion cut
 * by the limit would be inverted as a fragment, so then the way back takes its own.
 */
export function returnNameAfter(name: string, suggested: string): string | null {
  const cut = suggested.length > NAME_LIMIT && name === suggested.slice(0, NAME_LIMIT).trim();
  return cut ? null : returnNameOf(name);
}

export function returnTimeOf(time: string): string {
  return time < '12:00' ? '17:00' : '08:00';
}

export function addJourney(f: Favorites, draft: JourneyDraft): Favorites {
  return { ...f, nextId: f.nextId + 1, journeys: [...f.journeys, { ...draft, id: f.nextId }] };
}

export function replaceJourney(f: Favorites, journey: FavoriteJourney): Favorites {
  return { ...f, journeys: f.journeys.map((other) => (other.id === journey.id ? journey : other)) };
}

export function removeJourney(f: Favorites, id: number): Favorites {
  return { ...f, journeys: f.journeys.filter((journey) => journey.id !== id) };
}

export function toggleStation(f: Favorites, stationId: string): Favorites {
  const stations = f.stations.includes(stationId)
    ? f.stations.filter((other) => other !== stationId)
    : [...f.stations, stationId];
  return { ...f, stations };
}
