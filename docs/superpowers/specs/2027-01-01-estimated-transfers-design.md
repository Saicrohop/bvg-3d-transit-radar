# Planejador: baldeações que faltam na tabela, com tempo estimado

- **Data:** 2027-01-01
- **Estado:** **aprovado pelo usuário em 2027-01-01**, com os pontos do §9. Plano:
  `docs/superpowers/plans/2027-01-01-estimated-transfers.md`.
- **Branch:** `feat/estimated-transfers`, criada a partir de `feat/planner-stage-2` (PR 5). Entra depois dele.
- **Base:** `2026-12-31-planner-stage-2-design.md`. O que este documento não muda continua valendo.

## 1. Por que

O planejador só troca de linha onde a tabela da VBB informa a baldeação. Muitas faltam, quase sempre
entre o trem ou metrô e o ônibus ou bonde da rua. A pessoa recebe então um caminho mais lento, sem
saber que existe outro melhor.

Medido na tabela atual, com as viagens de 2027-01-12:

| O que falta dentro da mesma estação | Quantidade |
|---|---|
| Estações com alguma ligação a completar | 860, das quais 510 em Berlim |
| Ligações entre trilho e rua, somando os dois sentidos | 8 481 |
| Ligações entre pontos de ônibus e bonde | 4 308 |
| Trocas na mesma plataforma servida por mais de uma linha | 1 056 |

**Exemplo:** de Alt-Kladow à Hauptbahnhof, saindo às 08:00, hoje a chegada é às 09:31, com três
ônibus. Com as baldeações completas é às 09:01: ônibus 134 e depois o RB14.

**Decidido pelo usuário:** completar com um tempo estimado, sempre mostrado como estimativa. O resto é
proposta minha; os pontos a conferir estão no §9.

## 2. Metas e limites

**Metas**
- Encontrar a viagem que uma pessoa faria naquela estação.
- Deixar claro qual troca é estimativa nossa e qual vem da tabela.
- Errar para o lado seguro: sobrar um minuto é melhor que perder a conexão.

**Fora desta etapa**
- Endereços, caminhadas pela rua entre estações sem ligação na tabela e mapas internos.
- Acessibilidade: a estimativa não diz se há elevador ou escada.
- Atrasos ao vivo, localização, radar e mudanças no app do celular.

**Seria fracasso mesmo funcionando**
- A estimativa substituir um tempo oficial ou passar por um.
- Ligar duas paradas de mesmo nome que ficam longe uma da outra.
- Alguma busca passar a chegar mais tarde do que hoje.
- A busca ficar lenta.

## 3. Caminhos para construir

| Caminho | Troca | Decisão |
|---|---|---|
| **A. Estimar pela distância, na mesma estação e entre estações que a tabela já liga** | Usa só os dados que já temos; não conhece escadas nem desvios | **Recomendado** |
| B. Estimar só na mesma estação | Mais simples, mas em Spandau sugeriu andar uma estação de U7 e voltar, só para alcançar o trem | Não |
| C. Calcular o caminho a pé num mapa de ruas | Tempo mais exato, mas exige dados e serviço novos, e o usuário já deixou rotas pelas ruas de fora | Não |
| D. Lista feita à mão das grandes estações | Exata onde existir, mas cobre pouco e envelhece a cada tabela | Não |

## 4. As regras

### 4.1 Quando há estimativa
Entre duas plataformas com partidas ou chegadas, quando **todas** valem:
- estão na mesma estação do site, ou em duas estações que a tabela já liga em algum ponto, em
  qualquer sentido (253 pares, como Rathaus Spandau e S Spandau);
- a tabela não traz caminho nem regra geral de troca entre elas, neste sentido;
- as duas têm coordenadas e ficam a até **500 m** em linha reta.

Na **mesma plataforma**, só quando mais de uma linha para ali e a tabela não traz regra geral.

O limite de 500 m deixa de fora 30 ligações. Entre elas há paradas chamadas "U Alt-Mariendorf" que
ficam a 1,5 km.

### 4.2 Quanto tempo

| Caso | Tempo |
|---|---|
| Plataformas diferentes | 2 minutos mais 1 segundo por metro, arredondado para o minuto de cima |
| A tabela só informa o sentido contrário | o maior entre essa conta e o tempo oficial do outro sentido |
| Mesma plataforma, com S-Bahn ou trem regional | 5 minutos |
| Mesma plataforma, nos outros casos | 3 minutos |

Exemplos: 50 m dão 3 min, 150 m dão 5 min e 300 m dão 7 min.

Comparei a conta com as baldeações de até 500 m que a tabela informa na mesma estação. Lá ela não
será usada, mas mostra a margem:

| Tempo oficial | Comparações | Nossa conta dá o mesmo ou mais | Mais de 1 min a menos |
|---|---|---|---|
| Regra de troca | 27 819 | 95,0 % | 3,4 % |
| Caminho dentro da estação | 5 458 | 88,9 % | 3,5 % |

Ou seja, em uma parte pequena das estações a estimativa pode ser curta. É por isso que ela aparece
como estimativa. Os 5 e 3 minutos da mesma plataforma são os valores mais comuns na tabela para a
S-Bahn e para o ônibus.

### 4.3 O que a tabela diz vale sempre
- Um tempo oficial nunca é trocado, somado ou encurtado.
- Uma troca proibida continua proibida, também quando a proibição é só para uma linha ou viagem.
- Se a tabela só tem regra para certas linhas, ela vale para essas linhas e a estimativa para as outras.

### 4.4 Onde vale
Em toda busca do site: sair, chegar até, menos trocas, sem ônibus, mais cedo, mais tarde, outros
caminhos e "se você perder". O quadro de partidas não tem trocas e não muda.

## 5. O que a pessoa vê

- **Detalhe da viagem:** na troca estimada, no lugar da linha da caminhada:
  "reserve cerca de 7 min para a troca (estimativa nossa)".
- **Cartão do resultado:** "troca estimada" junto do número de trocas. O total a pé só aparece quando
  todas as caminhadas vêm da tabela, como hoje.
- **Modo viagem:** "reserve cerca de 7 min (estimativa)" no passo da troca.
- **Faixa da viagem:** o tempo estimado ocupa o lugar da caminhada; o resto é espera.
- **Mapa:** nada muda. Os pontinhos já ligam uma plataforma à outra em linha reta.

A palavra é "reserve", e não "caminhe", porque os 2 minutos fixos são folga, e não caminhada.

| Chave | Inglês | Alemão | Português |
|---|---|---|---|
| `estimatedChange` | allow about {minutes} min to change (our estimate) | plane etwa {minutes} min zum Umsteigen ein (unsere Schätzung) | reserve cerca de {minutes} min para a troca (estimativa nossa) |
| `estimatedChangeShort` | allow about {minutes} min (estimate) | etwa {minutes} min einplanen (Schätzung) | reserve cerca de {minutes} min (estimativa) |
| `hasEstimatedChange` | estimated change | Umstieg geschätzt | troca estimada |

A marca é sempre texto, nunca só cor, e entra no que o leitor de tela fala.

## 6. Conversa entre site e planejador

| Onde | Acréscimo |
|---|---|
| `POST /api/planner/journeys` | `estimated_transfers`, falso por padrão |
| cada troca da resposta | `estimated_transfer_seconds`: número na troca estimada, nulo nas outras |

- **Quem não pede não recebe.** O app do celular não sabe mostrar a marca; sem o pedido, ele continua
  recebendo só baldeações oficiais. O site pede sempre.
- Na troca estimada, `transfer_type`, `min_transfer_time_seconds` e `pathway_traversal_seconds` ficam
  nulos: nada da estimativa ocupa um campo oficial.
- O site novo precisa do planejador novo. Um planejador antigo recusa o campo e **todas** as buscas de
  viagem falham até ele ser reiniciado. Na etapa 2 isso só atingia as opções novas.
- A repetição rápida de buscas guardadas passa a considerar o campo.
- As estimativas são calculadas ao ligar e a cada tabela nova. Nada é gravado em arquivo.

## 7. Efeito medido num rascunho

O rascunho é descartável, não foi guardado no projeto e mediu só a busca, sem montar a resposta.

| Buscas | Chegam mais cedo (ou saem mais tarde) | Ganho mediano dessas | Pioram |
|---|---|---|---|
| 20 pares de teste, sair às 08:00 | 5 | 17 min | 0 |
| 20 pares, sair às 23:50 | 5 | 20 min | 0 |
| 20 pares, chegar até 09:00 | 5 | 21 min | 0 |
| 30 pares sorteados em Berlim, 08:00 | 24 | 20 min | 0 |

Os 20 pares têm quase todos metrô ou S-Bahn nas pontas. Os sorteados são estações quaisquer com duas
ou mais linhas, e por isso ganham mais.

| Tempo da busca | Hoje, p95 / pior | Com estimativas, p95 / pior |
|---|---|---|
| Sair às 08:00 | 0,59 / 2,40 s | 1,09 / 3,68 s |
| Sair às 23:50 | 2,38 / 2,52 s | **3,18** / 3,61 s |
| Chegar até 09:00 | 0,73 / 2,68 s | 1,41 / 5,16 s |
| 30 sorteados, 08:00 | 2,11 / 3,61 s | 1,74 / 4,15 s |

**Problema em aberto:** às 23:50 o rascunho passa da meta de 3 s. A construção começa por aí (§8).

## 8. Ordem e verificação

1. **Regras e tempos** no planejador, atrás do pedido `estimated_transfers`.
2. **Velocidade**, antes de mexer no site. Metas do p95, com a resposta inteira: 2 s para sair, 3 s
   para as outras, as mesmas da etapa 2. Se não couber, paro e trago os números ao usuário, em vez de
   mudar a meta.
3. **Resposta** do planejador com o campo novo.
4. **Site:** detalhe, cartão, modo viagem, faixa e textos nos três idiomas.
5. **Documentação e verificação final.**

**Testes de regra:** cada linha do §4, com o limite de 500 m dos dois lados, parada sem coordenada,
troca proibida, regra só por linha, sentido único, estações vizinhas e plataforma de uma só linha.

**Com a tabela real:**
- nenhum dos 20 pares chega mais tarde (ou sai mais cedo, no "chegar até") do que sem estimativas;
- Alt-Kladow chega à Hauptbahnhof até 09:01;
- toda troca da resposta é oficial ou marcada, nunca as duas coisas;
- sem o pedido, as respostas são iguais às de hoje.

**Telas:** imagens do site 2D com a GPU desligada, como já autorizado. O radar 3D não é aberto.

## 9. Escolhas minhas para conferir

1. **Estações vizinhas que a tabela já liga também contam.** Você aprovou "dentro da estação"; isto vai
   um passo além e é o que resolve Spandau.
2. **2 minutos fixos mais 1 segundo por metro**, e no máximo 500 m.
3. **Sempre ligado no site**, sem botão para desligar. A marca na viagem informa; mais uma opção
   pesaria na busca.
4. **Viagem com troca estimada não vai para o fim da lista.** A ordem continua sendo pelo horário, e em
   empate de chegada e de trocas pode aparecer a estimada.
5. **O app do celular fica como está** até voltarmos a ele.
