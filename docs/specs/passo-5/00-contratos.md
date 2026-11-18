# Passo 5 — Contratos

Fonte única. Mudou algo → atualizar aqui no mesmo commit. UI: seguir `docs/design/` (README §4–§10, wireframes) e o
checklist de `docs/design/instrucoes-agente-principal.md`.

## §1 Dados (migração `0010_passo5_times`)
- `teams`: `id, org_id, name (1–80, único por org), description (≤280), avatar jsonb null, leader_agent_id (FK agents, not null),
  created_at, deleted_at null`. `team_members`: `team_id, agent_id` (PK composta; o líder é sempre membro).
- `tasks`:
  - `channel_id` vira **nulo**; novas `origin_channel_id`, `origin_message_id` (nulos, informativos). Dados antigos: copiar `channel_id`→`origin_channel_id`.
  - responsável polimórfico: `assignee_kind in ('agent','team','member')`, `assignee_agent_id | assignee_team_id | assignee_member_id`
    (check: exatamente o do kind). `verifier_agent_id` continua obrigatório (padrão workspace_bot).
  - `parent_task_id` já existe; profundidade máx. 3; `has_blocked_child boolean default false` (derivado, mantido pelo motor).
- `agent_runs.channel_id` vira **nulo** para execuções `task`/`verify` sem canal de origem; mensagens de agente dessas
  execuções levam `task_id` e `channel_id` nulo (`messages.channel_id` nulo só quando `task_id` não nulo — check).

## §2 Motor
- **Atribuição e início:** agente → execução `task` desse agente (como hoje). Time → execução `task` do **líder**, com prompt
  extra: "Você lidera o time <nome> (membros: @a, @b…). Distribua o trabalho criando subtarefas com `create_task` para os
  membros (ou faça você mesmo o que for seu). Conclua a tarefa principal quando as subtarefas estiverem prontas."
  Pessoa → nenhuma execução; tarefa fica `in_progress` com o membro como responsável (pendência humana); a pessoa conclui
  pela API (`POST /tasks/:id/complete` com evidência) → segue para verificação normal se houver verificador agente, ou
  `done` direto se o criador for a mesma pessoa (documente a regra escolhida).
- **create_task** aceita `assignee` = handle de agente, `team:<nome>` ou `member:<id>`; quem é chamado não precisa ser
  membro de canal (tarefas não pertencem a canal), mas precisa ser da org e não apagado.
- **Mãe → in_review** (por `complete_task` do responsável da mãe ou por ação de pessoa `POST /tasks/:id/review`):
  filhas `open|in_progress|blocked` vão para `in_review` junto (execuções ativas delas canceladas). A execução `verify`
  da mãe recebe no prompt a árvore: critérios e entregas da mãe e de cada filha (filha sem entrega aparece como
  "sem entrega"). `approve_task` → mãe e filhas `done`. `reject_task` → mãe e filhas não concluídas voltam a
  `in_progress` (filhas com responsável agente/time ganham nova execução com o motivo; as de pessoa voltam à pendência).
- **Filha impedida:** marca `has_blocked_child` na mãe (e ancestrais), evento `child_blocked` e aviso: se o responsável da
  mãe é agente/time-líder com execução parada, cria execução `task` da mãe com "A subtarefa X ficou impedida: <motivo>".
  Ao destravar/concluir a filha, recalcula a flag.
- **Concluir a mãe** (approve) cancela filhas ainda abertas que não entraram na revisão (não deveria haver; garantir).
- **Onde aparece o trabalho:** execuções de tarefa sem canal publicam eventos para quem pode ver a tarefa; com
  `origin_channel_id`, a âncora continua no canal de origem como hoje.
- **Visibilidade:** tarefa visível para membros da org que (a) a criaram, (b) são responsáveis, ou (c) são membros do
  canal de origem; tarefas sem canal de origem são visíveis a todos os membros da org. Documente e teste.

## §3 API
- Times: `GET/POST /api/orgs/:orgId/teams`, `PATCH/DELETE /teams/:id` (dono), `POST/DELETE /teams/:id/members/:agentId`.
  `TeamDTO = {id,name,description,avatar,leader:{id,handle,name},members:{id,handle,name,avatar}[],activeTasks:number}`.
- Tarefas: `POST /tasks` aceita `{title, description?, criteria, assignee:{kind,id}, verifierAgentId?, originChannelId?,
  originMessageId?, parentTaskId?, subtasks?: {title, assignee:{kind,id}, criteria?: string[]}[]}`.
  `GET /tasks?assigneeKind&assigneeId&status&mine=1&includeSubtasks=1&parentTaskId`. `POST /tasks/:id/review`,
  `POST /tasks/:id/complete` (pessoa). `TaskDTO` ganha `assignee:{kind,id,name,handle?,avatar?}`, `origin:{channelId,
  channelName,messageId}|null`, `parentTaskId`, `subtasks:{id,title,status,assignee}[]`, `progress:{done,total}`,
  `hasBlockedChild`. `mine=1` = tarefas cujo responsável sou eu ou criadas por mim em `blocked|in_review`.
- Agentes: `AgentDTO` ganha `teams:{id,name}[]`, `activity:{state:'idle'|'working'|'waiting'|'offline', runId?, taskId?}`,
  `openTasks:number`. `PATCH /agents/:id` aceita `avatar` (validado por `parseAvatarConfig` de packages/ui).
- Eventos: `team.updated {team}`, `team.deleted {teamId}`, `agent.activity {agentId, activity}`; `task.*` como hoje.
