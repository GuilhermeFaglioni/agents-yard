# Fatia 01 — Rotinas e prazos back

## Objetivo e escopo

Implementar os contratos R1–R2, R6 e R9: metadados das tarefas/agentes, rotinas persistentes e execuções cron com recuperação/idempotência, geração de tarefas pelo pipeline existente e lembretes/escalonamento de prazos. Rotinas usam o fuso IANA da organização salvo no cadastro. Remoção é soft delete e as rotas de gestão são exclusivas do owner.

## Requisitos e contratos

- R1: migração aditiva `0026_routines_due_dates`; campos e constraints de tarefas/agentes como em `00-contratos.md`; `dueAt` alterado invalida `remindedAt`/`overdueAt`; não atribuir prazo retroativo.
- R2: tabelas `routines` e `routine_runs`, validação de dono, agenda, limite e critérios; dedupe por (rotina, instante, trigger).
- R6: presets diário, dias úteis e semanal viram cron explícito; validar cron de cinco campos e timezone IANA. `routine.tick` recupera só a ocorrência vencida mais recente, avança para o futuro e tolera retry. Teto diário atômico; pausa, retomada e execução manual respeitam o limite. Tarefa nasce via `createTask` e mantém dispatch/verificação, com origem routine.
- R9: worker periódico marca um único lembrete por tarefa ativa e vencimento; no primeiro tick após dueAt persiste overdueAt/evento e notifica criador; tarefas vencidas não recebem lembrete prévio.
- API: rotinas sob `/api/orgs/:orgId`, owner para escrita; tarefas aceitam e retornam prazo; DTO não contém campos secretos.

## Seams e critérios

- Seams: exports públicos de `@agents-yard/engine` para parse/cron, CRUD e processamento de rotinas/prazos; `graphileTaskList`; endpoint Hono; schema aplicado por PGlite.
- A1: presets e cron respeitam fuso/DST e ticks duplicados não duplicam execução.
- A2: recuperação materializa só o disparo vencido mais recente.
- A3: teto diário, pausa/retomada/run-now são aplicados.
- A4: tarefa agendada usa `createTask` e registra origem.
- A5: lembrete e overdue são idempotentes; status fechado não gera nova entrega.

## Refinamento de idempotência (implementação)

`tasks.routine_run_id` guarda o run da rotina na tarefa raiz e tem unicidade parcial. A criação do run, sua associação à tarefa criada pela trilha comum e a mudança do run para `created` ocorrem na mesma transação do pipeline de tarefa; retries retomam o mesmo run e reutilizam a tarefa associada. Isso fecha a janela de crash entre criar a tarefa e marcar o run concluído.
