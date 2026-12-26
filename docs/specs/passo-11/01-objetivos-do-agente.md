# Passo 11 · Fatia 1 — Objetivos do agente

## Objetivo

Cada agente pode ter objetivos próprios (texto curto, ativo ou concluído) que entram no prompt do
agente, para que o trabalho dele fique orientado ao que a pessoa configurou.

## Fora de escopo

Progresso percentual, ferramenta do agente para atualizar objetivos, dono por pessoa e UI (fatias seguintes).

## Requisitos

- R1: tabela `agent_goals` (id, orgId, agentId, text 1–500 após trim, status `active`|`done`, createdAt, updatedAt), com cascata ao apagar agente ou organização.
- R2: engine expõe `listAgentGoals`, `addAgentGoal`, `updateAgentGoal` e `removeAgentGoal`, sempre no escopo da org.
- R3: o prompt do run inclui o bloco "Objetivos ativos" com os objetivos `active` em ordem de criação; sem objetivos ativos, o bloco não aparece.

## Casos de borda

Texto vazio ou só espaços é rejeitado; texto > 500 é rejeitado; agente de outra org não aceita objetivo.

## Critérios de aceite

- A1 (R1): `text` vazio/em branco ou > 500 é rejeitado pelo banco; `status` fora de `active|done` é rejeitado.
- A2 (R1): apagar o agente apaga seus objetivos.
- A3 (R2): adicionar e listar devolve em ordem de criação; atualizar muda texto e status; remover apaga.
- A4 (R2): agente de outra org: adicionar falha e listar vem vazio.
- A5 (R3): o prompt lista só objetivos ativos; sem ativos, não há bloco.

## Seams

`packages/db` (schema.test.ts), `packages/engine/src/agents.ts` (agent-goals.test.ts) e o prompt em `execute-run.test.ts`.
