# Fatia 03 — API de agentes, canais e membros (servidor)

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01. **Branch:** `passo-3-03-servidor`.

## Requisitos

- **R1** Rotas e DTOs de contratos §6, com autorização (dono para agentes; membro do canal para canal),
  zod e formato de erro existente. Funções de domínio no `packages/engine` (ex.: `agents.ts`,
  `channels.ts`), rotas finas no `apps/server`.
- **R2** Eventos de §6 via NOTIFY por referência, hidratados no servidor, entregues a membros da org/canal.
- **R3** `GET /me` (ou equivalente usado pela web) passa a trazer `role` do membro para a web saber se é dono.

## Critérios de aceite

- **A1** CRUD de agente: handle inválido/duplicado → 400/409; não-dono → 403; apagar bot → 409
  `workspace_bot`; apagar com execução ativa → 409 `agent_busy`; apagado some de `GET agents` e de membros.
- **A2** Criar canal (nome inválido/duplicado → 400/409) e o criador vira membro.
- **A3** PATCH canal: `chiefAgentId` não membro → 400 `chief_not_member`; remover o agente chefe zera o chefe.
- **A4** Adicionar/remover membros; não-membro do canal → 403.
- **A5** Eventos chegam por WebSocket a quem deve e não a outros.

## Verificação

`bun run typecheck && bun run lint && bun run test`.
