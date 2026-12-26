# Passo 10 · fatia 03 — back (servidor, engine, banco, protocolo)

Implementa o que `00-contratos.md` §7 atribui à fatia 03 (A20–A33c) e fecha os "stubs" deixados pelas fatias 01
e 02 (`screen.started`, `evidence.upload`, `hello.capabilities`, `PROTOCOL_VERSION=11` no runner). Esta spec
não repete o contrato: cada requisito aponta para o item do contrato e fixa os **nomes de módulo** (seams).

## Fora de escopo (adiado, ver relatório)

- Web (fatia 04). Teste manual de mouse/teclado reais do macOS.
- `approvedApps` em `turn.desktop.session`: a aprovação `desktop_dangerous` `action:'app'` não guarda o `bundleId`,
  então o servidor entrega `approvedApps: []` (pergunta em aberto herdada da fatia 02).
- Rate-limit de `screen.input` além do teto de 60/s por sessão e entrega fim a fim com Chromium/macOS reais.

## Seams de teste

| Seam                                                    | Arquivo                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Esquema/migração (PGlite)                               | `packages/db/src/passo10.test.ts`                                                     |
| Protocolo TS                                            | `packages/protocol/src/index.test.ts`                                                 |
| Serviço de telas (sessões, evidência, ajuda, varredura) | `packages/engine/src/screen.ts` (`createScreenService`), teste `screen.test.ts`       |
| Gateway (aprovações, ferramentas, decisão)              | `packages/engine/src/gateway/gateway.ts`, teste `gateway/screen.test.ts`              |
| Turno (browser/desktop, prompt R10)                     | `packages/engine/src/screen-turn.test.ts`                                             |
| Hub da máquina (frames v11)                             | `apps/server/src/machines/hub.ts`, teste `hub.screen.test.ts`                         |
| Relay de frames/controle                                | `apps/server/src/screen/relay.ts` (`createScreenRelay`), teste `screen/relay.test.ts` |
| Rotas HTTP                                              | `apps/server/src/screen-routes.ts`, teste `screen-routes.test.ts`                     |
| Runner (Go)                                             | `runner/protocol_v11_test.go`, `runner/screen_emit_test.go`                           |

## Requisitos

**R1 (R1/A32) Banco.** Uma migração `0036_passo10_navegador_desktop` (gerada por `bun run db:generate`, sem diff
depois) com: `agents.browser_enabled/desktop_enabled/browser_profile_reset_at`; `agent_browser_domains`;
`agent_desktop_apps`; `screen_sessions` com os dois índices únicos parciais; `profile_deletions`; `run_evidence`
(com `seq`, único `(run_id, kind, seq)`; a numeração de browser e desktop é independente) e
`agent_run_steps.evidence_id` (única FK) + `screenshot` no check de `kind`; `approvals.decider_scope`/`validity`
com checks; `agent_runs_status_check` com `waiting_human` mantendo `waiting_agents`; dados: `mcp_servers.preset_key
= 'playwright-mcp'` → `null`. **Acréscimos aditivos** (necessários ao contrato, fora da lista A32): `machines.
capabilities jsonb` (último `hello.capabilities`/`screen.permissions`, lido pelo engine para ligar `turn.desktop`)
e `run_human_help(id, org_id, run_id, agent_id, motivo, status pending|resolved|cancelled|timeout, requested_at,
expires_at, resolved_at, delivered_at)` (uma pendente por run: índice único parcial), que carrega o R7.

**R2 (R2) Sessões.** `createScreenService`: `ensureBrowserSession` (reaproveita a ativa do agente),
`startDesktopSession` (409 `desktop_machine_busy` se outra sessão de desktop ativa na máquina; uma por
(agente,tipo)), `endSession`/`endRunSessions` (idempotentes; gravam `end_reason` do mapa R2, publicam
`*.session.ended`; sessão de desktop encerrada nega as aprovações de desktop pendentes via `denyApprovals`),
`sweep` (a cada 30 s no runtime: `expires_at` vencido → `expired`; run terminal → `run_ended`; máquina offline há

> 60 s → `runner_lost`). A sessão **sobrevive** a `waiting_*` e termina só com o `run`.

**R3 (R3) Aprovações.** Ferramenta de gateway `yard_request_approval {tool_name, input}` para `desktop_session`,
`desktop_dangerous`, `browser_navigate`, `browser_submit` (outros nomes → erro). Reaproveita a tabela `approvals`
do passo 2: `expires_at = +10 min`, `decider_scope` `owner` (desktop) ou `channel` (navegador), `validity` fora de
`input`/`actionHash`; resposta `content` = JSON `{status:'approved'|'approval_pending'|'denied'|'expired',
approvalId?}`; `approved` consome a decisão uma vez (`executed_at`); desktop **nunca** reaproveita por hash;
`browser_navigate` aprovado vale para o host exato nesta execução (`turn.browser.approvedDomains`). `input` de
`desktop_session` com `requestedReason` truncado em 200 sem `Cc`/`Cf`. `decideApproval` ganha `validity`:
`desktop_*` só dono (`Forbidden`, na rota 403 `not_owner`), `validity` obrigatória só ao aprovar `desktop_session`
(`ValidationError` nos demais casos), `rememberRule` em desktop/navegador é `ValidationError`, `desktop_disabled`
(`Conflict`) com o agente desligado e `desktop_machine_busy` (`Conflict`, aprovação vira `denied`) com a máquina
ocupada. Aprovar `desktop_session` cria a sessão (R2) na mesma transação. Linhas entregues na retomada conforme a
tabela do contrato R3 (`collectDeliveries`).

**R4 (R7/A30) Ajuda humana.** `request_human_help {motivo 1–500}` listada com navegador **ou** desktop ligado;
retorna `{status:'waiting_human'}` na hora e grava `run_human_help`; ao fim do turno a execução vai a
`waiting_human` (CAS). `resolveHelp` (`resolved` → `waiting_human → queued` + retomada com a linha "A pessoa
devolveu o controle."; `cancelled`; `timeout`). `expireHelps` (worker): 30 min → run `failed` com
`error_code='help_timeout'` e `run_ended` na sessão. `recoverStaleRuns` ignora `waiting_human`.

**R5 (R4a/A31) Status e catálogo.** `RunDTO.status`, `isActive`/`isTerminal`, cancelamento e `agents.ts` conhecem
`waiting_human`. O preset `playwright-mcp` sai do catálogo (`GET connectors/catalog` não o lista; install → 404
`preset_not_found`).

**R6 (R15/A20) Protocolo v11.** `PROTOCOL_VERSION=11` (TS e Go). `hello.capabilities` obrigatório (`browser`,
`desktop`); hello v10 → fechamento 1008. Frames novos no schema JSON, tipos TS regenerados, README atualizado;
`turn.browser`/`turn.desktop` no schema e **sempre preenchidos** pelo servidor (o hub completa `enabled:false`
quando ausentes). `mcp.result.images` e `evidence.stored` com `kind`.

**R7 (R16/A21–A22) Configuração.** `GET/PATCH /agents/:id/browser-desktop`, `PUT …/browser-domains`,
`PUT …/desktop-apps`, `POST …/browser-profile/reset`, `GET /machines/:id/permissions`,
`POST …/permissions/recheck` (só dono altera: 403 `not_owner`); domínios minúsculos sem esquema/porta/caminho,
máx. 100, sufixo público → 400 `invalid_domain`; apps máx. 50; desktop em máquina não-macOS → 400
`desktop_unsupported_platform`; ligar sem permissão → `warnings`. Desligar encerra sessões (`disabled`) e nega
aprovações de desktop. Reset de perfil: 409 `browser_session_active`/`runner_offline`/`reset_in_progress`; excluir
agente grava `profile_deletions` se a máquina estiver off-line.

**R8 (R11b/R12/A27–A28) Relay.** `createScreenRelay` (em memória): máx. 4 espectadores por sessão; frames de
navegador a quem vê a conversa, de **desktop** só a dono, quem iniciou e controlador; `placeholder:'sensitive_focus'`
entregue como marcador a todos exceto ao controlador; `data` > 273068 → descartado (`screen_frame_dropped`);
`take`/`release` por sessão pelo dono ou quem iniciou (`not_owner_or_starter`), um controlador (409
`screen_control_taken`), perda do WS do controlador por > 30 s devolve (`auto:true`); `screen.input` só com controle
humano, encaminhado ao runner, **nunca** persistido, logado nem publicado; erro de validação registra só `kind` e
tamanho.

**R9 (R4/A33) Evidência.** `EVIDENCE_DIR`/`DATA_DIR` em `env.ts`; `storeEvidence` grava
`EVIDENCE_DIR/<orgId>/<runId>/<kind>-<seq>.jpg` (o nome inclui o `kind` porque as numerações são independentes),
insere `run_evidence` e o passo `screenshot`; limites 1 MiB/50 por run/500 MiB por org → `evidence_limit`; hub
responde `evidence.stored`; `purgeEvidence` apaga > 30 dias; `getEvidence` devolve `hidden:true` sem imagem de
desktop a quem não é dono/iniciador/controlador. O hub aceita `evidence.upload` e `mcp.result.images`.

**R10 (R10/R6a) Turno e prompt.** `buildScreenTurn` preenche `turn.browser` (ligado, domínios, `approvedDomains` da
execução) e `turn.desktop` (ligado só com macOS e as duas permissões `granted`, apps, `session` viva com
`grantedAt`/`expiresAt` e `validity`); o system prompt com navegador ganha a frase do R10. `screen.started` cria a
sessão de navegador (também no primeiro `mcp.call browser_*`).

**R11 (runner Go).** `protocolVersion=11`; `hello.capabilities` de `browserManager.Capabilities()` e
`desktopManager.Capabilities()`; `screen.started` ao abrir a sessão de navegador; `evidence.upload` com o JPEG de
evidência do navegador.

## Critérios de aceite → testes

| ID            | Critério                                                                                   | Teste                                                                                |
| ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| A20           | Round-trip v11 TS/Go; `capabilities` obrigatório; v10 → 1008                               | `index.test.ts` "A20", `hub.screen.test.ts` "A20", `protocol_v11_test.go`            |
| A21           | Sem flags, turno com `enabled:false` (hub completa o ausente)                              | `screen-turn.test.ts` "A21"                                                          |
| A22           | PATCH/domínios (PSL)/apps/reset só dono                                                    | `screen-routes.test.ts` "A22"                                                        |
| A23           | Só dono decide desktop, 10 min, `validity`, `rememberRule`, `.strict()`, `requestedReason` | `gateway/screen.test.ts` "A23", `screen-routes.test.ts` "A23"                        |
| A24           | Pedido → `waiting_approval` → decisão → `queued` → linha da tabela R3                      | `gateway/screen.test.ts` "A24"                                                       |
| A25           | `desktop_machine_busy` no pedido; unicidade por (agente,tipo)/máquina                      | `gateway/screen.test.ts`/`screen.test.ts` "A25"                                      |
| A26           | Sessões com `end_reason`; varredura 30 s; sobrevive a `waiting_*`                          | `screen.test.ts` "A26"                                                               |
| A27           | Frames/evidência de desktop só a dono/iniciador/controlador; marcador sensível             | `screen/relay.test.ts` "A27", `screen.test.ts` "A27"                                 |
| A28           | Sigilo de `screen.input` com espiões                                                       | `screen/relay.test.ts` "A28"                                                         |
| A29           | Parar/desligar/revogar/fim do run negam aprovações; `desktop_disabled`                     | `screen.test.ts`, `gateway/screen.test.ts` "A29"                                     |
| A30           | Ajuda: na hora, `waiting_human`, `resolved`→`queued`, 30 min → `help_timeout`              | `gateway/screen.test.ts` "A30"                                                       |
| A31           | Catálogo sem Playwright; `preset_key` nulo                                                 | `passo10.test.ts` "A31", `engine catalog.test.ts`, `screen-routes.test.ts` "A31"     |
| A32           | Migrações aditivas sobre base do passo 9                                                   | `passo10.test.ts` "A32"                                                              |
| A33/A33b/A33c | Evidência e limites; máquina ocupada na decisão → 409; sessão criada em `screen.started`   | `screen.test.ts` "A33", `gateway/screen.test.ts` "A33b", `hub.screen.test.ts` "A33c" |

## Notas de implementação (ajustes feitos durante a fatia)

- Acréscimos aditivos à migração além de A32: `machines.capabilities`, `run_human_help`, `approvals.system_reason`
  (motivo do cancelamento pelo sistema, entregue como "Cancelado: <motivo>.") e `run_evidence.seq`.
- Arquivo de evidência no servidor: `EVIDENCE_DIR/<orgId>/<runId>/<kind>-<seq>.jpg` (o contrato dizia `<seq>.jpg`; as
  numerações de navegador e desktop são independentes).
- Sufixo público (`invalid_domain`): dependência `tldts` (Public Suffix List completa, inclui `github.io`).
- Hora de "válida até" na linha de retomada do desktop usa `America/Sao_Paulo`.
- Turnos `verify` não recebem navegador nem desktop (o hub completa `enabled:false`).
- Eventos de realtime viajam como `screen.event` (`browser|desktop.session.started|ended`, `browser.help.requested|
  resolved`, `screen.control.changed`, `screen.permissions.changed`); `desktop.*` e permissões vão a toda a organização
  (a barra fixa aparece em todas as telas), os demais à conversa/tarefa da execução.
- Adiado: `mcp.result.images` (a imagem chega por `evidence.upload`), `approvedApps` preenchido, pasta de evidência
  por tarefa em `turn.addDirs` do verificador, limite de `screen.input` entre processos, UI (fatia 04).

## Fatia 04 complementos

- **R12 (`canControl` e `startedByMemberId`).** `loadRun` (`RunDTO.startedByMemberId`) expõe o membro que iniciou a execução usando a mesma regra de `viewerRoles` (`task.createdByMemberId ?? task.assigneeMemberId` em tarefa, ou `trigger.authorMemberId` em conversa). `GET /runs/:runId/screen` inclui `canControl: roles.isOwner || roles.isStarter`, reusando exatamente a checagem aplicada em `control` e `stop`. A web (`ChannelPage`, `TaskPanel`, `ScreenPanel`) usa esses campos em vez da heurística local.
- **R13 (passos `screenshot`).** `GET /tasks/:taskId/runs` e `GET /channels/:channelId/messages` incluem passos `screenshot` de `agent_run_steps` (contando também como passo visível na filtragem de execuções silenciosas), com `data` (`{kind, seq}`), `evidenceId` e `hidden`. Quando `data.kind === 'desktop'`, aplica a regra de visibilidade de desktop (dono, quem iniciou a execução ou controlador ativo da sessão de desktop); para os demais espectadores, devolve `hidden: true` e `evidenceId: null`.
- **A45.** `RunDTO.startedByMemberId` e `GET /runs/:runId/screen` `canControl` refletem dono/iniciador em conversa e em tarefa; a web usa `startedByMemberId`/`canControl` sem heurística local.
- **A46.** `GET /tasks/:taskId/runs` e `GET /channels/:channelId/messages` devolvem passos `screenshot` com `evidenceId` para navegador e para desktop quando permitido (dono, iniciador ou controlador), e com `hidden: true` + `evidenceId: null` para outro membro.
