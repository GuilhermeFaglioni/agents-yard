# Passo 4 — Contratos

Fonte única das fatias. Mudou algo aqui → atualizar este arquivo no mesmo commit.

## §1 Dados (migração `0007_passo4_tarefas`)

`tasks`:

- `id`, `org_id`, `channel_id` (FK);
- `title text` (1–200), `description text not null default ''` (≤ 20000);
- `criteria jsonb not null`: lista `[{id: string, text: string}]` com 1 a 20 itens, cada texto entre 1 e 500;
  ids estáveis, gerados no servidor;
- `assignee_agent_id` (FK agents, not null), `verifier_agent_id` (FK agents, not null);
- `created_by_member_id` / `created_by_agent_id`, com check de exatamente um;
- `source_message_id` (FK messages, null), `parent_task_id` (FK tasks, null), `root_task_id` (FK tasks, null;
  na raiz é null);
- `status text`, com check `in ('open','in_progress','in_review','done','blocked','canceled')`;
- `blocker jsonb null` = `{reason, needs, by: 'agent'|'system', code?}`;
- `attempts int not null default 0` conta as reprovações; `reminders int not null default 0`;
- `created_at`, `updated_at`, `completed_at null`.
- Índices: `(org_id, status)`, `(channel_id, created_at)`, `(assignee_agent_id, status)`.

`task_events`:

- `id`, `task_id`, `org_id`, `seq int` (único por tarefa), `kind`, `actor_member_id` / `actor_agent_id`
  (os dois podem ser null quando o ator é o sistema), `data jsonb`, `created_at`;
- `kind in ('created','started','submitted','approved','rejected','blocked','unblocked','commented','canceled','reminded')`.
- `kind` also includes `'edited'` for §7 task edits.

Outras mudanças:

- `agent_runs.task_id text null` (FK tasks); `reason` ganha os valores `'task'` e `'verify'`.
- A unicidade existente de `(agent_runs.trigger_message_id, agent_id)` vale para execuções sem tarefa;
  execuções de tarefa podem reutilizar a mensagem âncora ao retomar a mesma tarefa.
- `messages.task_id text null` (FK tasks): mensagem `system` que ancora o cartão da tarefa na conversa;
  mensagens de agente de execuções `task`/`verify` também ficam ligadas à tarefa.

## §2 Ciclo (motor; cada transição é um CAS em `tasks` + `task_events` + publicação pós-commit)

### Criar (pessoa ou agente)

Na mesma transação:

- grava a tarefa como `open` e o evento `created`;
- grava a mensagem `system` âncora (`body` = "Tarefa: <título>", `task_id`);
- inicia a tarefa.

O verificador padrão é o `workspace_bot` da org. Se o responsável for o próprio bot, o verificador
continua sendo o bot, mas a execução de verificação usa sessão nova (§4).

### Iniciar (`open → in_progress`)

Cria uma execução `reason:'task'`, com `task_id`, gatilho = mensagem âncora, `hop` 0 e prioridade 0, e
grava o evento `started`.

### Execução de tarefa terminou

- Se no turno houve `complete_task`, `report_blocker` ou a tarefa já não está `in_progress`, nada a fazer.
- Senão:
  - se `reminders < 1`: incrementa `reminders`, grava o evento `reminded` e retoma a mesma execução na
    mesma sessão (CAS para `queued` com `turn_seq+1`), com o prompt "Você ainda não concluiu a tarefa.
    Chame `complete_task` com evidência para cada critério, ou `report_blocker` se não puder.";
  - senão: a tarefa vai para `blocked` com `{by:'system', code:'no_completion', reason:'O agente terminou
    sem concluir nem reportar impedimento.'}`.
- Se a execução falhou de vez (`failed`) ou foi cancelada: a tarefa vai para `blocked` com `{by:'system',
  code:'run_failed', reason:<código do erro>}`.

### `complete_task`

Exige que a tarefa esteja `in_progress` e que a evidência cubra todos os critérios. Muda o status para
`in_review` e grava o evento `submitted` com `{summary, evidence}`. Cria a execução `reason:'verify'` do
verificador (prioridade 1), sem `brain_session_id` e sem retomar sessão. A execução é criada e enfileirada
na transação de término que faz o CAS do run `task` para terminal, depois que ele deixa de estar ativo,
para nunca haver duas execuções ativas para a mesma tarefa.

### Verificação

`approve_task` muda o status para `done`, preenche `completed_at` e grava o evento `approved`.
`reject_task` faz o seguinte:

- grava o evento `rejected` com `{reason, failed: criterionId[]}` e incrementa `attempts`;
- se `attempts ≥ 3`: muda o status para `blocked` com `{by:'system', code:'too_many_rejections'}`;
- senão: muda o status para `in_progress`, zera `reminders` e cria uma nova execução `task` do responsável,
  retomando a sessão da última execução `task` dele nesta tarefa, com o prompt "O verificador reprovou:
  <motivo>. Critérios não atendidos: …".

Se a execução de verificação termina sem `approve_task` nem `reject_task`, aplica-se a mesma regra de
lembrete, orientando `approve_task`/`reject_task`; esgotado o lembrete, a tarefa vai para `blocked` com
`code:'no_verdict'`.

### `report_blocker`

Muda o status para `blocked` e grava `blocker = {reason, needs, by:'agent'}` e o evento `blocked`.

### Pessoa comenta

Grava o evento `commented`. Se a tarefa estiver `blocked`: limpa `blocker`, zera `reminders`, grava o
evento `unblocked`, muda o status para `in_progress` e cria uma execução `task` do responsável (retomando a
sessão da última execução `task` dele nesta tarefa), com o prompt "<Pessoa> comentou: <texto>".

### Cancelar (pessoa)

Cancela execuções ativas da tarefa e das subtarefas (cascata), muda o status para `canceled` e grava o
evento `canceled`.

Locks: na ordem `tasks` (FOR UPDATE) → `agent_runs` → `messages`. Uma tarefa nunca tem duas execuções
ativas ao mesmo tempo.

## §3 Ferramentas (gateway; disponíveis conforme o contexto)

- `create_task {title, description?, criteria: string[], assignee: handle, verifier?: handle}`:
  - disponível em qualquer execução;
  - o responsável e o verificador precisam ser membros do canal e não apagados;
  - a nova tarefa recebe `parent_task_id` = a tarefa da execução atual, se houver; `root_task_id` herda;
  - limites: profundidade ≤ 3 e no máximo 10 tarefas abertas por raiz;
  - responde `"Tarefa criada: <título> (<id curto>) para @x."`.
- `complete_task {summary, evidence: [{criterionId, text}]}`:
  - só em execução `reason:'task'` cuja tarefa esteja `in_progress`;
  - a evidência precisa cobrir todos os critérios.
- `report_blocker {reason, needs}`: só em execução `task`.
- `approve_task {note?}` e `reject_task {reason, failed: criterionId[]}`: só em execução `reason:'verify'`.
- Erro de uso → `isError` com o motivo, nunca exceção. Cada chamada grava um passo (`kind:'task'`,
  `data: {action, taskId}`).

## §4 Prompts do turno (motor)

- **Execução `task`:**

  ```
  Tarefa <id curto>: <título>
  <descrição>
  Critérios de aceite:
  [c1] <texto>
  ...
  Ao terminar chame complete_task com evidência por critério; se não puder, report_blocker.
  ```

  Depois vêm o histórico de eventos relevantes (reprovações, comentários) e o contexto do canal, como no
  passo 3 (D3).
- **Execução `verify`:** contém somente a tarefa, os critérios, o resumo e a evidência entregues,
  histórico relevante da tarefa (comentários, edições e reprovações anteriores) e a instrução de verificação.
  Não inclui contexto recente do canal, elenco nem regras gerais. A instrução diz: "Verifique cada critério
  (pode ler arquivos na pasta do responsável: <caminho relativo>). Você não executa a tarefa nem cria
  arquivos; só lê e dá o veredito com `approve_task` ou `reject_task`. Aprove se todos foram atendidos;
  senão reprove listando os critérios que falharam e o motivo."
- O prompt de sistema de `verify` também não inclui as regras gerais de trabalho do agente; orienta apenas
  a leitura das evidências e o veredito.
- O turno `verify` envia `turn.tools = ['Read', 'Glob', 'Grep']`; o runner usa `--tools Read,Glob,Grep`.
  A ponte MCP continua habilitada para `approve_task` e `reject_task`. Os demais turnos omitem `tools` e
  mantêm o conjunto nativo padrão.
- **Leitura da pasta do responsável:** o verificador recebe uma permissão de leitura só nessa pasta,
  concedida pelo gateway como `allow` para `Read`/`Glob`/`Grep` naquele caminho durante a execução
  `verify`. Escrita continua negada.
- Complemento definido em `docs/specs/passo-5/00-contratos.md` §2/§4 (fatia 04): task/verify também compartilham
  `RUNNER_HOME/tasks/<rootTaskId-prefixo-12-hex>/`; o verificador pode ler entregáveis dessa pasta, sem escrita. O
  protocolo v6 transmite `turn.addDirs`, o runner usa `--add-dir`, e `sandbox.filesystem.allowWrite` só libera escrita
  extra nas execuções de tarefa.

## §5 API (servidor; sob sessão; membros da org)

DTOs:

```ts
TaskDTO = { id, channelId, title, description, criteria: {id,text}[], status,
            assignee: {id,handle,name}, verifier: {id,handle,name},
            createdBy: {kind:'member'|'agent', id, name}, sourceMessageId, parentTaskId, rootTaskId,
            blocker: {reason, needs, by, code?} | null, attempts, createdAt, updatedAt, completedAt }
TaskEventDTO = { id, taskId, seq, kind, actor: {kind:'member'|'agent'|'system', id?, name?}, data, createdAt }
RunDTO += { taskId: string|null }    // reason ganha 'task' | 'verify'
MessageDTO += { taskId: string|null }
```

Rotas:

| Rota                                                 | Quem pode                 | Resposta                                                                  |
| ---------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------- |
| `GET /api/orgs/:orgId/tasks?channelId&status&mine=1` | membro do canal ou da org | `{tasks}`; `mine=1` = tarefas criadas por mim em `blocked` ou `in_review` |
| `GET /api/orgs/:orgId/tasks/:taskId`                 | membro do canal           | `{task, events}`                                                          |
| `POST /api/orgs/:orgId/tasks`                        | membro do canal           | 201 `{task}`                                                              |
| `POST /api/orgs/:orgId/tasks/:id/comments`           | membro do canal           | `{task}`                                                                  |
| `POST /api/orgs/:orgId/tasks/:id/cancel`             | criador ou dono da org    | `{task}`                                                                  |
| `PATCH /api/orgs/:orgId/tasks/:id`                   | criador ou dono da org    | `{task}`                                                                  |

`GET /api/orgs/:orgId/channels/:channelId/messages` pagina mensagens pela âncora. Para não perder
execuções de tarefas ativas cuja âncora ficou fora da página, o payload também inclui essas
mensagens-âncora em `messages` e suas tarefas em `tasks`; isso não altera o cursor nem o limite da página.

- Corpo do `POST /tasks`: `{channelId, title, description?, criteria: string[], assigneeAgentId,
  verifierAgentId?, sourceMessageId?}`.
- Corpo do comentário: `{body}`.
- Erros: `invalid_body`, `not_channel_member`, `agent_not_in_channel`, `task_closed` (comentar ou cancelar
  tarefa encerrada) e `forbidden`.

Eventos (NOTIFY por referência, hidratados no servidor, entregues aos membros do canal):
`task.updated {task}` e `task.event {taskId, event}`.

## §6 Web

- **Página `/tasks`:**
  - colunas Em andamento, Em revisão, Impedidas e Concluídas;
  - abas "Todas" e "Minhas pendências";
  - filtro por canal.
- **Painel da tarefa:**
  - critérios com a evidência e o veredito por critério;
  - linha do tempo dos eventos;
  - caixa de comentário (destaque quando a tarefa está `blocked`);
  - botão "Cancelar".
- **Cartão na conversa** (na mensagem âncora):
  - título, status (com cor), responsável e verificador, `n/m` critérios e o motivo do impedimento;
  - atualiza ao vivo e abre o painel.
- **Execuções `task` e `verify` na conversa:** os blocos aparecem logo abaixo do cartão, com o selo
  "trabalhando na tarefa" ou "verificando".
- **Criar tarefa:**
  - botão "Nova tarefa" no canal: título, descrição, critérios (lista editável), responsável e verificador;
  - ação "Transformar em tarefa" no menu de uma mensagem, que abre o formulário preenchido.
- **Aviso na barra lateral:** a contagem de "Minhas pendências" aparece na barra lateral.
- **Idiomas:** i18n PT-BR e EN-US.

## §7 Editar tarefa (acrescentado após o teste real)

`PATCH /api/orgs/:orgId/tasks/:id` (criador ou dono da org) `{title?, description?, criteria?: {id?: string, text: string}[]}`
→ `{task}`. Critério com `id` existente mantém o id; sem `id` ganha id novo; ausentes são removidos (1–20).

- `done`/`canceled` → 409 `task_closed`; execução ativa da tarefa → 409 `task_active`.
- Grava evento `edited` (`data: {before, after}`) — `task_events.kind` ganha `'edited'`.
- Se `blocked`: limpa `blocker`, zera `reminders` e `attempts`, evento `unblocked`, `in_progress` e nova execução
  `task` (retomando a sessão) com o prompt "A tarefa foi editada por <Pessoa>. Novos critérios: …".
- Se `open`/`in_progress` sem execução ativa: só grava (a próxima execução usa o texto novo).
  Web: botão "Editar" no painel da tarefa (mesmo formulário da criação, preenchido).
