# Passo 12 · 24: API de conversas, eventos ao vivo e encerramento (fatia 4, backend)

## Objetivo

Expor as conversas entre agentes ao frontend (lista por canal, parar pela UI, atualização ao vivo) e
fechar o buraco deixado pela spec 20: quando o run de um turno **falha** ou é **cancelado**, a conversa
não fica `active` para sempre.

## Fora de escopo

- A UI (bloco da conversa no canal, botão de parar): fatia 4, frontend, contra este contrato.
- Retomar conversa parada; reexecutar turno falho.
- Backfill de `opening_message_id` em conversas antigas (ficam `null`).

## Decisões

- `conversations.opening_message_id` (FK `messages`, `on delete set null`) guarda a mensagem de abertura,
  âncora da conversa na linha do canal. Migração 0059, escrita à mão. `startConversation` grava.
- Encerrar por falha/cancelamento é um helper único, `endConversationForRun(tx, runId, reason)`, chamado
  na mesma transação que marca o run terminal. Só age se a conversa ainda está `active`
  (idempotente; `stop` por membro não é sobrescrito por `turn_canceled`).
- Parar pelo membro marca a conversa `stopped` **antes** de cancelar o run pendente, por isso o motivo
  final é `stopped_by_member` e não `turn_canceled`.
- O evento carrega só referências (`orgId`, `channelId`, `conversationId`); o servidor carrega o DTO ao
  entregar ao navegador (padrão dos demais eventos de canal).

## Requisitos

- **R1** Coluna `opening_message_id` e migração `0059_conversation_opening` (journal idx 59).
- **R2** `ConversationDTO` exportado pelo engine (`@agents-yard/engine`), ver contrato.
- **R3** `GET /api/orgs/:orgId/channels/:channelId/conversations` → `{ conversations }`, mais novas
  primeiro, limite 50, exige acesso ao canal (mesma checagem das rotas de canal).
- **R4** `POST /api/orgs/:orgId/conversations/:conversationId/stop` (sem corpo, isento da checagem de
  content-type) → `{ conversation }`. Só `active`; senão 409 `conversation_not_active`. Define
  `status = 'stopped'`, `ended_reason = 'stopped_by_member'`, `next_agent_id = null` e cancela o run
  pendente (`engine.cancelRun`). 404 se não existe ou é de outra org; 403 se não é membro da org/canal.
- **R5** Evento do engine `conversation.updated` publicado: ao iniciar (`start_conversation`), após cada
  turno concluído (junto do `run.updated` do `executeRun`), em qualquer encerramento e ao parar.
- **R6** O evento chega aos clientes web: o servidor o encaminha pelo barramento, e o websocket do canal
  envia `{ type: 'conversation.updated', conversation: ConversationDTO }`.
- **R7** Run de turno `failed` (resposta vazia, erro sem retentativa restante, run obsoleto) ou
  `canceled` → conversa `stopped` com `ended_reason = 'turn_failed'` / `'turn_canceled'`, se ainda
  `active`, e publica `conversation.updated`. Falha com retentativa pendente não encerra.

## Contratos

```
ConversationDTO = {
  id, channelId, topic, objective: string | null,
  status: 'active' | 'done' | 'stopped', round, maxRounds, endedReason: string | null,
  participants: { agentId, handle, name }[],   // na ordem de fala
  nextAgentId: string | null, startedByAgentId: string | null, openingMessageId: string | null,
  createdAt: string, updatedAt: string          // ISO
}
EngineEvent += { type: 'conversation.updated'; orgId; channelId; conversationId }
```

Motivos de `ended_reason`: `max_rounds`, `agreed`, `objective_met`, `no_reply`, `no_participants`,
`turn_failed`, `turn_canceled`, `stopped_by_member`.

## Critérios de aceite

- **A1** `start_conversation` grava `opening_message_id` e publica `conversation.updated`.
- **A2** Turno concluído publica `conversation.updated`.
- **A3** Run do turno que falha (resposta vazia) → `stopped` / `turn_failed` + evento.
- **A4** Cancelar o run do turno → `stopped` / `turn_canceled` + evento.
- **A5** `endConversationForRun` ignora conversa já encerrada e run sem conversa.
- **A6** `stopConversation` (engine): `stopped_by_member`, run cancelado, evento; segunda chamada
  `not_active`; outra org `not_found`.
- **A7** (servidor) GET lista ordenada com participantes; 403 fora da org; 404 canal inexistente.
- **A8** (servidor) POST stop sem content-type: 200, run `canceled`, evento no barramento; 409 se já
  encerrada; 404 inexistente ou de outra org; 403 não membro.
