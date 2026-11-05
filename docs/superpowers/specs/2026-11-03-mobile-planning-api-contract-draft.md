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

## Referências locais

- Design Stage 2 GPS-free: `docs/superpowers/specs/2026-11-02-mobile-stage-2-gps-free-design.md`
- Recursos de tracking/localização de passageiros não fazem parte deste contrato nem estão autorizados.
- Planner: `src/bvg_radar/planning/local_gtfs.py`
- API existente: `src/bvg_radar/api/routes.py`
- Lifecycle atual: `src/bvg_radar/server.py`
