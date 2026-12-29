# Etapa 2B — Planejador mobile utilizável (paradas, horário, contagem regressiva e mapa 2D)

- **Data:** 2026-12-10
- **Estado:** design **aprovado pelo usuário em 2026-12-10**, com as decisões da §9.
  Nada implementado. Próximo passo: plano de implementação.
- **Branch:** `feat/mobile-usable-planner`
- **Base:** Etapa 2 GPS-free (`2026-11-02-mobile-stage-2-gps-free-design.md`) e contrato
  (`2026-11-03-mobile-planning-api-contract-draft.md`).

## 1. Por que esta etapa existe

Em 2026-12-10 o APK arm64 foi testado num Samsung SM-S918B via USB (`adb reverse`, serviço
em `127.0.0.1:8012`). O caminho técnico funcionou: busca de paradas e consulta de viagens
chegaram ao serviço e a resposta foi renderizada com aviso de operação não confirmada e
hash do snapshot. Mas o usuário julgou o app **feio e pouco intuitivo**, e o próprio teste
mostrou o problema: ao buscar "Alexanderplatz" o app lista dezenas de `stop_id` sem linha
nem modo; o usuário escolheu `de:11000:900056102::10 → de:11000:900100003:2:52` e recebeu
"No scheduled journeys found for this date", embora a U2 entre as plataformas certas
(`::4 → ::2`) tenha partidas a cada 4 min. O vazio estava correto para aquele par, mas o
app levou o usuário a escolher o par errado e a mensagem sugeriu que não havia serviço
na data.

Objetivo: tornar o app usável por alguém que não sabe o que é um `stop_id`, mantendo os
limites de privacidade e de "horário programado ≠ operação confirmada".

## 2. O que o usuário pediu (palavras dele, resumidas)

1. **Seletor de parada**: ao tocar, já aparecem opções; ao digitar, a lista filtra; ao
   escolher, a lista some e a tela "resume". Igual para origem e destino.
2. **Momento de partida**: opção **"Agora"** (data e hora atuais); para outro momento,
   escolher a data por mini-calendário ou dias em rolagem, sem digitar `AAAA-MM-DD`.
3. **Contagem regressiva pelo horário programado**: "programado 21:50, agora 21:45 →
   em 5 min". Confirmado pelo usuário como o significado de "previsão".
4. **Resultados com mapa 2D** mostrando a rota e as paradas, reaproveitando o mapa que o
   projeto já tem. Abordagem escolhida pelo usuário: **mapa nativo MapLibre** (opção 1).
5. **Visual bem melhor.**
6. **Endereços e caminhada: depois.** Fora desta etapa por decisão do usuário.

## 3. Metas, não-metas e anti-metas

**Metas**
- Escolher origem/destino por **estação** (agrupando plataformas), vendo as linhas que
  passam ali, sem nunca precisar ler um `stop_id`.
- "Agora" como padrão; data/hora alternativas sem digitação de formato.
- Cards de resultado com linha, destino da linha, plataforma, horário programado e
  contagem regressiva; detalhe com mapa 2D e linha do tempo das paradas.
- Mensagens de vazio/erro que digam a causa real.

**Não-metas (esta etapa)**
- Endereços, geocoding, rota a pé, POIs.
- Tempo real, atrasos, cancelamentos. A resposta da API VBB que o usuário recebeu
  (servidor de teste) **não** é usada aqui; tempo real exige decisão própria, inclusive
  sobre guarda de credenciais.
- GPS, localização, permissões, "perto de mim", tracking, background, contas, histórico,
  favoritos, analytics, crash-reporting.
- Distribuição/loja. Serviço continua só em loopback via `adb reverse`.
- Traçado exato por `shapes.txt` (173 MB) — ver §6.4.

**Anti-metas (seria fracasso mesmo funcionando)**
- Contagem regressiva ou mapa que façam parecer **tempo real**. Todo número precisa dizer
  "programado".
- Esconder o aviso "Há previsão de passagem, mas não conseguimos confirmar se o serviço
  está operando." ou o hash/data do snapshot.
- Guardar buscas (origem/destino) no aparelho ou no serviço.
- Mostrar o centro do mapa na posição do usuário (não temos nem queremos a posição).

## 4. Restrições herdadas (não negociáveis)

- `AGENTS.md`: nada de browser, screenshot, WebGL ou checagem GPU **no host**. Testes de
  CPU com mocks são permitidos. O mapa renderiza no **celular**; a inspeção visual é do
  usuário, manualmente. Nenhum teste automatizado tira screenshot.
- Serviço FastAPI privado, read-only, sobre GTFS estático; bind `127.0.0.1:8012`,
  `access_log=False`, sem docs/OpenAPI; não usar `create_app()` (inicia GTFS-RT).
- Cleartext Android só para `localhost`.
- Sem chamadas BVG/VBB, sem scraping.
- `operation_confirmed=false` em toda viagem; mensagem comum no topo.
- Cobertura do calendário validada no serviço (`service_date_out_of_coverage`).
- O snapshot atual (`data/gtfs-static`, baixado 2026-10-18) cobre **até 2026-12-12**.
  Após isso "Agora" sempre cai fora da cobertura até o responsável atualizar o snapshot;
  a UI deve dizer isso claramente (ver §7).

## 5. Abordagens consideradas para o mapa

| Abordagem | O que reaproveita | Custo / risco | Decisão |
|---|---|---|---|
| **1. MapLibre nativo** (`@maplibre/maplibre-react-native`) | Estilo da web (`DARK_CARTO_STYLE_URL` em `frontend/src/map/mapStyle.ts`) e as especificações de camada de parada/linha (`transitStops.ts`, `transitRoutePath.ts`), pois usam o mesmo style spec | Dependência nativa nova, rebuild do APK, compatibilidade com Expo SDK 58 / RN 0.88 / New Architecture a confirmar | **Escolhida pelo usuário** |
| 2. WebView + `maplibre-gl` | Mais código web literal | Pesado, toque pior, dois runtimes JS | Descartada |
| 3. Sem fundo de mapa (diagrama de linha) | Nada da web | Rápida e sem terceiros, mas não é o mapa pedido | Descartada como substituta; a **linha do tempo de paradas** entra como complemento (§6.5) |

O componente web `MapLibreLite.tsx` **não** é portado: é React DOM + `maplibre-gl` JS. O
reaproveitamento é de estilo e de especificações de camada, copiadas/adaptadas para o
mobile (não importadas do pacote `frontend/`, que tem outro toolchain).

## 6. Design

### 6.1 Fluxo de telas

```
┌───────────────────────────────┐
│ BERLIN PULSE   horário programado│
│                               │
│  ● De   Nollendorfplatz     ⇅ │  ← toca → abre seletor (6.2)
│  ● Para Alexanderplatz        │
│                               │
│  [ Agora ]  [ Hoje 18:30 ▾ ]  │  ← 6.3
│                               │
│  [   Buscar viagens   ]       │
├───────────────────────────────┤
│ U2  → Pankow        em 3 min  │  ← cards (6.4)
│ 08:14 → 08:30 · 16 min · Pl.2 │
│ U2  → Pankow        em 7 min  │
│ ...                           │
│ Sugestão com troca (1)        │
│ U2 → U6 → S5   08:14 → 08:37  │
├───────────────────────────────┤
│ ⚠ Horário programado. Não     │
│ confirmamos se está operando. │
│ Snapshot 1328a752… · 18/10    │
└───────────────────────────────┘
```

Tocar num card abre o **detalhe** (6.5) com mapa em cima e linha do tempo embaixo.
Navegação: uma pilha simples de duas telas (planejar → detalhe); a escolha da biblioteca
de navegação fica com o builder, preferindo o mínimo de dependências nativas.

### 6.2 Seletor de parada por estação

- Tocar em "De"/"Para" abre um seletor em tela cheia com campo de texto já focado.
- **Ao abrir**, a lista já mostra estações (ordem alfabética, virtualizada). **Ao
  digitar**, filtra a cada tecla. **Ao escolher**, o seletor fecha e o campo mostra o nome
  da estação e as linhas.
- Cada item: nome da estação + chips das linhas que param ali (ex.: `U1 U2 U3 U4 M19 187`),
  coloridos por modo. Sem `stop_id` visível (fica só no rótulo de acessibilidade, se útil).
- **Unidade de seleção = área de estação pelo prefixo DHID** (decisão do agente). O pai
  `location_type=1` sozinho não basta: no snapshot, 25.827 das 27.940 paradas embarcáveis
  não têm pai, inclusive `de:11000:900056102::7`–`::10` (paradas de ônibus e o
  "Ersatzhalt" que causou o vazio no teste). Agrupa-se pelas três primeiras partes do
  `stop_id` (`de:11000:900056102`), que é o código de área DHID e une plataformas U-Bahn,
  ônibus e Ersatzhalt da mesma estação: 13.387 grupos no VBB, 2.967 em Berlim. O nome
  exibido é o do pai quando existe, senão o nome mais frequente do grupo. Paradas **sem
  nenhum `stop_time` no snapshot** (ex.: `::12_G`, "VERWAIST") são omitidas. Paradas cujo
  `stop_id` não segue o padrão DHID ficam como grupo próprio. O usuário não escolhe
  plataforma; a consulta usa todas as plataformas do grupo, e o card mostra a plataforma
  de embarque.
- **Mudança aprovada em 2026-12-29:** só o prefixo DHID ainda deixava Alexanderplatz em sete
  estações, e a do bonde escondia a U2 direta. Áreas do mesmo lugar a até 300 m da principal agora
  viram uma estação (regra no contrato da API, §6.1); o card diz de qual parada a viagem sai.
- Botão ⇅ troca origem e destino.
- **Dados (proposta do agente):** novo endpoint `GET /api/planner/stations` devolve a lista
  completa uma vez por snapshot (13.387 grupos no VBB inteiro ou 2.967 só em Berlim — ver
  §9; payload compacto, com compressão gzip do FastAPI; orçamento: ≤ 1,5 MB comprimido
  para o VBB inteiro, medido em teste; se estourar, reduzir campos antes de voltar à busca
  no servidor):
  `station_id`, `name`, `child_stop_ids[]` (só embarcáveis), `lines[]`
  (`short_name`, `route_type`, `color` quando o GTFS tiver), `snapshot`. O app filtra
  **localmente**. Vantagens: lista imediata ao tocar, filtro sem latência, e as digitações
  não saem do app. A lista fica só em memória (sem cache em disco), recarregada quando o
  hash muda.
- Normalização da busca local: casefold + remoção de acentos/`ß→ss`, ignorando prefixos
  `S `, `U `, `S+U ` e o sufixo ` (Berlin)` para casar "alexanderplatz" com
  "S+U Alexanderplatz Bhf (Berlin)". Ordenação: prefixo do nome antes de substring.
- O endpoint atual `POST /api/planner/stops/search` permanece (compatibilidade e testes).

### 6.3 Momento de partida

- Padrão: **Agora** (chip ativo). Calcula data e hora em `Europe/Berlin` a partir do
  relógio do aparelho, independentemente do fuso do aparelho.
- Alternativa: chip "Outro horário" abre:
  - **faixa de dias rolável** (Hoje, Amanhã, sex 12, …) limitada a
    `calendar_min_date..calendar_max_date` do snapshot (dias fora aparecem desabilitados);
  - **seletor de hora** nativo (roda/relógio do sistema) em 24 h.
- Não há mais campo de texto de data/hora. Horários GTFS >24:00 continuam aceitos pelo
  serviço, mas a UI só oferece 00:00–23:59 do dia escolhido (madrugada do dia seguinte =
  escolher o dia seguinte). Escolha consciente; ver §9.
- A cobertura vem de um endpoint leve (`GET /api/planner/snapshot` ou do próprio
  `/stations`) para a UI saber os limites antes da primeira busca.

### 6.4 Resultados

- Uma única chamada `POST /api/planner/journeys` evoluída para aceitar **estações**:
  `origin_station_id` / `destination_station_id` (alternativos a `*_stop_id`, mutuamente
  exclusivos). O serviço expande para as plataformas embarcáveis filhas e devolve as
  viagens diretas das combinações, ordenadas por partida, limitadas por `direct_limit`.
  A sugestão com troca usa o mesmo conjunto de plataformas de origem/destino.
  Como `find_direct_journeys`/`find_earliest_journey` hoje recebem um único `stop_id`, o
  builder decide entre generalizá-los para conjuntos de paradas (preferido: uma passada
  sobre o índice) ou iterar combinações com limite de tempo. Requisito: p95 da consulta
  ≤ 2 s no PC do usuário com o snapshot real, medido em teste.
- Card direto: chip da linha (cor do modo), `trip_headsign`, plataforma de embarque,
  `HH:MM → HH:MM`, duração, e **contagem regressiva** à direita.
- Contagem regressiva:
  - só quando a data consultada é **hoje** em Berlim e a partida está entre agora e +60 min:
    "em N min" (N arredondado para baixo; "agora" quando 0); acima de 60 min ou outro dia,
    só o horário;
  - partida já passada (o card ficou na tela): "partiu (programado)" em cor apagada;
  - atualiza a cada 30 s enquanto a tela está visível; para quando o app vai ao fundo;
  - texto acessível: "parte em 5 minutos, horário programado".
- Viagens com troca: card com a sequência de linhas (`U2 → U6 → S5`) e horários extremos.
  Sem viagem direta, as próximas 4; ao lado de viagens diretas, só a de chegada mais cedo.
  Continuam rotuladas como lista não completa. (Mudado em 2026-12-29 a pedido do usuário;
  antes era sempre uma só.)
- Rodapé fixo com o aviso de operação não confirmada e snapshot (hash abreviado para 8
  caracteres + data; hash completo no detalhe).

### 6.5 Detalhe da viagem: mapa 2D + linha do tempo

- **Mapa** (metade superior): fundo escuro, linha da viagem desenhada sobre as
  coordenadas das paradas atravessadas (segmentos retos parada-a-parada nesta etapa), cor
  do modo; marcadores de origem, destino e troca; enquadramento automático na rota.
  O trecho a pé de uma troca é uma linha reta de pontinhos, não o caminho real (2026-12-29).
  Sem ponto "você está aqui", sem botão de localização, sem permissão.
- **Se perder esta viagem** (pedido do usuário em 2026-12-29): acima das paradas, o próximo
  transporte entre os resultados já achados, com a mesma regra do site.
- **Se perder a conexão** e **outros caminhos, por outras linhas** (pedidos do usuário em
  2026-12-29): na caixa da troca e abaixo dos resultados, com as mesmas regras do site.
- **Linha do tempo** (metade inferior, rolável): cada parada da perna com horário
  programado; trocas mostram plataforma de chegada/saída e o tempo programado de troca
  (`scheduled_gap_seconds`), e o tempo de pathway só quando o GTFS fornece, sem afirmar
  acessibilidade.
- **Dados (proposta do agente):** campo aditivo por viagem direta e por perna:
  `path_stops[]` com `stop_id`, `stop_name`, `lat`, `lon`, `arrival_time`,
  `departure_time`, do embarque ao desembarque inclusive. A fonte é `_TripTimeColumns`
  (eventos já ordenados por trip/stop_sequence) + `stop_lat/stop_lon` de `stops.txt`.
  Hoje nem o planner nem `StopCatalog` leem `stop_lat/stop_lon`; a leitura precisa ser
  adicionada (com validação de faixa) — não é reaproveitamento direto.
  Payload estimado: 5 diretas × ~15 paradas, aceitável.
- **Traçado exato (`shapes.txt`)**: fora desta etapa. Linha reta entre paradas é honesta
  ("passa por estas paradas"), não um traçado de trilho. Pode virar etapa própria com
  índice pré-processado.

### 6.6 Mapa: fonte do fundo

O mapa web usa o estilo Carto Dark Matter (`basemaps.cartocdn.com`). Usá-lo no celular
significa que **o aparelho pede tiles à Carto**, que vê o IP e a área visualizada (a área
da rota consultada). Isto é a primeira requisição do app a um terceiro. Alternativa
considerada: tiles empacotados (PMTiles/MBTiles), sem terceiros, ao custo de dezenas de
MB e de um pipeline de geração. **Decisão do usuário: Carto (§9).** O style JSON e os
tiles vêm por HTTPS; cleartext continua só para `localhost`.
Qualquer que seja a fonte, exibir a atribuição exigida (© OpenStreetMap contributors,
© CARTO se usado).

### 6.7 Visual

- Base escura mantida (coerente com o radar), mas com hierarquia: um título curto,
  campos De/Para em um bloco único com ⇅, chips de horário, resultados como lista densa.
- Cores por modo para chips de linha e traço no mapa (U-Bahn, S-Bahn, tram, bus,
  regional, balsa). O modo vem do `route_type` estendido do GTFS (no snapshot: 3, 100,
  106, 109, 400, 700, 900, 1000), **nunca** do nome curto: "U2" existe como U-Bahn (400)
  e como ônibus (700). Só 181 das 1.257 rotas têm `route_color`; a paleta própria por modo
  é o caminho principal, e `route_color` só é usado quando presente. **Sem** logotipos ou
  identidade visual da BVG/VBB.
- Tipografia do sistema; alvos de toque ≥ 48 dp; contraste AA; leitor de tela com rótulos
  completos.
- Idioma da interface: ver §6.9.

### 6.9 Idiomas

- Inglês é o idioma padrão e o fallback; alemão e português são traduções completas.
  O app segue o idioma do aparelho (`de*` → alemão, `pt*` → português, qualquer outro →
  inglês). Sem seletor de idioma nesta etapa e sem dependência nova obrigatória: um
  dicionário tipado por chave basta; a escolha de biblioteca fica com o builder.
- Ordem de entrega: inglês completo primeiro; alemão e português no mesmo conjunto de
  mudanças, mas uma tradução faltante cai para o inglês, nunca para a chave crua.
- O aviso de incerteza aprovado em português ("Há previsão de passagem, mas não
  conseguimos confirmar se o serviço está operando.") continua literal em `pt`. Em `en` e
  `de` precisa ter o mesmo sentido (horário existe; operação não confirmada), por exemplo
  "A departure is scheduled, but we cannot confirm the service is running." /
  "Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft."
  Textos finais em `en`/`de` são revisados pelo usuário na inspeção no aparelho.
- O serviço continua devolvendo `operation_message` em português (contrato atual); o app
  exibe a versão localizada por chave e não depende do texto do servidor.
- Formatação de data/hora pelo idioma escolhido, sempre no fuso `Europe/Berlin`.

### 6.8 Erros e vazios (mensagens com a causa real)

| Situação | Mensagem (ideia) |
|---|---|
| Sem viagem direta, mas há sugestão com troca | "Sem viagem direta. Com troca (não é uma lista completa):" |
| Nada encontrado na data/hora dentro da cobertura | "Nenhuma viagem programada entre estas estações após HH:MM. Isso não indica cancelamento." |
| Data fora da cobertura | "O horário disponível vai até DD/MM. Atualize o snapshot para consultar esta data." |
| "Agora" fora da cobertura | idem, com destaque, já na tela inicial |
| Serviço inacessível | "Planejador local indisponível. Ele está rodando no computador e conectado por USB?" |
| `unsupported_frequency_service` / `snapshot_unavailable` | como hoje |

## 7. Privacidade (delta em relação à Etapa 2)

- Lista de estações filtrada no app: as digitações não saem do aparelho.
- Nada persistido: sem histórico, sem recentes, sem cache em disco das estações.
- Novidade: fundo de mapa pode envolver terceiro (§6.6). Se Carto: requisições de tiles
  revelam IP + área; registrar no documento de governança antes da build.
- Nenhuma permissão nova no Android. A dependência MapLibre não deve trazer permissão de
  localização para o manifest; se trouxer, bloquear via `blockedPermissions` e verificar
  no manifest mesclado do APK.

## 8. Verificação

- Python: testes para `/stations` (agrupamento, linhas por estação, paradas sem pai,
  apenas embarcáveis), para consulta por estação (equivalência com consulta por plataforma
  no par `::4 → ::2`; caso Alexanderplatz com várias plataformas), `path_stops` (ordem,
  coordenadas, fronteiras) e desempenho com o snapshot real (p95 ≤ 2 s).
- Mobile (jest, CPU): seletor (lista ao abrir, filtro, normalização, fechamento ao
  escolher, troca ⇅), "Agora" em `Europe/Berlin` com fuso do aparelho diferente,
  limites de calendário, contagem regressiva (relógio falso), mensagens de erro. O mapa é
  **mockado**; testa-se só o GeoJSON/props entregues a ele.
- Build: `npm run typecheck`, `npx expo install --check`, build release arm64; inspeção
  do manifest mesclado (sem permissões de localização).
- Aparelho: o usuário instala e inspeciona visualmente (incluindo o mapa). O agente
  coleta logcat e lê texto da tela via `uiautomator`, sem screenshot.

## 9. Decisões do usuário (2026-12-10)

1. **Atualização do snapshot**: o atual cobre até 2026-12-12. O usuário autorizou rodar
   `scripts/update_vbb_gtfs_static.py` antes da verificação no aparelho. Observação: o
   script também lê uma vez o feed GTFS-RT de produção da VBB como trava de
   compatibilidade (sem opção para pular); confirmação específica pedida ao usuário.
   O snapshot e o manifesto ficam fora do git (`.gitignore`).
2. **Fundo do mapa: Carto** (estilo Dark Matter, como na web). Aceito que a Carto veja IP
   e área visualizada; registrar no documento de governança da Etapa 0/DPIA antes da
   build. Atribuição © OpenStreetMap contributors © CARTO visível no mapa.
3. **Abrangência: VBB inteiro** (13.387 grupos de estação).
4. **Idioma: inglês como principal**, depois **alemão**, depois **português**. Ver §6.9.

## 11. Decisões tomadas pelo agente (para o usuário conferir)

- Agrupamento por prefixo DHID do `stop_id`, omitindo paradas sem serviço no snapshot (§6.2).
- Lista de estações enviada inteira e filtrada no aparelho, com orçamento de tamanho (§6.2).
- Seletor de hora só 00:00–23:59; madrugada = escolher o dia seguinte (§6.3).
- Contagem regressiva só hoje e só até +60 min; atualização a cada 30 s (§6.4).
- Rota em segmentos retos entre paradas; `shapes.txt` fica para etapa própria (§6.5).
- Modo e cor por `route_type`, com paleta própria; `route_color` quando houver (§6.7).

## 10. Deixado ao builder

- Biblioteca de navegação (mínimo de deps nativas) e de seletor de hora.
- Generalização do planner para conjuntos de paradas vs. iteração com limite (respeitando
  o p95).
- Paleta exata por modo, espaçamentos e componentes.
- Formato exato de `/stations` e de `path_stops`, desde que aditivo e coberto por testes;
  atualizar o contrato (`2026-11-03-...-contract-draft.md`) no mesmo conjunto de mudanças.
- Versões compatíveis de `@maplibre/maplibre-react-native` com Expo SDK 58 / RN 0.88 /
  New Architecture; se não houver versão estável compatível, parar e reportar.
