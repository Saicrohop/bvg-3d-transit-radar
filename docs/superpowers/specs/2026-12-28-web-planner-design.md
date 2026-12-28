# Planejador de viagem no site e linguagem para passageiros

- **Data:** 2026-12-28
- **Estado:** desenho **aprovado pelo usuário em 2026-12-28**. Nada implementado. Plano: `docs/superpowers/plans/2026-12-28-web-planner.md`.
- **Branch:** `feat/web-planner`, criada a partir de `feat/mobile-usable-planner` (PR 1, ainda sem merge).
- **Base:** `2026-12-10-mobile-usable-planner-design.md` (mesmo serviço, mesmas regras) e
  `2026-11-03-mobile-planning-api-contract-draft.md` §6.

## 1. Por que

O site mostra veículos estimados, mas não ajuda a decidir uma viagem. Também depende do banco e
do feed em tempo real, que respondeu HTTP 403 no último acesso: sem os dois, a tela fica vazia.
O planejador de horários programados já existe, foi testado e não depende de nenhum dos dois.

## 2. O que o usuário aprovou

- Focar no site e deixar o APK de lado por enquanto.
- Começar pelo planejador de viagem no site, junto com a troca da linguagem técnica e os idiomas.
- Decisões do app que continuam valendo: opções de estação ao primeiro clique, filtro ao digitar,
  lista que fecha ao escolher; "Agora" ou outro dia e hora sem digitar formato; contagem pelo
  horário programado; mapa 2D; sem endereços; inglês principal, depois alemão, depois português.

## 3. Metas e limites

**Metas**
- Planejar uma viagem no site com o banco e o tempo real desligados.
- Ler a tela inteira sem encontrar códigos GTFS, UTC, "snapshot", "TripUpdate" ou "GLB".
- Usar o site em inglês, alemão ou português.

**Fora desta etapa**
- Próximas partidas ao clicar numa parada (próxima etapa; exige consulta nova no servidor).
- Endereços, caminhada na rua, localização, contas, favoritos e histórico.
- Atrasos e cancelamentos dentro do planejador.
- Ranking de pontualidade, modelos 3D antigos e redesenho visual do radar.
- Publicar o site na internet: tudo continua só neste computador.

**Seria fracasso mesmo funcionando**
- Um horário programado parecer confirmação de que o serviço está rodando.
- Guardar origem ou destino no navegador, no endereço da página ou no servidor.
- Abrir mais de um mapa ao mesmo tempo ou carregar mapa sem necessidade.

## 4. Abordagens

| Abordagem | Vantagem | Custo | Decisão |
|---|---|---|---|
| **A. Duas áreas no mesmo site: "Planejar" e "Radar ao vivo"** | Cada tela tem um objetivo; o planejador abre sem mapa e sem tempo real | O radar deixa de ser a primeira tela | **Recomendada** |
| B. Mais um painel dentro do radar | Um mapa só, radar continua na frente | A tela já tem três painéis; o planejador herda a dependência do radar | Não recomendada |
| C. Página separada | Isolamento total | Dois cabeçalhos, duas configurações de idioma e navegação com recarga | Não recomendada |

## 5. Tela

```
┌──────────────────────────────────────────────────────────────────────┐
│ BERLIN / PULSE      [ Plan a journey ]  Live radar       EN  DE  PT  │
├────────────────────────────────┬─────────────────────────────────────┤
│ From  Nollendorfplatz        ⇅ │                                     │
│ To    Alexanderplatz           │        mapa 2D da viagem            │
│                                │   ●───○───○───○───○───●             │
│ [ Now ]  [ Other time ]        │                                     │
│ [       Find journeys        ] │                        [ Hide map ] │
│                                ├─────────────────────────────────────┤
│ U2 → Pankow          in 3 min  │ U2 → Pankow · Platform 2            │
│ 08:14 → 08:30 · 16 min · Pl. 2 │ ● 08:14  Nollendorfplatz            │
│ U2 → Pankow          in 7 min  │ ○ 08:16  Bülowstraße                │
│ 08:18 → 08:34 · 16 min · Pl. 2 │ …                                   │
│ One suggestion with a transfer │ ● 08:30  Alexanderplatz             │
├────────────────────────────────┴─────────────────────────────────────┤
│ A departure is scheduled, but we cannot confirm the service is       │
│ running.                                   Schedule from 10 Dec 2026 │
└──────────────────────────────────────────────────────────────────────┘
```

Horários ilustrativos. Em telas estreitas, tudo vira uma coluna: formulário, resultados, detalhe.

### 5.1 Planejar

- **Estações:** clicar no campo já abre a lista; digitar filtra; escolher fecha. Funciona também
  só com teclado e leitor de tela. Cada item mostra as linhas da estação.
- **Quando:** "Agora" (hora de Berlim) ou "Outro horário", com uma faixa de dias e duas listas,
  hora e minuto, sempre em 24 h. O campo de hora do navegador não é usado porque pode aparecer em
  AM/PM.
- **Resultados:** mesmos dados e regras do app: linha, destino, plataforma, horários, duração,
  contagem regressiva até 60 min e, no máximo, uma sugestão com troca.
- **Detalhe:** clicar num resultado mostra a linha do tempo das paradas e o mapa. Antes disso,
  nenhum mapa é carregado. "Hide map" desliga o mapa e mantém a linha do tempo.
- **Mapa:** estilo Carto já usado no site, com segmentos retos entre paradas. Cores oficiais das
  linhas U e S que o site já tem, trocadas pela cor do modo quando ficariam escuras demais. A cor
  oficial só vale se o modo for U-Bahn ou S-Bahn, porque existe ônibus chamado "U2".
- **Busca lenta:** depois de 5 s, avisa que destinos remotos podem levar mais de um minuto e
  oferece "Cancelar". Cancelar libera a tela; o servidor ainda termina o cálculo.
- **Serviço desligado:** explica que o planejador precisa ser iniciado neste computador e leva
  cerca de um minuto para ficar pronto. A lista de estações tenta de novo sozinha.

### 5.2 Radar ao vivo

- É a tela atual, com os mesmos controles e modos. O 3D não muda.
- A conexão ao vivo só começa quando o radar é aberto pela primeira vez. Ao voltar para
  "Planejar", os filtros e a conexão continuam, mas o mapa do radar é desligado. Assim há no
  máximo um mapa ativo; ao voltar, a câmera recomeça na vista padrão.
- `/?map=off` continua valendo para o radar.

### 5.3 Linguagem

| Hoje | Passa a ser |
|---|---|
| Parada anterior/próxima como ID GTFS | Nome da estação; sem nome conhecido, "Stop name unavailable" |
| Próxima chegada em UTC | Hora de Berlim |
| Desvio "+125 s" | "about 2 min late", "on time", "1 min early" ou "no live delay data" |
| "Snapshot", "TripUpdates", "WebSocket", "GLBs" | "Live data", "estimated positions", "connection"; termos técnicos só em "Technical details", fechado |
| Busca só por texto exato | Correspondência exata primeiro; se não houver, linhas que começam com o texto ou destinos que o contêm |

- "On time" segue a regra do painel de pontualidade: até 60 s de atraso.
- Os nomes das paradas vêm da lista de estações do planejador. Com ele desligado, o radar funciona,
  mas mostra "Stop name unavailable". O formato das mensagens ao vivo não muda. IDs, coordenadas e horários de origem continuam em "Technical details".
- O aviso de posição estimada, não GPS, continua sempre visível.

### 5.4 Idiomas

- O site segue o idioma do navegador (alemão, português; qualquer outro, inglês) e tem um seletor
  EN/DE/PT. Só essa escolha de idioma fica guardada no navegador.
- Vale para o site inteiro, inclusive o radar e a pontualidade. Tradução ausente cai para inglês.
- O aviso de operação não confirmada usa os mesmos textos do app. O português já foi aprovado; inglês e
  alemão, assim como as demais traduções, ainda precisam da revisão do usuário.

## 6. Como construir

- **Acesso ao planejador:** o serviço continua em `127.0.0.1:8012` e passa a aceitar pedidos das
  mesmas quatro origens locais que o servidor do radar já aceita (portas 5173 e 5175). Só GET e
  POST, sem credenciais. Endereço configurável no site e restrito a este computador.
- **Código do app:** cliente, validação, busca de estações, regras de horário e geometria são
  copiados para o site com seus testes. O app não é tocado. Importar direto do app faria o site
  depender das bibliotecas dele; uma pasta comum mudaria a montagem do APK antes do teste no
  celular. Custo aceito: cerca de 900 linhas duplicadas, a unificar depois desse teste.
- **Sem dependência nova.** Idiomas usam um dicionário tipado, como no app.
- **Início:** comando `npm run planner:serve` para subir o planejador.
- **Isolamento:** o código do planejador não pode puxar o módulo 3D; a verificação de build que já
  existe passa a cobri-lo.

## 7. Verificação

- Testes em CPU com mapa simulado: estação, data e hora, contagem, mensagens de erro, busca lenta
  e cancelamento, um mapa ativo por vez, conexão ao vivo só após abrir o radar, idiomas e
  ausência dos termos técnicos fora de "Technical details".
- Servidor: origens permitidas e recusadas; suíte atual do planejador sem regressão.
- Pedido HTTP real ao planejador local com uma viagem conhecida.
- Lint, tipos e build. **Sem navegador, captura de tela ou GPU:** a inspeção visual é do usuário.

## 8. Decisões do agente para conferir

1. "Planejar" passa a ser a primeira tela; o radar fica a um clique.
2. O mapa só carrega depois de escolher uma viagem.
3. Seletor de idioma no topo, guardando apenas o idioma.
4. A busca do radar deixa de ser só exata, regra que hoje tem teste próprio.
5. Código copiado do app em vez de compartilhado, por enquanto.

## 9. Regra do projeto que precisa acompanhar

O `AGENTS.md` diz que o site só pode consumir o WebSocket local de posições. Este desenho acrescenta
o planejador local, sem acesso do navegador à VBB. Aprovar o desenho aprova essa exceção; o agente
não edita o `AGENTS.md`, então a frase precisa ser atualizada pelo usuário.

## 10. Deixado ao construtor

Nomes de componentes, espaçamentos, textos finais fora dos aprovados e divisão interna dos
arquivos.
