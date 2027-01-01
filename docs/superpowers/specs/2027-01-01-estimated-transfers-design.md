# Planejador: baldeações que faltam na tabela, com tempo estimado

- **Data:** 2027-01-01
- **Estado:** **aprovado pelo usuário em 2027-01-01**, com os pontos do §9. Plano:
  `docs/superpowers/plans/2027-01-01-estimated-transfers.md`. **Construído** em 2027-01-01 (§10); falta olhar
  em um celular de verdade e ouvir com um leitor de tela.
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

## 10. Construção e verificação

Construída em 2027-01-01 na branch `feat/estimated-transfers`, só neste computador, com uma revisão por parte e uma
do conjunto. No último commit de código, passam 1 341 testes em Python (45 foram
pulados, por pedirem a tabela real ou um banco de dados) e os 1 906 do site, com lint e build.

**Tempo com a tabela real.** Os mesmos 20 trajetos e o mesmo dia da etapa 2 (terça-feira 2027-01-12), uma busca por
vez, da pergunta à resposta pronta, já com trocas estimadas. Duas rodadas completas, com o computador livre. Em segundos:

| Busca | Alvo (95%) | Lista, 95%: rodada 1 / 2 | Lista, a mais lenta: rodada 1 / 2 |
|---|---|---|---|
| Sair às 08:00 | 2 | 1,28 / 1,18 | 2,43 / 2,40 |
| Menos trocas, 08:00 | 3 | 0,61 / 0,67 | 1,56 / 1,48 |
| Sem ônibus, 08:00 | 3 | 0,54 / 0,57 | 0,62 / 0,66 |
| Chegar até 09:00 | 3 | 1,53 / 1,58 | 3,95 / 3,95 |
| Chegar até, menos trocas | 3 | 1,30 / 1,45 | 2,74 / 2,68 |
| Chegar até, sem ônibus | 3 | 0,50 / 0,73 | 0,91 / 0,92 |
| Sair às 23:50 | 3 | 2,26 / 2,59 | 3,21 / 3,29 |

- Todas as buscas cumprem o alvo nas duas rodadas. Às 23:50 a folga é pequena: uma rodada anterior, ao lado de um
  jogo, passou do alvo (3,21 s).
- **Rodada 1: 35 de 36 verificações.** Falhou um quadro de partidas, o da Alexanderplatz às 23:50: 0,335 s, com alvo de
  0,2 s. **Rodada 2: 36 de 36**, e esse quadro levou 0,046 s. O código do quadro não mudou aqui. A causa provável, não
  provada, é a limpeza completa de memória do Python, que para tudo enquanto roda: foram 49 na rodada 2, a única em que
  as contei, a maioria de 0,23 a 0,33 s.
- **Última rodada, no commit final de código: 36 de 36.** Nos 95%, na ordem do quadro: 1,07, 0,58, 0,55, 1,29, 1,12, 0,68 e
  2,16 s.
- As estimativas somam 0,44 s e cerca de 8 MB à abertura do planejador.
- Para caber no alvo, a busca olha cada plataforma uma vez só, para quem chega primeiro, quando quem chega depois não
  ganha nada com isso.

**O que foi estimado**, ao lado das contas do §1 e do §4.1:

| | No rascunho | Construído |
|---|---|---|
| Ligações entre trilho e rua | 8 481 | 8 481 |
| Ligações entre pontos de ônibus e bonde | 4 308 | 4 308 |
| Trocas na mesma plataforma | 1 056 | 1 047 |
| Estações com algo a completar / em Berlim | 860 / 510 | 853 / 506 |
| Pares de estações vizinhas | 253 | 253, dos quais 206 recebem estimativa |
| Ligações na mesma estação, fora por mais de 500 m | 30 | 30 |

- São 9 trocas a menos na mesma plataforma, e as 7 estações a menos provavelmente vêm daí. O rascunho não foi
  guardado e não consegui repetir a conta dele. Vale a regra construída: pelo menos duas linhas de nomes diferentes.
- Com 2 ligações entre trilhos e 3 430 entre estações vizinhas, são 17 268 estimativas. Delas, 110 não dão minutos
  inteiros, porque o tempo oficial do sentido contrário é usado como está. O site arredonda para cima.

**Respostas com a tabela real**
- Alt-Kladow chega à Hauptbahnhof até 09:01, e toda troca é oficial ou estimada, nunca as duas coisas.
- Ao sair às 08:00, 5 dos 20 trajetos chegam de 4 a 30 minutos antes. Ao chegar até 09:00, 5 saem de 10 a 40 minutos
  depois. Nos dois casos nenhum piora. Às 23:50 só o rascunho foi comparado (§7).
- **Sem o pedido**, 140 de 140 respostas são iguais às da etapa 2, fora os dois campos novos. O que o código garante é
  um pouco menos: uma resposta igualmente boa. Em empate exato de saída, chegada e número de trocas, ela pode
  indicar outras viagens.

**Exceções ao §2.** Ele diz que nenhuma busca deve chegar mais tarde do que hoje. Isso não vale em dois casos:
- **Menos trocas.** Uma estimativa pode dar uma viagem com menos trocas que chega depois da de hoje (ou, no "chegar
  até", sai antes). E a margem de 30 minutos conta da viagem mais rápida: se uma estimativa torna a mais rápida ainda
  mais rápida, uma viagem oficial com menos trocas pode ficar fora da margem e sair da lista.
- **Busca comum à noite, a partir das 20:00.** Se hoje não há mais nada nesta noite, o site mostra as viagens diretas da
  manhã. Com uma estimativa pode aparecer uma viagem com troca ainda nesta noite, e então as diretas da manhã não são
  procuradas, mesmo que cheguem antes. A regra é da etapa 2; a estimativa só a aciona em mais casos. Vi isso em
  uma tabela inventada. Com a tabela real não aconteceu: em 305 trajetos da região, às 21:00 e às 23:50 (610 buscas), em 187
  já não havia nada oficial naquela noite. Destas, 14 chegam antes com estimativas e nenhuma chega depois.

Fora isso, pela leitura do código, as buscas comuns não chegam mais tarde (nem saem mais cedo, no "chegar até").

**Decidido durante a construção**
- **Mesma plataforma sem coordenadas:** também recebe estimativa, porque o tempo ali é fixo.
- **"Se você perder":** a próxima linha ainda não é conhecida. Se a tabela só tem regras para certas linhas, vale o maior
  tempo entre a estimativa e essas regras; se uma delas proíbe a troca, não há estimativa. Às vezes o site indica
  uma linha mais tarde do que seria possível.
- **A frase da próxima viagem** ("Se você perder esta viagem: …") também termina com "troca estimada" quando uma das
  trocas dela é estimada.
- **Minutos inteiros só na tela:** o planejador guarda o segundo exato e o site arredonda para cima. O número mostrado
  nunca é menor que o tempo usado na busca.

**Dois lugares que o plano acrescentou ao §5**, porque a estimativa deve aparecer sempre como estimativa:
- a linha "Se você perder", dentro da viagem, para a qual a resposta ganhou o campo `has_estimated_transfer`;
- o texto que "Copiar" e "Calendário" produzem.

**Prints** só do site 2D, com a placa de vídeo desligada, em 320, 390 e 1280 px, em inglês e alemão (e em português em
390 px), claro e escuro: resultados, detalhe e modo viagem. Nenhum texto cortado e nenhuma página mais larga que a tela.
De Alt-Kladow à Hauptbahnhof, saindo às 07:55, aparecem X34 e S3, das 07:56 às 08:53, e 134 e RB14, das 08:02 às 09:01.

**Em aberto**
- Com o usuário: reiniciar o planejador na porta 8012, olhar em um celular de verdade e ouvir com um leitor de tela.
- Estações sorteadas são mais lentas que os 20 trajetos medidos. Em 30 pares, ao lado de um jogo, algumas buscas passaram
  de 10 s, com e sem estimativas. Nenhum alvo cobre esse caso.
- A limpeza de memória, que pode atrasar qualquer resposta em cerca de 0,25 s.
- A busca da noite descrita acima continua possível, embora não tenha aparecido na medição.
