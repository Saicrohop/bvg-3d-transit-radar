# Privacidade do alerta de atraso

- **Data:** 2026-12-29
- **Estado:** **PENDENTE.** Rascunho para decisão do usuário, não parecer jurídico.
- **Libera:** as etapas 3 e 4 de `2026-12-29-favorite-delay-alerts-design.md`, só para teste
  nos aparelhos do próprio usuário.
- **Não altera** o NO-GO de localização da DPIA de 2026-11-02.

## 1. O que muda

Hoje o projeto não guarda dados de passageiros. O alerta precisa saber para qual aparelho
enviar, sobre qual linha e quando.

| Dado | Onde fica | Por quanto tempo |
|---|---|---|
| Nome do trajeto e estações | Só no aparelho | Até a pessoa apagar |
| Linha, sentido, dias e horário | Aparelho e serviço de alertas | Até apagar ou desligar o alerta; no máximo 90 dias sem abrir o site ou o app |
| Endereço de notificação do aparelho | Serviço de alertas e empresa de notificação | O mesmo |
| Idioma do alerta | Aparelho e serviço de alertas | O mesmo |
| Última verificação e último envio | Serviço de alertas | Até a verificação seguinte ou a exclusão |

O serviço não guarda nome, e-mail, conta, localização, estação nem histórico de alertas. Os
registros técnicos não incluem linha, horário nem endereço de notificação.

## 2. Quem mais recebe

- **Site:** a empresa do navegador (Google, Mozilla, Apple ou Microsoft) transporta o alerta.
  O conteúdo vai cifrado, mas ela sabe que o navegador recebeu algo e quando.
- **App:** o Google transporta o alerta pelo Firebase e pode ver o conteúdo, ou seja, linha,
  sentido, atraso e horário de saída. O Firebase também cria um identificador da instalação.
- **VBB:** recebe só as leituras da fonte, sem nada sobre a pessoa.

## 3. Riscos

| Risco | Medida | O que sobra |
|---|---|---|
| Linha, dias e horário revelam uma rotina | Não guardar estações nem nomes; apagar por inatividade | O horário de saída continua sendo dado pessoal |
| Alguém lê o arquivo de cadastros | Serviço só local; arquivo fora do git | Quem usa o computador pode ler o arquivo |
| Alguém altera o alerta de outra pessoa | Segredo aleatório por aparelho | Baixo |
| O alerta aparece na tela bloqueada | Sem nome do trajeto nem estações | Linha e horário ficam visíveis |
| A pessoa confia na falta de alerta | Mostrar quando não houve verificação | Ela precisa abrir a tela para saber |

## 4. Controle da pessoa

- O alerta começa desligado e é ligado por trajeto.
- Antes de ligar, a tela diz o que é enviado, para quem e como apagar.
- Pausar interrompe os avisos. Desligar ou apagar remove o cadastro do serviço.

## 5. O que exige outra aprovação

Abrir para qualquer outra pessoa, hospedar na internet, criar contas, usar localização,
guardar histórico ou incluir outro fornecedor. Antes disso, faltam definir o responsável
pelos dados, a base legal, o contato de privacidade, os contratos com fornecedores e a
necessidade de uma DPIA completa.

## 6. Decisão

- [ ] Aprovado para teste só com o usuário
- [ ] Aprovado com mudanças
- [ ] Recusado

Decisão registrada em: ____
