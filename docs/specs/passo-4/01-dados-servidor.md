# Fatia 01 — Dados, domínio de tarefas e API

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-4-01-dados-servidor`.

## Requisitos

- **R1** Migração `0007_passo4_tarefas` (contratos §1), schema Drizzle, journal crescente.
- **R2** Módulo `packages/engine/src/tasks.ts` com as transições do §2 que **não** dependem de execução de
  agente terminar: criar (inclui âncora e início → execução `task` enfileirada), comentar/destravar,
  cancelar (cascata), e funções puras de validação. Cada transição: CAS + evento + publisher pós-commit.
- **R3** Rotas e DTOs do §5, eventos `task.updated`/`task.event`; `RunDTO.taskId`, `MessageDTO.taskId`;
  GET de mensagens inclui tarefas ancoradas na página (`tasks` no payload) para o cartão.
- **R4** Lock na ordem `tasks → agent_runs → messages`; uma execução ativa por tarefa.

## Critérios de aceite

- **A1** Criar por pessoa: tarefa `in_progress`, evento `created`+`started`, âncora, execução `task` com
  `task_id` e job enfileirado; verificador padrão = bot.
- **A2** Validações: critérios 0 ou >20, título vazio, agente fora do canal → 400 com código.
- **A3** Comentar tarefa `blocked` → `in_progress`, `unblocked`, nova execução; comentar `done`/`canceled`
  → 409 `task_closed`; comentar `in_progress` só registra.
- **A4** Cancelar: só criador/dono (403), cascata em subtarefas e execuções ativas.
- **A5** `mine=1` traz só as criadas por mim em `blocked`/`in_review`.
- **A6** Eventos WS só para membros do canal.

## Verificação

`bun run typecheck && bun run lint && bun run test`.
