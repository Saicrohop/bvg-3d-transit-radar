# Etapa 1 — Validação do planejador GTFS estático

**Data:** 2026-11-02

**Estado:** concluída no escopo offline/CPU. Não valida operação ao vivo nem autoriza tracking de passageiros.

## Escopo

Validar a consulta de partidas e rotas programadas usando somente o snapshot GTFS local e endurecer o comportamento perante `frequencies.txt`. Não usei API BVG/VBB, dados de localização de passageiros, banco de dados, migration, serviço, navegador, GPU ou feed em tempo real. Os resultados abaixo são horários do GTFS, não confirmação de que os serviços estejam operando.

## Snapshot e integridade

- Manifesto: `data/gtfs-static/manifest.json`
- `schedule_hash`: `7c93c04b`; download do snapshot: `2026-10-18T18:07:48Z`.
- Cobertura programada do calendário: `2026-10-15` a `2026-12-12`; consultas de amostra usaram `2026-11-03`, dentro desse intervalo.
- Hashes individuais dos 12 arquivos listados no manifesto conferidos: **12/12 correspondem**, sem divergências.
- Inventário do snapshot: 186.451 viagens, 41.965 paradas, 3.997.644 eventos em `stop_times.txt`, 52.289 regras em `transfers.txt`, 126.912 pathways e **zero linhas de serviço** em `frequencies.txt`.
- O manifesto registra um teste histórico de compatibilidade em 18/10/2026. Não foi tratado como validação atual nem como prova de operação no dia consultado.

## Consultas programadas de amostra

1. **Direta:** plataforma `de:11000:900056102::4` em U Nollendorfplatz → `de:11000:900100003::2` em S+U Alexanderplatz; linha U2, `trip_id=308887037`, serviço de 03/11/2026, 08:02:00–08:18:30. `operation_confirmed=false`.
2. **Com baldeação:** U Nollendorfplatz → S+U Pankow; U2 (`308887037`) às 08:02, chegada a Potsdamer Platz às 08:08:30; S2 (`295893060`) às 08:14:18, chegada a Pankow às 08:30:42. O caminho interno de estação veio de pathways GTFS; o intervalo programado é 348 s e o tempo de traversal informado é 236 s. `operation_confirmed=false`.

Essas consultas demonstram que o snapshot contém viagens programadas e conexões declaradas para os pares amostrados. Não demonstram pontualidade, acessibilidade completa, cobertura de toda a rede ou operação em tempo real.

## Endurecimento aplicado

O quadro de partidas já falhava de forma explícita quando encontrava serviço em `frequencies.txt`; as pesquisas de viagem direta e de itinerário podiam, porém, ignorar essas viagens e aparentar resultados completos. Acrescentei às duas pesquisas o mesmo limite conservador: se o arquivo contém ao menos uma linha, lançar `LocalGtfsDataError` em vez de omitir silenciosamente esse tipo de serviço. Não implementei expansão de headways; o snapshot atual tem zero linhas nesse arquivo.

Adicionei dois testes de regressão — um para busca direta e outro para itinerário — que primeiro falharam por ausência do bloqueio e passaram após a correção.

## Verificação

Comando: `uv run --no-sync pytest -o addopts='' tests/test_local_gtfs_planner.py -q`

Resultado: **30 passed in 0.84s**. São os testes CPU focados do planejador; não executei a suíte completa nem testes de banco.

A revisão independente não encontrou bloqueios. A única sugestão não bloqueadora foi adicionar fixture de `frequencies.txt` somente com cabeçalho. O snapshot real usado tem exatamente esse arquivo sem linhas de dados, e as consultas direta e com transferência passaram usando os guards; uma fixture sintética dedicada ainda seria uma cobertura adicional possível.

Arquivos alterados nesta etapa:
- `src/bvg_radar/planning/local_gtfs.py`
- `tests/test_local_gtfs_planner.py`
- este relatório

Esses arquivos já tinham mudanças locais antes desta etapa; preservei-as e não fiz commit ou push. O restante das mudanças preexistentes no checkout também permaneceu intacto.

## Limites e gates remanescentes

- O snapshot é de 18/10/2026; não atualizei nem baixei GTFS novo. A cadência de atualização e a atualidade operacional seguem pendentes de confirmação independente.
- A rota é estritamente programada e pode estar cancelada, atrasada ou alterada na operação real. A ausência de observações não significa operação normal nem cancelamento.
- `frequencies.txt` com linhas permanece sem suporte; agora os três métodos de busca falham de forma explícita diante desse caso.
- Recursos de GPS/tracking de passageiros permanecem **NO-GO** no escopo atual. Qualquer proposta futura exige decisão e aprovação formal separadas; esta validação estática não as autoriza.
