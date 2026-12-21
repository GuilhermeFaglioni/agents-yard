# Workflows · 01 · Motor durável (GUI-49)

Issue: GUI-49 (mãe: GUI-43). Roadmap: fase Agora, item 1, fatia (a).

## Objetivo

Um workflow definido em JSON roda de ponta a ponta pela API, grava cada passo, sobrevive a reinício do
servidor sem repetir passo, espera dias como estado no banco e fica preso à versão em que começou.
Sem editor (vem na GUI-51 e na GUI-60).

## Fora de escopo

- Editor web (GUI-51 lista, GUI-60 canvas) e migração das rotinas (GUI-51).
- Gatilhos por webhook e por evento do app: chegam com a migração das rotinas (GUI-51). Aqui ficam o
  disparo manual pela API e o gatilho de horário, que reaproveita o cron das rotinas (`nextCronOccurrence`).
- Nós avançados (HTTP, loop, paralelo com junção, sub-workflow) e workflow de erro (GUI-52).
- Realtime das execuções na web.

## Decisões

- A definição e o validador ficam em `packages/protocol/src/workflow.ts`, em TypeScript puro, sem
  dependência nova. A web vai usar o mesmo validador no editor. (A nota da issue sugeria Zod; o pacote de
  protocolo não depende de Zod e a validação manual evita mexer no `bun.lock`.)
- Expressões numa linguagem fechada própria, avaliada sem `eval`: literais (número, texto entre aspas,
  `true`, `false`, `null`), caminhos (`input.x`, `steps.<no>.output.y`, `a[0]`), comparações
  (`== != > >= < <=`), `&&`, `||`, `!` e parênteses. Nada de chamadas de função. Caminho ausente vale `null`.
- Durabilidade por compare-and-set no banco: cada transição de passo é um `update … where status in (…)
  returning`; só quem vence cria os próximos passos, na mesma transação. Passos novos têm `dedupe_key`
  única (`<run>:<passo de origem>:<nó destino>`). O job do Graphile (`workflow.step`) só acorda o passo;
  repetir o job é inofensivo.
- Nó Agente cria uma tarefa com `origin_kind = 'workflow'` e `workflow_step_id` único em `tasks`
  (mesmo padrão de `routine_run_id`): se o servidor cair entre criar a tarefa e marcar o passo, a
  retomada reencontra a tarefa e não cria outra.
- A conclusão da tarefa é observada pelo tick de manutenção (a cada minuto), que também reenfileira
  passos pendentes e acorda esperas vencidas. Assim nada depende de job em memória.

## Contratos

### Definição (`WorkflowDefinition`, `version: 1`)

```ts
type WorkflowTrigger =
  | { kind: 'manual' }
  | { kind: 'cron'; cron: string; timezone: string };
type WorkflowNode =
  | {
      id: string;
      type: 'agent';
      agentId: string;
      title: string;
      description?: string;
      criteria: string[];
    }
  | { id: string; type: 'condition'; expression: string }
  | { id: string; type: 'wait'; mode: 'duration'; seconds: number }
  | { id: string; type: 'wait'; mode: 'until'; at: string } // ISO 8601
  | {
      id: string;
      type: 'wait';
      mode: 'event';
      event: string;
      timeoutSeconds?: number;
    };
type WorkflowEdge = { from: string; to: string; branch?: 'true' | 'false' };
type WorkflowDefinition = {
  version: 1;
  trigger: WorkflowTrigger;
  start: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  limits?: { maxSteps?: number; dailyRuns?: number }; // padrões 50 e 20; tetos 500 e 1000
};
```
Regras: ids únicos (`[a-z0-9_-]{1,40}`), `start` existe, arestas apontam para nós existentes, arestas
que saem de Condição têm `branch` e as demais não têm, expressão compila, espera de 1 s a 365 dias.

### Dados de uma execução

`{ input, steps: { <nodeId>: { output } } }`, com o output mais recente de cada nó.
Outputs: Agente `{ taskId, status, summary }` (resumo da última entrega); Condição `{ result }`;
Esperar `{ waitedUntil }`, `{ event, payload }` ou `{ timedOut: true }`.

### Tabelas (migração 0048, à mão)

- `workflows`: id, org, nome, criador, `published_version_id`, `trigger_kind`, `cron_expression`,
  `timezone`, `next_run_at`, `enabled`, timestamps, `deleted_at`.
- `workflow_versions`: id, workflow, org, `version` (único por workflow), `definition` jsonb, `created_at`.
  Nunca atualizada.
- `workflow_runs`: id, org, workflow, `version_id`, `status` (`running|succeeded|failed|skipped|canceled`),
  `trigger_kind` (`manual|schedule`), `trigger_key` único, `input`, `step_count`, `error_code`,
  `created_at`, `finished_at`.
- `workflow_run_steps`: id, org, run, `node_id`, `status` (`pending|waiting|succeeded|failed|skipped`),
  `dedupe_key` único, `task_id`, `wait_until`, `wait_event`, `output`, `error_code`, `created_at`,
  `started_at`, `finished_at`.
- `tasks.workflow_step_id` (único quando preenchido) e `origin_kind` aceita `workflow`.

### Rotas

- `GET/POST /api/orgs/:orgId/workflows` (POST: owner; corpo `{ name, definition }`; cria a versão 1).
- `GET /api/orgs/:orgId/workflows/:workflowId` (inclui a versão publicada).
- `POST /api/orgs/:orgId/workflows/:workflowId/versions` (owner; publica nova versão).
- `POST /api/orgs/:orgId/workflows/:workflowId/runs` (owner; `{ input? }`; 202).
- `GET /api/orgs/:orgId/workflows/:workflowId/runs`.
- `GET /api/orgs/:orgId/workflow-runs/:runId` (execução e passos).
- `POST /api/orgs/:orgId/workflow-runs/:runId/events` (owner; `{ event, payload? }`).

## Requisitos

- R1: definição inválida é recusada com a lista de erros; agente de outra org é recusado.
- R2: publicar cria versão nova imutável; execuções novas usam a publicada, as em andamento seguem a sua.
- R3: disparo manual cria a execução e o primeiro passo e enfileira `workflow.step`.
- R4: Agente cria uma tarefa (critérios da definição, autor = criador do workflow) e espera; tarefa `done`
  conclui o passo; `canceled` falha o passo e a execução.
- R5: Condição avalia a expressão e segue a aresta `true` ou `false`.
- R6: Esperar grava `wait_until` ou `wait_event` no banco; a retomada vem do tick ou de um evento.
- R7: nenhum passo roda duas vezes e nenhuma tarefa é criada duas vezes, mesmo com jobs repetidos ou
  perdidos e reinício do servidor.
- R8: teto de passos por execução falha a execução com `max_steps`; limite diário grava a execução como
  `skipped` com `daily_limit`.
- R9: gatilho de horário dispara uma execução por ocorrência (sem duplicar), reaproveitando o cron das rotinas.
- R10: execução termina `succeeded` quando não sobra passo pendente nem em espera.

## Seams de teste

`packages/protocol` (validador e expressões, puros); `createEngine` com PGlite e `MemoryJobQueue`
(`createWorkflow`, `publishWorkflowVersion`, `startWorkflowRun`, `executeWorkflowStep`,
`processWorkflowTimers`, `signalWorkflowEvent`); rotas do servidor em `app.test.ts`. Relógio sempre
passado como `now` (relógio falso).

## Critérios de aceite

- A1: validador aceita a definição de exemplo e recusa ids repetidos, aresta órfã, `branch` fora de
  Condição e expressão inválida (R1).
- A2: expressões avaliam comparações, lógica e caminhos ausentes como `null`; não executam código (R5).
- A3: Agente → Condição → Agente (ramo `true`) ou Esperar (ramo `false`) roda pela API do motor e grava
  cada passo com output (R3, R4, R5, R10).
- A4: com a fila perdida (motor novo, fila nova, mesmo banco) a execução retoma do passo certo pelo tick,
  e repetir todos os jobs não cria passo nem tarefa a mais (R7).
- A5: se a tarefa do Agente já existe para o passo (queda entre criar a tarefa e marcar o passo), a
  retomada reaproveita a tarefa (R7).
- A6: Esperar 2 dias grava `wait_until`; com relógio falso o tick antes do prazo não retoma e o tick
  depois retoma (R6).
- A7: Esperar evento retoma com `signalWorkflowEvent` e passa o payload; com `timeoutSeconds` o tick
  retoma com `timedOut` (R6).
- A8: execução iniciada na v1 segue a v1 depois de publicar a v2; execução nova usa a v2 (R2).
- A9: laço que passa de `maxSteps` falha com `max_steps`; disparo além de `dailyRuns` fica `skipped`
  com `daily_limit` (R8).
- A10: tarefa cancelada falha o passo e a execução (R4).
- A11: gatilho de horário dispara uma vez por ocorrência, mesmo com o tick repetido (R9).
- A12: rotas: owner cria, publica, dispara e lê passos; membro comum não escreve; definição inválida
  dá 400 com erros (R1, R2, R3).
