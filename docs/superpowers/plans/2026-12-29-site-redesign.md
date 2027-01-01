# Site redesign, stage 1 (planner) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the planner of the site the approved look and the functions of stage 1: next departure of saved journeys, journey ribbon, "Later", trip mode, copy and calendar.

**Architecture:** The existing screens are reworked in place. Search state leaves `PlanView.tsx` for a hook; `PlanView` then switches between a home, a results and a trip layout around one map pane that is never remounted between results and trip. New rules (ribbon, trip step, share text) are pure modules with their own tests.

**Tech Stack:** React 19, TypeScript 6, Vite 8, MapLibre GL 5, Vitest 4 with jsdom, oxlint. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-site-redesign-design.md` (called "design" below). Look: `.superpowers/brainstorm/2026-12-29-site-redesign/maquete.html` (read it as text).

## Global Constraints

- **No browser, preview, screenshot, WebGL or GPU.** Checks run in Node/jsdom with the map mocked. Never claim that the look was verified.
- Work only in `frontend/` and the two docs named in Task 10, on branch `feat/site-redesign`. Do not touch `mobile/`, `src/`, `AGENTS.md`, `mission-control-dashboard.html`, or the 3D orientation, scales and lighting.
- Never `git add .`: stage explicit paths. Do not push. Other uncommitted files in the tree belong to other work.
- No location, tracking, accounts, analytics or history. The browser stores only the language and the favourites. No station or time in the address, storage or console.
- The browser talks only to the local planner, the local radar service and Carto.
- At most one map, `pixelRatio` 1, pitch 0, none before the first search that finds a journey. No `backdrop-filter`.
- The radar keeps its look, font (`'Bahnschrift', 'Segoe UI', sans-serif`) and tests.
- Every new text exists in `en`, `de` ("du") and `pt`, with the wording of design §7 and of this plan. Never say that a service runs or is on time.
- Text contrast at least 4.5:1, controls at least 44 px, visible focus, no movement when `prefers-reduced-motion` is set, no text under 12 px.
- An existing test is changed only when the design changes what it checks; the task report lists each one with its reason. The other rules of search, dates, favourites and focus stay.
- Commands run in `frontend/`: `npx vitest run <file>`, `npm test`, `npm run lint`, `npm run build`. Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A line without a short name in the ribbon and in trip mode: its translated mode is shown, with a grammatical sentence (Tasks 3 and 8).
2. A journey over midnight, or of the previous service date: "Later", trip mode and the calendar event use the right day (Tasks 6, 8 and 9).
3. The planner stops or is slow while the home page is open: saved journeys stay usable and no error appears (Task 7).
4. The station list is reloaded, or a field changes, during trip mode or while "Later" is loading: no crash and no late result (Tasks 6 and 8).
5. `navigator.clipboard` is missing or refuses: "Could not copy." and nothing thrown (Task 9).

---

### Task 1: Colours, font, header and small parts

**Files:**
- Create: `src/theme.css`, `src/ui/Icon.tsx`, `src/ui/useColorScheme.ts`, `src/theme.test.ts`, `src/ui/useColorScheme.test.tsx`
- Modify: `src/index.css`, `src/App.css` (header rules only, plus the radar's font on `.orbital-shell`), `src/ui/SiteHeader.tsx`, `src/ui/LanguageSelector.tsx`, `src/planner/LineChip.tsx`, `src/planner/modes.ts`, `src/planner/planner.css`, `index.html`
- Test: `src/planner/modes.test.ts`, `src/planner/plannerCss.test.ts`

**Interfaces:**
- Produces: CSS variables on `:root`: `--ground --panel --inset --ink --soft --rule --action --action-ink --action-soft --lift`, light by default and dark under `@media (prefers-color-scheme: dark)`, with the values of design §6.
- Produces: `useColorScheme(): 'light' | 'dark'` (follows the media query; `'light'` without `matchMedia`).
- Produces: `Icon({ name }: { name: 'swap' | 'clock' | 'star' | 'star-filled' | 'copy' | 'calendar' | 'play' | 'down' | 'back' | 'edit' | 'delete' })`, an inline `aria-hidden` SVG that uses `currentColor`.
- Produces in `modes.ts`: `lineOutline(fill: string): '#ffffff' | '#17181c'` and `darkenForWhite(fill: string): string`. `mapLineColor`, `MAP_BACKGROUND` and `APP_BACKGROUND` are removed in Task 5, when nothing uses them.
- `LineChip` keeps its props and gets `data-shape="round"` for `s_bahn`, `"square"` otherwise.

- [ ] **Step 1: Write the failing tests**
  - `theme.test.ts` reads `theme.css` and checks, in both schemes, `contrastRatio >= 4.5` for: ink and soft on ground, panel and inset; action on panel; action-ink on action; ink on action-soft. It also checks each hex against the table of design §6.
  - `modes.test.ts`: `lineOutline('#f0d722') === '#17181c'`, `lineOutline('#007734') === '#ffffff'`; every fill against its outline is at least 3:1, for all official colours and `MODE_COLORS`; `contrastRatio(darkenForWhite(c), '#ffffff') >= 6` for the same colours, and a colour that already has 6 is returned unchanged; `contrastRatio(readableTextColor(c), c) >= 4.5` replaces the check against `APP_BACKGROUND`.
  - `useColorScheme.test.tsx`: follows a `change` event; `'light'` without `matchMedia`.
  - In `App.test.tsx`: the header has `data-area="radar"` while the radar is open.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Font stack of the site: `-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif`. The header has the brand in sentence case ("Berlin Pulse", still the only `h1`), the two areas as a segmented control, and the languages. With `data-area="radar"` it takes the dark values, whatever the system uses. `planner.css` switches from its own six variables to the new ones; its layout stays for now. `index.html` gets one `theme-color` per scheme (`#ffffff`, `#1e2024`).
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: all pass, radar tests unchanged.
- [ ] **Step 5: Commit** `feat(web): give the site light and dark colours and a quiet header`

### Task 2: Take the search out of PlanView

**Files:**
- Create: `src/planner/useJourneySearch.ts`
- Modify: `src/planner/PlanView.tsx`

**Interfaces:**
- Produces:
```ts
export type SearchQuery = { origin?: Station; destination?: Station; departure: DepartureChoice }
export type SearchResult = { response: JourneySearchResponse; origin: Station; destination: Station; serviceDate: string; departureAfter: string }
export type SearchError = { key: MessageKey; withCoverageDate: boolean; retryable: boolean }
export function useJourneySearch(client: PlanClient, stations: ReturnType<typeof useStations>, now: Date): {
  coverage: { min: string; max: string } | null
  todayOutOfCoverage: boolean
  searchable(query: SearchQuery): boolean
  search(query: SearchQuery): void
  cancel(): void            // stops the running search
  invalidate(): void        // also clears what is shown
  searching: boolean; slow: boolean
  result: SearchResult | null; alternatives: JourneySearchResponse | null; error: SearchError | null
  /** Grows by one each time a search ends with a result or an error. */
  settled: number
  selected: JourneyItem | null; select(item: JourneyItem): void
}
```
  `PlanClient = Pick<PlannerClient, 'planStationJourneys' | 'planAlternatives'>`.

- [ ] **Step 1: Move the code.** Request sequence, abort, slow timer, alternatives, first selection, error mapping and reload rules move unchanged. Form fields, favourites, the return trip and bringing results into view stay in `PlanView`.
- [ ] **Step 2: Run** `npx vitest run src/planner src/App.test.tsx src/ui/siteLanguage.test.tsx`. Expected: PASS with **no test file changed**; that is the proof of this task.
- [ ] **Step 3: Commit** `refactor(web): move the journey search out of the planner screen`

### Task 3: The journey card and its ribbon

**Files:**
- Create: `src/planner/JourneyRibbon.tsx`, `src/planner/ribbon.ts`, `src/planner/ribbon.test.ts`, `src/planner/stopName.ts`, `src/planner/stopName.test.ts`, `src/planner/JourneyCard.tsx`
- Modify: `src/planner/JourneyList.tsx`, `src/planner/journeyText.ts`, `src/planner/StationField.tsx`, `src/planner/StopTimeline.tsx`, `src/favorites/FavoriteList.tsx`, `src/favorites/JourneyForm.tsx`, `src/planner/planner.css`, `src/i18n/messages/{en,de,pt}.ts`
- Test: `JourneyList.test.tsx`, `StopTimeline.test.tsx`, `StationField.test.tsx`

**Interfaces:**
- Produces: `ribbonOf(item: JourneyItem): RibbonPart[]`, with
  `type RibbonPart = { kind: 'ride'; seconds: number; mode: TransitMode; shortName: string | null; color: string | null } | { kind: 'walk' | 'wait'; seconds: number }`.
- Produces: `JourneyRibbon({ item }: { item: JourneyItem })`, `aria-hidden`.
- Produces: `shortStopName(name: string): string` and `shortStationNames(stations: Station[]): Map<string, string>` (by `station_id`; two stations that would get the same short name both keep the full one).
- Produces: `journeyFacts(item: JourneyItem, t: Translator, locale: Locale): string` in `journeyText.ts`.
- `JourneyCard({ item, stop, now, open, onClick, children })`: `children` is what an open card shows (used in Task 4).

**New texts** (en / de / pt), singular and plural as separate keys with `countText`:

| Key | en | de | pt |
|---|---|---|---|
| `leavesInOne/Many` | Leaves in {count} min | Abfahrt in {count} min | Sai em {count} min |
| `leavesNow` | Leaves now | Abfahrt jetzt | Sai agora |
| `direct` | direct | direkt | direto |
| `changesOne/Many` | {count} change / {count} changes | {count} Umstieg / {count} Umstiege | {count} troca / {count} trocas |
| `walkMinutes` | about {minutes} min walk | ca. {minutes} min Fußweg | cerca de {minutes} min a pé |
| `stopsOnTheWayOne/Many` | {count} stop on the way / {count} stops on the way | {count} Halt unterwegs / {count} Halte unterwegs | {count} parada no caminho / {count} paradas no caminho |

In `pt`, "baldeação" becomes "troca" in the planner's texts (`transferSuggestion`, `noDirectButTransfer`, `noJourneys`, `transferAt`).

- [ ] **Step 1: Write the failing tests**
  - `ribbon.test.ts`: U2 19:57:00–20:03:30, walk 236 s, S25 20:09:18–20:10:54 gives ride 390, walk 236, wait 112, ride 96; without a pathway the whole gap (348) is `walk`; a walk longer than the gap is cut to the gap and no `wait` follows; a direct journey is one ride; a gap of 0 gives neither part.
  - `stopName.test.ts`: `'U Nollendorfplatz (Berlin)' → 'Nollendorfplatz'`, `'S+U Alexanderplatz Bhf (Berlin)' → 'Alexanderplatz'`, `'S Potsdam Hauptbahnhof' → 'Potsdam Hauptbahnhof'`, `'Ulmenstr. (Berlin)' → 'Ulmenstr.'`, `'Bahnhofstr. (Potsdam)'` unchanged; a name that would become empty stays whole; duplicates keep the full name.
  - `JourneyList.test.tsx`: the card shows "Leaves in 6 min", "19:57 – 20:10" and "13 min, 1 change, about 4 min walk, Platform 2"; more than 60 min ahead the times are the headline and no countdown shows; a departed card says "departed (scheduled)"; the accessible name has lines, times, facts and the spoken scheduled countdown; a line without a short name shows its mode in the ribbon; five lines all stay in the ribbon.
  - `StopTimeline.test.tsx`: stops between the ends are inside a closed `<details>` named "3 stops on the way"; a leg without stops between has none; the rest of the text is unchanged.
  - `StationField.test.tsx`: the options and the chosen value show short names; typing "S+U Alex" and "Alex" both still find Alexanderplatz.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Minutes on foot use the rounding of `transferLines` (up, at least 1) and are summed over the transfers; without a single known walk they are left out. Names of *another* stop to board at (`leavesFrom`) stay whole, since the prefix tells them apart. Stored favourites do not change; only what is shown is shortened. Card: no border, radius 18 px, `--lift`; open: 2 px outline in `--action`; headline 24 px. Ribbon parts: `flex: <seconds> 1 0`, rides at least 38 px and able to shrink when there are more than four, walk as dots, wait as a thin line.
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): show each journey with its departure first and a ribbon of its lines`

### Task 4: Home and results

**Files:**
- Create: `src/planner/SearchForm.tsx`, `src/planner/JourneyMapPane.tsx`, `src/planner/JourneyMapPane.test.tsx`
- Modify: `src/planner/PlanView.tsx`, `src/planner/JourneyList.tsx`, `src/planner/JourneyDetail.tsx`, `src/planner/DepartureChooser.tsx`, `src/planner/planner.css`, `src/favorites/FavoriteList.tsx`, `src/favorites/SaveJourney.tsx`, messages
- Test: `PlanView.test.tsx`, `JourneyDetail.test.tsx`, `FavoriteList.test.tsx`, `App.test.tsx`, `plannerCss.test.ts`

**Interfaces:**
- Consumes: `useJourneySearch`, `JourneyCard`, `Icon`.
- Produces: `JourneyMapPane({ item, active }: { item: JourneyItem | null; active: boolean })`: the lazy map, its error boundary and "Hide map"/"Show map", moved from `JourneyDetail`; remembers the choice until reload.
- `JourneyDetail({ item, next, alternatives, actions }: { …; actions?: ReactNode })`: only "if you miss it", stops and actions; rendered inside the open card.
- `PlanView` root carries `data-screen="home" | "results"` (Task 8 adds `"trip"`).

**New texts:** `whereTo` Where to? / Wohin geht’s? / Para onde vamos?; `home` Home / Start / Início; `leaveNow` Leave now / Jetzt losfahren / Sair agora. `favorites` becomes Your journeys / Deine Wege / Seus trajetos.

- [ ] **Step 1: Write the failing tests**
  - Starts on `home` with "Where to?" (`h2`), the form and the saved journeys; no `.planner-map`.
  - Starting a search shows `results` at once; changing a field clears the journeys and stays on `results`; "Home" goes back, cancels a running search, keeps the fields and moves the focus to the "Where to?" title.
  - No map pane content while searching, after an error or without a journey.
  - The first journey is open inside its card (`aria-expanded="true"`), exactly one is open; another card opens in place and the map gets its legs without a second map being created.
  - The notice and the schedule date are present on both screens.
  - "Hide map" is remembered across journeys and across a visit to the radar.
  - Opening a saved journey leads to `results` with the focus on the outcome; "Save and create the way back" stays on `results` with the hint focused.
  - Saved journey: one button opens it (`openFavorite` name), edit and delete are icon buttons with their current names.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Home: centred column of 860 px. Results: `grid-template-columns: minmax(360px, 430px) 1fr`, panel scrolls on its own, map to the edges. Below 860 px: map at the top with 36 % of the height, the panel over it with 20 px corners and the notice at the bottom of the screen; `ONE_COLUMN_QUERY` becomes `(max-width: 859px)`. Opening a card by hand no longer moves the page to a separate detail, so that rule and its tests go. "When" is a button that opens the present choice of now/other time below it; Escape and a click outside close it, with the focus back on the button. The station popup keeps its behaviour.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS and build isolation `passed`.
- [ ] **Step 5: Commit** `feat(web): open calmly and give the results a map to the edge`

### Task 5: The map in light and dark

**Files:**
- Modify: `src/map/mapStyle.ts`, `src/map/JourneyMap.tsx`, `src/planner/routeGeoJson.ts`, `src/planner/StopTimeline.tsx`, `src/planner/modes.ts`, `src/planner/JourneyMapPane.tsx`
- Test: `src/map/JourneyMap.test.tsx`, `src/planner/routeGeoJson.test.ts`, `src/planner/modes.test.ts`

**Interfaces:**
- Produces: `LIGHT_CARTO_STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'`.
- `JourneyMap({ legs, reducedMotion, scheme }: { …; scheme: 'light' | 'dark' })`.
- Line features carry `{ color: lineColor(…), outline: lineOutline(color) }`; `mapLineColor`, `MAP_BACKGROUND` and `APP_BACKGROUND` go.

- [ ] **Step 1: Write the failing tests**
  - Light scheme starts with the light style, dark with the dark one.
  - A change of scheme calls `setStyle(<url>, { diff: false })` once on the same map; the next `style.load` adds source and layers again, does not move the camera, and uses the newest legs. No second map is constructed.
  - A map error between the change and `style.load` shows the existing failure text.
  - Layers in order: outline (9 px), lines (5 px), walk, stops; the U4 has a dark outline, the S25 a white one with its official green.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Dots of the walk and rings of the stops: `#17181c` in light, `#ffffff` in dark. The rail of `StopTimeline` uses the line colour with a 1 px ring in the outline colour. The attribution box of the map stays readable in both schemes.
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): follow light and dark on the journey map`

### Task 6: Later

**Files:**
- Modify: `src/planner/useJourneySearch.ts`, `src/planner/journeyFormat.ts`, `src/planner/JourneyList.tsx`, `src/planner/PlanView.tsx`, messages
- Test: `journeyFormat.test.ts`, `PlanView.test.tsx`

**Interfaces:**
- Produces in `journeyFormat.ts`: `mainJourneys(response, searchedServiceDate): JourneyItem[]` (direct ones, else those with a transfer); `sameJourney(a: JourneyItem, b: JourneyItem): boolean` (service date, trips and departures); `departureAfterLast(items: JourneyItem[]): { serviceDate: string; departureAfter: string }`.
- `nextJourney(response, item, now, more: JourneyItem[] = [])`; `withMissedConnections(item, alternatives: JourneySearchResponse[])`.
- The hook adds `later: JourneyItem[]`, `laterState: 'idle' | 'loading' | 'none' | 'failed'`, `loadLater(): void`.

**New texts:** `later` Later / Später / Mais tarde; `noLater` No later journeys found. / Keine späteren Fahrten gefunden. / Nenhuma viagem mais tarde encontrada.

- [ ] **Step 1: Write the failing tests**
  - `departureAfterLast`: last departure 20:12:00 gives 20:13:00; 24:10:00 of 2026-12-29 gives 2026-12-30 and 00:11:00; 23:59:30 gives the next day at 00:00:00.
  - The button sends that date and time, adds the new cards after the main group, keeps the open journey, the focus and `other_ways` of the first search, and leaves out journeys already shown.
  - Added journeys keep day markers relative to the first searched date, get "if you miss it" and, from a second request with `include_alternatives`, "if you miss the connection".
  - Nothing new, or `service_date_out_of_coverage`: "No later journeys found." and no button. Another failure: the existing `searchFailed` text and the button stays.
  - A changed field, a new search or "Home" while it loads: aborted, and its late answer adds nothing. A second press while loading sends nothing.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** A page adds its direct journeys, or its journeys with a transfer when it has no direct one, whatever the first page had. The minute after the last departure is computed from `gtfsTimeToEpochMs` and `berlinNow`, never from the text of the time.
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): find later journeys without a new search`

### Task 7: The next departure of saved journeys

**Files:**
- Create: `src/favorites/useNextDepartures.ts`, `src/favorites/useNextDepartures.test.tsx`
- Modify: `src/favorites/FavoriteList.tsx`, `src/planner/PlanView.tsx`, `src/planner/journeyFormat.ts`
- Test: `FavoriteList.test.tsx`, `PlanView.test.tsx`

**Interfaces:**
- Produces: `upcomingJourney(response, searchedServiceDate, now): JourneyItem | null`: the first of `mainJourneys` that has not departed.
- Produces: `useNextDepartures({ client, journeys, stations, enabled, now }: { client: Pick<PlannerClient, 'planStationJourneys'>; journeys: FavoriteJourney[]; stations: Station[] | null; enabled: boolean; now: Date }): Map<number, JourneyItem>`, by journey id.
- `FavoriteList` gets `upcoming: Map<number, JourneyItem>`.

- [ ] **Step 1: Write the failing tests**
  - Five saved journeys: four requests, one after the other, in saved order, each for "now" in Berlin; the fifth card has no departure.
  - `enabled` false or a hidden page sends nothing and aborts the running one; enabled again, only the missing ones are asked for.
  - A request that takes more than 5 s is aborted and no other automatic one is sent while the component lives.
  - A failure shows nothing on that card and goes on with the next; `network_unavailable` stops the round. No alert appears.
  - Once the shown departure has passed, the next one of the same answer appears without a request; after the last, one new request is sent; an answer without a journey is not repeated before 5 minutes.
  - A journey with a missing station is skipped. An edited journey is asked for again; a deleted one is dropped.
  - `PlanView`: `enabled` is true only on `home`, while the planner is the open area, no search runs and today is covered; pressing "Find journeys" aborts the automatic request before the search is sent.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** The card shows headline ("Leaves in 6 min"), ribbon, times and facts with the parts of Task 3; without an answer it shows name, stations and lines, as now. Existing `PlanView` tests that count requests with saved journeys use a client whose automatic answers are separate.
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): show when saved journeys leave next`

### Task 8: Trip mode

**Files:**
- Create: `src/planner/tripStep.ts`, `src/planner/tripStep.test.ts`, `src/planner/TripView.tsx`, `src/planner/TripView.test.tsx`
- Modify: `src/planner/PlanView.tsx`, `src/planner/JourneyMapPane.tsx`, `src/App.tsx`, `src/planner/journeyText.ts`, `src/planner/planner.css`, messages
- Test: `PlanView.test.tsx`, `App.test.tsx`

**Interfaces:**
- Produces:
```ts
export type TripStep =
  | { kind: 'board' | 'change'; leg: number; time: string }                  // time: departure of legs[leg]
  | { kind: 'ride'; leg: number; time: string; stopsLeft: number }           // time: arrival of legs[leg]
  | { kind: 'end'; leg: number; time: string }
export function tripStep(item: JourneyItem, now: Date): TripStep
/** From 0 to 1 between the first departure and the last arrival. */
export function tripProgress(item: JourneyItem, now: Date): number
```
- `TripView({ item, onEnd }: { item: JourneyItem; onEnd(): void })`; `item` already has its missed connections. It uses `useNow(5_000)`.
- `PlanView` gets `onTripChange?(running: boolean): void`; `App` hides `SiteHeader` while a trip runs.

**New texts** (en / de / pt):

| Key | en | de | pt |
|---|---|---|---|
| `startTrip` | Start journey | Fahrt starten | Iniciar viagem |
| `endTrip` | End | Beenden | Encerrar |
| `takeLine` | Take the {line} | Nimm die {line} | Pegue a linha {line} |
| `takeBus` | Take bus {line} | Nimm den Bus {line} | Pegue o ônibus {line} |
| `takeTrain` (regional) | Take the {line} | Nimm den Zug {line} | Pegue o trem {line} |
| `takeMode` (no short name) | Board: {line} | Einsteigen: {line} | Embarque: {line} |
| `changeLine` | Change to the {line} | Steig um in die {line} | Troque para a linha {line} |
| `changeBus` | Change to bus {line} | Steig um in den Bus {line} | Troque para o ônibus {line} |
| `changeTrain` | Change to the {line} | Steig um in den Zug {line} | Troque para o trem {line} |
| `changeMode` | Change to: {line} | Umsteigen: {line} | Troque para: {line} |
| `getOffAt` | Get off at {stop} | Steig aus: {stop} | Desça em {stop} |
| `stopsLeftOne` | By the timetable, 1 stop to go | Laut Fahrplan noch 1 Halt | Pelo horário, falta 1 parada |
| `stopsLeftMany` | By the timetable, {count} stops to go | Laut Fahrplan noch {count} Halte | Pelo horário, faltam {count} paradas |
| `arrivalWas` | The arrival was scheduled for {time} | Die Ankunft war für {time} geplant | A chegada estava programada para as {time} |
| `tripNotice` | Countdown by the timetable. We do not use your location or confirm that the service is on time. | Countdown nach Fahrplan. Wir nutzen deinen Standort nicht und können nicht bestätigen, ob die Fahrt pünktlich ist. | Contagem pelo horário programado. Não usamos sua localização nem confirmamos se o trem está no horário. |

- [ ] **Step 1: Write the failing tests**
  - `tripStep` with the U2 + S25 journey of Task 3: 19:56:59 board leg 0; 19:57:00 ride leg 0 with 4 stops left; 20:02:30 ride with 1; 20:03:30 change to leg 1; 20:09:18 ride leg 1; 20:10:54 end. Also a direct journey, one with three lines, and one of the previous service date at 24:40.
  - `TripView`: number and texts for each step in the three languages; the minute of departure says "now"; more than 60 min ahead shows day and time; a bus, a regional train and a line without a short name; the missed-connection text only in `change`; `tripNotice` always.
  - The live region holds only the step's title and sentence, not the minutes.
  - "Start journey" is offered until the last arrival; it focuses the step's title; "End" and Escape give the focus back to the button.
  - `App`: the header is hidden during a trip and back after it.
  - The map is not constructed again when a trip starts or ends; below 860 px it is unmounted during the trip; "Hide map" stays in force.
  - A reloaded station list keeps the trip; when the search is cleared (chosen day dropped), the trip ends without an error.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** Minutes come from `departureCountdown`. Background: `darkenForWhite(lineColor(…))` of the step's leg, white text, count up to 176 px, ribbon in white with a marker at `tripProgress`. The map has no marker for person or train. The map pane keeps its place in the React tree on `results` and `trip`; only the grid changes.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): follow a journey step by step by its timetable`

### Task 9: Copy and calendar

**Files:**
- Create: `src/planner/journeyShare.ts`, `src/planner/journeyShare.test.ts`, `src/planner/JourneyActions.tsx`, `src/planner/JourneyActions.test.tsx`
- Modify: `src/planner/PlanView.tsx`, `src/planner/planner.css`, messages

**Interfaces:**
- Produces: `journeyAsText(item, t, locale): string`; `journeyAsIcs(item, t, locale, stamp: Date, uid: string): string`; `icsFileName(item): string` (`berlin-pulse-2026-12-29-1957.ics`).
- Produces: `JourneyActions({ item, onStart, children })`, with "Start journey", then `children` (save), "Copy" and "Calendar".

**New texts:** `copyJourney` Copy / Kopieren / Copiar; `addToCalendar` Calendar / Kalender / Calendário; `journeyCopied` Journey copied. / Fahrt kopiert. / Viagem copiada.; `copyFailed` Could not copy. / Kopieren nicht möglich. / Não foi possível copiar.

- [ ] **Step 1: Write the failing tests**
  - `journeyAsText` in English is exactly:
```
Nollendorfplatz → Brandenburger Tor
29 December 2026, 19:57 – 20:10
19:57 Nollendorfplatz, Platform 2
U2 → Pankow
20:03 Potsdamer Platz
20:09 Potsdamer Platz
S25 → Hennigsdorf
20:10 Brandenburger Tor
A departure is scheduled, but we cannot confirm the service is running.
```
  - `journeyAsIcs`: CRLF line ends; `DTSTART:20261229T185700Z`, `DTEND:20261229T191054Z`; the given `UID` and `DTSTAMP`; `\`, `;`, `,` and line breaks escaped; lines folded at 75 bytes without cutting a character ("Schönhauser Allee"); no `VALARM`. A journey of 2026-12-29 at 24:40 starts at `20261229T234000Z`.
  - `JourneyActions`: copies the text and announces it; missing or refusing `navigator.clipboard` says "Could not copy."; "Calendar" builds a `text/calendar;charset=utf-8` file, clicks a link with the file name and revokes its URL; nothing is written to storage.
- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement.** `uid` comes from `crypto.randomUUID()`. The message of an action is a `role="status"` that empties when another journey opens.
- [ ] **Step 4: Run** `npm test`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): copy a journey or add it to a calendar`

### Task 10: Whole-site checks and documents

**Files:**
- Modify: `src/ui/siteLanguage.test.tsx`, `src/planner/plannerCss.test.ts`, `src/planner/planner.css`
- Modify: `docs/superpowers/specs/2026-12-29-site-redesign-design.md` (state and results), `docs/superpowers/specs/2026-12-28-web-planner-design.md` (note at the top: screens replaced by the new design)

- [ ] **Step 1: Extend the tests.** `siteLanguage` walks home, results with an open journey, and trip mode in the three languages without English leftovers, GTFS ids or technical words. `plannerCss`: no `backdrop-filter`, no font under 12 px, every control at least 44 px high, all transitions and animations off under `prefers-reduced-motion: reduce`, no colour outside `theme.css` except those of the map's attribution and focus ring.
- [ ] **Step 2: Remove what is unused:** old classes in `planner.css`, message keys and exports without a user.
- [ ] **Step 3: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS, build isolation `passed`.
- [ ] **Step 4: One real check over HTTP** with the local planner, only if it already runs on 8012: parse a journey answer with `plannerClient`, then build the ribbon, text and `.ics` from it in Node. Do not stop or restart the user's service.
- [ ] **Step 5: Write the results in the design,** including that nobody has seen the screens, and commit `docs: record the checks of the new planner site`
