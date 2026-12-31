# Site, etapa 2: novas opções do planejador

- **Data:** 2026-12-31
- **Estado:** proposta aprovada pelo usuário em 2026-12-31; este desenho foi **aprovado pelo
  usuário em 2026-12-31**. Plano: `docs/superpowers/plans/2026-12-31-planner-stage-2.md`.
- **Branch:** `feat/planner-stage-2`, criada a partir de `feat/site-redesign` (PR 4). Entra depois dele.
- **Base:** `2026-12-29-site-redesign-design.md`. O que este documento não muda continua valendo.

## 1. Por que

O usuário pediu mais funcionalidades junto com o novo visual. A etapa 1 fez o que cabia só no site.
Esta faz o que precisa do planejador: "chegar até", menos trocas, evitar ônibus, próximas partidas de
uma parada e o traçado real das linhas.

**Decidido pelo usuário:** as cinco funções, as partidas na tela de início e a ordem do §9. O resto é
proposta minha; os pontos a conferir estão no §10.

## 2. Metas e limites

**Metas**
- Responder "a que horas preciso sair para chegar às 9?" com a saída mais tardia que serve.
- Deixar a pessoa trocar alguns minutos por menos trocas, ou dispensar ônibus.
- Ver o que sai de uma parada sem montar uma viagem.
- O mapa seguir o caminho da linha.

**Fora desta etapa**
- Atrasos ao vivo, localização, endereços, alertas, radar e app do celular.
- Escolher outros meios além do ônibus, acessibilidade e caminhada máxima.
- Guardar as opções de busca no navegador ou nos trajetos salvos.

**Seria fracasso mesmo funcionando**
- "Menos trocas" trocar 45 minutos por duas horas.
- O quadro de partidas parecer ao vivo.
- Dizer que não há viagem quando a causa é uma opção ligada.
- Uma busca comum ficar mais lenta que hoje.

## 3. Caminhos para construir

| Caminho para "chegar até" | Troca | Decisão |
|---|---|---|
| **A. Usar a busca atual em janelas antes da chegada** | Pouco código novo e as mesmas regras de troca; 0,7 s em geral, 2,3 s no pior de 24 testes | **Recomendado** |
| B. Uma busca nova, de trás para frente | Talvez mais rápida, mas duplica as regras de troca, que são a parte mais delicada | Não |
| C. Outro motor de rotas | Mais recursos, mas serviço novo para instalar e manter | Não |

| Caminho para o traçado | Troca | Decisão |
|---|---|---|
| **A. Ler do arquivo só os traçados da resposta** | Guarda na memória só a posição de cada um | **Recomendado** |
| B. Carregar todos ao ligar | Mais 14 s para ligar e 47 MB de memória | Não |

| Caminho para as partidas | Troca | Decisão |
|---|---|---|
| **A. No início, abaixo da busca** | Fica à vista e dá uso às paradas com estrela | **Escolhido pelo usuário** |
| B. Aba separada no topo | Início mais vazio, mas esconde a função | Não |

Sem dependência nova. As partidas usam a busca por parada que o planejador já tem.

## 4. Busca

### 4.1 Quando
- O botão de horário abre três opções: **Agora**, **Sair às** e **Chegar até**. "Sair às" é o atual
  "Outro horário".
- Trocar entre "Sair às" e "Chegar até" mantém dia e hora. De "Agora" para "Chegar até", começa uma
  hora depois de agora, arredondada para 5 minutos, mesmo que passe para o dia seguinte.
- Continua valendo: mudar busca sozinho, e a linha recolhida mostra a escolha, como "Chegar até
  amanhã, 09:00".

### 4.2 Resultados de "Chegar até"
- Em cada grupo, a primeira viagem é a que **sai mais tarde e chega até a hora pedida**, inclusive no
  próprio minuto. As outras vêm em ordem, cada uma saindo mais cedo. A primeira já vem aberta.
- Os grupos são os de hoje, espelhados: até 5 diretas e uma sugestão com troca, se ela sair depois da
  última direta; ou até 4 com troca quando não há direta.
- O botão no fim diz **Mais cedo** e acrescenta viagens que chegam antes da última listada.
- No cartão de saída mais tardia, sem nenhuma opção do §4.3 ligada, o lugar de "se perder esta viagem" diz "Esta é a
  saída mais tarde que encontramos com chegada até 09:00." Nos outros cartões, só são sugeridas
  viagens que ainda chegam a tempo.
- "Se perder a conexão" continua igual e pode chegar depois da hora pedida; o horário fica à vista.
- Se todas as viagens listadas já saíram, um aviso acima delas diz "As viagens que chegam a tempo já
  partiram, pelo horário programado."
- Só entram viagens que saem no máximo 4 horas antes da hora pedida. Sem nenhuma: "Nenhuma viagem
  encontrada que chegue até 09:00."

### 4.3 Opções
Dois botões de ligar e desligar abaixo do horário: **Menos trocas** e **Sem ônibus**. Podem ser usados
juntos. Valem até recarregar a página, também para os trajetos salvos e a próxima saída nos cartões.
A linha recolhida mostra as que estão ligadas. Mudar uma opção busca de novo, com a mesma espera de meio
segundo do horário.

**Menos trocas.** O planejador acha primeiro a viagem mais rápida. Depois procura a de menor número
de trocas que chegue **no máximo 30 minutos depois** dela; em "Chegar até", que saia no máximo 30
minutos antes. As seguintes da lista não têm mais trocas que essa.

Com viagens diretas dentro do limite, só elas aparecem. Se as diretas estiverem fora do limite, continuam
na lista e a sugestão com menos trocas aparece ao lado. "Outros caminhos" não passam do mesmo número de trocas.

| Medido, saindo às 08:00 | Mais rápida | Menos trocas |
|---|---|---|
| Osloer Str. → Flughafen BER | 08:01–08:45, 3 trocas | 08:07–09:06, 1 troca |
| S Köpenick → Rathaus Spandau | 08:00–09:00, 2 trocas | 08:00–09:08, 1 troca |
| Potsdam, Luisenplatz → Hermannplatz | 08:15–09:16, 3 trocas | a de 2 trocas chega 11:34 e fica de fora |

**Sem ônibus.** Nenhum ônibus em toda a resposta: diretas, trocas, outros caminhos e "se perder a
conexão". Inclui os ônibus que substituem trens em obras, porque a tabela os marca como ônibus. Bonde
e balsa continuam. Se nada for achado: "Nenhuma viagem sem ônibus encontrada." e o botão **Permitir ônibus**, que
desliga a opção e busca de novo.

### 4.4 Fim da noite
- A partir das 20:00, se faltarem viagens para completar a lista, o planejador olha também o dia de
  serviço seguinte, até 8 horas depois da hora pedida. Vale para diretas e com troca, e para "Mais tarde".
  O dia seguinte completa o mesmo grupo: se à noite só há viagens com troca, elas continuam na frente, e uma
  direta só da manhã não toma o lugar delas.
- Em "Chegar até" de madrugada e cedo, ele olha também o dia de serviço anterior, onde ficam as
  viagens que passam da meia-noite. A tabela tem horários até 30:36, ou seja, 06:36 do dia seguinte.
- As viagens dos dois dias são juntadas pelo instante real, sem repetir. Isso corrige também o erro
  de uma hora nas duas noites em que o relógio muda.
- Dias fora da tabela não são consultados.
- **Limite que continua:** uma viagem não combina linhas de dois dias de serviço, por exemplo um
  ônibus noturno de um dia com o primeiro trem do outro.

## 5. Partidas de uma parada

**No início,** logo abaixo da busca e antes de "Seus trajetos": o título "Partidas de uma parada", um campo de
parada igual aos outros e, como atalhos, as paradas marcadas com estrela que ainda existem na tabela.
Escolher uma parada ou atalho abre o quadro.

**O quadro** ocupa o lugar do início, em uma coluna e sem mapa:
- No alto: "Início", o nome da parada, a estrela, o horário e **Buscar viagem daqui**, que volta ao
  início com o campo De preenchido.
- Uma linha para cada combinação de linha, destino e plataforma: selo da linha, destino, plataforma, a próxima
  saída em destaque e as duas seguintes. Em ordem da próxima saída.
- Entram as combinações com saída na próxima hora. Se não houver nenhuma, as das próximas 12 horas, com "A
  próxima partida é às 04:12."
- Com mais de um meio de transporte, botões filtram: Todos, U-Bahn, S-Bahn, Bonde, Ônibus, Regional.
- Mostra 12 linhas e o botão "Mostrar todas". Medido às 17:00: 55 linhas na Alexanderplatz, 63 no
  Zoologischer Garten e 14 na Nollendorfplatz.
- O horário tem "Agora" e "Outro horário", sem "Chegar até". Dia e hora diferentes aparecem com o
  dia, como nos cartões.
- "Em 2 min" até 60 minutos e hora depois disso; "agora" no minuto da saída. O que saiu some.
- Em "Agora", o quadro se atualiza quando uma saída some, no máximo uma vez por minuto e só com a
  aba visível. Atualizar não muda o foco, a rolagem, o filtro nem quantas linhas estão abertas. Se falhar, o
  quadro anterior fica e um aviso oferece tentar de novo.
- Sempre visível: "Horários programados. Não mostramos atrasos nem cancelamentos."
- Não aparecem viagens que terminam ali nem as que não permitem embarque.
- Tocar em uma linha não abre nada nesta etapa.

Uma falha ao abrir o quadro mostra o mesmo aviso e botão da busca. A parada que sumiu da tabela
recarrega a lista de paradas, como hoje.

## 6. Traçado real no mapa

- Cada linha da viagem vem com o caminho entre o embarque e a descida, simplificado com tolerância de
  5 metros. O mapa desenha esse caminho com as cores e contornos de hoje.
- O planejador encontra o ponto do traçado mais próximo de cada parada, sempre andando para a
  frente. Se uma das paradas de um trecho estiver a **mais de 150 metros** do traçado, ou se a ordem
  não fechar, aquele trecho fica em linha reta. O resto da linha segue o traçado.
- A caminhada entre paradas continua como reta pontilhada: a tabela não diz o caminho a pé.
- O enquadramento do mapa considera o traçado. Trocar de viagem, tema ou modo não muda.
- Sem traçado na resposta, o mapa desenha retas, como hoje.

Medido em 1 238 traçados: a parada fica a até 3 metros da linha em metade dos casos. Em 33 traçados (3%) alguma
parada passa de 150 metros, quase sempre em trem regional.

## 7. Conversa entre site e planejador

Tudo é acréscimo; os pedidos e campos de hoje continuam válidos, e o app do celular não muda.

| Pedido | Acréscimo |
|---|---|
| `POST /api/planner/journeys` | `arrival_by` (HH:MM:SS) no lugar de `departure_after`, sempre um só dos dois; `fewer_changes` e `without_bus`, falsos por padrão |
| resposta de viagens | em cada linha, `shape`: lista de `[longitude, latitude]` ou nulo |
| `POST /api/planner/departures` (novo) | recebe `station_id`, `service_date` e `departure_after`; devolve a tabela usada, o aviso de operação e as linhas do quadro com até 3 saídas cada |

- Em `arrival_by`, as listas vêm da saída mais tardia para a mais cedo.
- O site só envia os campos novos quando a opção está em uso. Com um planejador antigo ligado, a
  busca comum continua e as opções novas mostram o erro de busca atual.
- A repetição rápida de buscas guardadas passa a considerar também os campos novos.
- Depois de instalar, **o planejador da porta 8012 precisa ser reiniciado** pelo usuário.

## 8. Textos novos

| Inglês | Alemão | Português |
|---|---|---|
| Leave at | Abfahrt um | Sair às |
| Arrive by | Ankunft bis | Chegar até |
| Arrive by {time} | Ankunft bis {time} | Chegar até {time} |
| Time | Zeit | Horário |
| Earlier | Früher | Mais cedo |
| No earlier journeys found. | Keine früheren Fahrten gefunden. | Nenhuma viagem mais cedo encontrada. |
| No earlier journeys without buses found. | Keine früheren Fahrten ohne Bus gefunden. | Nenhuma viagem mais cedo sem ônibus encontrada. |
| No later journeys without buses found. | Keine späteren Fahrten ohne Bus gefunden. | Nenhuma viagem mais tarde sem ônibus encontrada. |
| No journey found that arrives by {time}. | Keine Fahrt gefunden, die bis {time} ankommt. | Nenhuma viagem encontrada que chegue até {time}. |
| This is the latest departure we found that arrives by {time}. | Das ist die späteste Abfahrt, die wir mit Ankunft bis {time} gefunden haben. | Esta é a saída mais tarde que encontramos com chegada até {time}. |
| The journeys that arrive in time have already left, by the timetable. | Die Fahrten, die rechtzeitig ankommen, sind laut Fahrplan schon weg. | As viagens que chegam a tempo já partiram, pelo horário programado. |
| Fewer changes | Weniger Umstiege | Menos trocas |
| Without buses | Ohne Bus | Sem ônibus |
| No journeys without buses found. | Keine Verbindung ohne Bus gefunden. | Nenhuma viagem sem ônibus encontrada. |
| Allow buses | Bus erlauben | Permitir ônibus |
| Departures from a stop | Abfahrten an einer Haltestelle | Partidas de uma parada |
| Find a journey from here | Fahrt ab hier suchen | Buscar viagem daqui |
| All | Alle | Todos |
| Show all | Alle anzeigen | Mostrar todas |
| The next departure is at {time}. | Die nächste Abfahrt ist um {time}. | A próxima partida é às {time}. |
| No departures found. | Keine Abfahrten gefunden. | Nenhuma partida encontrada. |
| Scheduled times. Delays and cancellations are not shown. | Fahrplanzeiten. Verspätungen und Ausfälle werden nicht angezeigt. | Horários programados. Não mostramos atrasos nem cancelamentos. |

## 9. Ordem e verificação

**Ordem:** traçado; opções de busca, "Chegar até" e fim da noite; partidas. Cada parte fica pronta e
testada antes da seguinte.

**Testes com a tabela pequena do projeto**
- "Chegar até": no minuto exato, mais de uma troca, sem viagem, depois da meia-noite, primeiro e
  último dia da tabela e as duas noites de mudança do relógio.
- Prova de que não existe saída mais tardia que a primeira: buscar de um segundo depois dela e não achar.
- Menos trocas dentro e fora dos 30 minutos; sem ônibus em todas as partes da resposta; as duas juntas.
- Fim da noite sem viagem repetida; busca comum de dia igual à de hoje.
- Partidas: fim de linha, embarque proibido, duas plataformas, meia-noite e parada sem serviço.
- Traçado: linha circular, parada longe, traçado ausente e parada repetida.

**Testes do site com mapa simulado:** as três opções de horário, linha recolhida, "Mais cedo", aviso
de viagens que já saíram, "Permitir ônibus", quadro com filtro e atualização, atalhos, teclado, leitor
de tela, três idiomas e resposta sem traçado.

**Com a tabela real**
- Tempo de resposta em pelo menos 20 trajetos. Alvo: 95% em até 2 segundos na busca comum, como já é
  exigido, e em até 3 segundos nas opções novas e no fim da noite. Partidas em até 200 ms.
- Todos os traçados: quantos trechos ficam em linha reta e por quê.

Todos os testes atuais, lint, tipos e build. Prints do site e do mapa 2D com a placa de vídeo
desligada, como autorizado pelo usuário em 2026-12-31, nos dois temas e em largura de celular. O radar 3D não é
aberto, e a inspeção em aparelho real continua com o usuário.

**Deixado ao construtor:** nomes internos, divisão dos arquivos, espaçamentos, ícones e o tamanho das
janelas da busca, desde que os resultados e tempos acima se mantenham.

## 10. Escolhas minhas para conferir
1. "Menos trocas" aceita no máximo 30 minutos a mais.
2. "Sem ônibus" exclui também os ônibus que substituem trens em obras.
3. As opções não ficam guardadas: recarregar a página as desliga.
4. As partidas vêm antes de "Seus trajetos" no início.
5. O quadro mostra a próxima hora e tocar em uma linha ainda não abre nada.
6. O `AGENTS.md` não precisa mudar por causa desta etapa.

## 11. Construção e verificação

Construída em 2026-12-31 na branch `feat/planner-stage-2`, só neste computador, com uma revisão por parte.

**Testes:** 1 258 do Python (30 opcionais pulados) e 1 865 do site passam, com lint, tipos e build. O build
confirma que o planejador não carrega nada do radar 3D.

**Tempo com a tabela real.** 20 trajetos em Berlim, Potsdam e no aeroporto, terça-feira 2027-01-12, uma busca por vez. Medido
no planejador, da pergunta à resposta pronta, sem a rede e sem o desenho na tela. Em segundos:

| Busca | Alvo (95%) | Lista, 95% | Lista, a mais lenta | Alternativas, 95% |
|---|---|---|---|---|
| Sair às 08:00 | 2 | 0,71 | 2,08 | 0,96 |
| Menos trocas, 08:00 | 3 | 0,52 | 3,21 | 0,70 |
| Sem ônibus, 08:00 | 3 | 0,44 | 0,79 | 0,74 |
| Chegar até 09:00 | 3 | 0,77 | 2,55 | 1,54 |
| Chegar até, menos trocas | 3 | 0,84 | 3,34 | 0,93 |
| Chegar até, sem ônibus | 3 | 0,50 | 0,80 | 0,86 |
| Sair às 23:50 | 3 | 2,57 | 2,73 | 3,03 |

- "Chegar até 09:00" pede ao planejador até 09:00:59, como o site: o minuto inteiro conta.
- O alvo vale para a lista. As alternativas ("outros caminhos" e "se perder a conexão") são um segundo
  pedido, feito com a lista já na tela. Às 23:50 elas passam de 3 segundos, e no pior trajeto (Alt-Tegel →
  Erkner, "Chegar até") a lista e as alternativas somam 8,8 segundos.
- O planejador já tinha respondido a outras buscas: caminhos dentro de estações, viagens do dia e parte dos
  traçados estavam guardados. A primeira busca depois de abrir, em um trajeto fácil, levou 0,34 s; repetida, 0,18 s.
- Partidas da Alexanderplatz, Hauptbahnhof e Zoologischer Garten: no máximo 0,093 s (alvo 0,2 s).

**Respostas com a tabela real:** depois da saída mais tardia de "Chegar até" nada mais chega a tempo; sem ônibus,
nenhum ônibus, nem nas alternativas; menos trocas nunca custa mais de 30 minutos; todas as 952 partes de viagem têm
traçado, a no máximo 83 metros da parada.

**Todos os traçados:** de 255 718 trechos, 625 (0,24%) ficam em linha reta: 331 de trem regional, 269 de ônibus,
15 de S-Bahn e 10 de bonde. A causa mais comum é a parada longe do traçado; nos ônibus, também a ordem que não
fecha. O índice soma cerca de 0,9 s e 2,7 MB à abertura do planejador.

**Prints** com a placa de vídeo desligada, em 320, 390, 600 e 1280 px, nos três idiomas e com o tema escuro nas
telas principais: início, opções, "Chegar até", resultado com o mapa, nenhuma viagem sem ônibus e quadro. Nada cortado
na largura e nenhum botão com menos de 44 px. Por causa deles mudou:
- as opções ligadas ficaram mais discretas que **Buscar viagens**;
- no celular, a escolha de horário abre logo abaixo do botão;
- o botão do quadro diz "Agora", e a linha só mostra o dia quando ele não é o escolhido;
- uma viagem que sai antes da meia-noite do dia buscado diz o dia uma vez só, no cartão: "Hoje, 23:22 – 00:06 +1".

**Mudou também na busca comum:** viagens que antes ficavam escondidas aparecem; saem as que perdem em tudo para
outra; e para cada horário de chegada há uma viagem só, a de menos trocas, que às vezes sai mais cedo.

**Limite encontrado, que já existia:** o planejador só troca de linha onde a tabela tem uma ligação, e em muitas
estações ela não liga o trem ao ônibus e ao bonde. Isso vale para 188 das 259 estações com trem e outros meios em
Berlim, como Gesundbrunnen e Rathaus Spandau. Exemplo: Alt-Kladow → Hauptbahnhof às 08:00 chega às 09:31, e com a
troca para o trem no Zoologischer Garten chegaria às 09:09. Corrigir exige supor um tempo de caminhada, uma decisão do
usuário. Por isso o aviso diz "Nenhuma viagem sem ônibus encontrada", e não que ela não existe.

**Falta, com o usuário:** abrir de novo o planejador na porta 8012 para ele usar o código novo, olhar em um celular de
verdade e ouvir com um leitor de tela.
