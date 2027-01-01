# Planner stage 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add "arrive by", "fewer changes", "without buses", the departures of a stop and the real track of the lines to the planner site.

**Architecture:** The Python planner gets three focused modules next to the search core: `shapes.py` (track of a ride), `journey_search.py` (the rules that combine service days, options and arrive-by, taken out of `api.py`) and `departure_board.py`. The core search in `local_gtfs.py` keeps its algorithm and only gains parameters. The site extends its search query and adds one screen, the board; the map only gets better lines.

**Tech Stack:** Python 3.11+, FastAPI, pytest; React 19, TypeScript 6, Vite 8, MapLibre GL 5, Vitest 4 with jsdom, oxlint. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-31-planner-stage-2-design.md` (called "design" below). It builds on `2026-12-29-site-redesign-design.md`.

## Global Constraints

- **No browser, preview, screenshot, WebGL or GPU** in Tasks 1 to 10. Only the coordinator takes the screenshots of Task 11. Nobody opens the 3D radar. Never claim that the look was verified in Tasks 1 to 10.
- Work only in `src/bvg_radar/planning/`, `tests/`, `frontend/` and the docs named in Task 11, on branch `feat/planner-stage-2`. Do not touch `mobile/`, `AGENTS.md`, `mission-control-dashboard.html`, the realtime code, or the 3D orientation, scales and lighting.
- Never `git add .`: stage explicit paths. Do not push. Other uncommitted files in the tree belong to other work.
- Do not stop, restart or send load to the processes on ports 8012 and 5173: they are the user's. Never run `supabase db reset`. No request to BVG or VBB.
- No location, tracking, accounts, analytics or history. The search options are not stored. No station or time in the address, storage, console or application logs.
- Everything added to the API is optional: a request without the new fields gets the same journeys as before (except design §4.4), and `mobile/` keeps working. `_JourneyRequest` keeps `extra="forbid"`.
- The site sends a new field only when its option is in use, and works with an answer that lacks `shape`.
- Limits from the design: 30 minutes for fewer changes; 4 hours before the wanted arrival; from 20:00 on, the next service day up to 8 hours after the wanted time; 150 m and 5 m for the track; one hour, then 12 hours, 3 departures per row and 12 rows on the board.
- Every new text exists in `en`, `de` ("du") and `pt`, with the wording of design §8 and of this plan. Never say that a service runs or is on time.
- At least 44 px for controls, 4.5:1 for text, visible focus, no new entrance animation.
- An existing test changes only when the design changes what it checks; the task report lists each one with its reason.
- Python tests run from the repository root with `.venv/Scripts/python.exe -m pytest <file>`; site commands run in `frontend/`: `npx vitest run <file>`, `npm test`, `npm run lint`, `npm run build`. Run independent suites at the same time.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. The planner that is running is older than the site: an ordinary search, the map and the home page work as before; only the new options and the board show the usual error with "Try again" (Tasks 2, 6 and 9).
2. The wanted arrival is already past, or every journey that arrives in time has left: the list and the notice say so, nothing counts down below zero (Tasks 6 and 7).
3. "Earlier" crosses midnight into the service day before: right day markers, no journey twice, and it ends (Tasks 4 and 6).
4. An option, the time or a station changes while "Earlier" or the alternatives are loading: no late result appears in the new list (Task 6).
5. The board is open while the computer sleeps or midnight passes: on return, what has left is gone and the board asks again once (Task 9).

---

### Task 1: The track of a ride in the planner

**Files:**
- Create: `src/bvg_radar/planning/shapes.py`, `tests/test_planning_shapes.py`
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `src/bvg_radar/planning/api.py`
- Test: `tests/test_local_gtfs_planner.py`, `tests/test_planning_api.py`

**Interfaces:**
- Produces in `shapes.py`:
```python
Point = tuple[float, float]  # (lat, lon)

class ShapeStore:
    """Tracks of shapes.txt, read one at a time; memory holds only where each one starts."""
    def __init__(self, path: Path) -> None: ...
    def warm_up(self) -> None: ...            # builds the index of byte offsets
    def points(self, shape_id: str) -> tuple[Point, ...] | None: ...

def ride_track(
    shape: Sequence[Point], stops: Sequence[Point | None], board: int, alight: int
) -> tuple[Point, ...] | None: ...
```
- `stops` are all stops of the trip in order; `board` and `alight` index it. None when no stretch of the ride follows the shape.
- Produces in `LocalGtfsSchedulePlanner`: `ride_shape(*, trip_id, from_stop_id, to_stop_id, departure_time) -> tuple[Point, ...] | None`, for the same ride as `scheduled_path`. Both find their events with one shared private method. `_Trip` gains `shape_id: str | None`. `warm_up()` also warms the store.
- Produces in the API: `"shape"` beside `"path_stops"` in every direct journey and leg: a list of `[lon, lat]` rounded to 5 decimals, or null.

**How a stop is placed on the track** (the tests do not determine it): work in metres on a local plane around the first point. Going through the trip's stops in order, look only at the part of the track after the last placed stop. Take the smallest distance there, and then the *first* place that is at most 15 m farther than it, so that a loop is not cut short. A stop more than 150 m from the track is not placed and does not move the start of the next search.

A stretch between two neighbouring stops follows the track when both are placed. Otherwise it is the straight line between the stops. A stop without coordinates is skipped, and its two neighbours are joined straight. Each stretch of the track is simplified with a tolerance of 5 m (Douglas-Peucker), keeping its ends.

- [ ] **Step 1: Write the failing tests**
  - Store: returns the points of a shape in order; None for an unknown id, a missing `shapes.txt`, a shape with unreadable numbers, and a shape whose rows are out of order or appear in two places; other shapes of the same file stay readable; columns in another order work.
  - `ride_track`: an L-shaped track gives its corner between two stops; points within 5 m of a line are dropped; boarding in the middle gives only that part; a loop that passes the first stop twice boards at the first pass; a stop visited twice uses its second pass for the second visit; a stop 200 m away gives straight stretches on both sides while the rest follows the track; no placed stretch gives None; a stop with `None` coordinates is skipped.
  - Planner: a trip without `shape_id` gives None.
  - API: `shape` of a direct journey and of each leg starts and ends within 150 m of its first and last stop, as `[lon, lat]`; without `shapes.txt` it is null and the answer is otherwise equal.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Keep the last 512 results of a (shape, stops of the trip) placement, since many journeys share a line. The index of offsets is read in binary and may add at most 5 s to the start with the real file.
- [ ] **Step 4: Run** `tests/test_planning_shapes.py tests/test_local_gtfs_planner.py tests/test_planning_api.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): give the track of each ride`

### Task 2: The track on the site's map

**Files:**
- Modify: `frontend/src/planner/types.ts`, `plannerClient.ts`, `routeGeoJson.ts`
- Test: `plannerClient.test.ts`, `routeGeoJson.test.ts`

**Interfaces:**
- Consumes: `shape` of Task 1.
- Produces: `shape?: [number, number][] | null` on `ScheduledJourney` and `ScheduledLeg`; `MapLeg` gains `shape: [number, number][] | null`.

- [ ] **Step 1: Write the failing tests**
  - `buildRouteGeoJson`: a leg with a shape draws exactly that line, with today's colour and outline; the points stay at the stops; a leg with null, without the field, or with fewer than 2 points draws straight lines as today; the walk of a change stays straight between the two stops.
  - `routeBounds` includes a shape that reaches beyond the stops; without any located stop but with a shape it is not null.
  - Client: accepts an answer without `shape` and with null; rejects as `invalid_response` a shape that is not a list of pairs of finite numbers.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `npx vitest run src/planner src/map` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): draw the real track of the lines`

### Task 3: Take the search rules out of the API; search past midnight

**Files:**
- Create: `src/bvg_radar/planning/journey_search.py`, `tests/test_planning_journey_search.py`
- Modify: `src/bvg_radar/planning/api.py`, `src/bvg_radar/planning/local_gtfs.py`
- Test: `tests/test_planning_api.py`

**Interfaces:**
- Produces in `journey_search.py` (moved from `api.py`: `_service_day_queries`, `_search_service_days`, `_search_other_ways`, `_line_names`, `_search_after_missed_connection`, `_gtfs_time`, `_absolute_time` and their constants):
```python
@dataclass(frozen=True, slots=True)
class FoundJourneys:
    direct: list[DirectScheduledJourney]
    changes: list[ScheduledJourney]     # the first may have a single ride, which the API does not show

class JourneySearch:
    """Searches across service days for one pair of stations."""
    def __init__(self, planner: LocalGtfsSchedulePlanner, metadata: SnapshotMetadata, *,
                 origin: tuple[str, ...], destination: tuple[str, ...]) -> None: ...
    def departing(self, service_date: date, departure_after: str, *, direct_limit: int) -> FoundJourneys: ...
    def other_ways(self, found: FoundJourneys) -> list[ScheduledJourney]: ...
    def after_missed(self, journey: ScheduledJourney, missed_leg_index: int) -> ScheduledJourney | None: ...
```
- `other_ways` needs only the search it belongs to: `departing` remembers its instant in the `FoundJourneys` it returns (a field of the builder's choice), so a kept search still answers it.
- `api.py` keeps requests, answers, errors and the kept searches. `find_direct_journeys_between` in the planner gains `arrive_by: str | None = None`, an inclusive bound.

**Rules**
- A wanted time is an instant: `service_day_start(service_date) + time`. For each neighbouring service day it is counted from that day's own start, never by adding 24 hours.
- The day before is searched as today, when the wanted time is before 06:00.
- The day after is searched when the wanted time is 20:00 or later, only for what is missing, and only for journeys that arrive at most 8 hours after the wanted instant. Missing means fewer than `direct_limit` direct journeys when the first days gave any; fewer than 4 with a change when they gave only those; everything when they gave nothing.
- Days outside `calendar_min_date`..`calendar_max_date` are not searched. Results are ordered by instant; each next journey with a change still departs and arrives later than the one before it.

- [ ] **Step 1: Move the code without changing it,** run `tests/test_planning_api.py` and see it pass unchanged; commit `refactor(planner): give the search rules a module of their own`.
- [ ] **Step 2: Write the failing tests** (a snapshot with services per weekday, like `_write_night_snapshot`)
  - 23:50 with one direct trip left and two at 04:30 and 04:50 the next service day: all three, in order, each with its own `service_date`.
  - 23:50 with only journeys with a change left, and a direct trip the next morning: the group stays the one with changes, filled from the next day; the direct trip is not listed.
  - 23:50 with nothing left: the first journeys of the next day.
  - A next-day journey that arrives more than 8 hours after the wanted time is left out; at 19:59 the next day is not searched; on the last day of the timetable neither.
  - A search at 12:00 calls the planner for one service day only.
  - 2026-10-25 and 2027-03-28 (the clock changes): a trip at 24:40 of the day before is found by a search from its real instant, and not by one that starts after it.
- [ ] **Step 3: Run them and see them fail; implement**
- [ ] **Step 4: Run** `tests/test_planning_journey_search.py tests/test_planning_api.py tests/test_local_gtfs_planner.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): find the first journeys of the next day at night`

### Task 4: Arrive by

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `journey_search.py`, `api.py`
- Test: `tests/test_local_gtfs_planner.py`, `tests/test_planning_journey_search.py`, `tests/test_planning_api.py`

**Interfaces:**
- Produces in the planner:
```python
def find_latest_journeys_between(
    self, *, origin_stop_ids: Sequence[str], destination_stop_ids: Sequence[str],
    service_date: date, arrive_by: str, limit: int,
    depart_from: str | None = None, most_transfers: int | None = None,
    without_route_ids: frozenset[str] = frozenset(),
) -> tuple[ScheduledJourney, ...]:
    """Journeys that arrive by then, the latest departure first; each next one leaves and arrives earlier."""
```
- `_search` accepts `limit: int | None`; None finds all in its window. `depart_from` is the earliest departure allowed and never reaches back more than 4 hours.
- `find_other_ways_between` gains `arrive_by: str | None = None`: then `departure_after` is where to start, and of each search the latest departure is taken instead of the earliest arrival.
- Produces in `JourneySearch`: `arriving(self, service_date: date, arrival_by: str, *, direct_limit: int) -> FoundJourneys`, both lists with the latest departure first. `other_ways` works for both kinds.
- Produces in the API: `arrival_by` (same pattern as `departure_after`); exactly one of the two, otherwise 422 `invalid_request`. `transfer_suggestion` is the latest departure, `later_transfer_suggestions` the ones before it.

**How the latest departure is found** (measured for the design): search forwards from one hour before the wanted arrival, and from two when that gives fewer than `limit`; from four only when two give nothing. The search returns journeys with rising departures, so the last is the latest. It prefers fewer changes when two ways reach the same train, so it can miss a later departure: search again from one second after the last departure until nothing is found, and add what each round finds. Never start before 00:00:00 of the service day.

**Groups:** direct journeys that leave at most 4 hours before the wanted arrival, the last `direct_limit` of them; beside them only the overall latest departure. Without a direct one, 4 with a change. The service day before is searched too when the wanted arrival is before 11:00, since the timetable runs until 30:36 and the window is 4 hours long.

- [ ] **Step 1: Write the failing tests**
  - Planner: arrival exactly at the wanted second counts, one second later does not; the case where a later departure needs more changes on the same last train is found; nothing departs later than the first result (search again from one second later, expect none); order and limit; `depart_from`; a journey that would take more than 4 hours is not found.
  - `arriving`: groups with and without direct journeys; a change that leaves after the last direct one is given beside them, one that leaves earlier is not the first; 00:30 finds the 24:10 trip of the day before with its own `service_date`; both clock-change nights; the first day of the timetable.
  - Asking again with the arrival of the last listed journey minus one minute gives only new journeys, and ends with an empty answer.
  - API: both fields or none is 422; a kept search is reused for `include_alternatives`; other ways arrive by the wanted time; `if_missed` may arrive later.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** the three files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): find the latest departure that arrives in time`

### Task 5: Fewer changes and no buses

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `journey_search.py`, `api.py`
- Test: `tests/test_planning_journey_search.py`, `tests/test_planning_api.py`

**Interfaces:**
- Produces: `SearchOptions(fewer_changes: bool = False, without_bus: bool = False)`, a frozen dataclass in `journey_search.py`; `JourneySearch.__init__` gains `options: SearchOptions = SearchOptions()`.
- Produces in the planner: `without_route_ids: frozenset[str] = frozenset()` on `find_direct_journeys_between`, `find_next_journeys_between`, `find_journey_after_missed_connection` and `find_other_ways_between`; `most_transfers: int | None = None` on `find_next_journeys_between` and `find_other_ways_between`; `route_ids() -> tuple[str, ...]`.
- Produces in the API: `fewer_changes` and `without_bus`, strict booleans, false by default.

**Rules**
- A bus is a route whose `route_mode` is `"bus"`. With `without_bus` no part of the answer has one, including other ways and missed connections.
- `fewer_changes`, departing: `fastest` is the earliest arrival over all days, direct or not. If a direct journey arrives at most 30 minutes after it, the answer has only direct journeys. Otherwise the smallest number of changes that arrives within those 30 minutes is taken, and every journey with a change in the answer has at most that many. Direct journeys outside of the limit stay listed.
- `fewer_changes`, arriving: the same with the latest departure, and journeys that leave at most 30 minutes before it.
- Other ways then have at most as many changes as the first journey with a change. `if_missed` ignores `fewer_changes`.

- [ ] **Step 1: Write the failing tests**
  - 3 changes arriving 08:45 and 1 change arriving 09:06: the second is given; the same arriving 09:16 is not, and 2 changes arriving 09:10 is taken instead; exactly 30 minutes counts.
  - A direct journey 20 minutes slower stands alone; 40 minutes slower it is listed beside the change.
  - The mirrored cases for `arriving`.
  - Without buses: a direct bus, a bus in a change, in another way and in `if_missed` disappear; a tram, a ferry and a route without a known type stay; nothing found is a normal empty answer.
  - Both options together. Both false gives the same answer as no fields.
  - The kept search of one option is not used for another.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Probe the numbers of changes with a window that ends at the 30-minute limit, which keeps each probe short.
- [ ] **Step 4: Run** all `tests/test_planning_*.py` and `tests/test_local_gtfs_planner.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): offer fewer changes and journeys without buses`

### Task 6: The new questions in the site's search

**Files:**
- Modify: `frontend/src/planner/types.ts`, `departureText.ts`, `journeyFormat.ts`, `useJourneySearch.ts`, `JourneyList.tsx`, `SearchOutcome.tsx`, `JourneyDetail.tsx`, `PlanView.tsx`, `frontend/src/favorites/useNextDepartures.ts`, `frontend/src/i18n/messages/{en,de,pt}.ts`
- Test: `journeyFormat.test.ts`, `useJourneySearch.test.tsx`, `JourneyList.test.tsx`, `PlanView.test.tsx`, `useNextDepartures.test.tsx`

**Interfaces:**
- Consumes: the request fields of Tasks 4 and 5.
- Produces:
```ts
export type DepartureChoice =
  | { kind: 'now' }
  | { kind: 'at'; serviceDate: string; time: string }      // leave at
  | { kind: 'arrive'; serviceDate: string; time: string }  // arrive by
export type SearchOptions = { fewerChanges: boolean; withoutBus: boolean }
export const NO_OPTIONS: SearchOptions
export type SearchQuery = { origin?: Station; destination?: Station; departure: DepartureChoice; options: SearchOptions }
export type StationJourneySearchRequest = {
  origin_station_id: string; destination_station_id: string; service_date: string; direct_limit: number
  fewer_changes?: true; without_bus?: true
} & ({ departure_after: string } | { arrival_by: string })
export function searchRequest(origin: Station, destination: Station, departure: DepartureChoice, options: SearchOptions): StationJourneySearchRequest
```
- `SearchResult` keeps the `query` it answers in place of `departureAfter`. In `useJourneySearch`, `later`, `laterState` and `loadLater` are renamed `more`, `moreState` and `loadMore`: they add earlier journeys when arriving.
- Produces in `journeyFormat.ts`: `mainJourneys(response, searchedServiceDate, latestFirst = false)`, and the same last parameter on `firstJourney`; `arrivalBeforeLast(items): { serviceDate: string; arrivalBy: string }`, one minute before the earliest arrival listed; `isLatest(item, all: JourneyItem[]): boolean`.
- `useNextDepartures` gains `options: SearchOptions`, and they are part of its key: a change asks again.

**What the list shows when arriving**
- The button is `earlier` ("Earlier") and its end `noEarlier`. Without journeys: `noJourneysBy` ("No journey arrives by {time}.").
- `lastInTime` ("After this one, no other arrives by {time} according to the timetable.") in the place of "if you miss this one", only for the latest departure among all listed journeys and only with **both** options off, since they leave out journeys. No other card shows it.
- `allLeft` above the list when every listed journey has departed.
- With `withoutBus` and nothing found, in either direction: `noneWithoutBus` and the button `allowBus`, which turns the option off, searches at once and moves the focus to the outcome.

- [ ] **Step 1: Write the failing tests** for the points above and for: only options in use are sent; "now" is still resolved when asking; "Earlier" across midnight, twice, and at its end; a change of option, time or station while "Earlier" or the alternatives are loading; copy, calendar, trip mode and saving a journey found by arrival; the count for screen readers; a 422 for a new field shows the usual search error with "Try again", and the next ordinary search works.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** `PlanView` holds `options` in its query and keeps them in `openFavorite`, on the way back of a saved journey, and in `goHome`. No control for them yet.
- [ ] **Step 4: Run** `npx vitest run src/planner src/favorites src/i18n`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): ask for arrivals, fewer changes and no buses`

### Task 7: The controls for time and options

**Files:**
- Create: `frontend/src/planner/SearchOptionsRow.tsx`, `SearchOptionsRow.test.tsx`
- Modify: `DepartureChooser.tsx`, `departureText.ts`, `SearchForm.tsx`, `SearchLine.tsx`, `PlanView.tsx`, `planner.css`, `frontend/src/i18n/messages/{en,de,pt}.ts`
- Test: `DepartureChooser.test.tsx`, `PlanView.test.tsx`, `plannerCss.test.ts`

**Interfaces:**
- Produces: `DepartureChooser` gains `arrival?: boolean` (default false). False keeps "Now" and "Other time"; true shows `now`, `leaveAt` and `arriveBy`. Check the existing key `leaveAt` first: it labels saved journeys, so the new one is `leaveAtTime` ("Leave at" / "Abfahrt um" / "Sair às").
- Produces: `SearchOptionsRow({ value, onChange }: { value: SearchOptions; onChange(value: SearchOptions): void })`, two buttons with `aria-pressed` in a named group.
- Produces: `searchText(query, now, locale, t): string` in `departureText.ts`, for the one-line form and its label: "Leave now", "tomorrow, 09:00", "Arrive by tomorrow, 09:00", followed by the options in use, separated by commas.

- [ ] **Step 1: Write the failing tests**
  - Three kinds; switching between leave and arrive keeps day and time; from "Now" to "Arrive by" gives now plus one hour rounded up to 5 minutes, on the next day after 23:00, and never past the last day of the timetable; pressing the chosen kind changes nothing; arrow keys on the days work for both.
  - The options search again after the half second of the time, keep the focus on the pressed button, and appear in the one-line form.
  - "Home" and a saved journey keep the options; a new mount starts with none.
  - A chosen arrival day that the reloaded timetable no longer covers falls back to "Now", as for "Leave at".
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** The three kinds are one segmented control in equal parts that wraps instead of cutting a word at 320 px; the options look like the other choices and are at least 44 px high.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): choose an arrival time, fewer changes or no buses`

### Task 8: The departures of a stop in the planner

**Files:**
- Create: `src/bvg_radar/planning/departure_board.py`, `tests/test_planning_departure_board.py`
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `src/bvg_radar/planning/api.py`
- Test: `tests/test_planning_api.py`

**Interfaces:**
- Produces in the planner: `departures_between(*, stop_ids: Sequence[str], service_date: date, from_time: str, until_time: str) -> tuple[ScheduledDeparture, ...]`, both ends included, by departure. Only `pickup_type` 0, and never the last call of a trip.
- Produces in `departure_board.py`:
```python
@dataclass(frozen=True, slots=True)
class BoardRow:
    route_id: str
    route_short_name: str | None
    headsign: str | None
    stop_id: str
    stop_name: str
    departures: tuple[ScheduledDeparture, ...]  # the next one and up to two more

@dataclass(frozen=True, slots=True)
class DepartureBoard:
    within_the_hour: bool
    rows: tuple[BoardRow, ...]

def departure_board(planner, metadata, *, stop_ids: Sequence[str], service_date: date, departure_after: str) -> DepartureBoard: ...
```
- Produces: `POST /api/planner/departures` with `{station_id, service_date, departure_after}` (same patterns, unknown fields forbidden). The answer has `snapshot`, `operation_confirmed: false`, `operation_message`, `within_the_hour` and `rows`, each with `route_short_name`, `route_mode`, `route_color`, `headsign`, `stop_id`, `stop_name`, `platform_code` and `departures: [{service_date, departure_time, trip_id}]`. Errors are those of the journeys: 404 `stop_not_found`, 422, 503, safe 500.

**Rules:** a row is one short name, mode, headsign and stop (the platform). Rows are those with a departure in the 60 minutes after the wanted instant, both ends included; without any, those of the next 12 hours. The following two departures come from the same 12 hours. Rows are ordered by their next departure, then short name and headsign. The service day before is included until 07:00, and the day after when the 12 hours reach it, by instant as in Task 3.

- [ ] **Step 1: Write the failing tests:** three departures at most; two platforms give two rows; the last call of a trip and `pickup_type` 1, 2 and 3 are left out; exactly 60 minutes counts; nothing in the hour gives `within_the_hour` false with the first ones; nothing in 12 hours gives no rows; 23:50 includes 00:10 of the next day and 24:05 of this one in the right order; 00:30 includes 24:40 of the day before; the last day of the timetable; a joined station answers with the stops of all its parts; the set of routes in `test_planner_app_has_only_the_two_isolated_planning_routes` gains the new one (rename it); request and answer are not logged.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** all `tests/test_planning_*.py` and `tests/test_local_gtfs_planner.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): list the next departures of a stop`

### Task 9: The board's data on the site

**Files:**
- Create: `frontend/src/planner/useDepartureBoard.ts`, `useDepartureBoard.test.tsx`, `boardRows.ts`, `boardRows.test.ts`
- Modify: `types.ts`, `plannerClient.ts`, `useJourneySearch.ts` (only `PlanClient`), `plannerClient.test.ts`

**Interfaces:**
- Produces: types `BoardDeparture`, `BoardRow` and `DepartureBoardResponse` for the answer of Task 8; `PlannerClient.getDepartures(request: { station_id: string; service_date: string; departure_after: string }, signal?: AbortSignal): Promise<DepartureBoardResponse>`; `PlanClient` includes it.
- Produces in `boardRows.ts`: `currentRows(response, now: Date): BoardRow[]`, without what has departed and without rows that have nothing left, ordered by next departure; `rowModes(rows): TransitMode[]` in the order U-Bahn, S-Bahn, tram, bus, regional, ferry, other.
- Produces:
```ts
export function useDepartureBoard({ client, station, departure, active, now, reload, scheduleHash }: {...}): {
  board: DepartureBoardResponse | null; loading: boolean; error: SearchError | null; retry(): void
}
```

**Rules**
- It asks when the station or the time changes; an older answer is dropped and its request aborted. A new time waits half a second, as in the search (`useSoon`).
- With "Now" it asks again when a departure that was shown has left, at most once in 60 seconds, only while `active` and the page visible. A sleep of any length leads to one request. For a chosen time it never asks again by itself, and nothing that lies before now is hidden there: `currentRows` is applied only for "Now".
- A failed refresh keeps the board and sets `error`; `stop_not_found` or another `schedule_hash` reloads the station list, once per hash.
- `searchError` of `useJourneySearch.ts` is exported and reused for the messages.

- [ ] **Step 1: Write the failing tests** for each rule, with fake timers, and for the client: a valid answer, a missing field as `invalid_response`, a 404 of an older planner as an error with a retry.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `npx vitest run src/planner`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): load and refresh the departures of a stop`

### Task 10: The board on screen

**Files:**
- Create: `frontend/src/planner/DepartureStart.tsx`, `DepartureBoard.tsx`, `DepartureBoard.test.tsx`
- Modify: `PlanView.tsx`, `planner.css`, `frontend/src/i18n/messages/{en,de,pt}.ts`
- Test: `PlanView.test.tsx`, `plannerCss.test.ts`, `frontend/src/ui/siteLanguage.test.tsx`

**Interfaces:**
- Consumes: Task 9 and `DepartureChooser` with `arrival` false.
- Produces: `DepartureStart({ stations, failed, starred, onToggleStar, onOpen(station) })`, the section on the home page: heading `departuresOf`, one `StationField`, and the starred stations as buttons with their shown names, in the order they were starred.
- Produces: `DepartureBoard({ client, station, stations, starred, onToggleStar, coverage, active, now, onHome, onSearchFrom })`. `PlanView` gets the screen `'board'`.

**Behaviour**
- Home order: search form, departures, saved journeys. Choosing a station or a shortcut opens the board and moves the focus to its title (an `h2`). "Home" returns to the home page, with the focus where `goHome` puts it.
- "Find a journey from here" goes home, fills "From" with this station, keeps "To" unless it is the same station, and focuses the "To" field.
- A row reads as one sentence for a screen reader: line, headsign, platform, next departure, the two after it. Seen: `LineChip`, headsign with `shortStopName`, platform with `platformLabel`, the next departure large and the other two small. Where the stop has another name than the station, that name is shown, as on journey cards. Without a headsign only the line is shown.
- The countdown uses the cards' rule and texts ("in 2 min", "now", the time from 60 minutes on). Another day than today has its day.
- Filter buttons with `aria-pressed`, only with more than one mode: `all` and the modes present. A chosen mode that disappears falls back to `all`. 12 rows and `showAll`, per filter; after pressing it the focus goes to the first new row.
- `within_the_hour` false with rows: `nextDepartureAt`. Without rows: `noDepartures`. The notice `boardNotice` is always in sight, in the footer in place of today's `scheduleNotice`; the date of the timetable stays.
- A refresh keeps scroll, focus, filter and open rows, and is not announced. A failure shows the usual message with "Try again" above the rows that are kept.
- The board has no map, asks for no saved journeys and starts with "Now" each time it is opened. The browser stores nothing about it.

- [ ] **Step 1: Write the failing tests** for each point, in three languages for the texts, plus: with the station list failed the section shows the field as the form does; a starred station that no longer exists is not a shortcut; Escape does nothing on the board; opening the radar and coming back keeps the board; no map module is loaded.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** One column of at most 720 px, rows separated by a rule and not as cards, times in fixed-width digits, 44 px controls. At 320 px a long headsign wraps and the time stays whole.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS, and `"isolation": "passed"` in the build.
- [ ] **Step 5: Commit** `feat(web): show the next departures of a stop`

### Task 11: The real timetable, the look and the documents

**Files:**
- Modify: `tests/test_planning_real_snapshot.py`, `docs/superpowers/specs/2026-12-31-planner-stage-2-design.md` (new section "Construção e verificação"), `README.md` (only if a statement in it is no longer true)

- [ ] **Step 1: Add the opt-in checks,** reusing the module's planner. 20 pairs of stations over Berlin, Potsdam and the airport, on `SERVICE_DATE`:
  - ordinary search p95 ≤ 2 s; `arriving`, each option and a search at 23:50 p95 ≤ 3 s; board of Alexanderplatz, Hauptbahnhof and Zoologischer Garten ≤ 200 ms;
  - for each `arriving` answer a search from one second after its latest departure finds nothing that arrives in time;
  - without buses no leg is a bus; with fewer changes the first journey, or the first one with a change when the direct ones are slower, is at most 30 minutes behind the fastest;
  - every ride of those answers has a track that starts and ends within 150 m of its stops.
- [ ] **Step 2: Run** `BVG_PLANNER_REAL_SNAPSHOT=1 .venv/Scripts/python.exe -m pytest tests/test_planning_real_snapshot.py -s`. A missed target is a finding to fix, not a number to raise.
- [ ] **Step 3: Measure all shapes once** with a throw-away script outside the repository: how many stretches stay straight, by mode and by reason (too far, wrong order, no coordinates). One trip per shape is enough. Also the time and memory that the index adds to the start.
- [ ] **Step 4: Run everything:** the whole Python suite, `npm test`, `npm run lint`, `npm run build`, at the same time where they do not depend on each other.
- [ ] **Step 5 (coordinator only): Screenshots with the GPU off.** Start the new planner on a temporary port and a build of the site that points to it with `VITE_PLANNER_API_BASE_URL`, on `http://localhost:5175`, the other origin the planner allows. Headless browser with SwiftShader; confirm the renderer before opening the site; block the radar's modules; one screen at a time. Home, arrive by, options, no result without buses, board, map with the track; light and dark, 1280 px and 390 px. Fix what is wrong, then stop only what was started here.
- [ ] **Step 6: Record** results, numbers and what is left to the user in the design: the look on a real phone, and restarting the planner on port 8012.
- [ ] **Step 7: Commit** `docs: record the checks of planner stage 2`
