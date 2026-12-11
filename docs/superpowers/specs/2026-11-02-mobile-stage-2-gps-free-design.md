# Etapa 2 — Design do cliente móvel GPS-free

- **Data:** 2026-11-03 (revisão atualizada)
- **Estado:** design completo aprovado pelo usuário; implementação da Etapa 2 autorizada em 2026-11-03, dentro do escopo GPS-free. Nenhuma etapa posterior foi autorizada.
- **Decisões do usuário nesta etapa:** primeiro shell sem GPS; React Native/TypeScript com Expo; Expo managed/CNG e builds locais; não implementar localização, tracking ou serviços de background.
- **Gate de privacidade:** a coleta de localização de passageiros continua NO-GO no escopo atual. Este app exclui localização, permissões, tracking e serviços de background; qualquer proposta futura precisa de aprovação separada.

## 1. Objetivo

Definir, registrar e implementar a primeira experiência Android/iOS de consulta manual de viagens programadas, sem sugerir que horários estáticos confirmam operação. O shell GPS-free e o serviço local/read-only foram implementados; os builds finais usaram renderização por software, sem teste visual 3D/GPU.

## 2. Baseline verificado antes da implementação

- Não há diretórios mobile/iOS/Android nem app mobile neste checkout.
- `LocalGtfsSchedulePlanner` está definido em `src/bvg_radar/planning/local_gtfs.py`, mas a busca em `src/` não encontrou uma chamada de API a essa classe. Ele retorna múltiplas viagens diretas; `find_earliest_journey` retorna no máximo um itinerário programado por consulta e não é uma lista exaustiva de alternativas.
- A API existente expõe consultas de rotas/paradas (`src/bvg_radar/api/routes.py`), mas não um contrato de journey-planning móvel. O `GET /api/stops` atual requer `bbox`; não oferece busca por nome de parada.
- `create_app()` em `src/bvg_radar/server.py` inicia a ingestão GTFS-RT no lifespan; não iniciar esse servidor para esta etapa nem usar seu WebSocket como atalho de planejamento.
- Etapa 1 validou somente horários do snapshot GTFS hash `7c93c04b`, baixado em 18/10/2026. A cadência de atualização e a atualidade operacional continuam pendentes.
- A API BVG foi recusada pelo usuário; não usar scraping, endpoints não documentados ou consultas para contornar a recusa.

### Implementação local e validação atualizada em 2026-11-05

- Serviço FastAPI isolado e Expo mobile GPS-free implementados; sem DB, GTFS-RT, API externa, localização ou tracking. O serviço foi iniciado apenas para o teste local autorizado e encerrado após a validação.
- Validação técnica em 2026-11-05: **102 testes Python focados e 53 testes mobile passaram; typecheck, `expo install --check` e export Android passaram.**
- Builds Gradle release x86_64 (**21.123.937 bytes**) e arm64-v8a (**20.629.689 bytes**) concluíram com `BUILD SUCCESSFUL`; ambos são assinados com chave debug e apenas para teste. A variante x86_64 foi validada no AVD em rodada anterior; a variante arm64 ainda não foi testada em aparelho físico.
- O teste ponta a ponta anterior no AVD confirmou consulta ao FastAPI por `adb reverse`; esta revisão também valida a configuração de permissões e o parser de respostas. O teste físico ainda está pendente; o APK não é para distribuição.

## 3. Escopo proposto do primeiro cliente

### Incluído no desenho

1. **Início / planejar:** escolher origem e destino por busca manual de nomes de paradas/plataformas; sem geolocalização do dispositivo. Seleção de data e horário manual, com fuso `Europe/Berlin` e identidade da instância GTFS quando aplicável.
2. **Resultados:** apresentar múltiplas viagens diretas ordenadas por partida; o `find_earliest_journey` pode retornar no máximo uma sugestão adicional. Só mostrá-la como transferência quando tiver mais de uma perna; se for direta, não duplicar nem alegar que existe uma alternativa de transferência. O algoritmo não oferece uma lista exaustiva de transferências. O contrato aprovado está implementado localmente; acesso de rede permanece loopback-only.
3. **Detalhes da viagem:** exibir fonte `GTFS estático`, data/hash do snapshot, horário programado, pernas e transferências. Mostrar a incerteza com o texto aprovado: **“Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.”**
4. **Estados vazios e erros:** diferenciar “nenhum itinerário programado encontrado”, “consulta indisponível”, “data fora da cobertura do snapshot” e “tipo de serviço não suportado”. Exibir data/hash sempre; só mostrar estado/aviso “GTFS desatualizado” após medir a cadência VBB e aprovar uma idade-limite. Nunca converter ausência de resultado/observação em “cancelado” ou “serviço normal”.
5. **Fontes e privacidade:** mostrar atribuição VBB/licença somente após a aprovação da forma jurídica final; identificar sempre que os dados são programados e não operação confirmada.

### Fora do escopo nesta etapa e no primeiro shell proposto

- GPS, localização aproximada, permissões do sistema, tracking, sessão em background, foreground service ou envio de coordenadas.
- Login, perfis, favoritos, histórico de viagens, push notifications, analytics, publicidade, crash-reporting ou identificadores persistentes.
- MapLibre/Mapbox/Google Maps, geocoding de endereços, walking graph, cálculo de acessibilidade ou renderização 3D.
- Integração com API BVG/VBB de tempo real, alerts, posição de veículos ou afirmações de atraso/cancelamento.
- Não alterar o contrato existente `/ws/positions`, migrations ou banco; o planner privado é separado e permanece restrito a loopback, sem distribuição.

## 4. Arquitetura da implementação Stage 2

### Cliente

**Stack escolhido:** React Native/TypeScript com Expo managed/CNG; o usuário escolheu Expo. O app usa uma base comum iOS/Android sem módulos de localização. Nenhum recurso nativo que processe localização está incluído.

### Serviço de planejamento

O usuário escolheu e autorizou um serviço FastAPI privado, separado e read-only, implementado em `src/bvg_radar/planning/`; consulta apenas GTFS estático e não inicia ingestão GTFS-RT. O launcher `src/bvg_radar/planning/serve.py` vincula a `127.0.0.1:8012` e desativa access logs. A conexão do AVD Android foi validada por `adb reverse tcp:8012 tcp:8012`, sem expor o serviço à LAN; o serviço e o reverse foram encerrados após o teste. O teste em dispositivo físico via USB ainda está pendente.

O serviço separado não usa `create_app()` atual, pois seu lifespan inicia o worker de ingestão GTFS-RT. Não iniciar worker, banco ou chamadas externas para este fluxo. Os endpoints privados `POST /api/planner/stops/search` e `POST /api/planner/journeys` estão implementados sob contrato loopback-only. O contrato atualizado está em `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md`; manter versionamento antes de distribuição.

### Conexão local em desenvolvimento

O app chama `http://localhost:8012`. Em AVD ou telefone conectado por USB, iniciar manualmente `python -m bvg_radar.planning.serve` no host e executar `adb reverse tcp:8012 tcp:8012`; o servidor continua vinculado a `127.0.0.1` e não deve ser trocado pelo IP da LAN. O caminho AVD foi validado; o teste físico via USB continua pendente. Encerrar o serviço e remover o reverse após a sessão de teste. Este fluxo não é configuração de distribuição.

### Dados e semântica

- Tratar cada resultado como **programado**; `operation_confirmed=false` permanece explícito.
- Mostrar data/hash do snapshot e impedir que uma consulta ultrapasse o calendário válido sem estado de erro claro.
- O responsável do projeto atualiza os snapshots oficiais VBB; exibir sempre data/hash. O aviso “desatualizado” fica desativado até a cadência VBB ser medida e uma idade-limite ser aprovada; não confundir frescor do GTFS com volume de observações.
- Bloquear com mensagem explícita quando o planejador detectar `frequencies.txt` com linhas; não devolver resultados incompletos como se fossem itinerários completos.
- Não inferir cancelamento/normalidade de ausência de dados. GTFS estático e observações colaborativas futuras são fontes diferentes e não se misturam neste shell.

## 5. Navegação e comportamento proposto

1. **Planejar:** campos Origem/Destino, data e horário; acesso a busca manual de paradas. Nenhum geocoding ou GPS.
2. **Selecionar parada:** buscar por nome normalizado; em nomes repetidos, distinguir estação/pai, `platform_code` quando disponível e `stop_id`; mostrar o modo somente se houver campo explícito e validado no adapter, sem inferi-lo pelo nome. Não tratar estação pai, entrada e plataforma como equivalentes.
3. **Resultados:** ordenar as viagens diretas por partida e usar `direct_limit` do contrato (default 5, máximo 20). Mostrar no máximo uma sugestão de itinerário com trocas do algoritmo atual, sem rotulá-la como “melhor rota global” ou lista completa.
4. **Itinerário:** passos por linha, plataforma, hora e transferência; pathway interno só quando o GTFS o fornece, sem declarar acessibilidade validada. Formatar horário em `Europe/Berlin`; preservar a data de serviço e indicar mudança de dia para tempos GTFS acima de `24:00`.
5. **Estados visíveis:** apresentar loading, vazio, indisponível, data fora de cobertura e tipo de serviço não suportado distintamente. Sempre mostrar timestamp/hash; só exibir aviso “desatualizado” depois de medir cadência e aprovar idade-limite.
6. **Acessibilidade da interface:** alvo de contraste, navegação por leitor de tela e rótulos textuais; isso não equivale a afirmar que a rota física é acessível.

A direção visual pode reaproveitar a preferência por estética Berlin neon/cyberpunk como proposta, com contraste e legibilidade móvel tratados como critérios de desenho — não como aprovação visual. Não abrir navegador/preview, GPU ou 3D para validar.

## 6. Privacidade e segurança do desenho

- Nenhuma chamada ao sistema de localização e nenhuma permissão de localização declarada no app.
- Sem usuários/contas; sem analytics ou publicidade por padrão.
- A busca de parada é manual. O design deve considerar que pesquisas de origem/destino podem revelar intenção de viagem se forem armazenadas; não manter histórico nem registrar payloads sem decisão de finalidade/retenção.
- Sem GPS bruto ou observação colaborativa no serviço neste estágio.
- Qualquer coleta de localização de passageiros permanece bloqueada até decisão e aprovação formal em etapa separada. Este shell não inclui GPS, tracking ou observações.

## 7. Estado das decisões da Etapa 2

A aprovação do design e dos limites de privacidade não equivale a liberação para distribuição. O teste no AVD verifica apenas o caminho local via ADB reverse; ainda não há validação de aparelho físico nem revisão de publicação.

### Decisões confirmadas pelo usuário

- Primeiro shell com seleção manual e **sem mapa**.
- Serviço FastAPI separado, privado, read-only sobre GTFS estático, sem ingestão GTFS-RT; rede limitada a loopback, sem LAN/público.
- Múltiplas viagens diretas ordenadas por partida e uma única sugestão de troca não exaustiva.
- Contrato de design aprovado e implementação local autorizada: `POST /api/planner/stops/search` e `POST /api/planner/journeys`, sem versão durante o protótipo privado e com versionamento antes de distribuição; schemas, limites e erros propostos foram aprovados. Os corpos não são persistidos nem registrados pela aplicação local; o launcher desativa access logs. Isso não verifica logs do host, proxy ou infraestrutura. A autorização não permite LAN/público, distribuição ou fases posteriores.
- O responsável do projeto atualiza snapshots VBB; mostrar data/hash sempre. Não exibir estado “desatualizado” até medir a cadência e aprovar uma idade-limite.
- Observações futuras de passageiros são separadas do GTFS e não o alteram; não incluir contribuição/GPS no shell.
- React Native/TypeScript com Expo managed/CNG; projeto `mobile/`, `npm` como padrão e builds locais.

### Pontos explicitamente adiados

1. Idade-limite numérica para o aviso de GTFS desatualizado: medir primeiro a cadência VBB; até lá, só data/hash.
2. Acesso do emulador/dispositivo físico ao serviço: o AVD foi validado usando `adb reverse` sobre loopback; o teste em aparelho físico por USB permanece pendente. Não ampliar para LAN nem alegar disponibilidade remota.
3. Amostra mínima de confiança colaborativa: futura etapa, fora deste shell; qualquer coleta de localização segue NO-GO sem decisão e aprovação formal separadas.
4. Host remoto/autenticação/logging de infraestrutura: reabrir antes de qualquer expansão além de loopback ou distribuição.


**Diferença importante (confirmada pelo usuário):** “GTFS desatualizado” significa que a cópia do horário oficial não foi atualizada há tempo suficiente; mostra a idade do arquivo, não quantas pessoas contribuíram. “Poucas observações” significa que ainda há dados colaborativos insuficientes para estimar a operação real; depende de contribuições de passageiros. Uma coisa não substitui nem atualiza a outra. A cópia usada na Etapa 1 foi baixada em 18/10/2026; qualquer contribuição permanece fora deste shell. Recursos de GPS/tracking continuam fora do escopo e não autorizados.

## 8. Limites da autorização atual

O usuário autorizou implementar e compilar a Etapa 2 GPS-free e, depois, testes/builds locais no AVD. O commit/push deste conjunto GPS-free foi solicitado explicitamente; isso não autoriza distribuir o APK nem iniciar etapas posteriores. Permanecem fora do escopo GPS, tracking, observações colaborativas, banco/migrations, GTFS-RT, chamadas BVG/VBB, acesso LAN/público e validação visual 3D. O launcher deve continuar vinculado somente a loopback.

## 9. Teste físico e Etapa 2B (registro de 2026-12-10)

Seção aditiva; não altera as decisões acima.

### Teste em aparelho físico

- Aparelho: Samsung SM-S918B, Android 17, arm64. APK instalado por USB; o planejador foi alcançado por `adb reverse tcp:8012 tcp:8012`. O caminho loopback foi verificado de ponta a ponta e o logcat ficou limpo.
- A tela de resultado **com viagens não foi vista** no aparelho: o par de paradas escolhido não tinha serviço programado naquele horário. Essa falha de UX motivou a Etapa 2B.

### Snapshot GTFS estático atualizado

- Snapshot de 2026-12-10: prefixo sha256 do arquivo `16335f2d3fbb9dad`, calendário 2026-12-08..2027-12-11, instalado com `--skip-realtime-gate`.
- Manifesto: `compatibility: {status: not_checked, reason: realtime_gate_skipped}`, porque o feed VBB GTFS-RT respondeu HTTP 403. Compatibilidade com o realtime **não foi verificada**.
- Dois pathways com `traversal_time=0` passam a ser ignorados, como se o tempo estivesse ausente.

### Etapa 2B

Design: `docs/superpowers/specs/2026-12-10-mobile-usable-planner-design.md`.

- Seletor de estação sobre lista fornecida pelo servidor (áreas de estação DHID, ~13,5 mil estações VBB, ~349 KB gzip) e escolha entre "Agora" e data/hora.
- Contagem regressiva programada: somente hoje, ≤60 min, atualizada a cada 30 s, sem nunca sugerir operação ao vivo.
- Mapa 2D nativo MapLibre (`@maplibre/maplibre-react-native` 11.5.2), com segmentos retos entre paradas programadas.
- Idiomas en/de/pt; permissões de localização bloqueadas no manifesto; sem GPS, localização ou analytics.

### Mudanças no planejador

- A busca de sugestão mais cedo/de baldeação tem teto de horizonte de chegada de 4 h: `transfer_suggestion` nulo significa "sem sugestão em 4 h", não "sem rota".
- Aquecimento do índice na partida do serviço: partida a frio ≈75 s; depois, p95 ≈0,37 s em consultas estação a estação.
- Limitação conhecida: buscas sem rota de estações movimentadas para destinos rurais durante o dia podem levar 30–80 s. Acompanhamento: algoritmo tipo RAPTOR/CSA.

### Carto: primeiro terceiro do app

O telefone busca estilo e tiles do mapa-base diretamente em `basemaps.cartocdn.com`, o que expõe o IP do aparelho e a área do mapa visualizada. A atribuição "© OpenStreetMap contributors © CARTO" é exibida. O design pede registrar isso também no documento de governança da Etapa 0 (`2026-11-02-mobile-stage-0-governance.md`); esse arquivo é trabalho não rastreado de outra frente e não foi editado aqui. **O registro de governança está pendente com o responsável por esse arquivo.**

### Pendente

- Inspeção visual no aparelho pelo usuário (mapa, layout).
- Verificação de permissões do APK mesclado e teste em aparelho do build da Etapa 2B; registrar após ocorrerem.

## Referências locais

- Escopo de localização de passageiros: não autorizado neste commit; qualquer proposta futura exige decisão e aprovação formal separadas.
- Validação do planejador GTFS estático: `docs/superpowers/specs/2026-11-02-mobile-stage-1-static-planner-validation.md`
- Planejador local: `src/bvg_radar/planning/local_gtfs.py`
- Rotas HTTP existentes: `src/bvg_radar/api/routes.py`
- Ciclo de vida do servidor/ingestão: `src/bvg_radar/server.py`
- Contrato de design read-only (implementação local autorizada, sem exposição pública): `docs/superpowers/specs/2026-11-03-mobile-planning-api-contract-draft.md`
