# Favoritos e alerta de atraso antes da saída

- **Data:** 2026-12-29
- **Estado:** desenho aprovado pelo usuário em 2026-12-29, com o endereço do repositório como
  contato. A etapa 2 está construída, mas o usuário ainda não viu as telas; as etapas 3 e 4
  não começaram. O documento de privacidade continua pendente.
- **Vale para:** site (`frontend/`), app (`mobile/`) e um novo serviço local de alertas.
- **Documento irmão:** `2026-12-29-favorite-delay-alerts-privacy.md`, com aprovação separada.

## 1. Intenção

Quem faz o mesmo trajeto todo dia só descobre o atraso na plataforma. A pessoa deve poder
salvar suas paradas e trajetos, como Casa → Trabalho e a volta, e receber um aviso **antes**
do horário em que costuma sair quando a linha dela estiver muito atrasada **hoje**. Assim ela
sai mais cedo ou escolhe outro caminho.

**Decidido pelo usuário:** favoritos de paradas e trajetos, ida e volta, no site e no app;
alerta sobre o atraso de hoje, não sobre o atraso habitual; caminho B (§3).

O resto deste documento é proposta minha, salvo indicação em contrário.

### Objetivos
- Salvar um trajeto em poucos toques a partir de uma viagem encontrada.
- Avisar a tempo, uma vez, com a linha, o sentido, o atraso e a hora da medição.
- Guardar no servidor o mínimo necessário para avisar.

### Fora deste trabalho
- Contas, login e sincronização entre site e celular.
- Localização, endereços, histórico de viagens e estatísticas de uso.
- Atraso previsto na parada exata da pessoa e sugestão de rota alternativa.
- Ranking de pontualidade e alertas no iPhone (exige conta paga de desenvolvedor da Apple).
- Abrir o serviço para outras pessoas.

### O que seria um fracasso
- Avisar por atrasos pequenos, até a pessoa desligar os avisos.
- Deixar a pessoa supor que está tudo bem quando não houve medição.
- Enviar ao servidor nomes, estações ou endereços.

## 2. O que existe hoje

- **Fonte ao vivo.** Em 2026-12-29, uma leitura com `bvg-3d-radar/1.0` respondeu HTTP 403 e
  pediu contato e compressão. Outra, às 08:50, com o contato do §10 e compressão, respondeu
  HTTP 200 com 8.539 viagens, 24 delas canceladas. O código do projeto pede compressão e já
  envia o contato do §10.
- **Atrasos.** Em outubro, a fonte trouxe de 7.496 a 9.453 viagens por leitura, com
  cancelamentos, e os códigos bateram com a tabela de horários da época. Em
  2026-12-29, a tabela instalada em 2026-12-10 já não servia: só 844 das 8.539 viagens foram
  encontradas nela. A tabela nova, válida de 2026-12-23 a 2027-12-11, foi instalada às 09:12, e
  todas as 8.423 viagens programadas da leitura foram encontradas. A fonte informa um código da
  tabela (`schedule_sha256=48b5df99`), mas ele não é o começo do hash do arquivo baixado
  (`5bf08556…`), então os dois não podem ser comparados diretamente.
- **Medição para o limite.** `npm run alerts:calibrate` lê a fonte e imprime só totais. As
  leituras em horário de pico ainda faltam (a partir de 2027-01-04), e o limite do §5 continua
  provisório.
- **Linhas.** Um nome não identifica uma linha: 200 pares de nome e tipo de transporte são
  usados por mais de uma empresa. A S1 de Berlim também tem quatro códigos de rota.
- **Planejador.** Devolve empresa (`agency_id`), modo, nome e sentido (`direction_id`) de cada
  linha, nas viagens diretas e nos trechos com baldeação.
- **Site e app.** Salvam trajetos e paradas só no aparelho, abrem, editam e apagam trajetos e
  criam a volta (etapa 2). Não têm alerta, pausa nem notificações. O site guarda o idioma e os
  favoritos. No app, o backup automático do Android está desligado no `app.json`, mas isso só
  chega ao Android pelo `expo prebuild`: o `AndroidManifest.xml` gerado que existe hoje, de
  2026-12-11 e fora do git, ainda diz `allowBackup="true"`. Os favoritos ficam fora do backup
  nos APKs gerados depois do prebuild.

### Etapa 2: construída, ainda não vista em uma tela

Os testes rodam sem tela. Ficam com o usuário:

- ver as telas do site e do app;
- revisar os textos em inglês, alemão e português;
- antes do próximo build, rodar `npx expo prebuild --platform android` em `mobile/` e
  conferir que `android/app/src/main/AndroidManifest.xml` mostra `allowBackup="false"`;
- gerar o APK quando quiser retomar o app (há uma dependência nativa nova, então o APK
  anterior não serve);
- no aparelho, conferir o teclado, as letras grandes, o TalkBack e se a tela rola até o aviso
  para escolher a volta.

## 3. Caminhos considerados

| Caminho | Troca | Decisão |
|---|---|---|
| A. O celular verifica sozinho | Nada sai do aparelho, mas a hora da verificação é incerta e o site fechado não avisa | Não |
| **B. O servidor avisa, com cadastro mínimo** | Avisa a tempo; guarda linha, sentido, dias, horário e endereço de notificação | **Escolhido pelo usuário** |
| C. Conta com login | Sincroniza aparelhos; guarda identidade e trajetos | Não agora |

## 4. O que a pessoa vê

**Salvar um trajeto.** Na viagem escolhida há o botão "Salvar trajeto":

```
Salvar trajeto
Nome      [ Casa → Trabalho        ]
Trajeto   Nollendorfplatz → Alexanderplatz
Linhas    U2 sentido Pankow
Saio às   [ 08:00 ]   Dias [S][T][Q][Q][S] s d
[ ] Avisar se a linha estiver muito atrasada
[ Salvar ]   [ Salvar e criar a volta ]
```

"Criar a volta" troca origem e destino, busca as viagens da volta e pede que a pessoa
escolha uma, porque a linha e o horário podem ser outros.

**Favoritos.** Ficam no topo do planejador. Um toque preenche a busca com "agora". Paradas
salvas com a estrela aparecem primeiro no seletor de estações; elas não geram alerta.
Trajetos podem ser editados, pausados e apagados.

**Alerta.** Exemplo:

> **U2 sentido Pankow: cerca de 12 min de atraso**
> Medido às 07:15. Você costuma sair às 08:00.

O texto não traz o nome do trajeto, porque ele pode aparecer na tela bloqueada e o servidor
não o conhece. Tocar no alerta abre os favoritos. Os textos existem em inglês, alemão e
português.

**Situação da medição.** Cada trajeto com alerta mostra um destes estados:
- "Verificado às 07:15: sem atraso grande medido."
- "Verificado às 07:15: cerca de 12 min de atraso."
- "Não conseguimos verificar hoje."
- "Sem conexão com o serviço de alertas."
- "Alerta pausado."

A falta de alerta nunca é apresentada como serviço normal.

## 5. Quando avisar

| Regra | Valor inicial |
|---|---|
| Período verificado | de 60 a 15 minutos antes do horário salvo, nos dias escolhidos |
| Intervalo entre leituras | 60 segundos, só enquanto houver algum período ativo |
| Muito atrasada | mediana de 10 minutos ou mais nas viagens em curso da linha e do sentido |
| Mínimo de viagens | 2, ou a única prevista quando a linha tem só uma no período |
| Cancelamentos | metade ou mais das viagens previstas no período, com o mesmo mínimo |
| Confirmação | a condição precisa valer em 2 leituras seguidas |
| Repetição | no máximo 1 alerta por linha do trajeto e por dia |
| Trajeto com baldeação | cada linha é verificada; duas atrasadas na mesma leitura viram um só alerta |

O atraso de cada viagem é medido na próxima parada dela. Dados com mais de 5 minutos não
geram alerta. Horários seguem Berlim, inclusive na mudança de horário de verão.

O alerta por cancelamento é proposta minha: sem ele, uma linha toda cancelada não teria
viagens atrasadas e ficaria em silêncio.

**Os 10 minutos são provisórios.** Na etapa 1, leituras em horário de pico mostram quantas
linhas passariam do limite. Trago os números antes de fixá-lo.

## 6. Partes

**Identificação da linha.** Empresa, modo, nome e sentido. O planejador passa a devolver
`agency_id` em todas as viagens e `direction_id` em cada trecho. Quando a tabela de horários
muda, o site ou o app confere o trajeto na abertura seguinte. Se a linha não for mais
encontrada, pede que a pessoa salve de novo e o serviço para de avisar.

`direction_id` não separa os dois sentidos em todas as linhas. Na tabela instalada em
2026-12-29, a S26 tem `direction_id` 0 em viagens dos dois sentidos: 46 de Teltow Stadt a
Gesundbrunnen e 46 de Gesundbrunnen a Teltow Stadt. A etapa 3 precisa conferir também o
sentido, por exemplo com o destino salvo (`headsign`), considerando que viagens encurtadas
têm outro destino. O formato salvo já o guarda e não precisa mudar.

**Favoritos.** Um formato igual no site e no app, com versão. O site usa `localStorage`; o
app, `@react-native-async-storage/async-storage`. O backup automático do Android será
desligado, para os favoritos não irem para a nuvem do Google.

**Serviço de alertas.** Novo, em `src/bvg_radar/alerts/`, só em `127.0.0.1:8013`. Usa a
leitura da fonte que já existe e a tabela de horários local, sem depender do Supabase.
Guarda os cadastros em um arquivo SQLite ignorado pelo git. Cadastro, consulta de situação e
exclusão exigem um segredo aleatório criado no aparelho. Nunca repassa dados brutos do VBB.

**Entrega no site.** Notificação padrão dos navegadores (Web Push), sem Firebase. Funciona
com a aba fechada, mas depende do navegador poder rodar.

**Entrega no app.** Firebase Cloud Messaging com `expo-notifications`, só Android. Exige que
o usuário crie um projeto no Firebase. A chave fica fora do repositório.

**Permissão.** A notificação só é pedida quando a pessoa marca "Avisar". Se ela recusar, o
trajeto é salvo sem alerta e a tela explica como mudar.

## 7. Falhas

| Situação | Comportamento |
|---|---|
| Fonte fora do ar ou recusando acesso | Nenhum alerta; a tela diz "Não conseguimos verificar hoje" |
| Fonte e tabela de horários não combinam | Mesmo tratamento; o serviço registra a causa sem dados pessoais |
| Computador desligado | Nenhum alerta; ao abrir, a tela diz que não houve verificação |
| Celular fora do USB | O alerta chega, mas a situação aparece como "Sem conexão com o serviço de alertas" |
| Endereço de notificação inválido | O cadastro é apagado e a tela pede para ativar de novo |
| Serviço indisponível ao salvar | O trajeto é salvo no aparelho e o alerta aparece como não ativado |
| Serviço indisponível ao apagar | O trajeto some e a exclusão é repetida até ser confirmada |

## 8. Etapas

1. **Recuperar a fonte.** Incluir o contato na identificação, atualizar a tabela de horários,
   comparar as duas e calibrar o limite. Se a fonte voltar a recusar, as etapas 3 e 4 param.
2. **Favoritos no site e no app.** Só no aparelho, sem alerta e sem serviço novo. Construída;
   ver o §2.
3. **Serviço e alerta no site.** Só depois da aprovação do documento de privacidade.
4. **Alerta no app Android.** Mesma condição, mais o projeto no Firebase.

A tabela pode ficar velha em menos de três semanas. O plano da etapa 3 precisa dizer como o
serviço percebe a troca, pela mudança do código informado pela fonte ou pela queda das viagens
encontradas, e o que mostra até a tabela nova ser instalada.

Cada etapa tem plano e revisão próprios. As etapas 1 e 2 não guardam dados pessoais no
servidor.

**Limites do teste.** O computador precisa estar ligado e com internet no horário do alerta.
O celular precisa estar ligado por USB para ativar ou mudar um alerta, mas não para recebê-lo.

## 9. Verificação

- Testes com dados inventados para cada regra do §5: limites, viagem única, cancelamento,
  dado antigo, repetição, dias, virada de dia e horário de verão.
- Teste de que o cadastro enviado não contém nome, estação nem endereço.
- Testes de favoritos: salvar, volta, editar, pausar, apagar, dados corrompidos.
- Prova real separada: um alerta recebido de fato, conferido pelo usuário.
- Sem navegador, GPU ou verificação visual automática. A inspeção das telas é do usuário.

## 10. Contato enviado ao VBB

A identificação passa a ser:

`bvg-3d-radar/1.0 (+https://github.com/Saicrohop/bvg-3d-transit-radar)`

O repositório já é público. Um e-mail também serviria, mas exporia um dado pessoal. O VBB
sugere ainda uma configuração de DNS reverso, que uma conexão doméstica normalmente não
permite; se isso for obrigatório, a etapa 1 vai mostrar.

## 11. Aprovações

- [x] Este desenho, que libera as etapas 1 e 2, inclusive as leituras periódicas da fonte
  (2026-12-29).
- [x] O endereço do repositório como contato, §10 (2026-12-29).
- [ ] O documento de privacidade, antes das etapas 3 e 4.
- [ ] Ajuste do `AGENTS.md` pelo usuário: ele limita o site ao WebSocket de posições, e o
  site passaria a usar também o serviço local de alertas.
