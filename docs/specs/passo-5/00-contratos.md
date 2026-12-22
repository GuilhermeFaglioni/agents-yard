# Passo 5 — Contratos

Fonte única. Mudou algo → atualizar aqui no mesmo commit. UI: seguir `docs/design/` (README §4–§10, wireframes) e o
checklist de `docs/design/instrucoes-agente-principal.md`.

## §1 Dados (migrações `0010_passo5_times`, `0011_curly_killer_shrike`, `0012_dry_ronan`)

- `teams`: `id, org_id, name (1–80, único por org), description (≤280), avatar jsonb null, leader_agent_id (FK agents, not null),
  created_at, deleted_at null`. `team_members`: `team_id, agent_id` (PK composta; o líder é sempre membro).
- `tasks`:
  - `channel_id` vira **nulo**; novas `origin_channel_id`, `origin_message_id` (nulos, informativos). Dados antigos: copiar `channel_id`→`origin_channel_id`.
  - responsável polimórfico: `assignee_kind in ('agent','team','member')`, `assignee_agent_id | assignee_team_id | assignee_member_id`
    (check: exatamente o do kind). `verifier_agent_id` continua obrigatório (padrão workspace_bot).
  - `parent_task_id` já existe; profundidade máx. 3 níveis contando a tarefa raiz como nível 1. Isso inclui subtarefas criadas no mesmo `createTask` (raiz + subtarefa = 2 níveis); `has_blocked_child boolean default false` (derivado, mantido pelo motor).
- `agent_runs.channel_id` vira **nulo** para execuções `task`/`verify` sem canal de origem; mensagens de agente dessas
  execuções levam `task_id` e `channel_id` nulo (`messages.channel_id` nulo só quando `task_id` não nulo — check).
- `approvals.channel_id` e `agent_questions.channel_id` aceitam nulo para solicitações originadas por execuções sem canal.
- Nomes de times são únicos por organização entre times ativos; um time apagado não impede reutilizar seu nome.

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
  `GET /tasks?assigneeKind&assigneeId&status&mine=1&includeSubtasks=1&parentTaskId`; `GET /tasks/:id` retorna
  `{task,events,messages,runs}`, com mensagens de agente e execuções vinculadas à tarefa em ordem cronológica.
  `POST /tasks/:id/review`, `POST /tasks/:id/complete` (pessoa). `TaskDTO` ganha `assignee:{kind,id,name,handle?,avatar?}`, `origin:{channelId,
  channelName,messageId}|null`, `parentTaskId`, `subtasks:{id,title,status,assignee}[]`, `progress:{done,total}`,
  `hasBlockedChild`. `mine=1` = tarefas abertas atribuídas a mim ou criadas por mim em `blocked|in_review`; tarefas
  atribuídas em `done|canceled` não aparecem.
- Agentes: `AgentDTO` ganha `teams:{id,name}[]`, `activity:{state:'idle'|'working'|'waiting'|'offline', runId?, taskId?}`,
  `openTasks:number`. `PATCH /agents/:id` aceita `avatar` (validado por `parseAvatarConfig` de packages/ui).
- Eventos: `team.updated {team}`, `team.deleted {teamId}`, `agent.activity {agentId, activity}`; `run.delta`, `run.step`, aprovações e perguntas incluem `taskId` quando vinculados a uma tarefa. Sem canal, a entrega realtime segue a visibilidade da tarefa; `activity.taskId` só é enviado a quem também pode ver essa tarefa. `task.*` como hoje.

## §4 Fatia 04 — trabalho em time

- **Pasta compartilhada:** cada árvore de tarefas usa `RUNNER_HOME/tasks/<rootTaskId-prefixo-12-hex>/`, criada pelo runner com modo `0700`. Execuções `task` e `verify` da árvore recebem `turn.addDirs: ["tasks/<prefixo>"]`, caminho relativo a `RUNNER_HOME`; o runner aceita somente `tasks/<id>` e rejeita caminhos inválidos, symlinks e escapes. O caminho é incluído no prompt como local dos entregáveis compartilhados. O diretório de trabalho individual do agente continua sendo o cwd.
- **CLI e sandbox confirmados:** no Claude Code `2.1.323`, `claude --help` confirma `--add-dir <directories...>` e `--settings <file-or-json>`. O runner passa o caminho absoluto por `--add-dir` e carrega settings temporários por `--settings`. A escrita extra é concedida pela chave `sandbox.filesystem.allowWrite` com o caminho absoluto da pasta, somente em turnos com ferramentas de escrita; `verify` recebe o diretório por `--add-dir`, mas não recebe `allowWrite` e mantém apenas leitura. O gateway permite Read/Write/Edit/Glob/Grep dentro da pasta para execuções `task` da árvore, só leitura para `verify`, e retorna `ask` a agentes fora dela.
- **Espera por subtarefas:** ao terminar um turno `task` sem `complete_task` ou `report_blocker`, se houver filha direta em `open|in_progress|in_review|blocked`, fecha a execução sem lembrete nem impedimento; a tarefa mãe permanece `in_progress` e registra `waiting_children`. Quando a última filha direta fecha em `done|canceled`, o motor agenda uma única nova execução para o responsável da mãe (líder, se atribuída a time), com status e resumo das filhas e orientação para conferir a pasta e concluir ou reportar impedimento. A espera não é impedimento.
- **Solicitação pendente no turno:** `complete_task` e `report_blocker` falham com `isError` se o turno atual criou uma aprovação ou pergunta que continua `pending`; mensagem: “Há um pedido de aprovação/pergunta pendente; termine o turno e aguarde a decisão.” Solicitações de turnos anteriores não bloqueiam.
- **Compatibilidade:** protocolo v6 inclui `turn.addDirs` opcional; handshake v5 ou anterior é recusado. A migração `0012_dry_ronan` permite o evento `waiting_children`.

## Decisões da fatia 01 — backend

- A conclusão humana usa `{summary, evidence:[{criterionId,text}]}`; a evidência precisa cobrir todos os critérios. `POST /tasks/:id/complete` só é permitido ao membro responsável. Se ele também criou a tarefa, o motor registra submissão e aprovação e conclui sem execução de verificação; se outra pessoa a criou, a tarefa vai para `in_review` e cria uma execução `verify` do verificador obrigatório. Sem `verifierAgentId`, usa o `workspace_bot` ativo da organização.
- `POST /tasks/:id/review` aceita o mesmo corpo e é permitido ao criador ou dono da organização. Essa ação sempre envia para `in_review`, inclusive quando o solicitante criou a tarefa; cancela execuções de trabalho ainda ativas e cria a verificação imediatamente. Ao concluir diretamente uma tarefa própria, o criador também conclui todos os descendentes ainda não concluídos.
- Ao enviar uma mãe para revisão, qualquer filha `open|in_progress|blocked` e seus descendentes no mesmo estado passam para `in_review`; execuções ativas dessas filhas são canceladas. O prompt de verificação percorre a árvore em ordem de criação, inclui critérios e a submissão mais recente de cada tarefa, e escreve “sem entrega” quando não há evidência submetida. Aprovar conclui todos os descendentes não concluídos. Reprovar reabre todos os descendentes não concluídos; agentes/times recebem novas execuções na transação da reprovação e pessoas voltam à pendência sem execução.
- `has_blocked_child` significa que existe uma descendente bloqueada, em qualquer nível. Bloquear uma filha emite `child_blocked` para cada ancestral. Um ancestral `in_progress` sem execução ativa para sua tarefa recebe uma nova execução se tiver responsável agente/time; a mensagem do evento entra no contexto dessa execução. Desbloquear, revisar ou concluir uma filha recalcula as flags dos ancestrais.
- `mine=1` inclui subtarefas atribuídas ao membro e tarefas por ele criadas em `blocked|in_review`; por isso essa consulta inclui subtarefas mesmo sem `includeSubtasks=1`. `progress` conta apenas filhas diretas. Não se criam novas filhas quando a mãe já está em `in_review`, e `originMessageId` exige `originChannelId`.
- A regra de visibilidade é aplicada também aos detalhes e às operações de tarefa que retornam DTO: criador, responsável e membros do canal de origem podem ver a tarefa; sem canal de origem, todo membro da organização pode vê-la. O servidor usa `taskId` nas referências de realtime e hidrata os dados somente depois de autorizar o destinatário. Mensagens e execuções de tarefa seguem essa mesma autorização mesmo quando têm `channelId` nulo.
- Operações sobre árvore bloqueiam tarefas em ordem estável, depois execuções e por fim mensagens/âncoras. Atualizações de estado usam CAS; jobs e referências de evento só são publicados depois do commit. Reabrir uma filha agente cria `run:<id>:<turn_seq>` dentro da transação.
