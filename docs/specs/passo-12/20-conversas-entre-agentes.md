# Passo 12 · 20: conversas entre agentes (fatia 1: modelo e orquestrador)

## Objetivo

Dar às conversas entre agentes uma base explícita, em vez de depender de cada agente ler o chat e
decidir sozinho se passa a vez. Uma **conversa** tem tema, objetivo, participantes, teto de rodadas e
estado; o **orquestrador** do servidor decide de quem é a vez, cria o run do próximo turno e encerra a
conversa. A passagem de vez é determinística: não depende de o modelo chamar `delegate`.

Esta é a fatia 1 de 5 (ver "Fatias seguintes").

## Fora de escopo (desta fatia)

- Pacote de contexto completo por turno (resumo vivo, recuperação por `pgvector`): fatia 2.
- Camada de inferência (`InferenceProvider`, independente de provider: Jev, Claude, OpenAI, regras):
  fatia 3. Nesta fatia a escolha do próximo usa só regras.
- UI da conversa (bloco no canal, encerrar pela UI): fatia 4.
- Encerrar conversa quando o run do turno **falha** (o run fica `failed` e a conversa continua `active`
  sem próximo turno): fatia 4, junto com encerrar pela UI.

## Decisões

- O grafo da conversa fica no Postgres (nós = turnos, arestas = relações), na mesma transação de
  `messages`, `agent_runs` e da fila. Estado flexível em `jsonb`. Sem banco de grafo separado.
- @menção no texto final de um agente **não** aciona ninguém fora de uma conversa (regra original
  restaurada). Dentro de uma conversa, a @menção a um participante só orienta quem fala em seguida.
- Turnos de conversa usam `agent_runs.reason = 'conversation'` e `hop = 0`: o teto da conversa é
  `max_rounds`, não o `hop` da cadeia.

## Requisitos

- **R1** Ferramenta `start_conversation` (agentes em run com canal, fora de tarefa): entrada
  `participants` (handles, 1–6), `topic` (1–500), `objective` (opcional, até 1000), `max_rounds`
  (2–20, padrão 10). O agente chamador entra como participante.
- **R2** Participantes precisam ser agentes ativos e membros do canal; o chamador não pode ser o único
  participante. Erro de validação não cria nada.
- **R3** Ao iniciar: cria `conversations` (`active`, `round = 0`), o turno 1 do primeiro participante
  listado que não é o chamador, uma mensagem de sistema de abertura no canal ("@chamador iniciou uma conversa com …: tema"), o run
  `conversation` desse agente (gatilho = a mensagem de abertura, para não colidir com o índice único
  `(trigger_message_id, agent_id)` quando a pessoa mencionou os dois agentes) e enfileira o job. O turno do
  chamador termina em silêncio (passo `silent`), sem `empty_reply`.
- **R4** Quando o run de um turno conclui **com mensagem**: grava `message_id` e a decisão no turno,
  avança `round`, liga o turno ao anterior (`responds_to`) e escolhe o próximo.
- **R5** Próximo a falar (regras): se a fala @menciona exatamente um outro participante, é ele; senão,
  o participante seguinte na ordem da lista, depois do atual (circular).
- **R6** Se `round` chega a `max_rounds`, a conversa vira `done` (`ended_reason = 'max_rounds'`) e
  nenhum run novo é criado. Senão, cria o turno seguinte, a aresta `passes_turn_to` e o run
  `conversation` do próximo (gatilho = mensagem recém-criada).
- **R7** Turno que conclui **sem mensagem** (silêncio): conversa vira `stopped`
  (`ended_reason = 'no_reply'`).
- **R8** O prompt de um run `conversation` informa tema, objetivo, participantes, rodada atual e teto,
  e diz que o sistema passa a vez (não usar `delegate` nem `start_conversation`).
- **R9** O prompt do chefe orienta: pedido para agentes conversarem entre si → `start_conversation`.

## Contratos

### Tabelas (migração 0057, escrita à mão)

```
conversations(
  id text pk, org_id text fk organizations, channel_id text fk channels,
  started_by_agent_id text fk agents null, started_by_run_id text null,
  topic text not null, objective text null,
  participant_agent_ids jsonb not null,        -- array de ids, na ordem de fala
  status text not null default 'active'        -- active | done | stopped
  round integer not null default 0, max_rounds integer not null default 10,
  next_agent_id text null, ended_reason text null,
  summary jsonb not null default '{}',
  created_at, updated_at
)
conversation_turns(
  id text pk, org_id, conversation_id fk cascade, seq integer not null,
  agent_id text fk agents, run_id text fk agent_runs, message_id text fk messages null,
  decision jsonb not null default '{}',        -- { provider, next, reason, confidence? }
  created_at; unique(conversation_id, seq); unique(run_id)
)
conversation_edges(
  id text pk, org_id, conversation_id fk cascade,
  from_turn_id fk conversation_turns cascade, to_turn_id fk conversation_turns cascade null,
  to_agent_id text null, kind text not null,   -- responds_to | passes_turn_to | spawns_task | cites
  created_at
)
agent_runs.reason: acrescenta 'conversation' ao check.
```

### Módulo

`packages/engine/src/conversations.ts`: `startConversation(tx, queue, input)` e
`completeConversationTurn(tx, queue, { runId, messageId, replyBody })`, chamado por `execute-run` na
transação que grava a resposta.

## Seams de teste

`gateway.call(ctx, { name: 'start_conversation' })`, `engine.executeRun(runId)` com brain falso e as
linhas de `conversations`, `conversation_turns`, `conversation_edges` e `agent_runs`.

## Critérios de aceite

- **A1** (R1, R3) `start_conversation` válido cria conversa `active`, turno 1 do primeiro participante,
  run `conversation` com o gatilho do chamador e um job enfileirado.
- **A2** (R2) Participante fora do canal, apagado, só o próprio chamador ou run de tarefa → `isError` e
  nenhuma linha criada.
- **A3** (R4, R5, R6) Turno concluído com mensagem: `message_id` gravado, `round = 1`, turno 2 do
  próximo participante (circular), aresta `passes_turn_to`, run do próximo com gatilho = a mensagem; a
  partir do turno 2, aresta `responds_to`.
- **A4** (R5) Fala que @menciona um participante específico passa a vez a ele.
- **A5** (R6) Ao atingir `max_rounds`: `done`, `ended_reason = 'max_rounds'`, nenhum run novo.
- **A6** (R7) Turno silencioso: `stopped`, `ended_reason = 'no_reply'`, nenhum run novo.
- **A7** (R8) Prompt do run `conversation` contém tema, objetivo, rodada/teto e a regra de não delegar.
- **A8** (decisão) @menção no texto fora de conversa não cria run (testes `A1` existentes de
  `execute-run.test.ts`).
- **A9** (R9) Prompt do chefe contém a orientação de `start_conversation`.

## Fatias seguintes

Todas concluídas (2026-12-21):

1. Contratos, schema e orquestrador (esta spec).
2. Pacote de contexto por turno e saída estruturada: [21](21-conversas-contexto-e-controle.md).
3. `InferenceProvider` com limites de confiança: [22](22-camada-de-inferencia.md) e [23](23-inferencia-no-orquestrador.md).
4. API, encerramento por falha/membro e bloco no canal: [24](24-conversas-api-e-encerramento.md).
5. UI da conversa: [25](25-conversas-ui.md); specs antigas (passos 3 e 6) com notas de atualização e `docs/handoff.md`.
