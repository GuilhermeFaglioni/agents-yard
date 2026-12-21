# Passo 12 · 21: conversas entre agentes (fatia 2: contexto por turno e controle estruturado)

## Objetivo

Dar a cada turno de conversa um pacote de contexto útil (resumo vivo e últimas falas) e deixar o agente
dizer, de forma estruturada, quem fala em seguida, se a conversa já cumpriu o objetivo e qual é o
resumo até aqui. O orquestrador do servidor continua decidindo; o agente só sinaliza.

## Fora de escopo

- Recuperação por `pgvector` e resumo gerado pelo servidor: fatias futuras.
- `InferenceProvider` (fatia 3) e UI (fatia 4).
- A fala continua sendo o texto final do agente; o controle não a substitui.

## Decisões

- O controle é a ferramenta de gateway `conversation_control`, gravada como passo
  `agent_run_steps.kind = 'conversation_control'`. O orquestrador lê o passo ao fechar o turno.
- Uma chamada por turno; a segunda é rejeitada com `isError`.
- Precedência do próximo: `end` > `next` válido > @menção única > round-robin. `max_rounds` sempre limita.
- A decisão do turno mantém `{ provider: 'rules', next, reason }`, com `reason = 'control'` quando vem de `next`.

## Requisitos

- **R1** `conversationPromptLines` inclui `Resumo até aqui: "<texto>"` quando `conversations.summary.text`
  é string não vazia.
- **R2** Inclui `Falas desta conversa:` seguida das últimas 8 falas (turnos com mensagem, em ordem) como
  `[@handle] <corpo>`, cada corpo truncado em 1500 caracteres. Sem falas, o cabeçalho não aparece.
- **R3** A regra do turno menciona `conversation_control` (escolher quem fala, encerrar, atualizar resumo) e
  mantém a proibição de `delegate` e `start_conversation`.
- **R4** `conversation_control` só é listada para runs `reason = 'conversation'` com turno de conversa.
- **R5** Entrada: `next` (handle `^[a-z0-9_]{2,32}$`), `end` (boolean), `end_reason` (até 300), `summary`
  (1 a 1500); `additionalProperties: false`; ao menos um campo. `next` deve ser participante diferente do
  chamador. Run precisa estar `running` com `turnSeq` igual ao do contexto.
- **R6** Grava o passo com `{ turnSeq, next?: agentId, nextHandle?, end?, endReason?, summary? }`.
- **R7** Ao fechar o turno com mensagem: `end: true` → conversa `done`, `ended_reason = 'agreed'`, sem run novo,
  `endReason` na decisão do turno; senão `next` válido → esse agente (`reason: 'control'`); senão regras atuais.
- **R8** `summary` informado grava `conversations.summary = { text: summary }` (mesclado ao existente).
- **R9** Migração 0058 acrescenta `'conversation_control'` ao check de `agent_run_steps.kind`.

## Contratos

Tool `conversation_control` (inputSchema acima). Passo `conversation_control` com os dados de R6.
`completeConversationTurn` lê o `turnSeq` do próprio run e o último passo do tipo para esse turno.

## Seams de teste

`gateway.listTools/call` com run `conversation`, `finishTurn` (chama `completeConversationTurn`) e
`engine.executeRun` com brain falso capturando o prompt.

## Critérios de aceite

- **A1** (R4) Tool listada em run de conversa; ausente em run de canal comum.
- **A2** (R5) `next` desconhecido, o próprio chamador, entrada vazia ou segunda chamada → `isError`.
- **A3** (R6, R7) `end: true` → `done`/`agreed`, nenhum run novo.
- **A4** (R7) `next` vence menção e round-robin, com `reason: 'control'`.
- **A5** (R1, R8) `summary` persistido e exibido no prompt do turno seguinte.
- **A6** (R2, R3) Prompt traz `Falas desta conversa:` com falas anteriores e a regra com `conversation_control`.
