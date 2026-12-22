# Fatia 01 — Modelo e motor: times, responsável polimórfico, subtarefas

**Dono:** GPT-6 Luna. **Branch:** `passo-5-01-back`. Contratos §1–§3.

## Critérios de aceite

- **A1** Migração 0010 em banco populado (tarefas antigas com channel → origin; runs/mensagens antigos intactos).
- **A2** CRUD de times com líder sempre membro; apagar líder do time → 409; time apagado some de seletores.
- **A3** Tarefa para time → execução do líder com o prompt de distribuição; líder cria subtarefas para membros via `create_task`.
- **A4** Tarefa para pessoa → nenhuma execução; aparece em `mine=1`; pessoa conclui pela API.
- **A5** Mãe → in_review leva filhas abertas junto (execuções canceladas); verify da mãe vê a árvore; approve conclui tudo;
  reject reabre mãe e filhas não concluídas (novas execuções para agentes).
- **A6** Filha impedida → `has_blocked_child` em ancestrais, evento e execução de aviso para a mãe; recalcula ao destravar.
- **A7** Tarefa sem canal: execuções e mensagens com channel nulo, eventos entregues a quem pode ver (§2 visibilidade).
- **A8** Visibilidade de listagem/detalhe conforme §2; nada vaza entre canais privados.
- **A9** `AgentDTO.activity`/`openTasks`/`teams` corretos e `agent.activity` publicado nas transições de execução.
- **A10** Concorrência: mãe indo para revisão enquanto filha conclui → estado consistente, uma única verify.
## Verificação

`bun run typecheck && bun run lint && bun run test`.
