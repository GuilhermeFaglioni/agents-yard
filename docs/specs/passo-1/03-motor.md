# Fatia 03 — Motor: postar mensagem, despachar e executar

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01 (esquema). **Branch:** `passo-1/03-motor`.

## Objetivo
Em `packages/engine`, o caminho completo "mensagem → execução → resposta", independente de HTTP e de
runner: postar mensagem com menções, criar execuções e enfileirar na mesma transação, e executar uma
execução pela máquina de estados (contratos §3) com um `Brain` injetado.

## Fora de escopo
Rotas, WebSocket, hub do runner (fatia 04). Ferramentas, aprovações, orçamento, controle de término,
roteador e chefes.

## Interface do módulo (o que fatias 04 e testes usam)
```ts
createEngine(deps: {
  db: Db;                          // de @agents-yard/db
  queue: JobQueue;                 // seam da fila
  brains: (agent) => Brain;        // escolhe o cérebro do agente
  events: EngineEvents;            // publica após commit: message.created, run.updated, run.delta
  clock?: () => Date;
}): {
  postMessage(input: { orgId; channelId; author: { kind: 'member'; memberId } ; body }): Promise<{ message; runs }>;
  executeRun(runId: string): Promise<void>;     // handler do job 'agent_run.execute'
  recoverStaleRuns(olderThanMs: number): Promise<number>;
};

interface JobQueue {
  // enfileira dentro da transação recebida; dedupe por jobKey
  enqueue(tx, job: { name: 'agent_run.execute'; payload: { runId }; jobKey: string; priority: 0 | 1 | 2; runAt?: Date }): Promise<void>;
}
```
Adaptadores de `JobQueue`: **Graphile Worker** (`graphile_worker.add_job` via SQL na mesma transação) e
**em memória** (para testes). Ambos nesta fatia.

## Requisitos
- **R1** `postMessage` valida corpo (1–20000), que o autor é membro do canal, insere a mensagem com
  `hop = 0`, resolve `@handle` para agentes **membros do canal** (sem duplicar; menção a agente fora do
  canal é ignorada), cria uma execução `queued` por agente (respeitando o único) e enfileira
  `agent_run.execute` com `jobKey = run:<runId>`, prioridade 0 — **tudo na mesma transação**.
- **R2** Eventos (`message.created`, `run.updated`) são publicados **depois** do commit, nunca antes.
- **R3** `executeRun`: `queued → running` (CAS); monta o system prompt (nome, handle, instruções do
  agente, nome do canal, e as últimas 20 mensagens do canal como contexto, cada uma truncada a 2000
  caracteres) e o prompt (a mensagem-gatilho); grava passo `context`; chama `brain.run` com
  `resumeSessionId = agent_runs.brain_session_id` da última execução `done` do mesmo agente e canal.
- **R4** Durante o stream: `text_delta` vira `run.delta` (não persiste cada delta); `session` grava
  `brain_session_id`; `heartbeat_at` atualizado no máximo a cada 15 s; `usage` grava `usage_records`.
- **R5** `done` com texto: numa transação, insere a mensagem do agente (`author_kind = agent`,
  `hop = trigger.hop + 1`, `run_id`), passo `model_call` (modelo, tokens, fonte) e passo `message`,
  anexa o turno ao transcript e faz `running → done`. Publica `message.created` e `run.updated` após o commit.
- **R6** `error` ou exceção: passo `error` com código e mensagem. Retentável e `attempts < 4` →
  `running → queued` e reenfileira com atraso (5 s, 30 s, 2 min); senão `running → failed` com
  `error_code`. `done` com texto vazio = `empty_reply`, permanente. `machine_offline` é retentável.
- **R7** `executeRun` de uma execução que não está `queued` não faz nada (idempotente: job duplicado ou
  repetido não roda o cérebro duas vezes).
- **R8** `recoverStaleRuns`: execuções `running` com `heartbeat_at` mais antigo que o limite viram
  `failed` (`error_code = 'stale'`), com passo `error`.
- **R9** Os `seq` dos passos são sequenciais por execução, sem buracos, mesmo entre tentativas.
- **R10** Mensagem postada por agente (resposta) **não** dispara execuções no passo 1 (sem conversa
  agente↔agente ainda).

## Seams
- `createEngine` com `createTestDb()`, `JobQueue` em memória, `Brain` falso roteirizado e `EngineEvents`
  que grava em lista. Um teste de integração separado usa o adaptador Graphile contra PGlite **se** o
  Graphile Worker funcionar em PGlite; senão, o adaptador Graphile é testado só no seu SQL gerado e a
  integração real fica para a fatia 04.

## Critérios de aceite
- **A1** `postMessage("oi @yardie")` num canal onde `@yardie` é membro cria 1 mensagem, 1 execução
  `queued` e 1 job `agent_run.execute` com `jobKey = run:<id>`.
- **A2** Se a inserção do job falha, nem a mensagem nem a execução existem (transação única).
- **A3** `@fantasma` (inexistente) e `@agente_de_fora` (não membro do canal) não criam execuções.
- **A4** `"@yardie @yardie"` cria uma execução só.
- **A5** Eventos são publicados só depois do commit (teste: o evento não aparece se a transação falha).
- **A6** Com cérebro falso que emite `session`, deltas, `usage` e `done("olá")`: a execução termina `done`,
  existe a mensagem do agente com `hop = 1` e `run_id`, passos `context`, `model_call`, `message` em
  `seq` 1..3, `usage_records` com `source = plan`, e eventos `run.delta` foram emitidos.
- **A7** A segunda execução do mesmo agente no mesmo canal recebe `resumeSessionId` da primeira.
- **A8** Cérebro que emite `error` retentável: a execução volta a `queued`, `attempts = 1`, job
  reenfileirado com atraso; na 4ª falha vira `failed`.
- **A9** Cérebro que emite `error` não retentável (`cli_not_logged_in`): `failed` na primeira, com
  passo `error`.
- **A10** `done` com texto vazio → `failed` `empty_reply`, nenhuma mensagem postada.
- **A11** `executeRun` chamado duas vezes para a mesma execução chama o cérebro uma vez só.
- **A12** Duas transições concorrentes `queued → running` da mesma execução: exatamente uma vence.
- **A13** `recoverStaleRuns` marca `failed`/`stale` só as execuções com heartbeat velho.
- **A14** A resposta de um agente não cria execuções, mesmo mencionando outro agente.
- **A15** O transcript ganha um turno por tentativa e turnos anteriores ficam intactos.

## Verificação
`bun test` do pacote engine, `bun run typecheck`, `bun run lint`.
