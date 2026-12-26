# Fatia 04 — Servidor: hub do runner, API, tempo real, worker e seed

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01, 02, 03. **Branch:** `passo-1-04-servidor`.

## Objetivo

Ligar tudo em `apps/server`: o hub que fala com o runner, um `Brain` que usa o hub, as rotas HTTP e o
WebSocket do navegador (contratos §7 e §8), o worker do Graphile executando `agent_run.execute`, e o CLI
de seed.

## Fora de escopo

Interface web (fatia 05). Várias máquinas, pareamento por código, fila de máquina.

## Requisitos

- **R1** Composição testável: `createServer(deps)` devolve `{ fetch, websocket }` (o mesmo formato do
  `Bun.serve`), com o app Hono (`createApp`) e os **handlers de WebSocket** (`/api/runner` e `/api/ws`)
  como funções puras de evento (`open/message/close`) que os testes chamam com sockets falsos.
  `index.ts` só lê `env`, monta dependências e chama `Bun.serve`.
- **R2** **Hub de máquinas** (`MachineHub`): valida `hello` em `/api/runner` (`sha256(token)` contra
  `machines.token_hash`, `protocolVersion = 2 no passo 1`, 10 s), marca `online`, `protocol_version`, `last_seen_at`,
  responde `welcome{protocolVersion:2, machineId}`. Um socket por máquina: o novo substitui o antigo (que é
  fechado), e o `close` de um socket só marca `offline` se ele ainda é o atual da máquina. Atualiza `last_seen_at` no máximo a cada 10 s por máquina, sem bloquear o despacho dos frames; fecha o socket após **60 s sem frames**. Responde `pong` a `ping`.
- **R3** `hub.request(machineId, turn, signal)` → `AsyncIterable<BrainEvent>`: envia `request` com id novo
  (UUID), roteia `event`/`result` pelo id e termina com `done` (a partir de `result ok`) ou `error`.
  Máquina offline → `error machine_offline` retentável imediatamente. Socket que cai ou é substituído no
  meio → `error crashed` retentável. `signal` abortado → envia `cancel{id}` e termina com
  `error canceled` sem esperar o runner. `result` de id desconhecido é ignorado.
- **R4** `RunnerBrain` implementa `Brain` com o hub e o `machine_id` do agente (sem máquina → `machine_offline`).
- **R5** Rotas do §7 com sessão do Better Auth, autorização de org e de canal (contratos §7), validação
  Zod, erros `{error:{code,message}}`; `POST messages` chama `engine.postMessage` (201 se criou, 200 se
  `clientId` repetido); `GET messages` também devolve `runs` (§7).
- **R6** WebSocket `/api/ws?orgId=` autenticado pelo cookie. O motor publica eventos; o servidor faz
  `NOTIFY agents_yard_events` com **só referências** (§8) e escuta com `LISTEN`; ao receber, hidrata com
  `engine.loadMessage`/`loadRun` e entrega aos sockets cujo usuário é membro do canal. `run.delta` vai
  direto em memória aos sockets do mesmo processo. A pertença ao canal é verificada no momento da entrega.
- **R7** Graphile Worker no mesmo processo: `runMigrations()` do Graphile **antes** de aceitar
  requisições; tarefa `agent_run.execute` → `engine.executeRun`; concorrência `WORKER_CONCURRENCY`
  (padrão 4); `recoverStaleRuns(5 min)` a cada minuto; SIGTERM: para de pegar jobs e espera os em andamento
  até 30 s.
- **R8** Better Auth: `emailAndPassword.disableSignUp = true`; `rateLimit: { enabled: true }` (desligável
  por injeção nos testes).
- **R9** CLI `bun run db:seed` (em `apps/server`): cria o usuário `dev@agents.yard` com senha
  `SEED_PASSWORD` usando uma instância do Better Auth **só do seed** com cadastro habilitado (ou o
  `internalAdapter` + hash de senha do Better Auth), sem duplicar se já existir; depois chama
  `seedWorkspace(db, { ownerUserId, runnerTokenHash: sha256(RUNNER_TOKEN) })`. Imprime as credenciais de
  dev e o comando do runner.
- **R10** `env.ts`: `RUNNER_TOKEN` passa a ser **opcional** e usado só pelo seed; o servidor autentica
  máquinas apenas pelo hash no banco. Novas: `WORKER_CONCURRENCY`, `SEED_PASSWORD` (só seed). Tudo em
  `.env.example`.
- **R11** Proxy do Vite (`apps/web/vite.config.ts`) com `ws: true` para `/api`.

## Seams

- `createServer` com `createTestDb()`, motor real, fila em memória, hub e handlers WS com sockets falsos.
  Sem rede real nos testes automáticos.

## Critérios de aceite (automatizados)

- **A1** `GET /api/health` → 200 sem sessão; demais rotas sem sessão → 401.
- **A2** Não-membro da org → 403; canal de outra org → 404; membro da org fora do canal → 403.
- **A3** `POST …/messages {body:"oi @yardie"}` → 201 com a mensagem e 1 `RunDTO` `queued`; mesmo
  `clientId` de novo → 200 com a mesma mensagem.
- **A4** Corpo vazio → 400 `invalid_body`; `limit=500` → 400 `invalid_query`.
- **A5** `GET …/messages` em ordem cronológica, paginando com `before`, com `runs` ativos da página.
- **A6** Hub: token errado ou protocolo 1 → fecha 1008; hello válido → `welcome` e máquina `online`;
  fechar → `offline`; reconexão: o `close` atrasado do socket antigo **não** marca offline.
- **A7** Hub: turno recebe `event`s e `result` do socket falso, na ordem, e o iterável termina.
- **A8** Hub: offline → `machine_offline` sem esperar; socket cai no meio → `crashed`; 60 s sem frames
  (relógio injetado) → socket fechado e turnos em andamento → `crashed`.
- **A9** Hub: abortar o `signal` envia `cancel{id}` e encerra com `canceled`.
- **A10** `/api/ws`: membro do canal recebe `message.created` e `run.updated` hidratados; não membro não
  recebe; mensagem de 20.000 caracteres chega inteira (o `NOTIFY` leva só referência).
- **A11** Fim a fim (sem rede): postar `"@yardie oi"` com runner falso conectado ao hub em memória leva a
  execução a `done` e o navegador falso recebe `run.updated`, `run.delta` e `message.created` da resposta.
- **A12** Seed: rodar duas vezes não duplica usuário nem workspace (contra PGlite).

## Verificação do orquestrador (manual, pós-fatia)

- **M1** Com Postgres no Docker e o runner real logado no Claude Code: `bun run db:migrate`,
  `bun run db:seed`, `bun run dev`, runner conectado, `@yardie oi` responde de verdade. Se o Docker não
  estiver disponível para o subagente, relatar e deixar para o orquestrador.

## Verificação

Testes do servidor, `bun run typecheck`, `bun run lint`.
