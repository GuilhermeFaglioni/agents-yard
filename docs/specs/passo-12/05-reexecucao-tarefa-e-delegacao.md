# Passo 12 · Fatia 5: reexecução de runs de tarefa e de delegação, com log completo (GUI-33)

## Objetivo

A fatia 04 só reexecuta runs de conversa (sem tarefa e sem pai). Runs de tarefa, de verificação e
filhas de delegação devolvem `task_run`. Esta fatia estende "Tentar de novo" a esses três casos e
completa "Ver log" com a transcrição da run (texto e ferramentas).

## Decisões

### Mesma run, sempre

Como na fatia 04, a reexecução reusa a mesma linha de `agent_runs` (CAS `failed` → `queued`,
`turn_seq + 1`, `attempts = 0`, erro limpo, job `run:<id>:<turnSeq>`). Não há run nova, então
`hop`, `event_depth` e o vínculo com a mensagem de origem ficam iguais.

### Tarefa (`reason = 'task'`) e verificação (`reason = 'verify'`)

Quando uma run de tarefa falha de vez, `blockTaskForRunFailure` põe a tarefa em `blocked` com
`blocker.code = 'run_failed'`. A reexecução desfaz isso na mesma transação:

- só vale se a tarefa está `blocked` com `blocker.code = 'run_failed'` e esta run é a run mais recente
  da tarefa com o mesmo `reason` (uma run mais nova significa que a tarefa já seguiu);
- a tarefa volta a `in_progress` (run de tarefa) ou `in_review` (run de verificação), com `blocker`
  nulo; grava o evento `unblocked` com o membro como autor e `data.runId`;
- atualiza as flags de bloqueio da árvore (`refreshBlockedFlags`), como em `resumeTask`;
- se a tarefa já não está nesse estado, devolve `task_not_blocked` e não muda nada.

### Filha de delegação (`parent_run_id` preenchido)

Quando a filha falha, `wakeParentAfterChild` acorda o pai se não há outra filha ativa. Depois disso o
pai já consumiu o resultado e reexecutar a filha não teria quem lesse. Por isso:

- só vale se o pai ainda está `waiting_agents`; caso contrário devolve `parent_not_waiting`;
- com o pai esperando, a filha volta a `queued` e, ao terminar, acorda o pai pelo caminho normal.

### Permissão e orçamento

- Permissão: membro do canal da run (`requireChannel`), como na fatia 04. Runs sem canal respondem 404.
- Orçamento: não existe orçamento em dinheiro ainda (GUI-30). O que existe é preservado: o contador de
  reprovações da tarefa (`tasks.attempts`) não é zerado, e a run reusada não ganha hop nem profundidade
  de evento. As tentativas automáticas da run (`agent_runs.attempts`) recomeçam, como na fatia 04.

### Log completo

`GET .../log` ganha `transcript`: uma entrada por turno gravado em `agent_runs.transcript`, com
`attempt`, `endedAt`, `text` (junção dos `text_delta`) e `tools` (`name`, `input` em JSON, `ok`, `output`).
Entrada e saída de ferramenta são cortadas em 2000 caracteres. O `prompt` do turno **não** sai (tem
instruções e memória do agente, que só o dono do agente vê).

## Requisitos

- R1 (engine): `retryRun(runId, { memberId })` aceita runs de tarefa e de verificação nas condições acima
  e devolve `task_not_blocked` fora delas.
- R2 (engine): `retryRun` aceita filhas de delegação com o pai em `waiting_agents` e devolve
  `parent_not_waiting` fora disso.
- R3 (servidor): `POST .../retry` mapeia `task_not_blocked` e `parent_not_waiting` para 409 com o mesmo código.
- R4 (servidor): `GET .../log` devolve `transcript` como descrito.
- R5 (web): "Ver log" mostra o texto e as ferramentas de cada turno, além dos passos de erro.

## Critérios de aceite

- A1 (R1): run de tarefa que falhou de vez (tarefa `blocked`/`run_failed`) volta a `queued` com o mesmo id;
  a tarefa volta a `in_progress` sem blocker e com `attempts` preservado; há evento `unblocked`.
- A2 (R1): depois do retry, `executeRun` roda a mesma run de tarefa; nenhuma run de tarefa nova é criada.
- A3 (R1): run de verificação que falhou de vez volta a `queued` e a tarefa volta a `in_review`.
- A4 (R1): run de tarefa falha cuja tarefa já não está `blocked` por `run_failed` devolve `task_not_blocked`,
  sem mudar a run nem a tarefa.
- A5 (R2): filha falha com pai `waiting_agents` volta a `queued`; com pai `done` devolve `parent_not_waiting`.
- A6 (R3): `POST .../retry` de run de tarefa reexecutável responde 200; com a tarefa já retomada, 409 `task_not_blocked`.
- A7 (R4): `GET .../log` devolve `transcript` com texto e ferramenta, sem o `prompt`.
- A8 (R5): "Ver log" mostra o texto do turno e o nome da ferramenta.

## Seams

- Engine: `retryRun` em `packages/engine/src/execute-run.ts`; `refreshBlockedFlags` e `insertTaskEvent`
  em `packages/engine/src/tasks.ts`. Testes em `packages/engine/src/execute-run.test.ts`.
- Servidor: rotas de retry e log em `apps/server/src/app.ts`; testes em `apps/server/src/app.test.ts`.
- Web: `RunLogDTO` em `apps/web/src/chat/api.ts`; `RunFailureActions` em `apps/web/src/components/MessageList.tsx`;
  teste em `apps/web/src/pages/passo12.runFailure.test.tsx`.

## Lacunas

- A falha de uma filha que já acordou o pai não é reexecutável (o pai já seguiu).
- Sem orçamento em dinheiro até a GUI-30.
- A UI só atualiza a run após o próximo evento do worker (igual à fatia 04).
