# Workflows · 05 · Decidir com IA, Ferramenta, Aprovação humana e Mensagem (GUI-68)

## Objetivo

Os quatro nós que ficaram fora da GUI-52: um agente escolhe a saída do workflow, um agente usa uma ferramenta
ou conector como passo, uma pessoa aprova ou recusa antes de seguir, e o workflow envia uma mensagem.

## Fora de escopo

- Envio real por WhatsApp: o nó Mensagem fala com uma porta (`EngineDeps.messaging`) que o servidor ainda não
  liga. Quem liga é a GUI-54, junto com a regra de liberar conversa por conversa. Sem a porta o passo falha com
  `channel_unavailable`. Testes só com porta falsa.
- E-mail (fora do produto) e mensagem para fora por outro canal.
- Aprovação de workflow no Meu dia e no push: entra na lista de pedidos pendentes (`GET /approvals/pending`,
  paleta) e na linha do tempo da execução; Meu dia e push ficam para depois.

## Decisões

- **Ferramentas só rodam dentro de agentes.** Conectores (MCP e CLI) e credenciais vivem na máquina do agente,
  atrás do gateway e das regras de aprovação. Por isso **Decidir com IA** e **Ferramenta** criam uma tarefa para o
  agente indicado, do mesmo jeito que o nó Agente (`workflowStepId` único, retomada sem duplicar), com título,
  descrição e critérios gerados. O agente segue as regras e aprovações dele como em qualquer tarefa.
- **Decidir com IA** (`decide`: `agentId`, `question`, `options` 2–6 com `id` e `label`, `input?` expressão): a
  descrição lista as opções e pede o resumo terminando em `DECISAO: <id>`. O motor lê a última linha desse tipo
  no resumo entregue; opção desconhecida ou ausente falha o passo com `invalid_decision` (tentar de novo e porta
  de erro valem). Saída `{ decision, taskId, summary }` e segue pelas setas com `branch` igual ao `id` escolhido.
- **Ferramenta** (`tool`: `agentId`, `tool` (nome do conector ou da ferramenta), `input?` expressão,
  `instructions?`): a tarefa pede para usar aquela ferramenta com a entrada calculada e devolver o resultado no
  resumo. Saída `{ tool, taskId, status, summary }`.
- **Aprovação humana** (`approval`: `title`, `detail?` texto com `{{ expressão }}`, `timeoutSeconds?` 60 a 7 dias,
  padrão 24 h) reaproveita o fluxo de aprovações: aparece em `GET /approvals/pending` ao lado das aprovações de
  agentes e é decidida pela mesma rota `POST /approvals/:id/decision` (o id da aprovação é o id do passo). Quem
  decide: owner da org ou quem criou o workflow (como `deciderScope: 'owner'` mais o criador). O passo fica
  `waiting` com `waitUntil` = prazo e guarda `{ approval: { title, detail, expiresAt } }` em `output` até a
  decisão. Aprovado segue por `branch: 'approved'`; recusado ou vencido segue por `branch: 'denied'`. Saída
  `{ decision: 'approved' | 'denied' | 'expired', decidedByMemberId, decidedAt }`. Decidir duas vezes dá
  `Conflict already_decided`; depois do prazo, `Conflict expired`.
- **Mensagem** (`message`: `channel` `'app'` ou `'whatsapp'`, `to`, `text` com `{{ expressão }}`):
  - `app`: mensagem de sistema num canal do Agents Yard (`to` = id do canal da org). É interna, então roda de
    verdade; mensagem de sistema não acorda agente. Saída `{ channel, to, messageId }`.
  - `whatsapp`: chama `messaging.send({ orgId, channel, to, text, dedupeKey })` com `dedupeKey = <passo>`. A
    porta responde `sent` (saída com `externalId`) ou `blocked` (conversa não liberada → falha
    `conversation_not_enabled`). Sem porta: `channel_unavailable`.
- Interpolação `{{ … }}` usa a mesma linguagem fechada de expressões (`input`, `steps`, `step.input`); valor
  objeto vira JSON, nulo vira vazio. Expressão inválida na definição é recusada; erro em execução falha o passo
  com `expression_error`.
- Arestas: de `decide` precisam de `branch` igual a uma opção; de `approval`, `approved` ou `denied`. Nenhuma
  migração nova.

## Contratos

- Protocolo: nós `decide`, `tool`, `approval`, `message`; `WorkflowEdge.branch` vira `string`, validada pelo tipo
  do nó de origem; `renderWorkflowTemplate(texto, dados)`; constantes `WORKFLOW_APPROVAL_DEFAULT_SECONDS`,
  `WORKFLOW_APPROVAL_MAX_SECONDS`.
- Motor: `decideWorkflowApproval`, `listPendingWorkflowApprovals`; porta opcional `EngineDeps.messaging`.
- Servidor: `GET /approvals/pending` inclui aprovações de workflow (`kind: 'workflow'`, `workflow: { id, name,
  runId }`); `POST /approvals/:id/decision` decide aprovações de workflow.
- Web: os quatro nós no canvas (paleta e painel), saídas com nome no nó (opções e aprovado/recusado), botões
  Aprovar/Recusar no passo da linha do tempo.

## Requisitos

- R1 O protocolo valida os nós novos e as setas com nome.
- R2 Decidir com IA segue pela opção que o agente escolheu e falha com opção inválida.
- R3 Ferramenta cria uma tarefa para o agente com a ferramenta e a entrada, e devolve o resultado.
- R4 Aprovação humana pausa até alguém autorizado decidir, pela rota de aprovações; vence pelo prazo.
- R5 Mensagem posta no canal interno e só chama a porta de envio externo, que pode recusar.
- R6 O canvas cria e configura os nós novos e a linha do tempo decide aprovações.

## Critérios de aceite

- A1 (R1) Definição com os quatro nós válida passa; Decidir com uma opção só, seta de Decidir sem `branch` de
  opção, seta de Aprovação com `branch` desconhecido, prazo fora de 60 s–7 dias, Mensagem com canal desconhecido e
  `{{ }}` inválido são recusados.
- A2 (R2) Decidir cria tarefa com as opções; resumo com `DECISAO: rapido` segue só pelo ramo `rapido`; resumo sem
  opção válida falha com `invalid_decision`.
- A3 (R3) Ferramenta cria tarefa citando a ferramenta e a entrada calculada; concluída, a saída traz o resumo.
- A4 (R4) Aprovação fica `waiting` e aparece nos pendentes do owner; membro comum que não criou o workflow recebe
  `Forbidden`; aprovado segue por `approved`; segunda decisão dá `already_decided`.
- A5 (R4) Sem decisão, o tick depois do prazo segue por `denied` com `decision: 'expired'`; decidir depois dá
  `expired`.
- A6 (R5) Mensagem `app` grava mensagem de sistema no canal com o texto interpolado; canal de outra org falha.
- A7 (R5) Mensagem `whatsapp` chama a porta falsa uma vez com o texto e a chave; `blocked` falha com
  `conversation_not_enabled`; sem porta falha com `channel_unavailable`.
- A8 (R4) Pela API, `GET /approvals/pending` lista a aprovação do workflow e `POST /approvals/:id/decision`
  aprova e a execução segue.
- A9 (R6) No canvas, adicionar os quatro nós e configurar as opções gera definição válida; a linha do tempo mostra
  Aprovar/Recusar no passo esperando aprovação e chama a rota.
