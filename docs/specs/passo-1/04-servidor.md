# Fatia 04 — Servidor: hub do runner, API, tempo real e worker

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01, 02, 03. **Branch:** `passo-1/04-servidor`.

## Objetivo
Ligar tudo em `apps/server`: o hub que fala com o runner, um `Brain` que usa o hub, as rotas HTTP e o
WebSocket do navegador (contratos §7 e §8), e o worker do Graphile executando `agent_run.execute`.

## Fora de escopo
Interface web (fatia 05). Várias máquinas, pareamento por código, fila de máquina.

## Requisitos
- **R1** `createApp(deps)` testável via `app.request` (Hono), separado do `Bun.serve` de `index.ts`.
  `env.ts` continua a fonte única das variáveis.
- **R2** **Hub de máquinas** (`MachineHub`): aceita o runner em `/api/runner`, valida `hello`
  (`sha256(token)` contra `machines.token_hash`, `protocolVersion ≥ 2`, 10 s), marca a máquina `online`
  e `protocol_version`, responde `welcome{machineId}`; no fechamento marca `offline`. Um socket por máquina
  (o novo substitui o antigo). Responde `pong` a `ping`.
- **R3** `hub.request(machineId, turn, signal)` → `AsyncIterable<BrainEvent>`: envia `request` com id
  novo, roteia `event`/`result` pelo id, encerra no `result`. Máquina offline → `error machine_offline`
  retentável imediatamente. Socket que cai no meio → `error crashed` retentável. `signal` abortado → `cancel`.
- **R4** `RunnerBrain` implementa `Brain` usando o hub e a `machine_id` do agente (agente sem máquina →
  `machine_offline`).
- **R5** Rotas do §7 com sessão do Better Auth; não-membro → 403; validação com Zod; `POST messages`
  chama `engine.postMessage`.
- **R6** WebSocket `/api/ws?orgId=` autenticado pelo cookie; repassa eventos do motor só para clientes
  membros do canal do evento. Eventos entre processos via `LISTEN/NOTIFY` do Postgres (canal
  `agents_yard_events`), para o worker e o servidor web poderem ser processos diferentes no futuro.
- **R7** Worker do Graphile Worker no mesmo processo, tarefa `agent_run.execute` → `engine.executeRun`;
  concorrência configurável (`WORKER_CONCURRENCY`, padrão 4); `recoverStaleRuns(5 min)` a cada minuto.
  Desligamento limpo em SIGTERM (para de pegar jobs, espera os em andamento até 30 s).
- **R8** Cadastro só por convite: `emailAndPassword.disableSignUp = true`; o usuário de desenvolvimento
  é criado pelo seed (usar a API do Better Auth). Rate limit do Better Auth ligado.
- **R9** Variáveis novas em `env.ts` e `.env.example`: `WORKER_CONCURRENCY`, `SEED_PASSWORD`.
  `RUNNER_TOKEN` deixa de ser comparado em texto: só o hash no banco.

## Seams
- `createApp` com `createTestDb()`, motor real, fila em memória, hub com socket falso.
- `MachineHub` testado com um par de sockets em memória (sem rede).

## Critérios de aceite
- **A1** `GET /api/health` → 200 sem sessão; demais rotas sem sessão → 401.
- **A2** `GET /api/orgs/:org/channels` de um não-membro → 403.
- **A3** `POST …/messages {body:"oi @yardie"}` → 201 com a mensagem e 1 execução `queued`.
- **A4** `POST …/messages` com corpo vazio → 400 `invalid_body`.
- **A5** `GET …/messages` devolve em ordem cronológica, paginando com `before`.
- **A6** Hub: hello com token errado ou protocolo 1 → fecha 1008; hello válido → `welcome` e máquina `online`;
  fechar o socket → `offline`.
- **A7** Hub: um turno recebe `event`s e `result` do socket falso, na ordem, e o iterável termina no `result`.
- **A8** Hub: máquina offline → `machine_offline` retentável sem esperar; socket cai no meio → `crashed`.
- **A9** Hub: abortar o `signal` envia `cancel{id}`.
- **A10** WebSocket do navegador: membro do canal recebe `message.created` e `run.updated`; não membro não recebe.
- **A11** Fim a fim em teste (sem rede): postar `"@yardie oi"` com runner falso conectado ao hub em
  memória leva a execução a `done` e emite `message.created` da resposta.
- **A12** `index.ts` sobe com `bun run dev` (verificação manual documentada no relatório).

## Verificação
`bun test` do servidor, `bun run typecheck`, `bun run lint`; teste manual de ponta a ponta com Postgres
e runner reais **se** o Docker estiver disponível (documentar se não estiver).
