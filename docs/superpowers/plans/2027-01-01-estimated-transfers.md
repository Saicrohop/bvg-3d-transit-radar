# Estimated changes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the planner change between platforms that the timetable does not link, with an estimated time that the site always shows as an estimate.

**Architecture:** A new pure module, `estimated_transfers.py`, decides which changes are missing and how long they take. The planner keeps them apart from the official ones and uses them only in a search that asks for them. The API gains one request field and two answer fields; the site always asks and marks every such change in words.

**Tech Stack:** Python 3.11+, FastAPI, pytest; React 19, TypeScript 6, Vite 8, Vitest 4 with jsdom, oxlint. No new dependency.

**Spec:** `docs/superpowers/specs/2027-01-01-estimated-transfers-design.md` (called "design" below). It builds on `2026-12-31-planner-stage-2-design.md`.

## Global Constraints

- **No browser, preview, screenshot, WebGL or GPU** in Tasks 1 to 6. Only the coordinator takes the screenshots of Task 7. Nobody opens the 3D radar.
- Work only in `src/bvg_radar/planning/`, `tests/`, `frontend/` and the docs named in Task 7, on branch `feat/estimated-transfers`. Do not touch `mobile/`, `AGENTS.md`, `mission-control-dashboard.html`, the realtime code, or the 3D orientation, scales and lighting.
- Never `git add .`: stage explicit paths. Do not push. Other uncommitted files in the tree belong to other work.
- Do not stop, restart or send load to the processes on ports 8012 and 5173: they are the user's. Never run `supabase db reset`. No request to BVG or VBB.
- An official time is never replaced, added to or shortened. A forbidden change stays forbidden.
- Without `estimated_transfers` in the request, every answer is the same as before, except for the two new fields of Task 3. `_JourneyRequest` keeps `extra="forbid"`.
- Values of the design: 120 s plus 1 s per metre, rounded up to the minute; at most 500 m; on the same platform 300 s with S-Bahn or regional trains and 180 s otherwise.
- Every new text exists in `en`, `de` ("du") and `pt`, with the wording of design §5. The mark is text, never colour alone. Never say "walk" for an estimated change, and never claim anything about lifts or stairs.
- An existing test changes only when the design changes what it checks; the task report lists each one with its reason.
- Python tests run from the repository root with `.venv/Scripts/python.exe -m pytest <file>`; site commands run in `frontend/`: `npx vitest run <file>`, `npm test`, `npm run lint`, `npm run build`. Run independent suites at the same time.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A change that the timetable forbids for one line, between platforms that get an estimate for the others: that line still cannot change there (Task 2).
2. Someone who already sits in a train does not "change" into the same trip, nor between trips of the only line of a platform (Tasks 1 and 2).
3. A new timetable is installed while the planner runs: the estimates are those of the new one, not of the old (Task 3).
4. A way to go on after a missed connection that itself needs an estimated change: it is marked too (Tasks 3 and 6).
5. An answer without the new fields, as from saved fixtures or an older planner: the site reads it and marks nothing (Task 5).

## Two places the design does not name

"Always shown as an estimate" also covers these, so this plan marks them: the line "If you miss the …" (`if_missed`), and the text that "Copy" and "Calendar" produce.

---

### Task 1: Which changes are missing, and how long they take

**Files:**
- Create: `src/bvg_radar/planning/estimated_transfers.py`, `tests/test_planning_estimated_transfers.py`
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `src/bvg_radar/planning/stations.py`
- Test: `tests/test_local_gtfs_planner.py`

**Interfaces:**
- Produces in `local_gtfs.py`:
```python
@dataclass(frozen=True, slots=True)
class OfficialTransfer:
    """What the timetable says about changing from one platform to another."""
    is_general: bool      # a pathway, or a rule for every line, forbidding ones included
    is_possible: bool     # a pathway not forbidden, or any rule of type 1 or 2
    seconds: int          # the general time, 0 without one

# In LocalGtfsSchedulePlanner:
def official_transfers_from(self, stop_id: str) -> Mapping[str, OfficialTransfer]: ...
```
- Produces in `stations.py`: `metres_between(one: tuple[float, float], other: tuple[float, float]) -> float`, taken out of `_Place.is_near`, which uses it.
- Produces in `estimated_transfers.py`:
```python
def estimate_transfers(
    stations: Iterable[Station],
    stops: Iterable[StopRecord],
    served_route_ids_by_stop: Mapping[str, frozenset[str]],
    route_details: Callable[[str], RouteDetails],
    official_transfers_from: Callable[[str], Mapping[str, OfficialTransfer]],
) -> dict[str, dict[str, int]]: ...   # seconds by from_stop_id, then to_stop_id
```

Two stations are neighbours when any platform of one has an `is_possible` transfer to any platform of the other, in either direction. An estimate exists for platforms of the same station or of neighbours, when `is_general` is false or absent in that direction, both have coordinates and the distance is at most 500 m. When the other direction has a general time, the larger of the two counts. The same platform gets one only if its served routes have two or more different short names.

- [ ] **Step 1: Write the failing tests**
  - Times: 0 m gives 120 s, 50 m 180 s, 150 m 300 s, 300 m 420 s. 499 m has an estimate, 501 m has none.
  - Opposite direction official with 600 s: the estimate is 600 s; with 60 s, the estimate of the distance stays.
  - None for: a pathway, a general rule of each type 0, 1, 2 and 3, a stop without coordinates, platforms of stations that nothing links.
  - A rule for one route only: the pair still gets an estimate.
  - Neighbours: one official link between two stations gives estimates for the other pairs of both, in both directions; a link of type 3 does not make neighbours; a neighbour of a neighbour gets none.
  - Same platform: two bus lines 180 s, S-Bahn and bus 300 s, two regional lines 300 s, two U-Bahn lines 180 s; one line with two route ids and the same short name none.
  - `official_transfers_from`: pathway and rule together give the larger time; only route rules give `is_general=False, is_possible=True`.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** The module does no I/O and the planner does not import it.
- [ ] **Step 4: Run** `tests/test_planning_estimated_transfers.py tests/test_planning_stations.py tests/test_local_gtfs_planner.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): estimate the changes that the timetable lacks`

### Task 2: Searches that may use them

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `src/bvg_radar/planning/journey_search.py`
- Test: `tests/test_local_gtfs_planner.py`, `tests/test_planning_journey_search.py`

**Interfaces:**
- Consumes: the dict of Task 1.
- Produces in `LocalGtfsSchedulePlanner`:
  - `set_estimated_transfers(seconds: Mapping[str, Mapping[str, int]]) -> None`
  - `estimated_transfer_seconds(from_stop_id: str, to_stop_id: str) -> int | None`
  - `with_estimates: bool = False` on `find_next_journeys_between`, `find_latest_journeys_between`, `find_journey_after_missed_connection`, `find_other_ways_between` and `_search`
- Produces: `ScheduledTransfer.estimated_seconds: int | None = None`; `SearchOptions.estimated_transfers: bool = False`, which `JourneySearch` passes on in every one of those calls.

How it fits in the search: the options of a stop gain its estimates when `with_estimates` is set. For each lane the official rule or pathway is chosen as today, and the estimate counts only when there is neither. A chosen rule of type 0, 3, 4 or 5 without a pathway still means no change there. In the result of an estimated change, `transfer_type`, `min_transfer_time_seconds` and `pathway_traversal_seconds` are None.

`_least_seconds_to` prunes with the least possible times, so it needs a second table for these searches: the official one with the estimates added, made in `set_estimated_transfers` without reading the trips again. The cached result must depend on which table was used. Without estimates the official table stays in use, so that today's searches are not slower.

- [ ] **Step 1: Write the failing tests**
  - A train and a bus without a link: no journey without the flag; with it one, with `estimated_seconds` and the three official fields None.
  - The bus that leaves one second before the estimate ends is not caught; the one at that second is.
  - With an official rule or pathway for the pair, the journey is equal with and without the flag.
  - Review Focus 1: type 3 for route A only: A cannot change there, B can. A rule with a time for A only: A uses it and is not marked, B is.
  - Review Focus 2: an estimate on the same platform never continues in the trip one arrived with.
  - After a missed connection: going on from another platform at an estimated time, and not before it.
  - `set_estimated_transfers` again with others: the next search uses the new ones, also for a destination searched before.
  - `JourneySearch`: with the option on, `departing`, `arriving`, `after_missed` and `other_ways` find the estimated change, also with `fewer_changes` and `without_bus`; with the option off none does.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `tests/test_local_gtfs_planner.py tests/test_planning_journey_search.py tests/test_planning_api.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): search with estimated changes when asked`

### Task 3: The question and the answer

**Files:**
- Modify: `src/bvg_radar/planning/api.py`
- Test: `tests/test_planning_api.py`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - request `estimated_transfers: bool`, strict, false by default
  - in each transfer `"estimated_transfer_seconds"`: a number or null
  - in `if_missed`, when not null, `"has_estimated_transfer"`: true when its first boarding platform is another one reached by an estimate, or one of its transfers is estimated

The estimates are made together with the station directory, under the same lock and for the same timetable, and given to the planner. The warm-up at the start therefore includes them. A request by `stop_id` alone with the option on must make the directory first.

- [ ] **Step 1: Write the failing tests**
  - Without the field, and with false, the answer has only official changes, each with `estimated_transfer_seconds: null`. With true the estimated journey comes with its number.
  - `"estimated_transfers": "true"` and `1` give 422.
  - The same search with and without the option, one after the other: each has its own answer (`kept_searches`).
  - Review Focus 3: after the timetable and its manifest change, the estimates are those of the new one.
  - Review Focus 4: `has_estimated_transfer` is true in both cases and false with an official way.
  - A request by `stop_id` as the first one after the start finds the estimated change.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `tests/test_planning_api.py tests/test_planning_journey_search.py tests/test_planning_serve.py`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): offer estimated changes in the API`

### Task 4: Speed with the real timetable — the gate before the site

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py`, `tests/test_planning_real_snapshot.py`
- Test: `tests/test_local_gtfs_planner.py`

**The pruning.** In `_search`, just before the lanes of a target platform are looked at: when the time of this change is the same for everyone (one general rule of type 1 or 2, a pathway without rules, or an estimate without rules), take `ready = arrival + that time`. Skip the platform when an earlier label was ready there no later, with no more changes and, where `prefer_later_departure` holds, without having left earlier. Otherwise remember this one for the platform. Whoever was ready first can board all that this one can.

Measured in a throwaway draft on 2027-01-01, search only, with equal journeys in all 60 searches:

| 20 pairs | p95 before | p95 after |
|---|---|---|
| leaving 23:50 | 2.89 s | 2.32 s |
| arriving by 09:00 | 1.84 s | 1.21 s |
| leaving 08:00 | 0.94 s | 1.06 s |

- [ ] **Step 1: Before changing anything, keep today's answers.** With a script in the scratch directory, never in the repository, write the full API answers of all `PAIRS` and `KINDS` without the option, with alternatives, to a file there. Do this on the commit of Task 3 and also on `feat/planner-stage-2`, read through `git worktree` or `git show`, never by switching the branch of this folder. Apart from the two new fields they must be equal.
- [ ] **Step 2: Write the failing tests**
  - In `tests/test_local_gtfs_planner.py`: the pruning does not lose a journey that leaves later, one with fewer changes, nor one whose change has a rule for its own route. These three pass before the pruning too; say so in the report. One that counts the lanes looked at (or another sign of the skipped work) fails before it.
  - In the real-timetable tests, every `Kind` asks with `"estimated_transfers": True`, as the site will. Two more kinds, "departing, official only" and "arriving, official only", do not, and have no time target. `is_ordinary` must still pick the same searches as before.
  - New real checks: in "departing" no pair's earliest arrival is later than in its official-only twin; in "arriving" no pair's latest departure is earlier; Alt-Kladow – Hauptbahnhof arrives by 09:01; each transfer of every answer has an estimate, or official data, never both and never neither; no estimated pair is more than 500 m apart.
- [ ] **Step 3: Implement the pruning**
- [ ] **Step 4: Run** the three ordinary planner test files, then the real checks with `BVG_PLANNER_REAL_SNAPSHOT=1` in the background (about 4 to 5 minutes). Expected: PASS, with p95 of the whole answer at most 2 s for "departing" and 3 s for the others.
- [ ] **Step 5: Compare** the answers without the option with those of Step 1. Expected: equal.
- [ ] **Step 6: Count** the estimates with the real timetable and put them in the report next to those of design §1 and §4.1 (13 847 within stations, 253 pairs of neighbours, 3 430 between neighbours). Explain any difference; the rule of Task 1 wins over the draft's numbers.
- [ ] **Step 7: If a target is missed, stop** and bring the numbers to the user. Do not change a target or a rule of the design, and do not start Task 5.
- [ ] **Step 8: Commit** `perf(planner): look at a platform once for whoever is there first`

### Task 5: The site asks and reads

**Files:**
- Modify: `frontend/src/planner/types.ts`, `plannerClient.ts`, `useJourneySearch.ts`, `ribbon.ts`, `testFixtures.ts`
- Test: `plannerClient.test.ts`, `useJourneySearch.test.tsx`, `ribbon.test.ts`, and the tests that check a whole request

**Interfaces:**
- Consumes: Task 3.
- Produces: `estimated_transfers: true` on `StationJourneySearchRequest`, always sent by `requestAt`; `estimated_transfer_seconds?: number | null` on `ScheduledTransfer`; `has_estimated_transfer?: boolean` on `AfterMissedConnection`.

- [ ] **Step 1: Write the failing tests**
  - Every journey request carries the field: first search, "Later", "Earlier", "arrive by", the alternatives, and the next departures of saved journeys. The departure board's request does not.
  - Review Focus 5: an answer without the new fields, and with null, is accepted. A text or a non-finite number in `estimated_transfer_seconds`, and a non-boolean in `has_estimated_transfer`, give `invalid_response`.
  - Ribbon: an estimate of 300 s in a gap of 348 s gives 300 s of walk and 48 s of wait; an estimate longer than the gap is cut to it.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** The comment on `StationJourneySearchRequest` about older services must say what holds now: this field needs the planner of this version.
- [ ] **Step 4: Run** `npx vitest run src/planner src/favorites` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): ask for estimated changes`

### Task 6: The mark, in words

**Files:**
- Modify: `frontend/src/planner/journeyText.ts`, `journeyShare.ts`, `frontend/src/i18n/messages/{en,de,pt}.ts`
- Test: `JourneyList.test.tsx`, `StopTimeline.test.tsx`, `TripView.test.tsx`, `journeyShare.test.ts`, `frontend/src/favorites/FavoriteList.test.tsx`, `frontend/src/i18n/i18n.test.tsx`

**Interfaces:**
- Consumes: Task 5.
- Produces the messages `estimatedChange`, `estimatedChangeShort` and `hasEstimatedChange`, with the exact wording of the table in design §5.

- [ ] **Step 1: Write the failing tests.** With an estimate of 420 s, in English:
  - Detail: the transfer box reads "Transfer at …", the scheduled wait, "allow about 7 min to change (our estimate)", and no line with "walk".
  - Card, in the results and on a saved journey: "2 changes, estimated change" in the visible facts and in the spoken label; no total on foot. With two estimated changes the words appear once. A journey with only official changes reads as before.
  - Trip mode, at the change: "allow about 7 min (estimate)" in place of the minutes on foot.
  - "If you miss the …" with `has_estimated_transfer` ends with " · estimated change"; without it, as before.
  - Copied text and calendar: a line with `estimatedChange` between the arrival and the next departure.
  - All three texts in German and Portuguese, as in design §5.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** The minutes are those of the planner, already whole. No new colour, icon or animation.
- [ ] **Step 4: Run** `npm test`, `npm run lint` and `npm run build` at the same time. Expected: PASS, and `dist/renderer-boundary.json` says `"isolation": "passed"`.
- [ ] **Step 5: Commit** `feat(web): mark estimated changes`

### Task 7: Documents and the last look

**Files:**
- Modify: `README.md`, `frontend/README.md`, `src/bvg_radar/planning/local_gtfs.py` (class docstring), `docs/superpowers/specs/2027-01-01-estimated-transfers-design.md`

- [ ] **Step 1: README.** The item "Trocas só onde a tabela tem uma ligação" now says: where the timetable has no link, the planner estimates one from the distance, up to 500 m, always marked; the estimate knows nothing of stairs, lifts or detours. Add that this site needs the planner of the same version, restarted.
- [ ] **Step 2: Docstring** of `LocalGtfsSchedulePlanner`: transfers need a rule, a pathway or, when asked, an estimate.
- [ ] **Step 3: Design.** New §10, "Construção e verificação": the measured times, the counts, the two places added by this plan, and what stayed open.
- [ ] **Step 4: Run all checks at the same time:** all of `tests/`, `npm test`, `npm run lint`, `npm run build`. Then the real timetable once more on the final commit.
- [ ] **Step 5: Screenshots, by the coordinator only.** Headless with the GPU off, SwiftShader confirmed before the site opens, one screen at a time, closed afterwards, with an own planner and site on ports other than 8012 and 5173 (the planner accepts a site on 5175), stopped by their process id. Alt-Kladow – Hauptbahnhof: results, detail and trip mode, at 320, 390 and 1280 px, in English and German, light and dark. Look for cut or wrapped marks.
- [ ] **Step 6: Commit** `docs: estimated changes`

Left to the user: restart the planner on port 8012, look at it on a real phone and with a screen reader. Pushing and the pull request need their word.
