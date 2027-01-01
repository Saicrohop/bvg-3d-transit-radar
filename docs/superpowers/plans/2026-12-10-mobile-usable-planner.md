# Berlin Pulse — Planejador mobile utilizável (Etapa 2B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tornar o app Expo utilizável sem `stop_id`: seletor por estação, "Agora"/data/hora sem digitação, contagem regressiva programada, detalhe com mapa MapLibre 2D e linha do tempo, interface en/de/pt.

**Architecture:** O serviço FastAPI loopback-only ganha uma lista de estações agrupadas por área DHID, busca por estação, `path_stops` com coordenadas e aquecimento do índice no startup. O app baixa a lista de estações uma vez, filtra localmente, consulta por estação e mostra resultados/detalhe com MapLibre nativo sobre o estilo Carto Dark Matter.

**Tech Stack:** Python 3.14 + FastAPI + pytest; Expo SDK 58 / React Native 0.88 (New Architecture) + TypeScript + jest-expo + @testing-library/react-native; `@maplibre/maplibre-react-native`; `@react-native-community/datetimepicker`.

**Spec:** `docs/superpowers/specs/2026-12-10-mobile-usable-planner-design.md` (aprovado 2026-12-10). Contrato atual: `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md`.

## Global Constraints

- Branch `feat/mobile-usable-planner`. **Nunca** `git add .`; stage só os caminhos da tarefa. Nunca `git push`. Não tocar `AGENTS.md`, `mission-control-dashboard.html`, nem arquivos não rastreados de outras frentes.
- Sem browser, screenshot, WebGL ou GPU no host. Mapa testado só com mock em jest; inspeção visual é do usuário no aparelho.
- Serviço: bind `127.0.0.1:8012`, `access_log=False`, sem docs/OpenAPI, sem `create_app()`, sem GTFS-RT/DB/rede externa. Não registrar corpos de requisição.
- Cleartext Android só para `localhost`. Nenhuma permissão nova; location permissions bloqueadas.
- Sem GPS, histórico, favoritos, analytics, cache em disco de buscas/estações.
- Toda viagem `operation_confirmed=false`. Aviso sempre visível. Textos:
  - en: `A departure is scheduled, but we cannot confirm the service is running.`
  - de: `Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.`
  - pt (literal aprovado): `Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.`
- Idioma: inglês padrão e fallback; `de*` → alemão; `pt*` → português.
- Fuso `Europe/Berlin` para "Agora", datas e contagem, independente do fuso do aparelho.
- Contagem: só data de hoje (Berlim) e partida em [agora, agora+60 min]; "em N min" com N arredondado para baixo; 0 → "agora"; passada → "partiu (programado)"; atualiza a cada 30 s; pausa em background.
- Modo pelo `route_type`, nunca pelo nome curto: 400→`u_bahn`, 109→`s_bahn`, 900→`tram`, 3/700→`bus`, 2/100/106→`regional`, 4/1000→`ferry`, outros→`other`.
- Estilo do mapa: `https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json`; atribuição `© OpenStreetMap contributors © CARTO` visível.
- UI: alvos de toque ≥ 48 dp, contraste WCAG AA sobre o fundo escuro, rótulos de acessibilidade completos; sem logotipos ou identidade visual BVG/VBB; nenhum `stop_id` visível na interface.
- Orçamentos: `/stations` ≤ 1,5 MB gzip no snapshot real; p95 da consulta por estação ≤ 2 s após aquecimento.
- Comandos: Python `./.venv/Scripts/python.exe -m pytest --override-ini addopts= -q <arquivos>` na raiz; mobile `npx jest <caminho>` e `npm run typecheck` em `mobile/`. Testes contra o snapshot real só com `BVG_PLANNER_REAL_SNAPSHOT=1` (pulados sem a variável).

## Review Focus

1. **Hermes sem fuso IANA completo:** `berlinNow` no aparelho pode cair no fuso local se `Intl` não suportar `Europe/Berlin`. Esperado: hora de Berlim correta com aparelho em `America/Sao_Paulo` e na troca de horário de verão → teste na Task 7, e na Task 13 o agente confere no aparelho que "Agora" bate com a hora de Berlim.
2. **Serviço iniciando ou desligado:** com aquecimento de ~75 s, o app pode abrir antes do serviço aceitar conexões. Esperado: mensagem "Planejador local indisponível…" e botão tentar de novo, nunca tela vazia → teste na Task 6 (erro de rede → `network_unavailable`) e na Task 12 (retry da lista).
3. **Horários ≥ 24:00 perto da meia-noite:** "Agora" às 23:58 e partida `24:05:00` do mesmo dia de serviço. Esperado: "em 7 min" → teste na Task 7.
4. **Busca por nome "limpo":** digitar `alexanderplatz` precisa trazer `S+U Alexanderplatz Bhf (Berlin)` antes de "Alexanderstr." → teste na Task 8.
5. **Troca rápida de seleção:** mudar estação/horário com consulta em voo não pode exibir resultado antigo → teste na Task 12.

---

## File Structure

**Python (`src/bvg_radar/planning/`)**
- `modes.py` (novo): `route_mode()`.
- `local_gtfs.py` (mod): `RouteDetails`, `StopRecord`, `ScheduledPathStop`; coordenadas em `_Stop`; `warm_up`, `route_details`, `stop_records`, `served_route_ids_by_stop`, `*_between`, `scheduled_path`.
- `stations.py` (novo): agrupamento DHID e linhas por estação.
- `api.py` (mod): `/stations`, consulta por estação, campos aditivos, gzip, aquecimento via lifespan.
- `serve.py` (mod): `warm_on_startup=True`.
- Testes: `tests/test_planning_modes.py`, `tests/test_planning_stations.py` (novos); `tests/test_local_gtfs_planner.py`, `tests/test_planning_api.py`, `tests/test_planning_serve.py` (mod); `tests/test_planning_real_snapshot.py` (novo, opt-in).

**Mobile (`mobile/`)**
- `src/types/planner.ts`, `src/api/plannerClient.ts` (mod).
- `src/i18n/` (novo): `index.tsx`, `messages/en.ts`, `messages/de.ts`, `messages/pt.ts`.
- `src/time/berlinTime.ts`, `src/time/useNow.ts` (novos).
- `src/stations/searchStations.ts` (novo).
- `src/theme/modes.ts` (novo).
- `src/components/StationPicker.tsx`, `DepartureChooser.tsx`, `JourneyList.tsx`, `ScheduleNotice.tsx`, `RouteMap.tsx`, `StopTimeline.tsx` (novos); `src/map/routeGeoJson.ts`, `src/map/mapStyle.ts` (novos).
- `src/screens/PlanJourneyScreen.tsx` (reescrito), `src/screens/JourneyDetailScreen.tsx` (novo), `App.tsx` (mod).
- Removidos ao final: `src/components/StopSearchField.tsx`, `src/screens/JourneyResultsScreen.tsx` e seus testes.
- `test/mocks/maplibre.tsx`, `test/mocks/datetimepicker.tsx` (novos); `package.json` (jest `moduleNameMapper`), `app.json`.

---

### Task 1: Modo, rotas, coordenadas e aquecimento no planner

**Files:**
- Create: `src/bvg_radar/planning/modes.py`, `tests/test_planning_modes.py`
- Modify: `src/bvg_radar/planning/local_gtfs.py` (`_Stop`, `_load_routes`, `_load_stops`, novos métodos públicos)
- Test: `tests/test_local_gtfs_planner.py`

**Interfaces:**
- Produces:
  - `route_mode(route_type: int | None) -> str` (valores do Global Constraints).
  - `RouteDetails(route_id: str, short_name: str | None, route_type: int | None, color: str | None)` — `color` como `"#RRGGBB"` maiúsculo, ou `None` se vazio/inválido.
  - `StopRecord(stop_id: str, name: str, location_type: int, parent_station: str | None, lat: float | None, lon: float | None)`.
  - `LocalGtfsSchedulePlanner.warm_up() -> None`; `.route_details(route_id: str) -> RouteDetails`; `.stop_records() -> tuple[StopRecord, ...]`; `.served_route_ids_by_stop() -> Mapping[str, frozenset[str]]` (só eventos com `pickup_type` 0 ou `drop_off_type` 0; calculado uma vez e reutilizado).

- [ ] **Step 1: Write the failing tests**

```python
# tests/test_planning_modes.py
@pytest.mark.parametrize("route_type,mode", [(400, "u_bahn"), (109, "s_bahn"), (900, "tram"),
    (3, "bus"), (700, "bus"), (2, "regional"), (100, "regional"), (106, "regional"),
    (4, "ferry"), (1000, "ferry"), (1100, "other"), (None, "other")])
def test_route_mode_maps_extended_types(route_type, mode):
    assert route_mode(route_type) == mode
```

Em `tests/test_local_gtfs_planner.py` (estender o fixture `_write_gtfs` com `route_type`, `route_color`, `stop_lat`, `stop_lon`):
- `test_route_details_exposes_type_and_normalised_color`: rota com `route_color="ff0000"` → `RouteDetails(..., route_type=400, color="#FF0000")`; rota com cor vazia → `color is None`; rota com `"zz12"` → `color is None`.
- `test_stop_records_include_coordinates`: `S1` com `52.5,13.4` → `StopRecord(lat=52.5, lon=13.4)`; stop sem coordenadas → `None`; `stop_lat="91"` → `LocalGtfsDataError`.
- `test_served_route_ids_by_stop_ignores_no_pickup_no_dropoff`: evento com `pickup_type=1` e `drop_off_type=1` não conta; `S1` servido por `R1` → `{"R1"}`.
- `test_warm_up_builds_index_once`: após `warm_up()`, `planner._stop_time_index is not None`; segunda chamada não relê (monkeypatch em `_load_stop_time_index` conta 1 chamada).

- [ ] **Step 2: Run and verify they fail** — `... -q tests/test_planning_modes.py tests/test_local_gtfs_planner.py` → FAIL (`ImportError`/`AttributeError`).

- [ ] **Step 3: Implement** — `modes.py` com dicionário fixo; em `local_gtfs.py` guardar `RouteDetails` num dict separado (`self._route_details`) sem mudar `self._routes`; `_Stop` ganha `lat`/`lon` validados (−90..90 / −180..180). `warm_up` chama `_ensure_stop_time_index()`. `served_route_ids_by_stop` percorre `_TripTimeColumns` uma vez sob `_index_lock`.

- [ ] **Step 4: Run and verify they pass** — mesmo comando + suíte completa do planner → PASS.

- [ ] **Step 5: Commit** — `git add src/bvg_radar/planning/modes.py src/bvg_radar/planning/local_gtfs.py tests/test_planning_modes.py tests/test_local_gtfs_planner.py` → `feat(planning): expose route modes, stop coordinates and index warm-up`.

### Task 2: Diretório de estações por área DHID

**Files:**
- Create: `src/bvg_radar/planning/stations.py`, `tests/test_planning_stations.py`

**Interfaces:**
- Consumes: `StopRecord`, `RouteDetails`, `route_mode` (Task 1).
- Produces:
  - `station_area_id(stop_id: str) -> str` — se casar `^[a-z]{2}:\d+:\d+` retorna as três primeiras partes separadas por `:`; senão o próprio `stop_id`.
  - `StationLine(short_name: str, mode: str, color: str | None)`; `Station(station_id: str, name: str, child_stop_ids: tuple[str, ...], lines: tuple[StationLine, ...])`.
  - `build_station_directory(stops: Iterable[StopRecord], served_route_ids_by_stop: Mapping[str, frozenset[str]], route_details: Callable[[str], RouteDetails]) -> tuple[Station, ...]` ordenado por nome normalizado (casefold).

- [ ] **Step 1: Write the failing tests** (dados em memória, sem arquivos):
- `test_area_id_groups_platform_bus_and_replacement_stop`: `de:11000:900056102::4`, `::10` e o pai `de:11000:900056102` → mesmo `station_area_id`; `"000300720003"` → ele mesmo.
- `test_station_uses_parent_name_and_only_served_boardable_children`: grupo com pai "U Nollendorfplatz", filhos `::4` (servido), `::10` (servido), `::12_G` (sem serviço) → `name == "U Nollendorfplatz"`, `child_stop_ids == ("de:11000:900056102::10", "de:11000:900056102::4")`.
- `test_group_without_parent_uses_most_frequent_child_name` (empate → menor lexicograficamente).
- `test_group_without_any_served_child_is_omitted`.
- `test_lines_distinguish_mode_and_dedupe`: rotas "U2" tipo 400 e "U2" tipo 700 → duas `StationLine` (`u_bahn`, `bus`); mesma linha em duas plataformas aparece uma vez; ordem por modo (`u_bahn, s_bahn, tram, bus, regional, ferry, other`) e nome natural ("M10" antes de "M19", "100" antes de "187").
- `test_line_without_short_name_is_omitted`: `short_name=None` → nenhuma `StationLine` para essa rota (não exibir chip vazio).

- [ ] **Step 2: Verify fail** → `ModuleNotFoundError`.
- [ ] **Step 3: Implement** `stations.py` (funções puras, sem I/O).
- [ ] **Step 4: Verify pass.**
- [ ] **Step 5: Commit** — `feat(planning): group boardable stops into DHID station areas`.

### Task 3: Consulta entre conjuntos de plataformas

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py` (`find_direct_journeys`, `find_earliest_journey`)
- Test: `tests/test_local_gtfs_planner.py`, `tests/test_planning_real_snapshot.py` (novo)

**Interfaces:**
- Produces:
  - `find_direct_journeys_between(*, origin_stop_ids: Sequence[str], destination_stop_ids: Sequence[str], service_date: date, departure_after: str, limit: int = 5) -> tuple[DirectScheduledJourney, ...]`
  - `find_earliest_journey_between(*, origin_stop_ids: Sequence[str], destination_stop_ids: Sequence[str], service_date: date, departure_after: str) -> ScheduledJourney | None`
  - Os métodos de parada única passam a delegar com tuplas de um elemento (comportamento e testes atuais inalterados).
- Regras: conjuntos vazios ou com interseção → `ValueError`; cada ID validado por `_boardable_stop`; resultado ordenado por partida, uma entrada por `trip_id` (a partida mais cedo), respeitando `limit`.

- [ ] **Step 1: Write the failing tests**
- `test_between_single_ids_matches_existing_methods`: para o fixture atual, `find_direct_journeys_between(("S1",), ("S3",), ...) == find_direct_journeys(origin_stop_id="S1", destination_stop_id="S3", ...)`; idem earliest.
- `test_between_merges_platforms_sorted_by_departure`: origem `("S1", "S5")`, destino `("S3", "S4")` → partidas de ambas plataformas, ordenadas, `len <= limit`, sem `trip_id` repetido.
- `test_between_rejects_overlapping_or_empty_sets` → `ValueError`.
- `test_earliest_between_starts_from_any_origin_platform`: chegada mais cedo vem da plataforma alternativa.
- Opt-in `tests/test_planning_real_snapshot.py::test_station_query_p95_under_two_seconds`: com `BVG_PLANNER_REAL_SNAPSHOT=1`, planner do `data/gtfs-static/GTFS`, `warm_up()`, filhos das áreas `de:11000:900056102` e `de:11000:900100003` (via `build_station_directory`), 20 consultas em horários 06:00–22:00 de 2026-12-15 → p95 ≤ 2,0 s e pelo menos uma viagem U2.

- [ ] **Step 2: Verify fail.**
- [ ] **Step 3: Implement** — preferir uma passada multi-fonte sobre o índice (`origin_by_trip`/`destination_by_trip` aceitando vários stops; labels iniciais para todas as origens) em vez de iterar combinações.
- [ ] **Step 4: Verify pass** — suíte do planner; depois `BVG_PLANNER_REAL_SNAPSHOT=1 ... tests/test_planning_real_snapshot.py` → PASS com p95 impresso.
- [ ] **Step 5: Commit** — `feat(planning): search journeys between sets of platforms`.

### Task 4: Paradas atravessadas (`scheduled_path`)

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py`
- Test: `tests/test_local_gtfs_planner.py`

**Interfaces:**
- Produces:
  - `ScheduledPathStop(stop_id: str, stop_name: str, lat: float | None, lon: float | None, arrival_time: str, departure_time: str)`.
  - `scheduled_path(*, trip_id: str, from_stop_id: str, to_stop_id: str, departure_time: str) -> tuple[ScheduledPathStop, ...]` — embarque é o evento do `trip_id` em `from_stop_id` com essa partida; percorre até o **primeiro** `to_stop_id` posterior; inclui as duas pontas.

- [ ] **Step 1: Write the failing tests**
- `test_scheduled_path_includes_endpoints_in_sequence_order`: `[p.stop_id for p in path] == ["S1", "S2", "S3"]`, horários formatados como no planner.
- `test_scheduled_path_on_loop_trip_uses_matching_departure`: trip que passa duas vezes em `S1`; `departure_time` da segunda passagem → caminho começa na segunda.
- `test_scheduled_path_unknown_trip_or_stop_raises_value_error`.

- [ ] **Step 2–4:** falha → implementar sobre `_TripTimeColumns` (após `_ensure_stop_time_index`) → passa.
- [ ] **Step 5: Commit** — `feat(planning): expose the scheduled stops of a journey leg`.

### Task 5: API — `/stations`, consulta por estação, campos aditivos, aquecimento

**Files:**
- Modify: `src/bvg_radar/planning/api.py`, `src/bvg_radar/planning/serve.py`, `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md`
- Test: `tests/test_planning_api.py`, `tests/test_planning_serve.py`, `tests/test_planning_real_snapshot.py`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces (HTTP):
  - `create_planner_app(gtfs_directory=..., manifest_path=None, *, warm_on_startup: bool = False)` — com `True`, um lifespan carrega catálogo, planner, `warm_up()` e diretório de estações antes de aceitar conexões. `GZipMiddleware(minimum_size=1024)`.
  - `GET /api/planner/stations` → `{"snapshot": {schedule_hash, downloaded_at, calendar_min_date, calendar_max_date}, "stations": [{"station_id", "name", "child_stop_ids": [...], "lines": [{"short_name", "mode", "color"}]}]}`; cache em memória por `schedule_hash`.
  - `POST /api/planner/journeys` aceita **ou** `origin_stop_id`/`destination_stop_id` **ou** `origin_station_id`/`destination_station_id` (exatamente um por lado; misturar lados é permitido). Estação desconhecida → `404 stop_not_found`. Ambos/nenhum num lado → `422 invalid_request`.
  - Cada item de `direct_journeys` e cada `legs[]` ganha `route_mode`, `route_color` (nullable) e `path_stops: [{stop_id, stop_name, lat, lon, arrival_time, departure_time}]`. Campos existentes inalterados.
- `serve.py`: `create_planner_app(warm_on_startup=True)`; bind e `access_log=False` inalterados.

- [ ] **Step 1: Write the failing tests**
- `test_stations_endpoint_groups_by_area_and_reports_snapshot`.
- `test_stations_response_is_gzipped_when_requested` (`Accept-Encoding: gzip` → `content-encoding: gzip`).
- `test_journeys_by_station_returns_platform_codes_and_path_stops`: `origin_platform_code` presente; `path_stops[0].stop_id == origin_stop_id`; `path_stops[-1].stop_id == destination_stop_id`; `route_mode == "u_bahn"` para rota 400.
- `test_journeys_rejects_stop_and_station_on_same_side` → 422 `invalid_request`; `test_journeys_unknown_station_is_404`.
- `test_existing_stop_id_requests_unchanged`: o teste atual de resposta continua passando, agora com os campos novos presentes.
- `test_planner_app_warms_before_serving` (em `test_planning_serve.py`): `TestClient(create_planner_app(dir, warm_on_startup=True))` como context manager → `warm_up` chamado uma vez antes da primeira requisição (monkeypatch).
- `test_serve_uses_loopback_and_warm_startup`: `uvicorn.run` monkeypatched recebe `host="127.0.0.1"`, `port=8012`, `access_log=False`, e a app foi criada com `warm_on_startup=True`.
- Opt-in real: `test_stations_payload_under_budget` → `len(gzip.compress(body)) <= 1_500_000` e `de:11000:900056102` com linha `U2` modo `u_bahn`.

- [ ] **Step 2: Verify fail.**
- [ ] **Step 3: Implement** — validação por `model_validator` no `_JourneyRequest`; resolução estação → `child_stop_ids` pelo diretório; serialização via helpers existentes acrescidos dos campos.
- [ ] **Step 4: Verify pass** — suíte completa de planejamento + opt-in real.
- [ ] **Step 5: Update contract doc** — seções novas para `/stations`, IDs de estação, `route_mode`, `route_color`, `path_stops`, gzip e aquecimento (aditivo, ainda loopback-only, sem versionamento).
- [ ] **Step 6: Commit** — `feat(planning): station list, station journeys and path stops in planner API` (stage api.py, serve.py, os três testes e o contrato).

### Task 6: Tipos e cliente mobile

**Files:**
- Modify: `mobile/src/types/planner.ts`, `mobile/src/api/plannerClient.ts`
- Test: `mobile/src/api/__tests__/plannerClient.test.ts`, fixtures em `mobile/src/api/__tests__/fixtures/`

**Interfaces:**
- Produces (TS):
  - `type TransitMode = 'u_bahn' | 's_bahn' | 'tram' | 'bus' | 'regional' | 'ferry' | 'other'`
  - `StationLine { short_name: string; mode: TransitMode; color: string | null }`; `Station { station_id; name; child_stop_ids: string[]; lines: StationLine[] }`
  - `StationListResponse { snapshot: SnapshotMetadata & { calendar_min_date: string; calendar_max_date: string }; stations: Station[] }`
  - `PathStop { stop_id; stop_name; lat: number | null; lon: number | null; arrival_time; departure_time }`
  - `ScheduledJourney` e `ScheduledLeg` ganham `route_mode: TransitMode; route_color: string | null; path_stops: PathStop[]`.
  - `StationJourneySearchRequest { origin_station_id; destination_station_id; service_date; departure_after; direct_limit }`
  - `PlannerClient.getStations(): Promise<StationListResponse>` (GET); `PlannerClient.planStationJourneys(request: StationJourneySearchRequest): Promise<JourneySearchResponse>`.
  - Falha de rede (transport rejeita) → `PlannerApiError('network_unavailable', ..., 0)`.

- [ ] **Step 1: Write the failing tests** — `getStations parses stations and rejects a line with unknown mode`; `planStationJourneys posts station ids and parses path_stops`; `transport rejection becomes network_unavailable`; parser rejeita `path_stops` sem `stop_id`.
- [ ] **Step 2: Verify fail** — `npx jest src/api` → FAIL.
- [ ] **Step 3: Implement** — estender os parsers existentes (mesmo estilo de validação defensiva).
- [ ] **Step 4: Verify pass** + `npm run typecheck` (as telas antigas podem exigir ajustes de tipo mínimos; não mudar comportamento delas).
- [ ] **Step 5: Commit** — `feat(mobile): station list and station journey client`.

### Task 7: i18n, horário de Berlim e contagem regressiva

**Files:**
- Create: `mobile/src/i18n/index.tsx`, `mobile/src/i18n/messages/{en,de,pt}.ts`, `mobile/src/time/berlinTime.ts`, `mobile/src/time/useNow.ts`
- Test: `mobile/src/i18n/__tests__/i18n.test.tsx`, `mobile/src/time/__tests__/berlinTime.test.ts`, `mobile/src/time/__tests__/useNow.test.tsx`

**Interfaces:**
- Produces:
  - `type Locale = 'en' | 'de' | 'pt'`; `resolveLocale(tag: string | undefined): Locale`; `type MessageKey = keyof typeof en`; `createTranslator(locale: Locale): (key: MessageKey, params?: Record<string, string | number>) => string` (fallback `en`, nunca a chave crua); `I18nProvider({ locale?, children })` (padrão: `Intl.DateTimeFormat().resolvedOptions().locale`); `useI18n(): { t, locale }`.
  - Chaves usadas pelas tarefas seguintes (nomes fixos): `scheduleNotice`, `snapshotLine`, `from`, `to`, `swap`, `now`, `otherTime`, `today`, `tomorrow`, `findJourneys`, `searching`, `searchStation`, `noStationMatch`, `stationsUnavailable`, `retry`, `inMinutes`, `departingNow`, `departed`, `directJourneys`, `transferSuggestion`, `transferSuggestionNote`, `noDirectButTransfer`, `noJourneys`, `outOfCoverage`, `nowOutOfCoverage`, `plannerUnavailable`, `unsupportedService`, `scheduleUnavailable`, `platform`, `transferAt`, `scheduledGap`, `back`, `mapAttribution`.
  - `berlinNow(now: Date): { serviceDate: string; time: string }` (`HH:MM`).
  - `addDays(serviceDate: string, days: number): string`.
  - `gtfsTimeToEpochMs(serviceDate: string, gtfsTime: string): number` — regra GTFS "meio-dia menos 12 h" do dia de serviço em Berlim.
  - `type Countdown = { kind: 'minutes'; minutes: number } | { kind: 'now' } | { kind: 'departed' } | { kind: 'none' }`; `departureCountdown(now: Date, serviceDate: string, departureTime: string): Countdown`.
  - `useNow(intervalMs = 30_000): Date` — para com `AppState` diferente de `active` e retoma ao voltar.

- [ ] **Step 1: Write the failing tests**
- `resolveLocale('de-DE') === 'de'`, `('pt-BR') === 'pt'`, `('fr-FR') === 'en'`, `(undefined) === 'en'`.
- `scheduleNotice` em cada idioma é exatamente o texto do Global Constraints; chave ausente em `de` cai para o inglês.
- `berlinNow(new Date('2026-12-10T22:30:00Z'))` → `{ serviceDate: '2026-12-10', time: '23:30' }` rodando com `process.env.TZ='America/Sao_Paulo'`; `2026-12-10T23:30:00Z` → `'2026-12-11'`, `'00:30'`; `2027-03-28T00:59:00Z` → `'01:59'`, `2027-03-28T01:00:00Z` → `'03:00'`.
- `departureCountdown(new Date('2026-12-10T22:58:00Z'), '2026-12-10', '24:05:00')` → `{ kind: 'minutes', minutes: 7 }` (Review Focus 3); +61 min → `none`; outra data → `none`; mesmo minuto → `now`; 1 min atrás → `departed`; 5 min 59 s → `minutes: 5`.
- `useNow` com fake timers: avança a cada 30 s; `AppState` → `background` para os ticks.

- [ ] **Step 2–4:** falha → implementar com `Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', ... })` → passa.
- [ ] **Step 5: Commit** — `feat(mobile): localisation, Berlin time and scheduled countdown`.

### Task 8: Busca local de estações e cores por modo

**Files:**
- Create: `mobile/src/stations/searchStations.ts`, `mobile/src/theme/modes.ts`
- Test: `mobile/src/stations/__tests__/searchStations.test.ts`, `mobile/src/theme/__tests__/modes.test.ts`

**Interfaces:**
- Produces:
  - `normalizeStationName(name: string): string` — casefold; remove diacríticos; `ß→ss`; remove prefixos `S+U `, `S `, `U ` e o sufixo ` (Berlin)`; colapsa espaços.
  - `searchStations(stations: Station[], query: string, limit = 200): Station[]` — query vazia → todas por nome normalizado; senão prefixo antes de substring, depois nome normalizado.
  - `MODE_COLORS: Record<TransitMode, string>` (paleta própria, contraste AA sobre o fundo escuro, sem cores/identidade BVG); `lineColor(mode: TransitMode, routeColor: string | null): string`; `MODE_ORDER: TransitMode[]`.

- [ ] **Step 1: Write the failing tests** — `'alexanderplatz'` coloca `S+U Alexanderplatz Bhf (Berlin)` antes de `Alexanderstr. (Berlin)` (Review Focus 4); `'strasse'` casa `Straße`; `'é'`/`'e'` equivalentes; query vazia devolve todas ordenadas; `limit` respeitado. `lineColor('u_bahn', '#FF0000') === '#FF0000'`; `lineColor('bus', null) === MODE_COLORS.bus`.
- [ ] **Step 2–4:** falha → implementar → passa.
- [ ] **Step 5: Commit** — `feat(mobile): local station search and mode colours`.

### Task 9: `StationPicker` e `DepartureChooser`

**Files:**
- Create: `mobile/src/components/StationPicker.tsx`, `mobile/src/components/DepartureChooser.tsx`, `mobile/test/mocks/datetimepicker.tsx`
- Modify: `mobile/package.json` (dep + jest `moduleNameMapper`)
- Test: `mobile/src/components/__tests__/StationPicker.test.tsx`, `mobile/src/components/__tests__/DepartureChooser.test.tsx`

**Interfaces:**
- Consumes: `Station`, `searchStations`, `lineColor`, `useI18n`, `berlinNow`, `addDays`.
- Produces:
  - `StationPicker({ label: string; stations: Station[] | null; loadError: boolean; onRetry(): void; selected?: Station; onSelect(station: Station): void })` — campo mostra nome + chips de linha; tocar abre `Modal` em tela cheia com `TextInput` focado e `FlatList` virtualizada; escolher fecha o modal. Nenhum `stop_id` visível.
  - `type DepartureChoice = { kind: 'now' } | { kind: 'at'; serviceDate: string; time: string }`
  - `DepartureChooser({ coverage: { min: string; max: string }; value: DepartureChoice; onChange(value: DepartureChoice): void; now: Date })` — chips "Agora"/"Outro horário"; faixa horizontal de dias de hoje até `coverage.max` (dias fora da cobertura desabilitados); hora pelo `@react-native-community/datetimepicker` em modo 24 h; sem campo de texto.

- [ ] **Step 1: Install dep** — em `mobile/`: `npx expo install @react-native-community/datetimepicker`; mock em `test/mocks/datetimepicker.tsx` mapeado no jest.
- [ ] **Step 2: Write the failing tests** — abrir picker mostra estações sem digitar; digitar filtra; tocar fecha o modal e chama `onSelect`; erro de carga mostra `stationsUnavailable` + botão `retry` que chama `onRetry`; `DepartureChooser` inicia em `now`; escolher "amanhã" + 18:30 emite `{ kind: 'at', serviceDate: <amanhã>, time: '18:30' }`; dia após `coverage.max` está `disabled`.
- [ ] **Step 3–5:** falha → implementar → passa; `npm run typecheck`.
- [ ] **Step 6: Commit** — `feat(mobile): station picker and departure chooser` (inclui `package.json`, `package-lock.json`, mock).

### Task 10: Lista de resultados e aviso

**Files:**
- Create: `mobile/src/components/JourneyList.tsx`, `mobile/src/components/ScheduleNotice.tsx`
- Test: `mobile/src/components/__tests__/JourneyList.test.tsx`, `mobile/src/components/__tests__/ScheduleNotice.test.tsx`

**Interfaces:**
- Consumes: `JourneySearchResponse`, `departureCountdown`, `lineColor`, `useI18n`.
- Produces:
  - `type JourneyItem = { kind: 'direct'; journey: ScheduledJourney } | { kind: 'transfer'; suggestion: TransferSuggestion }`
  - `JourneyList({ response: JourneySearchResponse; now: Date; onOpen(item: JourneyItem): void })` — diretas por partida; card: chip da linha, headsign, plataforma de embarque, `HH:MM → HH:MM`, duração, contagem; sugestão com troca só se `legs.length > 1`, rotulada `transferSuggestionNote`; vazio com causa (`noDirectButTransfer` / `noJourneys`, que diz que isso não indica cancelamento). Horários ≥ 24:00 exibem `+1`.
  - `ScheduleNotice({ snapshot; compact: boolean })` — `scheduleNotice` sempre; compacto mostra hash com 8 caracteres + data; completo mostra hash inteiro.

- [ ] **Step 1: Write the failing tests** — card mostra "em 3 min" com `now` 3 min antes; `departed` esmaecido; sugestão de uma perna não aparece; vazio com sugestão mostra `noDirectButTransfer`; aviso presente em en/de/pt; rótulo acessível "departs in 5 minutes, scheduled time".
- [ ] **Step 2–4:** falha → implementar → passa.
- [ ] **Step 5: Commit** — `feat(mobile): journey list with scheduled countdown`.

### Task 11: Mapa MapLibre, linha do tempo e detalhe

**Files:**
- Create: `mobile/src/map/mapStyle.ts`, `mobile/src/map/routeGeoJson.ts`, `mobile/src/components/RouteMap.tsx`, `mobile/src/components/StopTimeline.tsx`, `mobile/src/screens/JourneyDetailScreen.tsx`, `mobile/test/mocks/maplibre.tsx`
- Modify: `mobile/package.json`, `mobile/app.json`
- Test: `mobile/src/map/__tests__/routeGeoJson.test.ts`, `mobile/src/screens/__tests__/JourneyDetailScreen.test.tsx`

**Interfaces:**
- Consumes: `JourneyItem`, `PathStop`, `lineColor`, `ScheduleNotice`, `useI18n`.
- Produces:
  - `CARTO_DARK_STYLE_URL` (valor do Global Constraints).
  - `type MapLeg = { mode: TransitMode; color: string | null; path: PathStop[] }`; `journeyItemToMapLegs(item: JourneyItem): MapLeg[]`.
  - `buildRouteGeoJson(legs: MapLeg[]): FeatureCollection` — uma `LineString` por perna (só paradas com coordenadas; perna com < 2 pontos é omitida) com `properties.color`; `Point`s com `properties.role` `'origin' | 'destination' | 'transfer' | 'stop'`.
  - `routeBounds(legs: MapLeg[]): [[number, number], [number, number]] | null` (`[[west, south], [east, north]]`).
  - `RouteMap({ legs: MapLeg[] })`; `StopTimeline({ item: JourneyItem })`; `JourneyDetailScreen({ item: JourneyItem; snapshot: JourneySearchResponse['snapshot']; onBack(): void })` — mapa na metade superior, linha do tempo rolável, `ScheduleNotice` completo, sem botão/ponto de localização.

- [ ] **Step 1: Compatibility gate** — `npx expo install @maplibre/maplibre-react-native`; confirmar no changelog/README da versão instalada suporte a Expo SDK 58, RN 0.88 e New Architecture, e o nome do config plugin. **Se não houver versão compatível, parar e reportar ao usuário** (design §10).
- [ ] **Step 2: Config** — `app.json`: adicionar o plugin do MapLibre; em `android.blockedPermissions` acrescentar `android.permission.ACCESS_FINE_LOCATION`, `android.permission.ACCESS_COARSE_LOCATION`, `android.permission.ACCESS_BACKGROUND_LOCATION`. Mock jest em `test/mocks/maplibre.tsx` (componentes viram `View` com `testID`s e repassam props).
- [ ] **Step 3: Write the failing tests** — `buildRouteGeoJson` com duas pernas → 2 `LineString` com as cores de `lineColor`, pontos `origin`/`transfer`/`destination` nas posições certas; parada sem coordenada é pulada; `routeBounds` correto e `null` sem coordenadas. Detalhe: mapa mock recebe o style URL e a FeatureCollection; linha do tempo lista as paradas com horário; troca mostra `scheduledGap`; atribuição presente; `onBack` ao tocar `back`.
- [ ] **Step 4–5:** falha → implementar com os componentes da versão instalada (mapa, câmera com bounds e padding, fonte GeoJSON, camadas de linha e círculo, atribuição ligada, sem `UserLocation`) → passa; `npm run typecheck`.
- [ ] **Step 6: Commit** — `feat(mobile): journey detail with MapLibre route map and stop timeline`.

### Task 12: Tela de planejamento e navegação

**Files:**
- Rewrite: `mobile/src/screens/PlanJourneyScreen.tsx`; Modify: `mobile/App.tsx`
- Delete: `mobile/src/components/StopSearchField.tsx`, `mobile/src/screens/JourneyResultsScreen.tsx` e seus testes
- Test: `mobile/src/screens/__tests__/PlanJourneyScreen.test.tsx` (reescrito), `mobile/__tests__/App.test.tsx`

**Interfaces:**
- Consumes: tudo das Tasks 6–11.
- Produces: `PlanJourneyScreen({ client: Pick<PlannerClient, 'getStations' | 'planStationJourneys'>; onOpenJourney(item: JourneyItem, snapshot: JourneySearchResponse['snapshot']): void })`; `App` alterna entre planejar e detalhe por estado local e trata o botão voltar do Android (`BackHandler`), sem biblioteca de navegação.
- Comportamento: carrega estações ao montar (erro → retry); De/Para + ⇅; `DepartureChooser` (padrão Agora); buscar envia `origin_station_id`/`destination_station_id`, `departure_after` = `HH:MM:00`, `direct_limit: 5`; "Agora" fora da cobertura mostra `nowOutOfCoverage` antes de buscar; erros mapeados (`service_date_out_of_coverage` → `outOfCoverage` com a data máxima; `network_unavailable` → `plannerUnavailable`; `unsupported_frequency_service`; `snapshot_unavailable`); `ScheduleNotice` compacto no rodapé.

- [ ] **Step 1: Write the failing tests** — fluxo completo com client mock (escolher estações → Agora → buscar → lista → tocar card → `onOpenJourney`); ⇅ troca; mudar estação com consulta em voo descarta o resultado antigo (Review Focus 5); falha da lista de estações → retry recarrega (Review Focus 2); Agora fora da cobertura bloqueia a busca com a mensagem. `App.test.tsx`: abrir detalhe e voltar pelo `BackHandler`.
- [ ] **Step 2–4:** falha → implementar → passa; remover os componentes antigos e seus testes; `npx jest` (suíte toda) e `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** — `feat(mobile): station-based planning flow` (stage os arquivos novos, alterados e as remoções explicitamente).

### Task 13: Documentação, build e verificação no aparelho

**Files:**
- Modify: `docs/superpowers/specs/2026-11-02-mobile-stage-2-gps-free-design.md`

- [ ] **Step 1: Docs** — registrar: teste físico de 2026-12-10 (SM-S918B, Android 17, arm64; caminho `adb reverse` OK; tela de resultado com viagens não vista no aparelho); snapshot `16335f2d…` (2026-12-08..2027-12-11, `compatibility: not_checked` porque o GTFS-RT respondeu 403); Carto como primeiro terceiro do app (IP + área); remissão para o design 2B. O design pede registrar a Carto também no documento de governança da Etapa 0, mas `2026-11-02-mobile-stage-0-governance.md` está **não rastreado** (de outra frente): não editar; apontar ao usuário no relatório. Commit `docs(mobile): record device test and stage 2B decisions`.
- [ ] **Step 2: Checks** — raiz: suíte de planejamento + `BVG_PLANNER_REAL_SNAPSHOT=1` real; `mobile/`: `npx jest`, `npm run typecheck`, `npx expo install --check`, `npm run export:android` → todos PASS.
- [ ] **Step 3: Build** — `npx expo prebuild --platform android` (CNG) e build Gradle release arm64 como na Etapa 2; APK em `mobile/android/app/build/outputs/apk/release/app-release.apk`.
- [ ] **Step 4: Permission check** — `"$LOCALAPPDATA/Android/Sdk/build-tools/<versão>/aapt2.exe" dump permissions <apk>` → nenhuma permissão `LOCATION`; `lib/arm64-v8a/` presente.
- [ ] **Step 5: Device** — serviço (`python -m bvg_radar.planning.serve`, esperar o aquecimento), `adb reverse tcp:8012 tcp:8012`, `adb install -r`, abrir o app. **O usuário opera e inspeciona visualmente** (mapa incluído); o agente só lê texto da tela por `uiautomator dump` e o `logcat`, sem screenshot, e confere: estação Nollendorfplatz → Alexanderplatz, Agora, U2 com plataforma, horário, contagem e aviso; "Agora" bate com a hora de Berlim (Review Focus 1).
- [ ] **Step 6: Encerrar** — parar o serviço, `adb reverse --remove tcp:8012`, porta 8012 fechada. Relatório com o que foi e o que não foi verificado.
