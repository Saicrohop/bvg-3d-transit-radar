# Novo visual do site, etapa 1: planejador

- **Data:** 2026-12-29
- **Estado:** direção e maquete **aprovadas pelo usuário em 2026-12-29**; este desenho foi
  **aprovado pelo usuário em 2026-12-29**. Plano: `docs/superpowers/plans/2026-12-29-site-redesign.md`.
  **Construído** e verificado em CPU em 2026-12-30 (§11 e §12). **Inspeção visual pendente:
  ninguém viu as telas num navegador durante a construção.**
- **Branch:** `feat/site-redesign`, criada a partir de `feat/favorite-delay-alerts` (PR 3).
- **Base:** `2026-12-28-web-planner-design.md`. O que este documento não muda continua valendo.
- **Referência visual:** `.superpowers/brainstorm/2026-12-29-site-redesign/maquete.html`, só neste
  computador e fora do git, porque usa horários reais. As medidas que valem estão no §6.

## 1. Por que

O usuário gostou das funções, mas não do estilo. Pediu uma interface moderna, no espírito da
Apple, com mais funcionalidades. Hoje os horários aparecem em cinza com 13 px, quase tudo tem
borda e o site mistura três paletas.

**Decidido pelo usuário:** direção 3 (início calmo; depois da busca, mapa até a borda), o visual
da maquete e as funções da primeira etapa. O resto é proposta minha; os pontos a conferir estão no §10.

## 2. Metas e limites

**Metas**
- Ver em um segundo quando sair, quanto demora e quantas trocas há.
- Comparar viagens pela faixa colorida, sem ler números.
- Seguir uma viagem em tela cheia, um passo por vez.

**Fora desta etapa**
- Etapa 2, com mudança no planejador: "chegar até", menos trocas, evitar ônibus, próximas partidas
  de uma parada e traçado real das linhas.
- Etapa 3: o radar. O app do celular também não muda.
- Localização, contas, histórico, dados ao vivo no planejador e alertas de atraso.
- Manter a tela do computador ou celular acesa durante a viagem.

**Seria fracasso mesmo funcionando**
- O modo viagem parecer rastreamento ou confirmação de que o trem passou.
- Perder uma função que já existe ou o uso por teclado e leitor de tela.
- Haver mais de um mapa ativo, ou mapa antes da primeira busca.

## 3. Caminhos para construir

| Caminho | Troca | Decisão |
|---|---|---|
| **A. Refazer estilos e telas no lugar, uma parte por vez** | Mantém as regras e os testes de busca, datas e favoritos | **Recomendado** |
| B. Planejador novo ao lado do antigo | Dá para comparar, mas duplica cerca de 2 mil linhas até a troca | Não |
| C. Biblioteca pronta de componentes | Botões prontos, mas aparência genérica, dependência nova e seletor de estações refeito | Não |

Sem dependência nova. `PlanView.tsx` tem 537 linhas e é dividido nesta etapa: a lógica de busca sai
para um hook próprio e cada tela vira um componente.

## 4. Telas

### 4.1 Início
- Título "Para onde vamos?", campos De e Para, horário e "Buscar viagens" no centro da página.
- Abaixo, "Seus trajetos", se houver algum salvo: nome, estações, **"Sai em 6 min"**, faixa e
  horários. Clicar abre as viagens saindo agora, como hoje. Editar e apagar ficam no cartão.
- Sem mapa.

**Próxima saída dos trajetos salvos.** O site busca sozinho, ao mostrar o início:
- só os 4 primeiros trajetos, um de cada vez, com a aba visível e a tabela cobrindo hoje;
- a busca da pessoa tem prioridade e cancela essas;
- se uma demorar mais de 5 s, ela é cancelada e as restantes não são feitas até recarregar a página;
- quando a saída mostrada passa, aparece a seguinte da mesma resposta; sem outra, busca de novo;
- em falha, o cartão mostra só nome e estações, sem erro.

As estações vão apenas ao planejador deste computador, como já acontece ao clicar.

### 4.2 Resultados
- A primeira busca troca o início por painel à esquerda e mapa à direita, até as bordas.
- A troca acontece ao iniciar a busca. Até a primeira viagem aparecer, o lado direito fica vazio.
  Depois o mapa permanece o mesmo entre as buscas, sem rota enquanto não há viagem ou se houver erro.
- Os grupos e títulos de hoje continuam: viagens diretas com uma sugestão com troca, ou as próximas
  com troca quando não há direta. O seletor de estações e o de dia e hora mudam só na aparência.
- O formulário fica em uma linha no alto do painel: seta para o início, "Nollendorfplatz →
  Brandenburger Tor", o horário embaixo e um lápis. Nomes longos quebram a linha, nunca são cortados.
  Tocar nela abre os campos, com "Início" e "Pronto". Ela se recolhe com "Pronto", Esc ou ao abrir
  outra viagem, e fica aberta enquanto houver algo errado na busca.
- No celular, a página só rola depois da busca o necessário para mostrar a primeira viagem, para que o
  mapa e a linha continuem à vista. Ao abrir a linha, "Início", "Pronto" e os campos ficam à vista.
- Não há "Buscar viagens" com viagens na tela: as mudanças buscam sozinhas. O botão só aparece no
  lugar das viagens quando nada responde ao formulário, como depois de cancelar. Enquanto busca, o
  mesmo lugar diz "Buscando…".
- Mudar um campo limpa as
  viagens, não volta ao início e busca de novo sozinho: na hora para estações, e meio segundo depois
  da última mudança para dia e hora. A tela não rola e o foco não sai do campo.
- **Cartão:** "Sai em 6 min" em destaque, horários, faixa e uma linha com duração, trocas, minutos
  a pé e plataforma. Acima de 60 min, o destaque são os horários. O que já partiu fica apagado e
  diz "partiu (programado)".
- **Cartão escolhido:** abre no próprio lugar, com paradas, trocas, "se perder a conexão", "se
  perder esta viagem" e as ações. As paradas intermediárias ficam recolhidas em "3 paradas no
  caminho". O primeiro resultado já vem aberto; só um fica aberto por vez.
- **Nomes de estação** aparecem sem "U", "S+U", "Bhf" e "(Berlin)", como na maquete. Ficam inteiros
  quando duas estações teriam o mesmo nome curto e quando dizem de qual outra parada sair.
  (Acrescentado depois da aprovação; a maquete já mostrava assim.)
- **Ações:** Iniciar viagem fica no alto do cartão aberto, antes das paradas; Salvar, Copiar e
  Calendário ficam no fim. O formulário de salvar não muda de função.
- **Mais tarde** aumenta o grupo principal: as diretas, se houver; senão, as com troca. Busca a partir
  de um minuto depois da última saída listada e acrescenta ao fim,
  sem repetir viagens nem fechar a escolhida. Sem novidade, diz "Nenhuma viagem mais tarde
  encontrada." e o botão some. Os outros caminhos continuam sendo os da primeira busca. As viagens
  acrescentadas também recebem o "se perder a conexão".
- **Outros caminhos** ficam abaixo, com os mesmos cartões.
- O aviso de operação não confirmada e a data da tabela ficam fixos no rodapé do painel.
- Busca lenta, cancelar, erros, criar a volta e estrelas continuam com as regras atuais.

### 4.3 Faixa da viagem
- Um bloco por linha, com largura proporcional ao tempo e mínimo para caber o nome.
- Pontinhos são a caminhada da tabela de horários; um traço fino é a espera. Sem tempo de
  caminhada conhecido, a troca inteira vira pontinhos e o texto não fala em minutos a pé.
- É só visual: o texto do cartão diz o mesmo para leitores de tela.

### 4.4 Modo viagem
Ocupa a tela; o topo do site some. A metade esquerda assume a cor da linha, escurecida para o texto
branco ter contraste, e o mapa fica à direita. No celular, sem mapa.

| Momento, pelo horário programado | Número | Texto |
|---|---|---|
| Antes de sair | min até a saída | "Pegue a linha U2", plataforma, sentido, hora e estação |
| Dentro da linha | min até descer | "Desça em Potsdamer Platz", "Pelo horário, faltam 4 paradas" |
| Na troca | min até a próxima saída | "Troque para a linha S25", caminhada, plataforma e "se você perder" |
| Depois do fim | nenhum | "A chegada estava programada para as 20:10" |

- Os minutos seguem a regra dos cartões: arredondados para baixo e "agora" no minuto da saída.
- "Pegue a linha" e "Troque para" ficam durante todo o minuto da saída, com linha, sentido e
  plataforma; só depois vem "Desça em".
- Vale para qualquer viagem que ainda não terminou, com qualquer número de linhas. A mais de 60 min
  da saída, mostra dia e hora em vez dos minutos.
- Sempre visível: "Contagem pelo horário programado. Não usamos sua localização nem confirmamos se o
  trem está no horário." O mapa mostra o trajeto, **nunca** a posição da pessoa ou do trem.
- "Encerrar" ou Esc volta aos resultados, com o foco no botão que abriu. O leitor de tela ouve a
  mudança de passo, não cada minuto. Nada é guardado: recarregar a página sai do modo.

### 4.5 Copiar e calendário
- **Copiar** põe na área de transferência data, linhas, sentidos, horários, plataformas e o aviso de
  horário programado. Se o navegador recusar, diz "Não foi possível copiar."
- **Calendário** baixa um `.ics` criado no próprio navegador: um evento da saída à chegada, com o
  mesmo texto e sem lembrete. O calendário da pessoa pode sincronizar o evento com a internet.

### 4.6 Celular
Uma coluna: mapa no alto com 36% da altura e as viagens numa folha por cima dele. Abaixo de 860 px.

## 5. Mapa e placa de vídeo
- Um mapa por vez, só depois da primeira busca que achou viagem. Sem inclinação, prédios ou vidro
  fosco, e com resolução 1 como hoje.
- O mapa maior desenha mais: numa tela de 1920 × 1080, cerca do dobro da área atual. Ele só
  redesenha quando algo muda.
- "Ocultar mapa" continua, sobre o mapa, e vale até recarregar a página, inclusive no modo viagem.
- Entrar e sair do modo viagem não recria o mapa, exceto no celular, onde ele é desligado.
- Tema claro usa o estilo Positron da Carto; o escuro continua no Dark Matter. É o mesmo fornecedor.
  Trocar de tema redesenha a viagem no mesmo mapa.
- As linhas usam a cor oficial com contorno branco, ou escuro quando a cor é clara demais (como a U4).

## 6. Visual

| Nome | Claro | Escuro |
|---|---|---|
| Fundo | `#f2f3f6` | `#121316` |
| Painel | `#ffffff` | `#1e2024` |
| Recuo (botões, seletor) | `#eceef2` | `#2b2e34` |
| Texto | `#17181c` | `#f4f5f7` |
| Texto secundário | `#5c5f69` | `#a9adb8` |
| Divisória | `#dcdee4` | `#363a42` |
| Ação, e o texto sobre ela | `#0062d6`, `#ffffff` | `#6cb0ff`, `#07182c` |
| Destaque suave | `#e4effc` | `#1d3048` |

- O tema segue o sistema, sem botão. O radar continua escuro até a etapa 3, com a fonte atual, e o
  topo fica escuro enquanto ele está aberto.
- **Fonte do sistema:** San Francisco em aparelhos Apple, Segoe UI no Windows. Título do início de
  34 a 52 px, saída no cartão 24 px, texto 16 px, apoio 14 a 15 px. Números de largura fixa.
- **Cantos:** campos e botões 13 a 16 px, cartões 18 a 20 px. Selo da U-Bahn quadrado e da S-Bahn
  redondo, como nas placas. Cartões sem borda; o escolhido tem contorno azul.
- Alvos de toque de pelo menos 44 px, foco sempre visível, contraste de texto de 4,5:1 e movimento
  só em resposta à pessoa, desligado se o sistema pedir.
- Ícones desenhados no código, no lugar de "⇅" e "★".

## 7. Textos novos

| Inglês | Alemão | Português |
|---|---|---|
| Where to? | Wohin geht’s? | Para onde vamos? |
| Your journeys | Deine Wege | Seus trajetos |
| Leaves in {n} min | Abfahrt in {n} min | Sai em {n} min |
| Done | Fertig | Pronto |
| Later | Später | Mais tarde |
| No later journeys found. | Keine späteren Fahrten gefunden. | Nenhuma viagem mais tarde encontrada. |
| {n} stops on the way | {n} Halte unterwegs | {n} paradas no caminho |
| {n} changes / direct | {n} Umstiege / direkt | {n} trocas / direto |
| Start journey | Fahrt starten | Iniciar viagem |
| End | Beenden | Encerrar |
| Take the {line} | Nimm die {line} | Pegue a linha {line} |
| Get off at {stop} | Steig aus: {stop} | Desça em {stop} |
| Change to the {line} | Steig um in die {line} | Troque para a linha {line} |
| By the timetable, {n} stops to go | Laut Fahrplan noch {n} Halte | Pelo horário, faltam {n} paradas |
| The arrival was scheduled for {time} | Die Ankunft war für {time} geplant | A chegada estava programada para as {time} |
| Copy / Calendar | Kopieren / Kalender | Copiar / Calendário |
| Journey copied. / Could not copy. | Fahrt kopiert. / Kopieren nicht möglich. | Viagem copiada. / Não foi possível copiar. |
| Countdown by the timetable. We do not use your location or confirm that the service is on time. | Countdown nach Fahrplan. Wir nutzen deinen Standort nicht und können nicht bestätigen, ob die Fahrt pünktlich ist. | Contagem pelo horário programado. Não usamos sua localização nem confirmamos se o trem está no horário. |

Singular e plural são chaves separadas, como hoje. Ônibus e trem regional têm frases próprias ("Pegue
o ônibus 100", "Nimm den Zug RE1"); o plano traz os textos. O português usa "troca" no site novo;
"baldeação" sai dos textos do planejador.

## 8. Verificação
- Testes em CPU com mapa simulado para: início e resultados; buscas automáticas (ordem, limite,
  prioridade, 5 s, falha); "Mais tarde", inclusive depois da meia-noite; faixa; modo viagem com uma,
  duas e três linhas, na virada do dia e a mais de 60 min; copiar; `.ics`; troca de tema; um mapa só.
- Contraste de todas as cores de texto calculado nos dois temas, e das cores oficiais escurecidas.
- Todos os testes atuais continuam ou são trocados por um equivalente com motivo registrado. Os do
  radar não mudam.
- Lint, tipos, build e um pedido real ao planejador local.
- **Sem navegador, captura ou GPU.** O visual é conferido pelo usuário nas duas cores, três idiomas
  e largura de celular.

## 9. Deixado ao construtor
Nomes de componentes e estilos, divisão dos arquivos, espaçamentos entre as medidas do §6, desenho
dos ícones e campos técnicos do `.ics` (horários em UTC). O nome do site continua o único `h1`.

## 10. Escolhas minhas para conferir
1. Trajetos salvos buscam a próxima saída sozinhos, com os limites do §4.1.
2. "Ocultar mapa" continua, embora a maquete não mostre.
3. Botão "Início" no painel, que a maquete também não tem.
4. O tema segue o sistema, sem botão no site.
5. "Baldeação" vira "troca" em português.
6. O modo viagem diz "Pelo horário, faltam 4 paradas", mais claro que a maquete.
7. O `AGENTS.md` não precisa mudar por causa desta etapa.

## 11. Construção e verificação (2026-12-30)

**Resultados em CPU** (`frontend/`, mapa simulado):
- `npm test`: 1470 testes em 74 arquivos, todos passaram (contagem depois da revisão do §12).
- `npm run lint`: sem avisos.
- `npm run build`: passou, com `"isolation": "passed"` na separação dos renderizadores. O Vite
  avisa que há arquivos acima de 500 kB (`mapStyle` e `RadarMap`).

**Três pedidos reais por HTTP** ao planejador local que já estava ligado em `127.0.0.1:8012`, a partir
do Node, com `plannerClient.ts`. Nada foi ligado ou desligado e nenhuma resposta foi guardada.
- Lista: 13 114 estações em 242 ms; tabela de 2026-12-23 a 2027-12-11, baixada em 2026-12-29.
- Busca Nollendorfplatz → Brandenburger Tor, 2026-12-30 a partir de 12:00: 128 ms, nenhuma direta e
  uma sugestão com uma troca (U2 12:02, S2 12:14, chegada 12:15).
- Da resposta saíram a faixa (390 s na linha, 236 s a pé, 112 s de espera, 96 s na linha), o texto
  de copiar e o `.ics`, nos três idiomas, com início e fim e linhas de no máximo 75 bytes.
- Com `include_alternatives` o processo respondeu 422 (`invalid_request`), porque é anterior ao
  código atual. Outros caminhos e "se perder a conexão" foram verificados na conferência abaixo.

**Conferência do coordenador em 2026-12-30**, com o código atual do planejador numa porta temporária:
- 10 pedidos, de 28 a 427 ms.
- Nollendorfplatz → Brandenburger Tor com alternativas: 4 viagens com troca, 1 outro caminho e 7
  respostas para uma conexão perdida.
- Faixa de 390, 236, 112 e 96 s; linhas do `.ics` de no máximo 75 bytes.
- "Mais tarde" duas vezes a partir de 23:20, passando da meia-noite, e duas vezes a partir de 18:00
  trouxe só viagens novas.
- O planejador do usuário na porta 8012 ainda precisa ser reiniciado para usar o código atual.

**Pendente para o usuário**
- [ ] Ver as telas no tema claro e no escuro.
- [ ] Ver em inglês, alemão e português.
- [ ] Ver na largura de um celular (abaixo de 860 px).
- [ ] Seguir uma viagem no modo viagem, do embarque à chegada.
- [ ] Abrir o arquivo do calendário no calendário que usa.
- [ ] Reiniciar o planejador da porta 8012, que ainda roda o código anterior às alternativas.

## 12. Mudanças feitas depois da aprovação
- Formulário em uma linha nos resultados (§4.2), aprovado pelo usuário em 2026-12-30 com a maquete
  `maquete-formulario.html`. Ao abrir, o foco vai para "Pronto" e não para "De", para o celular não
  abrir o teclado sozinho. Limite: para buscar de novo com a hora atual, a pessoa volta ao início.
- Revisão com as skills `apple-design` e `emil-design-eng`, aprovada pelo usuário em 2026-12-30:
  - mapa mantido entre buscas, busca sozinha após mudanças e "Iniciar viagem" no alto (§4.2);
  - nos resultados, a ação em azul cheio é "Iniciar viagem";
  - "Agora / Outro horário" tem a mesma aparência de "Planejar / Radar";
  - botões encolhem para 97% ao apertar, em 160 ms; cartões e listas mudam de fundo;
  - cartão fechado tem uma seta e realce; o realce do mouse só existe em aparelhos com mouse;
  - a escolha de horário entra em 150 ms e o modo viagem em 250 ms. Nada mais tem entrada animada;
  - com menos movimento no sistema, nada se move e o botão apertado só clareia;
  - textos seguem o tamanho de letra do navegador; com mais contraste no sistema, textos chegam a
    7:1 e bordas a 3:1.
  - Fora: vidro translúcido, porque exige mais da GPU.
- Com viagens diretas e com troca no mesmo grupo, o título é neutro: "Viagens. As com troca não são
  uma lista completa:".
- Os minutos a pé ficam fora do cartão quando não se sabe a caminhada de alguma das trocas.
- Os destinos das linhas e os nomes sugeridos para trajetos novos também aparecem curtos.
- Trajetos salvos dizem quando a saída é de outra parada da estação.
- Se uma busca automática demorar logo depois de voltar à página, pode ser por trabalho que sobrou
  no planejador: a pausa é de 5 minutos, e não até recarregar.
- Limite conhecido de "Mais tarde": no fim da noite o planejador não olha as primeiras viagens do
  dia seguinte.
- Limite conhecido de "Mais tarde": nas duas noites em que o relógio muda, o planejador erra em uma
  hora as viagens noturnas do dia anterior.
- Limite conhecido de "Mais tarde": no último dia da tabela, ele não acha as viagens depois da
  meia-noite.
- Limite conhecido de "Mais tarde": cada busca traz no máximo 5 viagens diretas. Se
  mais que isso sair no mesmo minuto, as que passam do limite não são listadas.

