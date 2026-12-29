# Etapa 2: favoritos no site e no app — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pessoa salva paradas e trajetos, como Casa → Trabalho e a volta, no site e no app, e abre um trajeto salvo com um toque.

**Architecture:** Um módulo puro, igual no site e no app, define o formato e as mudanças; cada lado tem um hook que o guarda no aparelho (`localStorage` ou AsyncStorage). O planejador passa a devolver a empresa e o sentido de cada linha, para a etapa 3 poder vigiá-la. Nada é enviado a servidor.

**Tech Stack:** Python/FastAPI/pytest; React 19, Vitest, Testing Library; Expo 58, Jest. Dependência nova só no app: `@react-native-async-storage/async-storage` 2.2.0, a versão indicada pelo Expo 58.

**Spec:** `docs/superpowers/specs/2026-12-29-favorite-delay-alerts-design.md` (aprovado em 2026-12-29; §4, §6 e §8).

## Global Constraints

- Branch `feat/favorite-delay-alerts`. Stage só os caminhos da tarefa, nunca `git add .`; nunca `git push`. Não tocar `AGENTS.md`, `mission-control-dashboard.html` nem os arquivos modificados ou não rastreados de outras frentes.
- Sem navegador, preview, emulador, WebGL ou GPU. Mapa só com mock.
- Favoritos ficam só no aparelho, na chave `berlin-pulse-favorites`. Nunca em URL, log ou requisição, além da busca de viagem que já existe.
- **Fora desta etapa:** alerta, pedido de notificação, situação da medição, pausar e conferir se a linha salva ainda existe depois de uma troca de tabela (só o alerta depende disso). A tela não menciona alerta. Aqui só a estação é conferida.
- Formato, versão 1, idêntico nos dois lados (Tarefa 2). Dias: 1 = segunda … 7 = domingo. Hora `HH:MM`, de Berlim.
- Inglês é a fonte dos textos; `de` (tratamento "du") e `pt` têm as mesmas chaves. Textos exatos na tabela abaixo.
- Textos novos: fonte ≥ 12 px, contraste AA, foco visível; alvo ≥ 44 px no site e ≥ 48 no app.
- Site: sem ponto e vírgula, aspas simples, 2 espaços. App: com ponto e vírgula.
- Cada commit termina com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Testes: site `npx vitest run <arquivo>` em `frontend/`; app `npx jest <arquivo>` em `mobile/`; serviço `uv run pytest <arquivo> -q`.

### Textos

| Chave | en | de | pt |
|---|---|---|---|
| `favorites` | Saved journeys | Gespeicherte Strecken | Trajetos salvos |
| `saveJourney` | Save journey | Strecke speichern | Salvar trajeto |
| `journeyName` | Name | Name | Nome |
| `leaveAt` | I leave at | Ich fahre los um | Saio às |
| `travelDays` | Days | Tage | Dias |
| `chooseDay` | Choose at least one day. | Wähle mindestens einen Tag. | Escolha pelo menos um dia. |
| `save` | Save | Speichern | Salvar |
| `saveWithReturn` | Save and create the return | Speichern und Rückweg anlegen | Salvar e criar a volta |
| `chooseReturn` | Now choose the return journey. You can change the time. | Wähle jetzt den Rückweg. Du kannst die Uhrzeit ändern. | Agora escolha a viagem de volta. Você pode mudar o horário. |
| `journeySaved` | Journey saved on this device. | Strecke auf diesem Gerät gespeichert. | Trajeto salvo neste aparelho. |
| `notSaved` | This could not be saved on this device. | Das konnte auf diesem Gerät nicht gespeichert werden. | Não foi possível salvar neste aparelho. |
| `openFavorite` | Find journeys for {name} | Verbindungen für {name} suchen | Buscar viagens de {name} |
| `editFavorite` | Edit {name} | {name} bearbeiten | Editar {name} |
| `deleteFavorite` | Delete {name} | {name} löschen | Apagar {name} |
| `confirmDelete` | Delete {name}? | {name} löschen? | Apagar {name}? |
| `delete` | Delete | Löschen | Apagar |
| `stationGone` | A station of this journey is no longer in the schedule. Delete it and save it again. | Eine Haltestelle dieser Strecke ist nicht mehr im Fahrplan. Lösche sie und speichere sie neu. | Uma estação deste trajeto não está mais na tabela de horários. Apague e salve de novo. |
| `starStation` | Show {station} first in the list | {station} zuerst in der Liste zeigen | Mostrar {station} primeiro na lista |
| `savedStation` | saved station | gespeicherte Haltestelle | parada salva |

`cancel` já existe no site; no app: Cancel / Abbrechen / Cancelar.

## Review Focus

1. **Duas abas do site abertas:** salvar em uma não apaga o que foi salvo na outra. (Tarefa 2)
2. **Dados corrompidos ou armazenamento bloqueado:** a tela abre, os itens válidos continuam e a falha ao salvar é dita. (Tarefas 2 e 6)
3. **App aberto agora, favoritos ainda carregando:** salvar não pode gravar por cima da lista antiga. (Tarefa 6)
4. **Viagem noturna (24:40 do dia anterior):** o trajeto fica com 00:40 e o dia certo da semana. (Tarefa 2)
5. **Estação que sumiu na tabela nova:** o cartão explica e não busca outra estação. (Tarefas 5 e 8)

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `frontend/src/favorites/favorites.ts`, `mobile/src/favorites/favorites.ts` | Formato, leitura segura e mudanças; funções puras, mesma lógica |
| `frontend/src/favorites/useFavorites.ts`, `mobile/src/favorites/useFavorites.ts` | Guardar no aparelho |
| `…/favorites/JourneyForm.tsx` (nos dois) | Salvar e editar |
| `…/favorites/FavoriteList.tsx` (nos dois) | Lista no topo do planejador |
| `frontend/src/planner/TimeSelect.tsx`, `mobile/src/components/TimeButton.tsx` | Escolha de hora, extraída de cada `DepartureChooser` |

---

### Task 1: Planejador devolve empresa e sentido

**Files:**
- Modify: `src/bvg_radar/planning/local_gtfs.py` (`RouteDetails`, `ScheduledLeg`, `_load_routes`, `_make_scheduled_leg`), `src/bvg_radar/planning/api.py` (`_serialize_route_and_path`, `_serialize_leg`)
- Modify: `frontend/src/planner/{types,plannerClient}.ts`, `mobile/src/types/planner.ts`, `mobile/src/api/plannerClient.ts`
- Modify: `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md`
- Test: `tests/test_planning_api.py`, `tests/test_local_gtfs_planner.py`, `plannerClient.test.ts` dos dois lados

**Interfaces:**
- Produces: `RouteDetails.agency_id: str | None = None` (último campo); `ScheduledLeg.direction_id: int | None`; na API, `agency_id` em viagens diretas e trechos, `direction_id` também em trechos; em TypeScript, `agency_id?: string | null` nos dois tipos e `direction_id?: number | null` em `ScheduledLeg`.

- [ ] **Step 1: Testes do serviço.** `_write_station_snapshot` ganha a coluna `agency_id` (`796` para U2). `test_journeys_name_the_agency_and_direction`: direta com `agency_id == "796"` e `direction_id == 0`. Os testes com o conjunto exato de campos passam a esperar `agency_id` (`None` na fixture sem a coluna) e, nos trechos, o `direction_id` de `trips.txt`.
- [ ] **Step 2: Testes dos clientes.** Aceitam resposta sem os campos novos (serviço antigo) e com `null`; recusam `agency_id: 5` e `direction_id: "0"` com `invalid_response`.
- [ ] **Step 3: Rodar e ver falhar.**
- [ ] **Step 4: Implementar.** `agency_id` ausente ou vazio vira `None`; nenhuma leitura de `agency.txt`.
- [ ] **Step 5: Rodar** os quatro arquivos e `uv run pytest tests/test_planning_stations.py tests/test_planning_real_snapshot.py -q`: tudo passa.
- [ ] **Step 6: Contrato.** Registrar os campos novos no documento do contrato.
- [ ] **Step 7: Commit** `feat(planner): return the agency and direction of every line`.

### Task 2: Site — formato e armazenamento

**Files:**
- Create: `frontend/src/favorites/favorites.ts`, `useFavorites.ts`
- Test: `frontend/src/favorites/favorites.test.ts`, `useFavorites.test.tsx`

**Interfaces:**
- Consumes: `JourneyItem`, `gtfsTimeToEpochMs`, `berlinNow`, `Station`, `TransitMode`.
- Produces:

```ts
export const FAVORITES_KEY = 'berlin-pulse-favorites'
export type FavoriteLine = {
  agencyId: string | null; mode: TransitMode; shortName: string | null
  directionId: number | null; headsign: string | null
}
export type SavedStation = { stationId: string; name: string }
export type JourneyDraft = {
  name: string; origin: SavedStation; destination: SavedStation
  lines: FavoriteLine[]; time: string; days: number[]
}
export type FavoriteJourney = JourneyDraft & { id: number }
export type Favorites = { version: 1; nextId: number; journeys: FavoriteJourney[]; stations: string[] }

export const EMPTY_FAVORITES: Favorites
export function parseFavorites(text: string | null): Favorites
export function draftOf(item: JourneyItem, origin: Station, destination: Station): JourneyDraft
export function returnNameOf(name: string): string | null
export function returnTimeOf(time: string): string
export function addJourney(f: Favorites, draft: JourneyDraft): Favorites
export function replaceJourney(f: Favorites, journey: FavoriteJourney): Favorites
export function removeJourney(f: Favorites, id: number): Favorites
export function toggleStation(f: Favorites, stationId: string): Favorites

export function useFavorites(): {
  favorites: Favorites
  /** Applies the change to what is stored now; false when it could not be saved. */
  update(change: (current: Favorites) => Favorites): boolean
}
```

**Regras:**
- `draftOf`: nome `"{origem} → {destino}"` sem o sufixo ` (Berlin)`; hora e dia vêm do instante real da partida em Berlim; partida de segunda a sexta sugere `[1,2,3,4,5]`, fim de semana sugere só o dia. Uma linha por trecho.
- `returnNameOf('Casa → Trabalho')` = `'Trabalho → Casa'`; `null` se não houver exatamente duas partes separadas por ` → `.
- `returnTimeOf`: ida antes de 12:00 sugere `17:00`; senão `08:00`.
- `addJourney` usa `nextId` e soma 1; um número apagado nunca volta, porque a etapa 3 vai identificar alertas por ele.
- `parseFavorites`: texto ilegível ou outra versão → `EMPTY_FAVORITES`; item inválido é descartado e os outros ficam; `nextId` nunca é menor que o maior `id` + 1.

- [ ] **Step 1: Testes puros:** cada regra acima com seus valores, mais: noturna `24:40:00` do serviço de segunda, 2026-11-02 → `time: '00:40'`, dias úteis; noturna `24:40:00` da sexta, 2026-11-06 → `00:40`, `days: [6]`; sugestão com dois trechos → duas linhas em ordem; ida e volta por `JSON.stringify`/`parseFavorites` devolve o mesmo valor; `days: []`, `days: [8]` e `time: '25:00'` invalidam o item.
- [ ] **Step 2: Testes do hook:** outra aba grava um trajeto direto no `localStorage` e em seguida `update(addJourney)` → os dois existem; evento `storage` com a chave atualiza a tela; `setItem` que lança → `update` devolve `false` e `favorites` não muda; `getItem` que lança → lista vazia sem erro.
- [ ] **Step 3: Rodar e ver falhar.** `npx vitest run src/favorites`
- [ ] **Step 4: Implementar.** `update` sempre relê o armazenamento antes de aplicar a mudança.
- [ ] **Step 5: Rodar:** tudo passa.
- [ ] **Step 6: Commit** `feat(web): keep favourites on the device`.

### Task 3: Site — paradas com estrela

**Files:**
- Modify: `frontend/src/planner/{searchStations.ts,StationField.tsx,PlanView.tsx,planner.css}`, `frontend/src/i18n/messages/{en,de,pt}.ts`
- Test: `searchStations.test.ts`, `StationField.test.tsx`, `PlanView.test.tsx`

Os testes atuais que exigem `localStorage` vazio depois de uma busca continuam valendo: buscar não grava nada, só salvar grava.

**Interfaces:**
- Produces: `searchStations(stations, query, limit = 200, starred?: ReadonlySet<string>)`; `StationField` recebe `starred: ReadonlySet<string>` e `onToggleStar(stationId: string): void`.

A estrela é um botão ao lado do nome da estação escolhida, não dentro da lista: um botão dentro de uma opção não funciona com leitor de tela. Rótulo `starStation`, `aria-pressed` conforme o estado. Na lista, a parada salva mostra ★ e seu nome acessível termina com `savedStation`.

- [ ] **Step 1: Testes.** Sem texto, salvas primeiro, em ordem alfabética, depois as outras. Com texto, salvas primeiro só dentro do mesmo grau de acerto: a busca `alex` mantém `Alexanderplatz` à frente de uma salva que só contém `alex` no meio de uma palavra. O limite de 200 nunca corta uma salva que combina. Clicar na estrela grava o `station_id` e a lista reordena; a estrela não aparece sem estação escolhida; falha ao gravar mostra `notSaved` com `role="alert"`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** `PlanView` chama `useFavorites()` e passa o conjunto aos dois campos.
- [ ] **Step 4: Rodar** `npx vitest run src/planner src/i18n`: tudo passa.
- [ ] **Step 5: Commit** `feat(web): show saved stations first`.

### Task 4: Site — salvar trajeto e criar a volta

**Files:**
- Create: `frontend/src/planner/TimeSelect.tsx`, `frontend/src/favorites/JourneyForm.tsx`
- Modify: `frontend/src/planner/{DepartureChooser,PlanView}.tsx`, `planner.css`, mensagens
- Test: `frontend/src/favorites/JourneyForm.test.tsx`, `PlanView.test.tsx`

**Interfaces:**
- Produces: `TimeSelect({ value, onChange }: { value: string; onChange(time: string): void })`, com os dois seletores atuais do `DepartureChooser`; `JourneyForm({ draft, allowReturn, onSave, onCancel }: { draft: JourneyDraft; allowReturn: boolean; onSave(draft: JourneyDraft, withReturn: boolean): void; onCancel(): void })`.

**Comportamento:**
- Com uma viagem escolhida, `saveJourney` aparece acima do detalhe. Abre o formulário no lugar, com foco no nome; fechar devolve o foco ao botão.
- O formulário mostra trajeto e linhas (`U2 → Pankow`), nome (até 60 caracteres; vazio volta ao nome sugerido), hora e sete botões de dia com `aria-pressed`. Sem nenhum dia, os botões de salvar ficam desativados e `chooseDay` aparece. Nomes dos dias por `Intl`: curto na tela, completo no rótulo.
- Salvar fecha e anuncia `journeySaved` com `role="status"`. Falha mantém o formulário aberto e mostra `notSaved`.
- Salvar com volta: troca origem e destino, usa "Outro horário" na mesma data pesquisada com `returnTimeOf`, busca na hora e mostra `chooseReturn`. A viagem escolhida em seguida já traz o nome invertido e os mesmos dias. Mudar o horário mantém esse modo; mudar estação, trocar o sentido, abrir um favorito ou salvar encerra.

- [ ] **Step 1: Testes do formulário:** valores iniciais, nome vazio, nenhum dia, cancelar, hora fora da grade de 5 min (08:02 continua 08:02), sem `saveWithReturn` quando `allowReturn` é falso.
- [ ] **Step 2: Testes em `PlanView`:** o conteúdo de `localStorage` depois de salvar é exatamente o esperado, com `agencyId` e `directionId`; volta de uma ida às 08:02 pede ao planejador origem e destino trocados, mesma data e `departure_after: '17:00:00'`; o segundo rascunho traz `Trabalho → Casa` e os dias da ida; trocar estação encerra o modo de volta; os textos em alemão e português aparecem.
- [ ] **Step 3: Rodar e ver falhar.**
- [ ] **Step 4: Implementar.** Em `PlanView`, `search` passa a receber `{ origin, destination, departure }` explícitos, para a busca não depender de estado que ainda não mudou.
- [ ] **Step 5: Rodar** `npx vitest run src/planner src/favorites src/i18n`: tudo passa, inclusive os testes atuais do `DepartureChooser` sem alteração.
- [ ] **Step 6: Commit** `feat(web): save a journey and its return`.

### Task 5: Site — lista de trajetos salvos

**Files:**
- Create: `frontend/src/favorites/FavoriteList.tsx`
- Modify: `frontend/src/planner/PlanView.tsx`, `planner.css`
- Test: `frontend/src/favorites/FavoriteList.test.tsx`, `PlanView.test.tsx`

**Interfaces:**
- Consumes: `JourneyForm`, `useFavorites`.
- Produces: `FavoriteList({ journeys, stations, onOpen, onReplace, onRemove }: { journeys: FavoriteJourney[]; stations: Station[] | null; onOpen(origin: Station, destination: Station): void; onReplace(journey: FavoriteJourney): boolean; onRemove(id: number): boolean })`.

**Comportamento:**
- Fica no topo do planejador; não aparece sem trajetos. Cada cartão mostra nome, estações, linhas, hora e dias.
- Tocar preenche origem, destino e "Agora" e já busca. Cancela uma busca em curso. Se a data de hoje está fora da tabela, só preenche e o aviso atual aparece.
- Com a lista de estações ainda carregando, abrir fica desativado; editar e apagar funcionam. Se uma estação não existe mais, mostra `stationGone` no lugar de abrir.
- Editar usa `JourneyForm` com `allowReturn={false}`. Apagar pede confirmação no próprio cartão; depois o foco vai para o título da lista ou, se ela sumiu, para o primeiro campo de estação.

- [ ] **Step 1: Testes** de cada item acima. Em especial: abrir durante uma busca pendente → a resposta antiga é ignorada e só a nova aparece; estação ausente → nenhuma chamada a `planStationJourneys`; cancelar a exclusão mantém o trajeto; remontar a página mantém a lista.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** a suíte do site, `npm run lint` e `npm run build` em `frontend/`, em paralelo: tudo passa.
- [ ] **Step 5: Commit** `feat(web): open, edit and delete saved journeys`.

### Task 6: App — formato e armazenamento

**Files:**
- Modify: `mobile/package.json`, `mobile/package-lock.json`, `mobile/app.json`
- Create: `mobile/src/favorites/favorites.ts`, `useFavorites.ts`
- Test: `mobile/src/favorites/__tests__/favorites.test.ts`, `useFavorites.test.tsx`, `mobile/src/api/__tests__/androidNetworkSecurity.test.ts`

**Interfaces:**
- Produces: as mesmas funções e tipos da Tarefa 2; `useFavorites(): { favorites: Favorites | null; update(change): Promise<boolean> }`, com `null` enquanto carrega ou se a leitura falhou.

- [ ] **Step 1: Instalar** `@react-native-async-storage/async-storage@2.2.0` com `npm install --save-exact`, em `mobile/`. Mapear no Jest para `@react-native-async-storage/async-storage/jest/async-storage-mock`.
- [ ] **Step 2: Testes.** Os casos puros da Tarefa 2, incluindo o mesmo texto JSON literal lido pelos dois lados. Hook: antes de carregar, `update` devolve `false` e não grava; leitura que falha mantém `null` e nunca grava; duas mudanças seguidas sem esperar ficam as duas gravadas, em ordem; escrita que falha devolve `false` e a tela não muda. Configuração: `app.json` tem `android.allowBackup === false`.
- [ ] **Step 3: Rodar e ver falhar.** `npx jest src/favorites src/api`
- [ ] **Step 4: Implementar.** As gravações entram em fila sobre o último valor em memória.
- [ ] **Step 5: Rodar** o mesmo e `npm run typecheck`: tudo passa.
- [ ] **Step 6: Commit** `feat(mobile): keep favourites on the device, out of cloud backup`.

O `allowBackup` do `app.json` só chega ao Android pelo prebuild: antes do próximo build,
rodar `npx expo prebuild --platform android` em `mobile/`, e o
`android/app/src/main/AndroidManifest.xml` precisa então mostrar `allowBackup="false"`. Só os
APKs gerados assim ficam com o backup desligado. Gerar APK está fora desta etapa.

### Task 7: App — estrela e salvar trajeto

**Files:**
- Create: `mobile/src/components/TimeButton.tsx`, `mobile/src/favorites/JourneyForm.tsx`
- Modify: `mobile/App.tsx`, `mobile/src/stations/searchStations.ts`, `mobile/src/components/{StationPicker,DepartureChooser}.tsx`, `mobile/src/screens/{PlanJourneyScreen,JourneyDetailScreen}.tsx`, `mobile/src/i18n/messages/{en,de,pt}.ts`
- Test: testes existentes desses arquivos e `mobile/src/favorites/__tests__/JourneyForm.test.tsx`

**Interfaces:**
- Consumes: Tarefa 6.
- Produces: `searchStations` com `starred`, como na Tarefa 3; `StationPicker` com `starred` e `onToggleStar`; `TimeButton({ value, onChange, label })`, extraído do `DepartureChooser`; `JourneyForm` com as mesmas props da Tarefa 4, em `Modal` de tela cheia; `onOpenJourney(item, snapshot, route: { origin: Station; destination: Station })`; `JourneyDetailScreen` recebe `draft: JourneyDraft`, `canSave: boolean` e `onSave(draft: JourneyDraft, withReturn: boolean): Promise<boolean>`.

`App` é o dono de `useFavorites()`. As regras de tela são as das Tarefas 3 e 4. `saveJourney` fica acima da linha do tempo e desativado enquanto `favorites` é `null`. Nesta tarefa, `allowReturn` é falso; a volta entra na Tarefa 8.

- [ ] **Step 1: Testes** equivalentes aos da Tarefa 3 e aos do formulário da Tarefa 4. Mais: botão voltar do Android fecha o formulário e mantém a viagem; botões com estado `selected` nos dias e na estrela.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** `npx jest` e `npm run typecheck`, em paralelo: tudo passa.
- [ ] **Step 5: Commit** `feat(mobile): save stations and journeys`.

### Task 8: App — lista e volta

**Files:**
- Create: `mobile/src/favorites/FavoriteList.tsx`
- Modify: `mobile/App.tsx`, `mobile/src/screens/PlanJourneyScreen.tsx`
- Test: `mobile/src/favorites/__tests__/FavoriteList.test.tsx`, `PlanJourneyScreen.test.tsx`, `mobile/__tests__/App.test.tsx`

**Interfaces:**
- Produces: `FavoriteList` com as props da Tarefa 5, em que `onReplace` e `onRemove` devolvem `Promise<boolean>`; `PlanJourneyScreen` recebe `returnPlan: ReturnPlan | null` e `onReturnEnd(): void`, com

```ts
export type ReturnPlan = {
  origin: Station; destination: Station; serviceDate: string; time: string
  name: string | null; days: number[]
}
```

Regras da lista: Tarefa 5. Salvar com volta fecha o detalhe, mostra o planejador com a busca da volta e `chooseReturn`; `App` guarda o `ReturnPlan` até `onReturnEnd` ou até a volta ser salva, e o usa no rascunho seguinte.

- [ ] **Step 1: Testes** equivalentes aos da Tarefa 5 e, em `App.test.tsx`, o caminho inteiro: buscar → abrir → salvar com volta → escolher a volta → salvar → os dois trajetos na lista e no AsyncStorage → remontar `App` → continuam lá → tocar busca com "Agora".
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** `npx jest`, `npm run typecheck` e `npm run export:android`, em paralelo: tudo passa. `dist/` não entra no git.
- [ ] **Step 5: Commit** `feat(mobile): list saved journeys and plan the return`.

### Task 9: Documentação e verificação final

**Files:**
- Modify: `README.md`, `docs/superpowers/specs/2026-12-29-favorite-delay-alerts-design.md` (§2 e estado da etapa 2)

- [ ] **Step 1: README.** Como salvar, onde os dados ficam, que limpar os dados do navegador ou desinstalar o app apaga os favoritos, e que site e app não se sincronizam.
- [ ] **Step 2: Conferir** que `favorites.ts` do site e do app têm a mesma lógica, desconsiderando pontuação e imports.
- [ ] **Step 3: Rodar em paralelo:** `uv run pytest -q`; testes, lint e build do site; Jest e typecheck do app. Tudo passa.
- [ ] **Step 4: Registrar pendências do usuário:** ver as telas do site e do app, revisar os textos nos três idiomas e gerar o APK quando quiser retomá-lo.
- [ ] **Step 5: Commit** `docs: describe saved journeys and stations`.
