# Fatia 01 — Dados do passo 2

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-2-01-dados`.

## Objetivo
Levar o esquema às mudanças do contratos §2 (passo 2): novos status de execução, novos tipos de passo,
tabelas `approvals` e `agent_questions`.

## Requisitos
- **R1** `agent_runs.status` aceita `waiting_approval` e `waiting_input` (check atualizado).
- **R2** `agent_run_steps.kind` aceita `tool_call`, `tool_result`, `approval`, `question`.
- **R3** Tabela `approvals` exatamente como no §2, com FKs (`run_id`, `agent_id`, `channel_id`,
  `decided_by_member_id`), checks de `status`, índices `(run_id)` e `(status, expires_at)`.
- **R4** Tabela `agent_questions` como no §2, com FKs, check de `status`, `question` 1–4000, índices
  `(run_id)` e `(status, expires_at)`.
- **R5** Uma migração nova gerada pelo drizzle-kit; migrações anteriores intactas; `org_id not null` em tudo.

## Critérios de aceite
- **A1** Execução com status `waiting_approval` e `waiting_input` é aceita; `waiting` (inexistente) é rejeitada.
- **A2** Passos com os 4 tipos novos são aceitos; tipo inexistente rejeitado.
- **A3** `approvals`: linha válida aceita; `status` inválido rejeitado; `run_id` inexistente rejeitado.
- **A4** `agent_questions`: linha válida aceita; `question` vazia ou > 4000 rejeitada; `status` inválido rejeitado.
- **A5** O teste de A8 do passo 1 (todas as tabelas de tenant com `org_id not null`) inclui as duas novas.
- **A6** `bun run db:generate` não deixa diferença pendente.

## Verificação
`bun run typecheck`, `bun run lint`, `bun run test`.
