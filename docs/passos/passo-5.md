# Passo 5 — A cara nova e o time de verdade

**Meta:** remontar todas as telas existentes conforme o design aprovado (`docs/design/`) e dar ao modelo o
que o design assume: tarefas atribuídas a **agente, time ou pessoa** (sem pertencer a canal), **times com
líder** e **subtarefas** como tarefas completas.

## Decisões (dono do produto, 2026-11-18)

- Design: `docs/design/README.md` + wireframes 01–05 são a referência; checklist de
  `docs/design/instrucoes-agente-principal.md` obrigatório em toda fatia de UI; divergência sem justificativa é bloqueante.
- Tarefa: responsável = agente | time | pessoa; canal vira só **origem** (link). Verificador continua agente.
- Time: nome, descrição, avatar quadrado, **líder** (agente) e membros (agentes). Tarefa de time → executa o **líder**,
  que distribui criando subtarefas para membros.
- Subtarefa = tarefa completa com `parent_task_id` (vários níveis, limite 3).
- Mãe → "Em revisão": as filhas abertas **vão junto** (a verificação da mãe cobre as filhas). Aprovar a mãe conclui
  as filhas; reprovar devolve mãe e filhas a "em andamento".
- Filha impedida → mãe mostra "com impedimento" e o líder/responsável da mãe é avisado. Concluir a mãe cancela
  filhas ainda abertas.

## Fatias

1. **01 back** (Luna): modelo e motor (§ contratos).
2. **02 web estrutura + canal + login** (Sonnet): F1, F2 e login de F5 — independe do back.
3. **03 web tarefas + agentes/times** (Sonnet): F3 e F4 — depois do 01.

## Pronto quando

- Todas as telas batem com os wireframes (conferência lado a lado pelo orquestrador); a janela nunca rola; criar = modal; ver/editar = painel.
- Crio tarefa para o "Time Dev" → o líder distribui em subtarefas para membros → filhas concluem → mãe vai para revisão
  e é aprovada; o quadro "por responsável" mostra tudo.
- Tarefa atribuída a mim aparece em "Minhas pendências" sem agente rodando.
