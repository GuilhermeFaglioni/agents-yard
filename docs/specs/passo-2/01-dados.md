# Fatia 01 — Dados do passo 2

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-2-01-dados`.

## Objetivo

Esquema do contratos §2 (passo 2).

## Requisitos

- **R1** `agent_runs.status` aceita `waiting_approval` e `waiting_input`; nova coluna `turn_seq int not null default 0`.
- **R2** `agent_run_steps.kind` aceita `tool_call`, `tool_result`, `approval`, `question`.
- **R3** Tabela `approvals` exatamente como no §2: FKs (`org_id`, `run_id`, `agent_id`, `channel_id`,
  `decided_by_member_id`), timestamps com fuso, check de `status`, índices `(run_id)` e `(status, expires_at)`.
- **R4** Tabela `agent_questions` como no §2: FKs, `options jsonb not null default '[]'`, check de `status`,
  `question` 1–4000, índices.
- **R5** Uma migração nova (drizzle-kit); anteriores intactas.

## Critérios de aceite

- **A1** `waiting_approval` e `waiting_input` aceitos; `waiting` rejeitado; `turn_seq` padrão 0.
- **A2** Os 4 tipos de passo novos aceitos; inexistente rejeitado.
- **A3** `approvals`: válida aceita; `status` inválido e `run_id` inexistente rejeitados; `delivered_at`/`executed_at` anuláveis.
- **A4** `agent_questions`: válida aceita (com `options` padrão `[]`); `question` vazia ou > 4000 rejeitada.
- **A5** O teste de `org_id not null` inclui as duas tabelas novas.
- **A6** `bun run db:generate` sem diferença pendente.

## Verificação

`bun run typecheck`, `bun run lint`, `bun run test`.
