# Fatia 03 — Motor: postar mensagem, despachar e executar

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01 (esquema), 02 (tipos do protocolo, §5). **Branch:** `passo-1-03-motor`.

## Objetivo

Em `packages/engine`, o caminho completo "mensagem → execução → resposta", independente de HTTP e de
runner: postar mensagem com menções, criar execuções e enfileirar na mesma transação, e executar uma
execução pela máquina de estados (contratos §3) com um `Brain` injetado.

## Fora de escopo

Rotas, WebSocket, hub do runner, CLI de seed (fatia 04). Ferramentas, aprovações, orçamento, controle de
término, roteador e chefes.

## Interface do módulo

```ts
createEngine(deps: {
  db: Db;
  queue: JobQueue;
  brainFor: (agent: AgentRow) => Brain;
  events: EngineEvents;         // publish(ev) — chamado SEMPRE após o commit
  clock?: () => Date;
  retryDelaysMs?: number[];     // padrão [5_000, 30_000, 120_000]
}): {
  postMessage(input: { orgId: string; channelId: string; author: { kind: 'member'; memberId: string };
                       body: string; clientId?: string }): Promise<{ message: MessageDTO; runs: RunDTO[]; created: boolean }>;
  executeRun(runId: string): Promise<void>;          // handler do job 'agent_run.execute'
  recoverStaleRuns(olderThanMs: number): Promise<number>;
};

interface JobQueue {
  enqueue(tx: Tx, job: { name: 'agent_run.execute'; payload: { runId: string };
                         jobKey: string; priority: 0 | 1 | 2; runAt?: Date }): Promise<void>;
}
type EngineEvent =
  | { type: 'message.created'; orgId; channelId; messageId }
  | { type: 'run.updated'; orgId; channelId; runId }
  | { type: 'run.delta'; orgId; channelId; runId; text };
```
Adaptadores de `JobQueue` nesta fatia: **Graphile Worker** (`graphile_worker.add_job(...)` via SQL na
transação recebida, com `max_attempts => 1` — retentativa é do motor, nunca do Graphile) e **em memória**
(para testes). `jobKey = run:<runId>:<attempt>` (uma chave por tentativa, sem colisão com o job em andamento).

## Requisitos

- **R1** `postMessage`: `trim` do corpo; vazio ou > 20000 → `ValidationError`. Canal deve pertencer à
  org (`NotFound`) e o autor ser membro do canal (`Forbidden`). Com `clientId` já existente no canal,
  devolve a mensagem existente (`created: false`) sem criar nada. Insere a mensagem (`hop = 0`), resolve
  menções e, **na mesma transação**, cria uma execução `queued` por agente e enfileira
  `agent_run.execute` (prioridade 0, `jobKey = run:<id>:1`).
- **R2** Parser de menções: `@handle` só conta se precedido por início do texto ou caractere que não seja
  `[A-Za-z0-9_.@-]` (então `a@yardie.com` não casa) e se o handle (`[a-z0-9_]{2,32}`, comparação em
  minúsculas) termina numa fronteira (`@yardie,` e `@yardie.` casam). Só agentes **membros do canal**;
  duplicadas contam uma vez.
- **R3** `executeRun`: CAS `queued → running`; se falhar, retorna sem fazer nada (idempotência).
  Monta:
  - `systemPrompt` **estável**: nome, handle e instruções do agente + regras fixas (responder em texto,
    no idioma de quem escreveu). Nada que mude entre turnos (o Claude Code congela o system prompt da
    sessão no primeiro turno).
  - `resumeSessionId` = `brain_session_id` da última execução `done` do mesmo agente e canal (nulo se não houver).
  - `prompt`: se **não** há sessão a retomar, as últimas 20 mensagens do canal **anteriores** à gatilho, em
    ordem cronológica, cada uma `[autor] texto` truncada a 2000 caracteres, seguidas da mensagem-gatilho
    marcada como "Mensagem para você". Se **há** sessão, só as mensagens do canal posteriores à gatilho da
    execução anterior e anteriores à atual (máx. 20), mais a gatilho.
    Grava passo `context` (tamanhos, se retomou sessão, quantas mensagens) e publica `run.updated`.
- **R4** Durante o stream: `text_delta` → `run.delta` (sem persistir); `session` grava `brain_session_id`;
  `heartbeat_at` atualizado no máximo a cada 15 s; `usage` grava `usage_records` com o `partial` do evento;
  `limit` é anexado ao transcript (o erro vem no `error plan_limit`).
- **R5** `done` com texto: **uma transação** com CAS `running → done` primeiro, depois a mensagem do
  agente (`author_kind = agent`, `hop = trigger.hop + 1`, `run_id`), passo `model_call` (modelo, tokens,
  fonte) e passo `message`, e o turno anexado ao transcript. Se o CAS não pega (ex.: já virou `failed`
  por `stale`), nada é escrito. Após o commit: `message.created` e `run.updated`.
- **R6** `error`, exceção ou stream que termina sem `done`/`error` (= `crashed` retentável): numa
  transação, passo `error` e transição. Retentável e `attempts < 4` → `running → queued` e reenfileira com
  `runAt = agora + retryDelaysMs[attempts-1]` e `jobKey = run:<id>:<attempts+1>`; senão `running → failed`
  com `error_code`/`error_message`. `session_lost` retenta **sem** `resumeSessionId` (zera a sessão desta
  execução). `done` com texto vazio = `empty_reply`. Publica `run.updated` após o commit.
- **R7** `executeRun` de execução que não está `queued` não faz nada.
- **R8** `recoverStaleRuns`: execuções `running` com `heartbeat_at` mais antigo que o limite → CAS
  `running → failed` com `error_code = 'stale'` e passo `error`; publica `run.updated`.
- **R9** `seq` sequencial por execução via `MAX(seq)+1` dentro da transação; sem buracos entre tentativas.
- **R10** Mensagem de agente não dispara execuções no passo 1.
- **R11** `postMessage` devolve `MessageDTO`/`RunDTO` (contratos §7); o motor expõe também
  `loadMessage(id)` e `loadRun(id)` que montam esses DTOs, para a fatia 04 hidratar eventos.

## Seams

- `createEngine` com `createTestDb()`, `JobQueue` em memória, `Brain` falso roteirizado e `EngineEvents`
  que grava em lista. O adaptador Graphile é testado contra PGlite **se** as migrações do Graphile Worker
  rodarem em PGlite; senão, testa-se o SQL que ele gera e a integração real fica para a fatia 04.

## Critérios de aceite

- **A1** `postMessage("oi @yardie")` cria 1 mensagem, 1 execução `queued` e 1 job com `jobKey = run:<id>:1`.
- **A2** Se o enfileiramento falha, nem a mensagem nem a execução existem.
- **A3** `@fantasma`, `@agente_de_fora` e `a@yardie.com` não criam execuções; `@yardie,` cria.
- **A4** `"@yardie @yardie"` cria uma execução só.
- **A5** Eventos só são publicados após o commit; transação que falha não publica nada.
- **A6** Cérebro falso com `session`, deltas, `usage`, `done("olá")`: execução `done`, mensagem do agente
  com `hop = 1` e `run_id`, passos `context`, `model_call`, `message` com `seq` 1..3, `usage_records`
  `source = plan`, eventos `run.updated` (running, done), `run.delta` e `message.created` na ordem certa.
- **A7** Segunda execução no mesmo agente e canal recebe `resumeSessionId` da primeira e um `prompt` só
  com as mensagens novas; a primeira recebe as 20 anteriores; o `systemPrompt` é idêntico nas duas.
- **A8** Erro retentável: volta a `queued`, `attempts = 1`, novo job `run:<id>:2` com `runAt` = +5 s; na
  4ª falha vira `failed`. `run.updated` publicado em cada transição.
- **A9** `cli_not_logged_in`: `failed` na primeira, com passo `error`.
- **A10** `session_lost`: a retentativa vai com `resumeSessionId = null`.
- **A11** `done` com texto vazio → `failed`/`empty_reply`, sem mensagem.
- **A12** Stream que termina sem `done`/`error` → tratado como `crashed` retentável.
- **A13** `executeRun` duas vezes chama o cérebro uma vez só; duas transições concorrentes
  `queued → running`: exatamente uma vence.
- **A14** `recoverStaleRuns` marca `failed`/`stale` só as execuções com heartbeat velho; se a execução
  depois recebe `done`, nenhuma mensagem nem passo é gravado.
- **A15** A resposta de um agente não cria execuções, mesmo mencionando outro agente.
- **A16** Transcript: um turno por tentativa, anteriores intactos, sem `text_delta`.
- **A17** `postMessage` com `clientId` repetido devolve a mesma mensagem com `created: false`.
- **A18** Corpo `"   "` → `ValidationError`; canal de outra org → `NotFound`; autor fora do canal → `Forbidden`.

## Verificação

Testes do pacote engine, `bun run typecheck`, `bun run lint`.
