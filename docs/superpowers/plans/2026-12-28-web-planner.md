# Planejador de viagem no site — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O site passa a planejar viagens entre estações com horários programados, e toda a interface fica em linguagem de passageiro, em inglês, alemão e português.

**Architecture:** `App` vira um cabeçalho com duas áreas: `PlanView` (padrão) e o radar atual, montado só na primeira abertura. O planejador do site usa cópias dos módulos puros do app e fala com o serviço FastAPI em `127.0.0.1:8012`, que passa a aceitar as origens locais do site. O mapa da viagem é um chunk próprio, carregado depois de escolher uma viagem.

**Tech Stack:** Python/FastAPI/pytest; React 19, TypeScript 6, Vite 8, Vitest/jsdom, Testing Library, `maplibre-gl` 5. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-28-web-planner-design.md` (aprovado em 2026-12-28).

## Global Constraints

- Branch `feat/web-planner`. Stage só os caminhos da tarefa, nunca `git add .`; nunca `git push`. Não tocar `AGENTS.md`, `mission-control-dashboard.html`, `mobile/`, nem os arquivos modificados ou não rastreados de outras frentes.
- Sem navegador, preview, screenshot, WebGL ou GPU. Mapa só com mock. `vite dev` pode ser iniciado, mas nenhuma página é aberta.
- Sem `supabase db reset`, sem chamada BVG/VBB, sem GPS, sem conta, histórico, favorito ou analytics.
- Origem, destino e horário nunca vão para URL, `localStorage`, `sessionStorage`, console ou log. O único dado guardado é o idioma, na chave `berlin-pulse-locale`.
- Serviço: bind `127.0.0.1:8012`, `access_log=False`, sem docs/OpenAPI. Formato e códigos de erro da API não mudam.
- No máximo um mapa montado. Nenhum mapa antes de escolher uma viagem ou abrir o radar.
- 3D intocado: modelos, escalas, orientação, luzes e `ScenegraphLayer` não mudam; em `RadarMap.tsx`, só textos.
- `/ws/positions` não muda. Posição estimada continua identificada como estimada, não GPS, sempre visível.
- Aviso, sempre visível em Planejar, exatamente:
  - `en`: `A departure is scheduled, but we cannot confirm the service is running.`
  - `de`: `Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.`
  - `pt`: `Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.`
- Novos textos: fonte ≥ 12 px, alvo de clique ≥ 44 px, contraste AA, foco visível.
- Cada commit termina com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Testes do site, da pasta `frontend/`: `npx vitest run <arquivo>`. Base antes deste plano: 514 testes.

## Review Focus

1. **Erro 500 do planejador:** o tratador roda fora do middleware CORS, então o navegador veria "serviço desligado". Esperado: o site mostra "não conseguiu responder". (Tarefa 1)
2. **Planejador iniciado depois do site** (até 75 s aquecendo): a lista aparece sozinha, sem recarregar a página. (Tarefa 4)
3. **Texto digitado e abandonado no campo de estação:** ao sair, o campo volta para a estação escolhida; nunca parece escolhida uma estação que não foi. (Tarefa 4)
4. **Trocar para o radar durante uma busca lenta e voltar:** a busca ou o resultado continua lá, sem duplicar pedidos. (Tarefa 7)
5. **`localStorage` bloqueado ou com valor inválido:** o site abre no idioma do navegador, sem erro. (Tarefa 3)

## Estrutura de arquivos

| Arquivo em `frontend/src/` | Responsabilidade |
|---|---|
| `planner/types.ts`, `plannerClient.ts`, `searchStations.ts`, `berlinTime.ts`, `routeGeoJson.ts`, `modes.ts` | Cópias puras do app, sem React |
| `planner/journeyFormat.ts` | Tipos e funções puras de cartão e linha do tempo |
| `planner/useStations.ts`, `planner/useNow.ts` | Lista de estações com novas tentativas; relógio |
| `planner/StationField.tsx`, `DepartureChooser.tsx`, `JourneyList.tsx`, `StopTimeline.tsx`, `JourneyDetail.tsx`, `LineChip.tsx`, `PlanView.tsx`, `planner.css` | Interface de Planejar |
| `map/JourneyMap.tsx` | Único arquivo do planejador que importa `maplibre-gl` |
| `i18n/index.tsx`, `i18n/messages/{en,de,pt}.ts`, `ui/LanguageSelector.tsx` | Idiomas |
| `ui/vehicleText.ts` | Atraso, hora de Berlim e busca de linhas do radar |

---

### Task 1: Planejador aceita o site

**Files:**
- Modify: `src/bvg_radar/planning/api.py` (`create_planner_app`), `package.json`
- Modify: `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md` (§6: origens aceitas)
- Test: `tests/test_planning_api.py`

**Interfaces:**
- Produces: `PLANNER_CORS_ORIGINS: tuple[str, ...]` em `planning/api.py`, com `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:5175`, `http://127.0.0.1:5175`; script npm `planner:serve`.

- [ ] **Step 1: Testes que falham** (cliente ASGI já usado no arquivo)
  - `test_site_origins_can_read_and_plan`: para cada origem, `OPTIONS /api/planner/journeys` com `Access-Control-Request-Method: POST` e `Access-Control-Request-Headers: content-type` → 200 e `access-control-allow-origin` igual à origem; sem `access-control-allow-credentials`.
  - `test_other_origins_are_not_allowed`: `http://evil.test`, `http://localhost:3000` e `null` → sem `access-control-allow-origin`.
  - `test_internal_error_stays_readable_for_the_site`: repetir a falha de `test_uncaught_server_exception_does_not_escape_to_asgi_server_logs` com `Origin: http://localhost:5173` → 500, código `internal_error`, `access-control-allow-origin` igual à origem e `vary` contendo `Origin`; com origem recusada, sem o cabeçalho.
- [ ] **Step 2:** `.venv/Scripts/python.exe -m pytest tests/test_planning_api.py -q -k "origin or readable"` → FAIL.
- [ ] **Step 3: Implementar.** `CORSMiddleware` com `allow_origins=PLANNER_CORS_ORIGINS`, métodos `GET` e `POST`, cabeçalhos `Accept` e `Content-Type`, sem credenciais. Em `unexpected_exception_handler`, acrescentar os dois cabeçalhos só quando a origem do pedido estiver em `PLANNER_CORS_ORIGINS`. Script: `"planner:serve": "uv run python -m bvg_radar.planning.serve"`.
- [ ] **Step 4:** `.venv/Scripts/python.exe -m pytest tests/test_planning_api.py tests/test_planning_serve.py tests/test_planning_stations.py -q` → PASS.
- [ ] **Step 5: Commit** `feat(planner): accept the local site origins`.

### Task 2: Núcleo do planejador no site

**Files:**
- Create em `frontend/src/planner/`: `types.ts` (de `mobile/src/types/planner.ts`), `plannerClient.ts`, `searchStations.ts`, `berlinTime.ts`, `routeGeoJson.ts`, `modes.ts`, `journeyFormat.ts` e um `*.test.ts` para cada um, exceto `types.ts`
- Create: `frontend/src/planner/testFixtures.ts` (das fixtures de `mobile/src/**/fixtures/`), `frontend/test/globalSetup.ts`
- Modify: `frontend/src/config.ts`, `frontend/src/config.test.ts`, `frontend/vite.config.ts`

**Interfaces:**
- Consumes: contrato §6 do planejador; `BERLIN_TRANSIT_LINE_COLORS` de `ui/berlinTransitColors.ts`.
- Produces:
  - `PLANNER_API_BASE_URL: string` (`VITE_PLANNER_API_BASE_URL`, padrão `http://127.0.0.1:8012`)
  - `class PlannerClient { getStations(): Promise<StationListResponse>; planStationJourneys(request: StationJourneySearchRequest, signal?: AbortSignal): Promise<JourneySearchResponse> }`, `class PlannerApiError { code; status }`
  - `searchStations(stations, query, limit = 200): Station[]`
  - `berlinNow(now)`, `addDays`, `gtfsTimeToEpochMs`, `departureCountdown(now, serviceDate, departureTime): Countdown`
  - `buildRouteGeoJson(legs: MapLeg[])`, `routeBounds(legs)`, `journeyItemToMapLegs(item)`
  - `lineColor(mode, shortName: string | null, routeColor)`, `mapLineColor(mode, shortName, routeColor)`, `readableTextColor(fill)`
  - em `journeyFormat.ts`: `JourneyItem`, `formatGtfsTime(time, serviceDate?, referenceDate?)`, `sortDirect(journeys)`, `timelineOf(item): { legs: TimelineLeg[]; transfers: ScheduledTransfer[] }`

- [ ] **Step 1: Copiar os testes puros do app** (`plannerClient`, `searchStations`, `berlinTime`, `routeGeoJson`, `modes`), trocando a API do Jest pela do Vitest e mantendo todas as asserções de comportamento. `globalSetup.ts` define `process.env.TZ = 'America/Sao_Paulo'`, ligado em `test.globalSetup`. Acrescentar:
  - cliente: `signal` abortado chega ao `transport`; URL base fora de loopback lança erro; `redirect: 'error'` nos dois pedidos.
  - cores: `lineColor('u_bahn', 'U2', null) === '#da421e'`; `lineColor('bus', 'U2', null) === MODE_COLORS.bus`; `mapLineColor('u_bahn', 'U8', null) === MODE_COLORS.u_bahn` (o azul oficial tem contraste menor que 3 no mapa).
  - `formatGtfsTime('24:40:00', '2026-12-28', '2026-12-29') === '00:40'` e `formatGtfsTime('24:40:00') === '00:40 +1'`.
  - `sortDirect` ordena por instante absoluto, misturando dois dias de serviço.
  - `config`: padrão, valor configurado, e erro para protocolo não HTTP, credencial, query ou host fora de loopback.
- [ ] **Step 2:** `npx vitest run src/planner src/config.test.ts` → FAIL (módulos ausentes).
- [ ] **Step 3: Copiar e adaptar.** Só imports, `erasableSyntaxOnly` (campos declarados em vez de parâmetros `readonly` no construtor) e as assinaturas acima. Ordem de `lineColor`: cor oficial se `mode` for `u_bahn`/`s_bahn` e a linha estiver na tabela; depois `routeColor` válido; depois a cor do modo. `journeyFormat.ts` recebe as funções puras de `JourneyList.tsx` e `StopTimeline.tsx` do app.
- [ ] **Step 4:** `npx vitest run` inteiro e `npx tsc -b` → PASS; os 514 anteriores continuam passando com o novo fuso.
- [ ] **Step 5: Commit** `feat(web): add planner client and timetable rules`.

### Task 3: Idiomas

**Files:**
- Create: `frontend/src/i18n/index.tsx`, `frontend/src/i18n/messages/{en,de,pt}.ts`, `frontend/src/i18n/i18n.test.tsx`, `frontend/src/ui/LanguageSelector.tsx`, `frontend/src/ui/LanguageSelector.test.tsx`
- Modify: `frontend/index.html` (`lang="en"`, descrição em inglês)

**Interfaces:**
- Produces: `Locale = 'en' | 'de' | 'pt'`; `MessageKey`; `Translator = (key: MessageKey, params?: Record<string, string | number>) => string`; `resolveLocale(tag?: string): Locale`; `<I18nProvider locale?: Locale>`; `useI18n(): { t: Translator; locale: Locale; setLocale(locale: Locale): void }`; `<LanguageSelector />`.
- `de` e `pt` são `Record<MessageKey, string>`: chave faltando quebra a compilação. Em execução, chave ausente ainda cai para `en`.

- [ ] **Step 1: Testes que falham**
  - `de-AT` → `de`; `pt-BR` → `pt`; `fr`, `undefined` → `en`; sem escolha guardada vale `navigator.language`.
  - Escolher DE muda o texto, grava só `berlin-pulse-locale=de` e muda `document.documentElement.lang`.
  - Valor guardado inválido é ignorado; `localStorage` que lança em `getItem` e `setItem` não quebra a tela, e a troca vale na sessão.
  - `scheduleNotice` é idêntico aos três textos de Global Constraints.
  - Os três dicionários têm os mesmos marcadores `{…}` por chave.
  - Seletor: grupo com nome acessível, botões `English`, `Deutsch`, `Português` com `aria-pressed`, texto visível `EN`, `DE`, `PT`.
- [ ] **Step 2:** `npx vitest run src/i18n src/ui/LanguageSelector.test.tsx` → FAIL.
- [ ] **Step 3: Implementar**, partindo das mensagens do app sem `back`. Trocas e chaves novas em `en` (traduzir em `de` e `pt`):
  - `snapshotLine`: `Schedule from {date}`
  - `plannerUnavailable`: `The journey planner is not running. Start it on this computer; it takes about a minute to get ready.`
  - `outOfCoverage`: `The schedule available runs until {date}. It needs an update before you can search this date.`
  - `scheduleUnavailable`: `No schedule is available. It needs an update before you can search.`
  - `slowSearch`: `Still searching. Remote stops can take more than a minute.`; `cancel`: `Cancel`
  - `sameStation`: `Choose two different stations.`; `chooseJourney`: `Choose a journey to see its stops and map.`
  - `showMap`: `Show map`; `hideMap`: `Hide map`; `mapFailed`: `The map could not be loaded. The stops are still listed.`
  - `navPlan`: `Plan a journey`; `navRadar`: `Live radar`; `language`: `Language`; `day`: `Day`; `hour`: `Hour`; `minute`: `Minute`
- [ ] **Step 4:** mesmo comando e `npx tsc -b` → PASS.
- [ ] **Step 5: Commit** `feat(web): add English, German and Portuguese`.

### Task 4: Escolher estação e horário

**Files:**
- Create em `frontend/src/planner/`: `StationField.tsx`, `DepartureChooser.tsx`, `LineChip.tsx`, `useStations.ts`, `useNow.ts`, `planner.css`, com testes `StationField.test.tsx`, `DepartureChooser.test.tsx`, `useStations.test.tsx`, `useNow.test.tsx`

**Interfaces:**
- Consumes: Tarefas 2 e 3.
- Produces:
  - `useStations(client: Pick<PlannerClient, 'getStations'>): { list: StationListResponse | null; error: MessageKey | null; reload(): void }`
  - `<StationField label stations={Station[] | null} selected={Station | undefined} onSelect(station: Station) />`
  - `DepartureChoice = { kind: 'now' } | { kind: 'at'; serviceDate: string; time: string }`; `<DepartureChooser coverage={{min, max}} value onChange now />`
  - `<LineChip name mode color />`; `useNow(intervalMs = 30_000): Date`

- [ ] **Step 1: Testes que falham**
  - `StationField`: clicar abre a lista sem digitar; `alexander` encontra `S+U Alexanderplatz Bhf (Berlin)`; escolher fecha e mostra nome e linhas; setas, Enter e Escape funcionam; `role="combobox"` com `aria-expanded`, `aria-controls` e `aria-activedescendant`; clicar numa opção não a perde para o `blur`.
  - `StationField`: digitar `xyz` e sair do campo restaura o nome da estação escolhida, ou o campo vazio se não havia; `onSelect` não é chamado.
  - `DepartureChooser`: "Agora" ativo por padrão; "Outro horário" às 21:42 de Berlim propõe hoje 21:45; às 23:58 propõe 23:55; dias só dentro de `coverage`, com "Hoje" e "Amanhã"; hora `00`–`23` e minuto de 5 em 5; não existe `input` de texto, `date` ou `time`.
  - `DepartureChooser`: a faixa de dias é um `radiogroup` com uma única parada de Tab e setas para mudar.
  - `useStations` com relógio falso: duas falhas `network_unavailable` e depois sucesso → a lista aparece sem ação do usuário; intervalos 2, 4, 8, 16, 30 e 30 s; `reload` recomeça a sequência; nada muda após desmontar; voltar à aba após 10 min recarrega.
  - `useNow` atualiza a cada 30 s e para com a aba oculta.
- [ ] **Step 2:** `npx vitest run src/planner` → FAIL.
- [ ] **Step 3: Implementar.** Lista limitada pelos 200 itens de `searchStations`. `useStations` reproduz `loadStations` de `mobile/src/screens/PlanJourneyScreen.tsx`, com `visibilitychange` no lugar de `AppState`. `planner.css` usa prefixo `.planner-` e as variáveis de cor atuais.
- [ ] **Step 4:** mesmo comando → PASS.
- [ ] **Step 5: Commit** `feat(web): add station and departure pickers`.

### Task 5: Buscar e listar viagens

**Files:**
- Create em `frontend/src/planner/`: `PlanView.tsx`, `JourneyList.tsx`, `StopTimeline.tsx`, com `PlanView.test.tsx`, `JourneyList.test.tsx`, `StopTimeline.test.tsx`

**Interfaces:**
- Consumes: Tarefas 2–4.
- Produces:
  - `<PlanView client={Pick<PlannerClient, 'planStationJourneys'>} stations={ReturnType<typeof useStations>} active={boolean} />`
  - `<JourneyList response now searchedServiceDate searchedDepartureAfter selected={JourneyItem | null} onSelect(item) />`; `<StopTimeline item />`

- [ ] **Step 1: Testes que falham**
  - Portar os casos de `JourneyList`, `ScheduleNotice`, linha do tempo e `PlanJourneyScreen` do app: ordem, plataforma, duração, contagem, `+1`, partida passada, uma sugestão com troca, vazio com o horário pesquisado, cada código de erro, dia fora da cobertura, "Agora" resolvido em Berlim no momento da busca e recarga da lista quando o hash muda.
  - Pedido enviado: `{ origin_station_id, destination_station_id, service_date, departure_after: 'HH:MM:00', direct_limit: 5 }`.
  - Mesma estação nos dois lados: botão desativado e `sameStation` visível.
  - Busca de 5 s mostra `slowSearch` e `Cancelar`; cancelar aborta o `signal`, libera o formulário e ignora a resposta tardia; mudar qualquer campo faz o mesmo.
  - Aviso e data dos horários visíveis antes da busca, com resultado e com erro.
  - Depois de uma busca, `location.href` não mudou e `localStorage`/`sessionStorage` não têm estação nem horário.
- [ ] **Step 2:** `npx vitest run src/planner` → FAIL.
- [ ] **Step 3: Implementar.** Máquina de estados de `PlanJourneyScreen` com `requestSeq` e um `AbortController` por busca. À direita, `chooseJourney` até haver seleção e então `<StopTimeline>`. Resultado novo limpa a seleção. Uma coluna abaixo de 900 px.
- [ ] **Step 4:** mesmo comando e `npx tsc -b` → PASS.
- [ ] **Step 5: Commit** `feat(web): search and list scheduled journeys`.

### Task 6: Mapa da viagem

**Files:**
- Create: `frontend/src/map/JourneyMap.tsx`, `frontend/src/map/JourneyMap.test.tsx`, `frontend/src/planner/JourneyDetail.tsx`, `frontend/src/planner/JourneyDetail.test.tsx`
- Modify: `frontend/src/planner/PlanView.tsx`, `frontend/build/rendererBoundary.ts`, `frontend/build/rendererBoundary.test.ts`

**Interfaces:**
- Consumes: `journeyItemToMapLegs`, `buildRouteGeoJson`, `routeBounds`, `DARK_CARTO_STYLE_URL`, `BERLIN_CENTER`, `MapErrorBoundary`.
- Produces: `JourneyMap({ legs, reducedMotion }: { legs: MapLeg[]; reducedMotion: boolean })`; `<JourneyDetail item active={boolean} />`.

- [ ] **Step 1: Testes que falham** (`maplibre-gl` mockado como em `MapLibreLite.test.tsx`)
  - `JourneyMap`: uma fonte com o GeoJSON; linhas com `['get', 'color']`; `fitBounds` nos limites; pontos coincidentes usam zoom 15; `pixelRatio: 1`, `pitch: 0`, `maxPitch: 0`; atribuição ativa; sem `GeolocateControl`; mudar `legs` troca os dados sem criar outro mapa; desmontar chama `remove()` uma vez; `webglcontextlost` mostra `mapFailed`.
  - `JourneyDetail`: mapa só com `active` e viagem escolhida; "Hide map" desmonta o mapa e mantém a linha do tempo; a escolha vale para a próxima viagem; falha ao carregar mostra `mapFailed` e mantém as paradas; viagem sem coordenadas não monta mapa.
  - Fronteira: o chunk `/src/map/JourneyMap.tsx` é obrigatório e não pode incluir Deck/3D; a entrada não pode incluir estaticamente `/node_modules/maplibre-gl/`.
- [ ] **Step 2:** `npx vitest run src/map/JourneyMap.test.tsx src/planner build` → FAIL.
- [ ] **Step 3: Implementar.** `lazy(() => import('../map/JourneyMap'))` dentro de `JourneyDetail`; camadas e raios iguais aos de `mobile/src/components/RouteMap.tsx`; usar `useInitialMapActivation` para não criar mapa em aba oculta.
- [ ] **Step 4:** mesmo comando, `npx tsc -b` e `npm run build` → PASS; `dist/renderer-boundary.json` com `isolation: passed`.
- [ ] **Step 5: Commit** `feat(web): show the chosen journey on a 2D map`.

### Task 7: Duas áreas no site

**Files:**
- Modify: `frontend/src/App.tsx`, `frontend/src/App.test.tsx`, `frontend/src/App.css`, `frontend/src/ui/OrbitalRadar.tsx`, `frontend/src/ui/OrbitalRadar.test.tsx`, `frontend/src/ui/OrbitalRadar.visibility.test.tsx`
- Create: `frontend/src/ui/SiteHeader.tsx`

**Interfaces:**
- Consumes: `PlanView`, `useStations`, `LanguageSelector`, `I18nProvider`.
- Produces: `SiteArea = 'plan' | 'radar'`; `<SiteHeader area onAreaChange />`; `OrbitalRadar` recebe `active?: boolean` (padrão `true`) e `stopName?: (stopId: string) => string | null`.

- [ ] **Step 1: Testes que falham** (em `App.test.tsx`; os casos antigos do radar passam a clicar em `Live radar` antes)
  - Abre em Planejar; `useEstimatedVehiclePositions` não foi chamado e nenhum mapa foi montado.
  - Abrir o radar inicia a conexão uma vez. Voltar a Planejar mantém o radar montado e oculto, com `mode: 'off'` no mapa; filtros e modo 3D/Lite escolhidos continuam ao reabrir.
  - Nunca há mapa do radar e mapa da viagem ao mesmo tempo, nos dois sentidos da troca.
  - Trocar de área com busca pendente e voltar: um único pedido, e o resultado aparece.
  - `/?map=off` abre em Planejar; no radar, o mapa começa desligado.
  - Um único `main` e um único `h1` visível; `aria-current="page"` na área ativa; a área oculta fica fora da ordem de foco (`hidden`).
- [ ] **Step 2:** `npx vitest run src/App.test.tsx src/ui` → FAIL.
- [ ] **Step 3: Implementar.** Marca, navegação e idioma vão para `SiteHeader`; estados de conexão e controles do mapa ficam no radar. `OrbitalRadar` vira `section` e usa `active ? mapMode : 'off'`. A altura da tela passa para o contêiner do site; `.orbital-shell` ocupa o resto. Os seletores `data-reduced-motion` e `data-panels-hidden` não mudam.
- [ ] **Step 4:** `npx vitest run` e `npx tsc -b` → PASS.
- [ ] **Step 5: Commit** `feat(web): open on the planner with the radar one click away`.

### Task 8: Radar em linguagem de passageiro

**Files:**
- Create: `frontend/src/ui/vehicleText.ts`, `frontend/src/ui/vehicleText.test.ts`
- Modify: `frontend/src/ui/TripInspector.tsx`, `TripInspector.test.tsx`, `OrbitalRadar.tsx`, `OrbitalRadar.test.tsx`, `frontend/src/App.tsx`, `frontend/src/i18n/messages/{en,de,pt}.ts`

**Interfaces:**
- Consumes: `useI18n`, `useStations().list`, `stopName` da Tarefa 7.
- Produces:
  - `delayText(seconds: number | null, t: Translator): string`
  - `berlinClock(iso: string): string | null` (`HH:MM`, 24 h)
  - `matchVehicles(vehicles: readonly EstimatedVehiclePosition[], query: string): readonly EstimatedVehiclePosition[]`
  - `createStopNames(stations: readonly Station[]): (stopId: string) => string | null`

- [ ] **Step 1: Testes que falham**
  - `delayText` em `en`: `null` → `no live delay data`; `0`, `60`, `-60` → `on time`; `61` → `about 1 min late`; `125` → `about 2 min late`; `-61` → `about 1 min early`.
  - `berlinClock('2026-09-11T08:03:00Z') === '10:03'`; `berlinClock('2026-12-28T08:03:00Z') === '09:03'`; texto inválido → `null`.
  - `matchVehicles`: `S4` com `S4` e `S41` presentes devolve só `S4`; `S4` sem linha `S4` devolve `S41` e `S42`; `pankow` encontra pelo destino; `kopenick` encontra `Köpenick`; ID de viagem exato continua funcionando; vazio devolve tudo. A comparação exata olha todos os veículos, antes do filtro de categoria.
  - Inspetor: nomes das paradas; sem nome, `Stop name unavailable`; próxima chegada em hora de Berlim; atraso em palavras. IDs, coordenadas, azimute, evidência e horários de origem só dentro de `details` "Technical details", fechado.
- [ ] **Step 2:** `npx vitest run src/ui` → FAIL.
- [ ] **Step 3: Implementar.** `createStopNames` usa `child_stop_ids`. O teste antigo de busca exata vira o caso `S4`/`S41`, sem perder a asserção de não misturar identificadores parciais quando há exato.
- [ ] **Step 4:** `npx vitest run src/ui src/App.test.tsx` → PASS.
- [ ] **Step 5: Commit** `feat(web): describe live vehicles in plain words`.

### Task 9: Site inteiro traduzido

**Files:**
- Modify: `frontend/src/i18n/messages/{en,de,pt}.ts`, `frontend/src/ui/{OrbitalRadar,LazyRadarMap,RouteList,SnapshotTelemetry,LinePunctualityTable,TripInspector}.tsx`, `frontend/src/ui/transportPresentation.ts`, `frontend/src/map/MapLibreLite.tsx`, `frontend/src/map/RadarMap.tsx` (só textos) e os testes desses arquivos
- Create: `frontend/src/ui/siteLanguage.test.tsx`

**Interfaces:**
- Consumes: Tarefas 3, 7 e 8.
- Produces: `routeDirectionLabel(vehicle, t: Translator): string`. `routeDirectionKey` não muda.

- [ ] **Step 1: Teste que falha, `siteLanguage.test.tsx`.** Para cada idioma, renderizar Planejar com resultado e o radar em quatro estados (sem dados; recentes com viagem escolhida; antigos; reconectando com mensagens rejeitadas), pontualidade aberta. Remover do DOM `details[data-technical]` e verificar texto, `aria-label`, `title` e `placeholder`:
  - nenhuma ocorrência de `/snapshot|tripupdate|websocket|\bglbs?\b|\bdeck\b|gtfs|\butc\b|rollup|wgs84|json|telemetr/i`;
  - aviso de posição estimada, não GPS, presente nos quatro estados do radar;
  - em `en` e `de`, nenhuma das palavras `Carregando|Linha|Parada|Viagem|Ônibus|Atraso|Mapa|Dados`.
- [ ] **Step 2:** `npx vitest run src/ui/siteLanguage.test.tsx` → FAIL.
- [ ] **Step 3: Traduzir.** Todo texto visível vira chave. Vocabulário em `en`: `Live data`, `estimated positions`, `connection`, `Up to date`, `Out of date`, `Waiting for live data`. `SnapshotTelemetry` fica dentro de `details[data-technical]`. Sem dados e sem conexão, o radar diz: `No live data right now. You can still plan a journey with scheduled times.`, com um botão para Planejar (`onPlan?: () => void` em `OrbitalRadar`, ligado no `App`). Datas, números e percentuais usam `locale`. Funções fora do React recebem `t`; `RadarMap` e `MapLibreLite` só trocam textos no JSX. Atualizar as asserções antigas para os textos em inglês, sem apagar nenhum caso.
- [ ] **Step 4:** `npx vitest run`, `npx tsc -b`, `npm run lint` → PASS. `git diff --stat -- frontend/src/map` só lista `MapLibreLite.tsx`, `RadarMap.tsx` e seus testes.
- [ ] **Step 5: Commit** `feat(web): translate the whole site and drop internal jargon`.

### Task 10: Documentação e verificação final

**Files:**
- Modify: `README.md`, `frontend/README.md`, `docs/superpowers/specs/2026-12-28-web-planner-design.md` (estado e resultados)

- [ ] **Step 1: Docs.** Como iniciar só o planejador e o site (`npm run planner:serve`; `npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173 --strictPort`), sem banco nem tempo real; variável `VITE_PLANNER_API_BASE_URL`; duas áreas; idiomas; o que é guardado; a inspeção visual está pendente.
- [ ] **Step 2: Verificação em CPU**, em paralelo: na raiz, `.venv/Scripts/python.exe -m pytest tests -q -k "planning or planner"`; em `frontend/`, `npx vitest run`, `npm run lint`, `npm run build`. Tudo PASS; Python sem regressão em relação a 202 testes de planejamento.
- [ ] **Step 3: Pedido real.** Subir `npm run planner:serve` em segundo plano e esperar a porta 8012. Com `Origin: http://127.0.0.1:5173`: `GET /api/planner/stations` → 200 e cabeçalho da origem; `POST /api/planner/journeys` de `de:11000:900056102` para `de:11000:900100003`, em `2026-12-29`, após `08:00:00` → ao menos uma viagem `U2` com `route_mode: "u_bahn"` e `operation_confirmed: false`. Parar só o processo iniciado aqui.
- [ ] **Step 4: Registrar** resultados e pendências no desenho: inspeção visual, revisão das traduções e atualização do `AGENTS.md`, todas do usuário.
- [ ] **Step 5: Commit** `docs(web): record planner site usage and verification`.
