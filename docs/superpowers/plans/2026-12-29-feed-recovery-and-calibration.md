# Etapa 1: recuperar a fonte e calibrar o limite — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O projeto volta a ler a fonte ao vivo do VBB, com a tabela de horários certa, e mede quantas linhas passariam do limite de "muito atrasada".

**Architecture:** Uma constante única identifica o programa nas três chamadas ao VBB. Um módulo puro, `alerts/line_delays.py`, calcula o atraso por linha e sentido a partir do snapshot já normalizado; a etapa 3 vai usar o mesmo cálculo. Um comando de calibração faz leituras espaçadas e imprime só totais.

**Tech Stack:** Python, aiohttp, pytest. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-29-favorite-delay-alerts-design.md` (aprovado em 2026-12-29; §2, §5, §8 e §10).

## Global Constraints

- Branch `feat/favorite-delay-alerts`. Stage só os caminhos da tarefa, nunca `git add .`; nunca `git push`. Não tocar `AGENTS.md`, `mission-control-dashboard.html` nem os arquivos modificados ou não rastreados de outras frentes.
- Sem navegador, preview, WebGL ou GPU. Sem `supabase db reset`, sem importar a tabela para o banco.
- Identificação, exatamente: `bvg-3d-radar/1.0 (+https://github.com/Saicrohop/bvg-3d-transit-radar)`. Nenhum e-mail ou nome.
- Testes nunca acessam a rede. Só a Tarefa 4 fala com o VBB.
- Intervalo mínimo entre leituras: 60 segundos. HTTP 403 ou 429: parar e relatar; não variar cabeçalhos para contornar.
- Nenhum dado baixado entra no git. A saída da calibração contém só totais, sem código de viagem.
- "Muito atrasada" (provisório): mediana ≥ 10 min, com 2 ou mais viagens em curso.
- Cada commit termina com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. **Viagem que passa da meia-noite ou dia de mudança de horário:** o atraso não ganha nem perde uma hora. (Tarefa 2)
2. **Viagem que ainda não começou ou já terminou:** não entra na mediana, senão a linha parece pontual. (Tarefa 2)
3. **Mesmo nome em empresas diferentes:** as viagens não se misturam. (Tarefa 2)
4. **Tabela de horários diferente da fonte:** o comando avisa e não apresenta os números como válidos. (Tarefa 3)
5. **VBB recusa no meio das leituras:** o comando para na hora e mostra a explicação recebida. (Tarefa 3)

## Estrutura de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/bvg_radar/http_identity.py` | Identificação enviada ao VBB |
| `src/bvg_radar/alerts/line_delays.py` | Atraso por linha e sentido, sem rede |
| `src/bvg_radar/alerts/calibration.py` | Leituras espaçadas e resumo em totais |
| `scripts/calibrate_line_delays.py` | Ponto de entrada do comando |

---

### Task 1: Identificação com contato

**Files:**
- Create: `src/bvg_radar/http_identity.py`
- Modify: `src/bvg_radar/realtime/source.py:62`, `src/bvg_radar/gtfs_compatibility.py:264`, `src/bvg_radar/static_gtfs.py:362`
- Test: `tests/test_gtfs_realtime_source.py`, `tests/test_gtfs_compatibility.py`, `tests/test_static_gtfs_update.py`

**Interfaces:**
- Produces: `USER_AGENT: str`; `GtfsRealtimeFetchError.status: int | None` e `.detail: str | None`.

- [ ] **Step 1: Trocar o valor esperado nos testes** pelo literal completo das Global Constraints, não pela constante, nas 6 ocorrências de `bvg-3d-radar/1.0` em `tests/`.
- [ ] **Step 2: Teste novo da recusa** em `test_gtfs_realtime_source.py`:

```python
def test_refusal_keeps_the_upstream_explanation() -> None:
    session = FakeSession([FakeResponse(403, b"lacks contact details\x00" + b"x" * 5000)])
    source = AiohttpGtfsRealtimeSource(session, "https://feed.example/data")
    with pytest.raises(GtfsRealtimeFetchError, match="^GTFS-RT request failed with HTTP 403$") as caught:
        asyncio.run(source.fetch())
    assert caught.value.status == 403
    assert caught.value.detail.startswith("lacks contact details")
    assert "\x00" not in caught.value.detail
    assert len(caught.value.detail) <= 600
```

- [ ] **Step 3: Rodar e ver falhar:** `uv run pytest tests/test_gtfs_realtime_source.py tests/test_gtfs_compatibility.py tests/test_static_gtfs_update.py -q`
- [ ] **Step 4: Implementar.** `GtfsRealtimeFetchError.__init__(self, message: str, *, status: int | None = None, detail: str | None = None)`. A mensagem não muda, porque o worker a registra. `detail` lê no máximo 600 bytes, decodifica com `errors="replace"` e troca caracteres de controle por espaço; erro nessa leitura resulta em `None`. O `aiohttp` já envia `Accept-Encoding`; não adicionar.
- [ ] **Step 5: Rodar o mesmo comando:** tudo passa. `grep -rn '"bvg-3d-radar/1.0"' src` não encontra nada.
- [ ] **Step 6: Commit** `fix(feed): identify the project to VBB with a contact`.

### Task 2: Atraso por linha e sentido

**Files:**
- Create: `src/bvg_radar/alerts/__init__.py`, `src/bvg_radar/alerts/line_delays.py`
- Test: `tests/test_line_delays.py`

**Interfaces:**
- Consumes: `TripUpdate` e `StopTimeUpdate` de `realtime/models.py`; `route_mode` de `planning/modes.py`; `parse_gtfs_time` de `planning/local_gtfs.py`.
- Produces:

```python
@dataclass(frozen=True, slots=True)
class LineKey:
    agency_id: str
    mode: str
    short_name: str
    direction_id: int | None

@dataclass(frozen=True, slots=True)
class PlannedTrip:
    line: LineKey
    times: Mapping[int, tuple[int, int]]  # stop_sequence -> (chegada, partida), em segundos GTFS

def load_planned_trips(gtfs_directory: Path, trip_ids: Collection[str]) -> dict[str, PlannedTrip]: ...
def trip_delay_seconds(update: TripUpdate, planned: PlannedTrip, now: int) -> int | None: ...
def line_delays(updates: Iterable[TripUpdate], planned: Mapping[str, PlannedTrip], now: int) -> dict[LineKey, list[int]]: ...
```

**Regras:**
- Hora prevista = "meio-dia menos 12 h" do `service_date` em Berlim + tempo GTFS.
- A próxima parada é a primeira, por `stop_sequence`, com relação `SCHEDULED` e evento ≥ `now`. Usa a partida; sem partida, a chegada. O horário do evento vale mais que o campo de atraso; só com o campo, evento = previsto + atraso.
- `None` se a viagem não é `SCHEDULED`, não tem `service_date`, a primeira partida prevista é depois de `now`, não resta parada futura, ou o atraso passa de 4 h em módulo.
- Uma viagem parada no início, depois da hora prevista, conta como em curso.

- [ ] **Step 1: Escrever os testes**, com `service_date=date(2026, 12, 29)`, partida prevista `08:00:00` e paradas a cada 10 min, salvo indicação:

| Teste | Afirma |
|---|---|
| `test_measures_the_next_stop_not_the_past_one` | parada passada com +20 min, próxima com +12 min → `720` |
| `test_event_time_wins_over_the_delay_field` | horário diz +12 min, campo diz 0 → `720` |
| `test_uses_the_delay_field_without_a_time` | só campo `720` → `720` |
| `test_ignores_skipped_and_no_data_stops` | próxima `SKIPPED`, seguinte +12 min → `720` |
| `test_trip_not_started_is_not_running` | `now` = 07:59 → `None` |
| `test_trip_held_at_its_first_stop_counts` | `now` = 08:05, partida prevista 08:12 → `720` |
| `test_finished_trip_is_not_running` | todos os eventos passados → `None` |
| `test_canceled_trip_has_no_delay` | relação `CANCELED` → `None` |
| `test_implausible_delay_is_ignored` | +4 h 01 min → `None` |
| `test_night_trip_after_midnight` | `24:40:00` de 28/12 com evento 00:52 de 29/12 → `720` |
| `test_spring_clock_change` | `08:00:00` de 2027-03-28, evento às 08:12 de Berlim → `720` |
| `test_same_name_of_two_agencies_stays_apart` | `U1` das empresas `1` e `796` → duas chaves com um valor cada |
| `test_four_route_ids_of_one_line_are_joined` | quatro `route_id` da `S1`, mesma empresa e sentido → uma chave com quatro valores |
| `test_loader_reads_only_wanted_trips` | dois `trip_ids` pedidos, um inexistente → dicionário com um item |

- [ ] **Step 2: Rodar e ver falhar:** `uv run pytest tests/test_line_delays.py -q`
- [ ] **Step 3: Implementar.** Ler os CSV com `utf-8-sig`, em fluxo, sem guardar as linhas de outras viagens.
- [ ] **Step 4: Rodar:** tudo passa.
- [ ] **Step 5: Commit** `feat(alerts): measure today's delay per line and direction`.

### Task 3: Comando de calibração

**Files:**
- Create: `src/bvg_radar/alerts/calibration.py`, `scripts/calibrate_line_delays.py`
- Modify: `package.json` (`"alerts:calibrate": "uv run python scripts/calibrate_line_delays.py"`)
- Test: `tests/test_alert_calibration.py`

**Interfaces:**
- Consumes: Tarefas 1 e 2; `AiohttpGtfsRealtimeSource`.
- Produces: `summarize(snapshot: GtfsRealtimeSnapshot, planned: Mapping[str, PlannedTrip], now: int) -> dict[str, object]` e `cli_main(argv: Sequence[str] | None = None, *, source=None, sleep=asyncio.sleep, clock=time.time, stdout=None) -> int`.

**Comando:** `--reads N` (padrão 1), `--interval S` (padrão 600; menor que 60 é erro de argumento) e `--gtfs-directory` (padrão `data/gtfs-static/GTFS`). Imprime uma linha JSON por leitura, com estas chaves:

`read_at` (Berlim, ISO), `feed_age_seconds`, `trips`, `matched_ratio` (viagens `SCHEDULED` encontradas ÷ total `SCHEDULED`), `canceled`, `running`, `delay_minutes` (`p50`, `p75`, `p90`, `p95`, `max`), `lines_with_two_or_more`, `late_lines` (linhas com 2+ viagens e mediana ≥ 5, 8, 10, 12 e 15 min), `late_single_trip_lines` (mesmos limites, linhas com uma só viagem em curso) e `late_lines_by_mode` (para 10 min).

**Saída:** `0` tudo válido; `1` alguma leitura com `matched_ratio` < 0,99, com o aviso `timetable does not match the feed; run npm run gtfs:update-static`; `2` fonte recusou ou falhou, com o status e a explicação recebida.

- [ ] **Step 1: Escrever os testes**, com fonte, relógio e espera falsos:
  - `test_summary_has_totals_only`: 3 viagens da mesma linha com 9, 10 e 11 min → `late_lines == {"5": 1, "8": 1, "10": 1, "12": 0, "15": 0}`; nenhum `trip_id` aparece no JSON.
  - `test_single_trip_lines_are_reported_apart`: uma viagem com 20 min → `late_lines["10"] == 0` e `late_single_trip_lines["10"] == 1`.
  - `test_waits_between_reads`: `--reads 3 --interval 600` → esperas `[600, 600]` e 3 leituras.
  - `test_rejects_a_short_interval`: `--interval 59` → `SystemExit` e nenhuma leitura.
  - `test_mismatched_timetable_exits_with_one`: 1 de 2 viagens encontrada → saída `1` com o aviso.
  - `test_refusal_stops_at_once`: segunda leitura com erro `status=403, detail="lacks contact"` em `--reads 5` → 2 leituras, saída `2`, texto contém `lacks contact`.
  - `test_not_modified_is_not_counted_as_a_read`: `NOT_MODIFIED` → imprime `{"read_at": …, "not_modified": true}` e segue.
- [ ] **Step 2: Rodar e ver falhar:** `uv run pytest tests/test_alert_calibration.py -q`
- [ ] **Step 3: Implementar.** As viagens já carregadas ficam em memória entre leituras; o arquivo de horários só é relido se aparecerem viagens novas que ele ainda não procurou.
- [ ] **Step 4: Rodar:** tudo passa. Depois a suíte Python inteira, `uv run pytest -q`.
- [ ] **Step 5: Commit** `feat(alerts): add a totals-only delay calibration command`.

### Task 4: Tabela nova, leituras reais e decisão

Execução com rede. Não é código; o resultado é a evidência no desenho.

- [ ] **Step 1: Guardar a tabela atual.** O atualizador apaga a anterior depois da troca. Conferir 2 GB livres e copiar `data/gtfs-static/` para `data/gtfs-static/previous-16335f2d/`, que o git já ignora.
- [ ] **Step 2: Atualizar:** `npm run gtfs:update-static`. Os critérios já existentes (99% das viagens encontradas, mínimo de 1.000, idade máxima da fonte) recusam uma tabela errada e mantêm a atual. Se recusar, parar e relatar.
- [ ] **Step 3: Conferir.** `manifest.json` cobre hoje e tem `compatibility.status` aprovado; comparar o começo do `archive_sha256` com o código informado pela fonte e anotar se coincidem. Rodar `uv run pytest tests/test_planning_real_snapshot.py -q`. Se o planejador deixar de funcionar com a tabela nova, restaurar a cópia do Step 1.
- [ ] **Step 4: Uma leitura:** `npm run alerts:calibrate`. Esperado: saída `0` e `matched_ratio` ≥ 0,99.
- [ ] **Step 5: Medir o pico.** Em 3 dias úteis a partir de segunda-feira, 2027-01-04, das 07:00 às 09:00 e das 16:00 às 18:00 de Berlim: `npm run alerts:calibrate -- --reads 13 --interval 600`. O computador precisa estar ligado. A semana entre Natal e Ano-Novo não representa um dia normal: a leitura de 2026-12-29 às 08:50 não teve nenhuma linha acima de 3 min, mas com só 10% das viagens encontradas.
- [ ] **Step 6: Levar os números ao usuário** e perguntar qual limite fixar. Registrar no §5 do desenho a tabela de totais, a data e a decisão.
- [ ] **Step 7: Commit** só do desenho: `docs: record delay calibration and the chosen limit`. A cópia da tabela antiga só é apagada com o ok do usuário.

As Tarefas 1 a 3 e os Steps 1 a 4 não dependem do Step 5. A etapa 2 pode andar enquanto se espera o pico.
