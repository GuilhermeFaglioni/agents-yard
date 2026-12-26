# Passo 11 · Fatia 2 — Progresso do objetivo

## Objetivo

Cada objetivo ganha um progresso (0 a 100%) que a pessoa pode ver e editar, e que o próprio agente
atualiza pela ferramenta `update_goal` quando avança de fato num run. Assim o objetivo deixa de ser
só texto e vira acompanhamento.

## Fora de escopo

Dono por pessoa (fatia 3), realtime dos objetivos, histórico de progresso e cálculo automático de
progresso a partir de tarefas.

## Requisitos

- R1: coluna `agent_goals.progress` (inteiro, 0 a 100, padrão 0, com CHECK no banco). Ao marcar
  `status = 'done'` sem informar progresso, o progresso vai para 100. Progresso fora de 0–100 é rejeitado.
- R2: engine: `listAgentGoals` e `updateAgentGoal` trabalham com `progress` no DTO e no patch. Novo
  `runAgentGoalTool(db, actor, 'update_goal', input)` aceita só `goalId`, `progress` e `status`; nunca
  texto. Escopo sempre do agente e da org do run.
- R3: gateway anuncia `update_goal` a todo run exceto `reason = 'verify'` (mesma regra de registros).
  Sem `goalId` do agente, devolve erro `not_found` sem vazar objetivos de outros agentes.
- R4: prompt do run lista cada objetivo ativo com id e progresso (`- id=<id> (30%) "texto"`) e uma
  linha pedindo para usar `update_goal` ao avançar. Sem objetivos ativos, o bloco não aparece.
- R5: rota `PATCH /agents/:id/goals/:goalId` aceita `progress` (só owner escreve, como hoje).
- R6: aba web `AgentGoalsTab` mostra o progresso de cada objetivo e permite ao owner alterá-lo.

## Casos de borda

Progresso não inteiro (ex.: 12.5) é rejeitado; progresso igual ao atual não gera erro; `update_goal`
com campos extras (texto, id de outro agente) é rejeitado; objetivo concluído continua editável.

## Critérios de aceite

- A1 (R1, db): `progress` padrão 0; valores -1 e 101 são rejeitados pelo banco.
- A2 (R1/R2, engine): `updateAgentGoal` grava progresso; `status: 'done'` sem progresso grava 100;
  progresso 150 ou 12.5 é rejeitado com `invalid_goal`.
- A3 (R2, engine): `runAgentGoalTool` atualiza progresso e status do próprio agente; objetivo de outro
  agente devolve `isError` com `not_found`; entrada com texto devolve `isError`.
- A4 (R3, gateway): `update_goal` aparece para run normal e some para `reason = 'verify'`.
- A5 (R4, prompt): o bloco mostra id e progresso só de objetivos ativos; sem ativos, não há bloco.
- A6 (R5, server): PATCH aceita `progress`, rejeita valor inválido com 400 e não deixa membro comum escrever.
- A7 (R6, web): a aba mostra o progresso e, ao alterá-lo como owner, chama a API com o novo valor.

## Seams

`packages/db` (schema.test.ts), `packages/engine/src/agent-goals.test.ts`, gateway (teste de
definição de tools), `execute-run.test.ts` (prompt), `apps/server` (rota de objetivos) e
`apps/web/src/components/passo11.goals.test.tsx`.

## Ordem de trabalho (TDD)

Um commit `test:` por critério antes do `feat:` correspondente. Commits de docs ficam separados.
