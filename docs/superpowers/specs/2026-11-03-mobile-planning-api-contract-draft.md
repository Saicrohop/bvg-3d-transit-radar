# Etapa 2 — Contrato de design do planejador móvel (implementação local autorizada)

- **Estado:** contrato de design aprovado para o protótipo privado; implementação local autorizada dentro dos limites abaixo.
- **Escopo:** serviço FastAPI privado, read-only, sobre GTFS estático local. Sem ingestão GTFS-RT, banco, localização, contas ou observações de passageiros.
- **Decisões do usuário:** caminhos sem versão durante protótipo privado; versionar antes de distribuição; schemas/limites/erros propostos aprovados como design; corpos das requisições não entram em logs; serviço limitado a loopback, sem LAN/público.
- **Privacidade:** origem/destino/data podem revelar intenção de viagem. Não persistir requisições/resultados nem adicionar identificadores, analytics ou histórico neste serviço.

## 1. Operação proposta

O serviço privado de planejamento é uma factory FastAPI isolada sobre o snapshot GTFS local e invoca `LocalGtfsSchedulePlanner`. Não usar `create_app()` atual, pois o lifespan inicia o worker de ingestão GTFS-RT; não iniciar worker, banco ou chamada externa. A rede do serviço fica restrita a loopback para desenvolvimento local; sem LAN/público. A autenticação não é definida para o protótipo local e deve ser decidida antes de qualquer ampliação de rede.

O snapshot oficial continua sendo atualizado pelo responsável do projeto a partir da fonte VBB. Passageiros não editam `routes.txt`, `trips.txt`, `stop_times.txt` nem o hash do snapshot. Observações colaborativas futuras serão uma camada separada e permanecem fora deste contrato/GPS-free shell.

## 2. Candidato A — busca de paradas

`POST /api/planner/stops/search`

**Body proposto:**

```json
{
  "query": "Nollendorfplatz",
  "limit": 20
}
```

**Validação do protótipo (aprovada como design):** aparar espaços externos e busca literal case-insensitive com `casefold`; query de 2–80 caracteres; `limit` padrão 20/máximo 50. Não há transliteração, busca fonética, endereço, geocoding nem busca por coordenadas. Esses limites são do protótipo privado, não contrato de distribuição.

**Resposta candidata (shape ilustrativo; não veio de endpoint executado):**

```json
{
  "snapshot": {
    "schedule_hash": "7c93c04b",
    "downloaded_at": "2026-10-18T18:07:48Z"
  },
  "matches": [
    {
      "stop_id": "de:11000:900056102::4",
      "stop_name": "U Nollendorfplatz (Berlin)",
      "location_type": 0,
      "parent_station_id": "de:11000:900056102",
      "platform_code": "2 (U2)"
    }
  ]
}
```

`platform_code` é opcional e vem de `stops.txt` por meio do catálogo local. A busca por nome é um adapter separado. Não ocultar plataformas distintas que compartilham o mesmo nome. O client seleciona e envia `stop_id`, não latitude/longitude. Restringir matches a plataformas boardable (`location_type=0`); estações-pai podem ser mostradas apenas como agrupadores, sem consulta direta como plataforma. Nas respostas de viagem, incluir `origin_platform_code` e `destination_platform_code` para viagens diretas, e `from_platform_code` e `to_platform_code` em cada perna da sugestão; todos são nullable se o código estiver ausente no catálogo local. Estes campos aditivos são detalhe do adapter local privado, não criam endpoint novo nem ampliam exposição pública.

## 3. Candidato B — consulta de itinerários programados

`POST /api/planner/journeys`

**Body proposto:**

```json
{
  "origin_stop_id": "de:11000:900056102::4",
  "destination_stop_id": "de:11000:900100003::2",
  "service_date": "2026-11-03",
  "departure_after": "08:00:00",
  "direct_limit": 5
}
```

**Validação do protótipo (aprovada como design):** IDs de parada como texto opaco; `service_date` em ISO `YYYY-MM-DD` e dentro de `calendar_min_date..calendar_max_date` do snapshot. `departure_after` é hora do dia de serviço. Regex canônica: `^[0-9]{1,3}:[0-5][0-9]:[0-5][0-9]$` (hora de 0–999; minutos/segundos `00`–`59`), imposta pelo adapter porque `parse_gtfs_time()` aceita minutos/segundos de largura variável. `direct_limit` padrão 5, máximo 20. Não persistir corpos ou resultados; logging de host/proxy/infraestrutura requer auditoria antes de qualquer implantação (ver seção 4).

As buscas de itinerário usam apenas partidas com `pickup_type=0`. `pickup_type=2` exige contato prévio com a agência e `pickup_type=3` exige coordenação com o motorista; este shell não oferece esses fluxos, então não os sugere como itinerários embarcáveis. A consulta interna de próximas partidas preserva `pickup_type` 2/3 para que um consumidor futuro possa exibir as restrições explicitamente.

O serviço chama `find_direct_journeys(...)` e `find_earliest_journey(...)`. Viagens diretas são ordenadas por partida; pode haver uma única sugestão com trocas. Se a sugestão tiver somente uma perna, evitar duplicá-la na seção de transferências. O app deve chamá-la “uma sugestão programada”, não busca exaustiva nem melhor rota global.

**Resposta candidata:**

```json
{
  "snapshot": {
    "schedule_hash": "7c93c04b",
    "downloaded_at": "2026-10-18T18:07:48Z",
    "calendar_min_date": "2026-10-15",
    "calendar_max_date": "2026-12-12"
  },
  "operation_confirmed": false,
  "operation_message": "Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.",
  "direct_journeys": [
    {
      "trip_id": "308887037",
      "route_id": "17514_400",
      "route_short_name": "U2",
      "trip_headsign": "S+U Pankow (Berlin)",
      "direction_id": 1,
      "service_date": "2026-11-03",
      "origin_stop_id": "de:11000:900056102::4",
      "origin_stop_name": "U Nollendorfplatz (Berlin)",
      "origin_platform_code": "2 (U2)",
      "destination_stop_id": "de:11000:900100003::2",
      "destination_stop_name": "S+U Alexanderplatz Bhf (Berlin)",
      "destination_platform_code": "2",
      "departure_time": "08:02:00",
      "arrival_time": "08:18:30",
      "duration_seconds": 990,
      "operation_confirmed": false
    }
  ],
  "transfer_suggestion": null
}
```

O `direction_id` nullable está incluído no objeto direto. `operation_message` fica no topo como mensagem comum para todos os resultados (normalização deliberada do modelo); cada viagem e a sugestão carregam `operation_confirmed: false`.

Quando existir sugestão com trocas, `transfer_suggestion` contém `service_date`, `departure_time`, `arrival_time`, `duration_seconds`, `legs[]`, `transfers[]` e `operation_confirmed: false`; herda a mensagem comum do topo. Campos de domínio propostos:

- `ScheduledLeg`: `trip_id`, `route_id`, `route_short_name` (nullable), `trip_headsign` (nullable), `from_stop_id`, `from_stop_name`, `from_platform_code` (nullable), `to_stop_id`, `to_stop_name`, `to_platform_code` (nullable), `departure_time`, `arrival_time`, `duration_seconds`.
- `ScheduledTransfer`: `from_stop_id`, `from_stop_name`, `to_stop_id`, `to_stop_name`, `transfer_type` (nullable), `min_transfer_time_seconds` (nullable), `scheduled_gap_seconds`, `pathway_traversal_seconds` (nullable), `pathway_stop_ids[]`, `pathway_ids[]`, `pathway_modes[]`.

A transferência pode descrever pathways/transfer rules do feed, mas não reivindica caminhada externa nem acessibilidade validada. Listas de pathway vazias significam que o planner não anexou pathway à transferência, não que o percurso seja acessível.

## 4. Semântica e erros propostos

- Este planejador VBB exige `calendar.txt` presente e não vazio. Se estiver ausente ou vazio, falhar fechado com `503 snapshot_unavailable`; não inferir ausência de serviço a partir disso. Comportamento generalizado baseado somente em `calendar_dates.txt` não faz parte deste escopo.
- Horários são GTFS programados no fuso `Europe/Berlin`; preservar `service_date` e tempos GTFS acima de 24:00. Mostrar mudança de dia no client.
- Resposta sem itinerários é sucesso com listas vazias **somente** quando a data está dentro da cobertura do snapshot e não há serviço ativo; isso não prova cancelamento nem operação normal. Se `service_date` estiver fora de `calendar_min_date..calendar_max_date`, retornar erro estável `service_date_out_of_coverage`, não uma lista vazia.
- Snapshot hash e data de download acompanham cada resposta; não enviar uma flag `stale` até medir a cadência VBB e aprovar a idade-limite.
- Se `frequencies.txt` contiver linhas, falhar explicitamente com código estável `unsupported_frequency_service`; não omitir viagens silenciosamente.
- Códigos HTTP candidatos: `400 invalid_json` para JSON malformado; `404 stop_not_found` apenas após verificar o ID no catálogo local; `422 invalid_request`, `stop_not_boardable`, `service_date_out_of_coverage` ou `unsupported_frequency_service`; `503 snapshot_unavailable` para manifesto, arquivo GTFS ou `calendar.txt` ausente/corrompido/vazio. `500 internal_error` é genérico e não revela filesystem, URL nem conteúdo.
- Não converter todo `ValueError` em `stop_not_found`: fazer membership check no catálogo ou usar erro tipado para ID desconhecido; mapear `UnsupportedStopLocation` separadamente para `stop_not_boardable`.
- Implementado: o adapter FastAPI normaliza JSON/validação malformados em envelopes seguros, distingue `frequencies.txt` não suportado de snapshot inválido, valida a cobertura do calendário antes do planejamento e mapeia IDs desconhecidos/paradas não embarcáveis em erros separados.
- Envelope candidato de erro: `{"error":{"code":"unsupported_frequency_service","message":"GTFS service type not supported"}}`; usar códigos estáveis e texto seguro, sem tracebacks/paths.
- A aplicação não registra bodies, pares origem/destino, resultados ou dados de viagem; o launcher local desativa access logs do Uvicorn. Isto é um requisito e uma verificação apenas do processo local — não prova ausência de logs do host, proxy ou infraestrutura. Auditar esses componentes antes de qualquer implantação ou exposição; não há proxy/ambiente de produção validado.

## 5. Limites de aprovação

O usuário aprovou os schemas, limites, semântica de erros e caminhos sem versão como design para um protótipo privado e autorizou a implementação local dentro destes limites. O serviço permanece restrito a loopback, sem LAN/público. Adicionar versionamento antes de distribuição; host remoto, autenticação e logging de infraestrutura exigem decisão/revisão própria antes de qualquer exposição.

Não expor este serviço pela API BVG/VBB; não chamar serviços externos. Não usar GPS nem incluir endpoint de observação colaborativa. Qualquer futura coleta de localização exige decisão e aprovação formal separadas; este contrato não a autoriza.

## 6. Extensões aditivas — planejador utilizável (etapa 2B, 2026-12)

Todas as extensões abaixo são **aditivas**: nenhum campo ou código de erro existente mudou de nome, tipo ou significado. O serviço continua privado, read-only, sobre GTFS estático, restrito a loopback (`127.0.0.1:8012`), sem docs/OpenAPI e com caminhos sem versão; versionar antes de qualquer distribuição continua obrigatório. Design: `docs/superpowers/specs/2026-12-10-mobile-usable-planner-design.md`.

### 6.1 Lista de estações — `GET /api/planner/stations`

Devolve a lista completa de estações do snapshot de uma vez; o app a guarda só em memória (sem cache em disco) e filtra localmente, de modo que as digitações não saem do aparelho. Sem parâmetros e sem body.

```json
{
  "snapshot": {
    "schedule_hash": "7c93c04b",
    "downloaded_at": "2026-10-18T18:07:48Z",
    "calendar_min_date": "2026-10-15",
    "calendar_max_date": "2026-12-12"
  },
  "stations": [
    {
      "station_id": "de:11000:900056102",
      "name": "S+U Nollendorfplatz (Berlin)",
      "child_stop_ids": ["de:11000:900056102::1", "de:11000:900056102::4"],
      "lines": [{"short_name": "U2", "mode": "u_bahn", "color": "#DA421E"}]
    }
  ]
}
```

- `station_id` é o prefixo DHID da área (`país:distrito:lugar`), ou o próprio `stop_id` quando não há prefixo DHID. Texto opaco para o client.
- Áreas do mesmo lugar são juntadas em uma estação (2026-12-29): mesmo nome, ou `lugar/detalhe` ao lado de uma estação com trem ou metrô, a até 300 m da área principal. A principal é a que tem trem ou metrô, depois a de nome sem detalhe, depois a de mais linhas. Só as estações juntadas trazem `other_station_ids` (ids das outras áreas) e `other_names` (nomes diferentes do principal); os dois campos são opcionais. `POST /api/planner/journeys` aceita qualquer um desses ids e busca no lugar inteiro.
- `name` vem da estação-pai cujo `stop_id` é a área, se existir; senão, do nome mais frequente das plataformas.
- `child_stop_ids` lista só plataformas embarcáveis (`location_type=0`) com pelo menos um embarque ou desembarque regular programado; estações sem plataforma servida não aparecem.
- `lines[]`: `short_name`, `mode` e `color` (nullable, `#RRGGBB` quando `routes.txt` traz cor válida). `mode` vem de `route_type`, nunca do nome curto: `400→u_bahn`, `109→s_bahn`, `900→tram`, `3/700→bus`, `2/100/106→regional`, `4/1000→ferry`, demais/ausente→`other`. Ordem: modo (u_bahn, s_bahn, tram, bus, regional, ferry, other) e depois nome natural.
- `snapshot` traz a cobertura do calendário, para a UI limitar datas antes da primeira busca.
- A lista é calculada uma vez por `schedule_hash` e mantida em memória; muda quando o hash muda. A mesma instância resolve os `station_id` em `POST /api/planner/journeys`.
- Erros: `503 snapshot_unavailable` (manifesto ou GTFS ausente/corrompido), `500 internal_error` genérico.
- Orçamento: ≤ 1,5 MB comprimido com gzip no snapshot real. Medido em 2026-12-11 (`tests/test_planning_real_snapshot.py`, opt-in): 13.492 estações, 3.500.494 bytes sem compressão, 348.811 bytes em gzip.

### 6.2 Consulta por estação — `POST /api/planner/journeys`

Cada lado aceita **ou** `*_stop_id` (plataforma, como antes) **ou** `*_station_id` (estação de §6.1); exatamente um por lado. Misturar lados é permitido (por exemplo `origin_stop_id` + `destination_station_id`).

```json
{
  "origin_station_id": "de:11000:900056102",
  "destination_station_id": "de:11000:900100003",
  "service_date": "2026-11-03",
  "departure_after": "08:00:00",
  "direct_limit": 5
}
```

- Os dois IDs num mesmo lado, ou nenhum, ou ID em branco → `422 invalid_request`.
- `station_id` desconhecido → `404 stop_not_found` (mesmo código e mensagem do `stop_id` desconhecido; o ID não é ecoado).
- A estação é expandida para `child_stop_ids`; um `stop_id` vira um conjunto de uma plataforma. O serviço chama `find_direct_journeys_between(...)` e `find_next_journeys_between(...)` com esses conjuntos, num único caminho para os dois formatos de requisição.
- Viagens diretas: uma por viagem (o melhor par embarque/desembarque entre as plataformas), ordenadas por partida absoluta, limitadas por `direct_limit` (antes das 06:00 incluem o serviço noturno do dia anterior, §6.5). `origin_stop_id`/`destination_stop_id` e os códigos de plataforma de cada item dizem qual plataforma foi escolhida.
- Lados que se sobrepõem (mesma estação nos dois lados, ou plataforma contida na estação do outro lado) → `200` com `direct_journeys: []` e `transfer_suggestion: null`, igual ao comportamento existente de origem == destino.
- Requisições só com `*_stop_id` continuam válidas e com os mesmos campos de antes, mais os campos aditivos de §6.3.

**`transfer_suggestion` nula tem significado limitado.** A sugestão vem da busca de chegada mais cedo, que só considera jornadas que chegam até **4 h** após `departure_after`. `null` significa "nenhuma sugestão dentro de 4 h" (ou sugestão de perna única, já coberta por `direct_journeys`), **não** "não existe rota". `direct_journeys` pode listar uma viagem posterior a essa janela enquanto `transfer_suggestion` é `null`; o app não deve dizer que não há conexão.

**`later_transfer_suggestions[]`** (2026-12-29): as próximas viagens com troca depois de `transfer_suggestion`, com os mesmos campos, no máximo 3 (4 no total). Só são buscadas quando `direct_journeys` está vazia; ao lado de viagens diretas a lista vem vazia. Cada uma parte e chega depois da anterior, então uma saída mais cedo que só espera mais pela mesma conexão não aparece. A janela de 4 h vale para todas, e por isso podem vir menos de 3. Um client deve aceitar a resposta de um serviço anterior, sem o campo.

**`include_alternatives`** (2026-12-29): campo opcional da requisição, booleano, padrão `false`. Com `true`, a resposta é a mesma e ganha dois campos. O client pede primeiro sem ele, mostra as viagens, e só então repete a consulta com ele, porque estas buscas podem demorar mais do que a principal. O serviço guarda em memória as 8 últimas buscas principais, então a repetição não as refaz; nada é gravado em disco. Sem o campo, ou com `false`, a resposta não muda. Um serviço anterior responde `422` à requisição com o campo; o client fica só com o que já mostrou.

- **`other_ways[]`**: outros caminhos com troca, por outras linhas, com os mesmos campos de `transfer_suggestion`, no máximo 2, por chegada. Para cada uma das duas pernas mais longas da melhor viagem, é a chegada mais cedo sem nenhuma linha que ligue as mesmas duas estações: trocar S25 por S1 no mesmo trecho não é outro caminho. Fica de fora o que chega mais tarde do que a melhor viagem mais 15 min ou mais metade da duração dela (vale o maior dos dois), o que usa mais de uma viagem a mais, o que não tem troca e o que repete a sequência de linhas de uma viagem já dada. Também vem ao lado de viagens diretas.
- **`transfers[].if_missed`**: o que pegar quando se perde essa conexão, em todas as viagens com troca da resposta: `{service_date, departure_time, arrival_time, from_stop_id, from_stop_name, from_platform_code, lines: [{route_short_name, route_mode, route_color}]}`. Supõe a pessoa na plataforma da conexão na hora em que ela parte; vale a chegada mais cedo ao destino com partida em um minuto posterior, contando o tempo da troca quando a partida é de outra plataforma. Perto da meia-noite olha também o dia de serviço vizinho. Usa no máximo duas viagens a mais do que as que faltavam. `null` quer dizer que nada assim foi encontrado em 4 h, **não** que não há como seguir.

### 6.3 Campos aditivos em viagens diretas e pernas

Cada item de `direct_journeys` e cada `transfer_suggestion.legs[]` ganha:

- `route_mode`: modo derivado de `route_type` (mesmo mapeamento de §6.1).
- `route_color`: `#RRGGBB` ou `null`.
- `agency_id`: empresa da linha, o `agency_id` de `routes.txt`, como texto opaco; `null` quando a coluna está ausente ou vazia. `agency.txt` não é lido. O mesmo `route_short_name` é usado por várias empresas, então uma linha se identifica por `agency_id`, `route_mode`, `route_short_name` e `direction_id`.
- `direction_id` (nas pernas; as viagens diretas já o traziam): `0`, `1` ou `null`, de `trips.txt`.
- `path_stops[]`: paradas programadas da viagem entre embarque e desembarque, **incluindo** as duas pontas, em ordem: `{stop_id, stop_name, lat, lon, arrival_time, departure_time}`. `lat`/`lon` são WGS84 de `stops.txt` e nullable quando ausentes; horários são GTFS programados (podem passar de 24:00). `path_stops[0].stop_id` é a plataforma de embarque e `path_stops[-1].stop_id` a de desembarque.

Um client deve aceitar a resposta de um serviço anterior sem `agency_id` e, nas pernas, sem `direction_id`.

`path_stops` é a sequência programada de paradas, não o traçado (`shapes.txt` não é lido) nem posição observada; o mapa deve ligar as paradas como aproximação e manter o rótulo "programado". Nenhum desses campos implica `operation_confirmed=true`.

### 6.4 Compressão e aquecimento

- Respostas com mais de 1024 bytes são comprimidas com gzip quando o client envia `Accept-Encoding: gzip` (`GZipMiddleware(minimum_size=1024)`).
- O launcher local (`python -m bvg_radar.planning.serve`) cria a app com `warm_on_startup=True`: antes de aceitar conexões carrega catálogo, planner, índice de horários (`warm_up()`) e lista de estações, para que a primeira consulta não pague a carga. Se o snapshot estiver ausente ou corrompido, a inicialização continua e as requisições respondem `503 snapshot_unavailable`. Bind `127.0.0.1:8012` e `access_log=False` inalterados; nenhum body ou resultado é registrado.

### 6.5 Serviço noturno do dia de serviço anterior

Em GTFS, uma viagem da madrugada pode pertencer ao dia de serviço **anterior** com horário acima de 24:00 (por exemplo `24:40:00` do dia 2 = 00:40 do dia 3). Para que "Agora" depois da meia-noite não esconda esse serviço:

- Quando `departure_after` é anterior a `06:00:00` e o dia de serviço anterior a `service_date` está dentro da cobertura do snapshot (`calendar_min_date`..`calendar_max_date`), o serviço também consulta o dia anterior com `departure_after` + 24 h (por exemplo `00:30:00` → `24:30:00`).
- `direct_journeys`: os resultados dos dois dias são unidos, ordenados pelo instante absoluto de partida (`service_date` + horário GTFS, medido a partir de "meio-dia menos 12 h" em `Europe/Berlin`) e só então limitados por `direct_limit`.
- `transfer_suggestion`: a busca de chegada mais cedo roda nos dois dias; fica a jornada com a chegada absoluta mais cedo. Se ela tiver uma só perna, `transfer_suggestion` continua `null`, como antes. `later_transfer_suggestions` junta os dois dias do mesmo modo, por chegada absoluta.
- Cada item mantém o seu próprio `service_date`; o client calcula horários absolutos (contagem regressiva, ordenação) a partir de `service_date` + horário, e não pode supor que todos os itens têm o `service_date` pedido.
- A verificação de cobertura de `service_date` não muda (`422 service_date_out_of_coverage`); se só o dia anterior estiver fora da cobertura, a consulta extra é omitida sem erro.
- A partir de `06:00:00` nada muda.

### 6.6 Origens aceitas (site local)

O site local passa a chamar o serviço pelo navegador. O CORS aceita somente estas origens (`PLANNER_CORS_ORIGINS`):

- `http://localhost:5173`
- `http://127.0.0.1:5173`
- `http://localhost:5175`
- `http://127.0.0.1:5175`

Métodos `GET` e `POST`, cabeçalhos `Accept` e `Content-Type`, sem credenciais. Outras origens (inclusive `null`) não recebem `Access-Control-Allow-Origin`. O `500 internal_error` das origens aceitas também leva `Access-Control-Allow-Origin` e `Vary: Origin`, para o site o distinguir de um serviço desligado. Formato e códigos de erro não mudam; o bind continua em loopback.

## Referências locais

- Design Stage 2 GPS-free: `docs/superpowers/specs/2026-11-02-mobile-stage-2-gps-free-design.md`
- Recursos de tracking/localização de passageiros não fazem parte deste contrato nem estão autorizados.
- Planner: `src/bvg_radar/planning/local_gtfs.py`
- API existente: `src/bvg_radar/api/routes.py`
- Lifecycle atual: `src/bvg_radar/server.py`
