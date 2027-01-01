# Estado da sessão autônoma (handoff vivo)

Branch de trabalho: `claude/conversas-entre-agentes` desde 21/12/2026 (contém a `claude/eager-tesla-ab5qmm`; nunca a
main). Atualizar a cada marco.

## Decisões do dono (11/12/2026)

- Meta: produto "100x melhor" em feature e design; trabalho autônomo, sem pedir autorização a cada passo.
- Prioridades: confiabilidade do término, design/UX do chat e novas funcionalidades (dívida/verificação fica por último).
- Caso de uso: cada pessoa configura os próprios agentes e objetivos.
- Liberdade total para mudar arquitetura e visual (divergências de design registradas em `docs/design/`).
- Processo: SDD (spec em `docs/specs/passo-N/` com R/A) + TDD (`test:` antes de `feat:`, teste cita o critério).
- Fora de escopo: app nativo, Drive, e-mail, importação de outros apps. PT-BR e EN-US. Só self-host.
- `agentes-chat/` é só leitura (AGPL), nunca copiar.

## Fluxo de engenharia (16/12/2026)

- Adotado com `agent-engineering:setup-project`: entrada em `AGENTS.md` (importada por `CLAUDE.md`), guia em `docs/agent-engineering.md` com fontes, verificação, roteamento de skills e registro de adoção.
- Este arquivo é a fonte da próxima fatia: ler ao retomar e atualizar a cada marco. A fila está em "Estado para a próxima sessão", no fim.
- Propostos, sem decisão: glossário, ADRs e CI.

## Contexto

- Manter o contexto da sessão abaixo de 35%; salvar estado aqui e na memória a cada marco.

## Baseline verificado

- `bun install` e `bun run typecheck`: ok. `go test ./...` no runner: ok.
- Suíte TS (container lento): db 36, server 237, engine 351 + 1 falha, web 1100 + 1 falha. As duas falhas são de tempo: engine `A7: inicia sessão nova…` estoura 5s (passa com `--timeout 30000`); web `Toast > aparece em região de status…` falha por tempo. Runner (Go): ok.

## Feito

- `docs/fluxo-implementacao.md` cita `main`.
- Passo 11 · fatia 1 (objetivos do agente; spec em `docs/specs/passo-11/01-objetivos-do-agente.md`): tabela `agent_goals` (migração 0041), módulo `packages/engine/src/agent-goals.ts`, bloco "Objetivos ativos" no prompt (`execute-run.ts`), rotas `/agents/:id/goals` (só owner escreve). Testes A1–A6 verdes. A aba web (A7–A10) está com subagente.
- Nota: snapshots do drizzle estavam defasados (0039/0040 à mão); `bun run generate` inclui tabelas já existentes, então a 0041 foi reescrita à mão só com `agent_goals`.

## Pendências herdadas

- Validar em execução real: guarda do sandbox (`execute-run.ts`) e regra anti-URL em `WORK_RULES`.
- Verificar navegador interno do agente (commit 8104c9e).
- Isolamento no Linux (usuário por agente, cgroups) não feito.

## Fatia 3 concluída (12/12/2026, dono por pessoa)

- Spec `docs/specs/passo-11/03-dono-por-pessoa.md` com a classificação dos 52 usos de `requireOwner`: 13 do agente (viram `canManageAgent`), 39 da org (seguem `requireOwner`).
- Migração 0043 (`owner_member_id`, FK composta com a org) escrita à mão, sem snapshot.
- `canManageAgent` vale para owner da org ou dono do agente. Reatribuição só pelo owner da org (`PATCH /agents/:agentId/owner`).
- Verde: db 2/0, server app.test 124/0, screen-routes 15/0, permissões 3/0, web objetivos 11/0, typecheck da raiz.
- Engine completo: 361/0 na rodada de fatia 2. Rodada de confirmação no HEAD em andamento (engine3.log).
- Pendências fechadas (12/12): FK composta no schema (`a75cf39`), teste do criador como dono (`0834cc4`), suítes no HEAD: engine 361/0, server 244/0, typecheck ok (`da87691`). Biome antigo em 3 arquivos segue sem reformatar.
- Pendências originais desta fatia (históricas):
  - A FK composta só existe na SQL; `schema.ts` não a declara. Vale alinhar antes de um `drizzle generate`.
  - Criação de agente grava o criador como dono, mas nenhum teste cobre o campo.
  - Biome reclama de formatação em `schema.ts`, `screen-routes.ts` e `AgentGoalsTab.tsx` (já existia).

## Fatia 1 e 2 concluídas (11/12/2026)

- Fatia 1 (objetivos do agente): banco, engine, prompt, rotas e aba web (`AgentGoalsTab`, 7 testes). Suítes: server 238/0 verde; engine 350/5 na primeira rodada (falhas de gateway em estado intermediário), depois gateway 73/0 no HEAD.
- Fatia 2 (progresso do objetivo, spec `docs/specs/passo-11/02-progresso-do-objetivo.md`): coluna `progress` 0–100 com CHECK (migração 0042, journal à mão, sem snapshot), `update_goal` anunciada fora de `verify`, bloco de prompt com id e %, PATCH aceita `progress`, aba web edita progresso (owner). A1–A7 verdes.
- Realtime dos objetivos segue fora de escopo.
- Pendente: confirmar suíte completa do engine no HEAD (rodada em segundo plano); o web completo não foi rodado após a fatia 2.

## Design do chat · fatia 1 (12/12/2026, barra offline)

- Spec `docs/specs/passo-12/01-barra-offline.md`. Lacuna real: a barra usava "máquina" (wireframe 05 diz "computador") e não tinha botão "Ver agente", embora a chave existisse.
- Feito: texto PT-BR e EN-US igual ao wireframe; botão "Ver agente" leva ao agente offline na aba Agentes. A1–A3 verdes em `channelView.test.tsx` (10/0).
- Conferido e já implementado, sem mudança: estado vazio e estado de erro do canal.
- Fora desta fatia: "Tentar de novo" da falha de run e "Ver log" (exigem API de reexecução e logs; backend).

## Auditoria de design do chat (wireframe 05, 12/12)

- Sem fatia nova: conferidos os estados do wireframe 05 contra o código web. Já existem: cartão de pergunta com resposta e autor (`QuestionCard`), cartão de aprovação com `detail` completo e expansão (`ApprovalCard`), estado de falha com motivo legível (`runErrorText`), estado vazio do canal (`channelEmptyTitle`), toasts de 5 s não bloqueantes, e a barra offline do canal (passo 12 · 01).
- Lacunas que restam não são de web: "Tentar de novo" e "Ver log" (falha de run) dependem de API de reexecução e de logs; "Diretório / Motivo / Risco" do cartão de aprovação dependem de campos novos no `ApprovalDTO` (protocolo e engine).
- Próxima frente de design precisa dessas APIs ou de uma superfície ainda não auditada.

## Passo 12 · 03 concluído (contexto no cartão de aprovação)

- Spec `docs/specs/passo-12/03-aprovacao-contexto.md`. `ApprovalDTO` ganhou `directory` (absoluto, ou `null`), `reason` (vem de `Evaluation.message`) e `risk` (`low`|`medium`|`high`; Bash = high, demais = medium). Migração 0044 com colunas nullable; journal à mão, sem snapshot.
- Cartão web mostra "Diretório / Motivo / Risco" só quando o campo existe. Sem CSS próprio para `.ay-card-context` ainda.
- Verde: engine 365/0, db 42/0, server 245/0, web 1117/0, typecheck da raiz.
- Dívidas novas: biome já falhava no commit base (não reformatado); `.ay-card-context` sem estilo.

## Passo 12 · 04 concluído (falha de run: "Tentar de novo" e "Ver log")

- Spec `docs/specs/passo-12/04-falha-de-run.md`. `retryRun` no engine; rotas de reexecução e de log no servidor; botões na web (A1–A8).
- Fora desta fatia: reexecução de runs de tarefa e de filhas de delegação (devolvem `task_run`; exigem reconciliar a árvore). "Ver log" mostra código, mensagem e passos de erro; a transcrição e os passos de ferramenta não são expostos.
- Após "Tentar de novo" a UI só atualiza quando o worker publica o próximo evento.
- Verde: engine 367/1 (A7 de tempo, passa com `--timeout 30000`); server 247/0; web 1119/1 (Toast de tempo, passa isolado); typecheck da raiz.
- Não validado: sandbox real e anti-URL.

## Próximos passos

1. Término confiável (spec 04) fechado: A1, A2 e A4 já cobertos; A3 ganhou teste que passou no primeiro run. Anti-URL (A5) sem teste de comportamento (depende do modelo). Sandbox real não validado aqui.
2. Design do chat: a auditoria do wireframe 05 (da693d0) não achou lacuna só de web. Próximo passo de design depende de decisão de protocolo: (a) botão "Tentar de novo" e "Ver log" da falha de run (API de reexecução e de logs); (b) campos "Diretório / Motivo / Risco" no ApprovalDTO (protocolo e engine). FORMATO DECIDIDO pelo dono (12/12/2026): `ApprovalDTO` ganha três campos: `directory` (string, caminho absoluto), `reason` (texto curto livre) e `risk` (enum `low` | `medium` | `high`). Próxima sessão: implementar em TDD (spec nova docs/specs/passo-12/03-aprovacao-contexto.md, teste `test:` antes de `feat:`), começando pelo protocolo e pelo engine, depois o cartão web. Campos devem ser opcionais no banco até o engine preencher, para não quebrar aprovações antigas.
3. Dívidas: biome em schema.ts, screen-routes.ts e AgentGoalsTab.tsx; realtime dos objetivos; criação de agente (dono) já coberta.

## Estado para a próxima sessão (12/12/2026, contexto ~40%, passou do limite de 35%)

- Branch: `claude/eager-tesla-ab5qmm`, sincronizada com o remoto, árvore limpa.
- Concluído: fatias 1 a 3 do passo 11; término confiável (spec 04); barra offline do canal (passo 12 · 01); auditoria do wireframe 05 (da693d0).
- Abertos, nesta ordem: (1) reexecução de runs de tarefa e de filhas de delegação; (2) log completo (transcrição e passos de ferramenta); (3) biome nos três arquivos antigos; (4) realtime dos objetivos e da UI após reexecução; (5) estilo do `.ay-card-context`.
- Feito nesta sessão: campos do ApprovalDTO (passo 12 · 03) e "Tentar de novo" e "Ver log" (passo 12 · 04). Commit atual no remoto: 85c2fbc.
- Não validado: navegação real do botão "Ver agente" no navegador; anti-URL depende do modelo.
- Processo: SDD (spec com R e A em docs/specs/passo-N/) e TDD (`test:` antes de `feat:`), commits em português, push na própria branch.

## Linear (fonte das tarefas desde 16/12/2026)

As tarefas vivem no projeto "Agents Yard" do Linear (time GUI). Concluído: GUI-2 (objetivos do agente, sub-issues GUI-6 a GUI-10), GUI-3, GUI-4, GUI-5, GUI-11 (progresso dos objetivos, fatia 2) e GUI-12 (dono por pessoa, fatia 3). Em aberto, rótulo `claude`: GUI-13 (término confiável: sandbox coberto, falta teste de comportamento do anti-URL), GUI-14 (navegador interno), GUI-15 (isolamento Linux), GUI-16 (testes lentos), GUI-17 (design e UX, passo 12 em andamento). Pegar a próxima pelo Linear e atualizar o status ao concluir; este arquivo guarda só o contexto técnico. Os blocos de estado acima, de 12/12, descrevem o que já foi entregue.

Backlog ampliado em 16/12/2026 (meta: melhor versão do produto, 100% de autonomia, redesign liberado): GUI-23 motion, GUI-24 presença viva dos agentes, GUI-25 linha do tempo ao vivo, GUI-26 paleta de comandos, GUI-27 onboarding e templates, GUI-28 "Meu dia", GUI-29 realtime dos objetivos, GUI-30 custo e orçamento, GUI-31 busca semântica, GUI-32 PWA completa, GUI-33 reexecução de tarefa e delegação, GUI-34 E2E Playwright e regressão visual. Ordem sugerida: GUI-34 primeiro (rede de segurança), depois GUI-23 a GUI-25 (design e motion), GUI-27 e GUI-28 (features centrais), e o resto.

## Redesign do zero (GUI-35, iniciado 16/12/2026)

- Autorização do dono: refazer a interface do zero; `docs/design/` e `design/` são evidência e anti-referência. Usar a skill `impeccable` (contexto em `apps/web`; PRODUCT.md criado na raiz com as respostas do dono: usuário "qualquer pessoa, produto pago no futuro", diferencial "entrega que termina de verdade + agente com computador próprio", nome provisório, PT-BR e EN-US).
- Rodando em paralelo: GUI-34 (E2E Playwright) num worktree por subagente; direção de design (DESIGN.md, tokens, motion) por subagente com a skill `impeccable`.
- Ao retomar: checar `git log`, o Linear (GUI-34, GUI-35) e se DESIGN.md existe.

## Estado em 16/12/2026 (E2E e redesign integrados)

- GUI-34 concluído: `bun run e2e` (Playwright, Postgres real temporário na porta 54329, API :3000, web :5173; 7 testes, ~13 s) passa contra a UI redesenhada. Spec em `docs/specs/passo-13/01-suite-e2e.md` (A1–A5), guia em `e2e/README.md`. Seletores só por papel e rótulo. Ainda fora do `bun run test`, do CI e do `lint`; sem runner conectado, respostas de agente não são testadas.
- O E2E achou 3 bugs reais, já corrigidos: DELETE de objetivo e de regra devolvia 415 (web envia sem content-type); o evento `agent.updated` apagava `canManage` no cache; `POST /agents` não devolvia `canManage`.
- GUI-35 (redesign "A Linha"): `DESIGN.md`, tokens e as telas canal, aprovação e Objetivos aplicadas (commits `9cf1224` a `92709fd`). Falta migrar rotinas, configurações, skills, conexões, arquivos e tela do agente (`pages.css`, `settings.css`, `routines.css`, `skills.css`, `connections.css`, `files.css`, `screen.css`), tema do sistema como padrão, remover aliases legados, finish review da skill, e corrigir cortes de texto (cabeçalho do canal no celular, abas do painel direito). Aba Objetivos no celular não verificada.
- Modo demo do web sem Postgres: `cd apps/web && VITE_FAKE=1 VITE_FAKE_DEMO=1 bunx vite`.
- Aprendizado: worktree de subagente pode vir de base desatualizada; conferir o commit antes de começar.

## Fila do Linear (sessões de 17/12/2026; a sexta entregou a GUI-17)

Pedido do dono: trabalhar as issues com rótulo `claude` nesta ordem: GUI-16, GUI-13, GUI-14, GUI-33, GUI-29,
GUI-15, GUI-17, GUI-23, GUI-24, GUI-25, GUI-26, GUI-27, GUI-28, GUI-30, GUI-31, GUI-32, GUI-36. Para cada uma: ler a
issue e os comentários, criar branch própria a partir de `claude/eager-tesla-ab5qmm`, SDD + TDD, rodar os
testes, abrir PR em rascunho com base `claude/eager-tesla-ab5qmm`, comentar o link na issue, mover para
In Progress ao começar e In Review ao abrir o PR. Não fazer merge.

Feito nesta sessão:

- GUI-16 (In Review): PR #1, branch `claude/gui-16-testes-lentos`. A7 do engine virou `it.each` por cenário;
  o Toast usa relógio falso. Spec `docs/specs/estabilidade/01-testes-lentos.md`. Engine 372/0, web 1119/0.
- GUI-13 (In Review): PR #2, branch `claude/gui-13-termino-confiavel`. Guarda contra URL inventada no gateway
  (`gateway/url-guard.ts`): host não citado pela pessoa vira `risk = 'high'` com aviso no `reason`. Spec
  `docs/specs/passo-11/05-anti-url.md`. Continua aberto: validar com modelo e runner reais (sem chave aqui).

- GUI-14 (In Review): PR #3, branch `claude/gui-14-navegador-interno`. Verificado de ponta a ponta:
  servidor, runner, Chromium real e painel Tela. Roteiro `bun e2e/browser/verify.ts` (CLI falso no lugar do
  Claude, página em 127.0.0.1, aprovação pela web). Capturas em `docs/verificacao/gui-14/`. Spec
  `docs/specs/passo-10/06-verificacao-ponta-a-ponta.md`. Runner ganhou `RUNNER_DEV_BROWSER_LOOPBACK=1`
  (só dev) e o proxy anti-SSRF deixou de liberar rede privada por DNS quando o loopback está liberado.
  Achados: (a) barra de endereço corta a URL no painel embutido (largura); (b) "Assumir controle" já abre
  a tela cheia, e o controle continua após recarregar a página; (c) o driver fixado (playwright 1.57.0)
  espera o Chromium 1200 e o `browser-install` baixa de CDNs bloqueadas aqui. Página pública pela
  internet não foi testada (rede do ambiente). Go 61 s verde com `BROWSER_E2E=1`.

- GUI-33 (In Review): PR #4, branch `claude/gui-33-reexecucao-tarefa`. `retryRun` reexecuta a mesma run
  de tarefa ou de verificação (reabre a tarefa bloqueada por `run_failed`, evento `unblocked`) e filhas de
  delegação com o pai em `waiting_agents`. Códigos novos: `task_not_blocked`, `parent_not_waiting` (409).
  `GET /runs/:id/log` ganhou `transcript` (texto e ferramentas, sem o prompt), e "Ver log" na web mostra isso.
  Spec `docs/specs/passo-12/05-reexecucao-tarefa-e-delegacao.md`. Engine 373/0, server 251/0, web 1120/1
  (Toast, corrigido na GUI-16). Ainda não existe orçamento em dinheiro (GUI-30).

- GUI-29 (In Review, sessão 4 de 17/12): PR #5, branch `claude/gui-29-realtime-objetivos`. Evento novo
  `agent.goal.updated` (só ids), publicado pelas rotas de objetivo (no lugar de `agent.updated`) e por
  `update_goal`; a web revalida só `agentGoals` do agente. `retryRun` publica `run.updated` após o commit.
  Spec `docs/specs/passo-12/06-realtime-objetivos-e-reexecucao.md`. E2E novo com duas abas
  (`e2e/tests/objetivos-realtime.spec.ts`, Postgres real) passa. Engine 369/1, server 251/1, web 1123/1
  (as três falhas de tempo conhecidas). Conflito pequeno esperado com o PR #4 no `retryRun`.

- GUI-15 (In Review, sessão 5 de 17/12): PR #6, branch `claude/gui-15-isolamento-linux`. Modo opcional
  `RUNNER_ISOLATION=linux`: uid por agente e gid por organização (sem `/etc/passwd`, ids em
  `<RUNNER_HOME>/isolation/ids.json`), cgroup v2 `agents/a-<uid>/t-<n>` com memória, processos e CPU,
  `CgroupFD` no início e `cgroup.kill` no fim, `HOME`/`TMPDIR` próprios, pastas ajustadas por descritor
  (`openat` + `O_NOFOLLOW`) e migração na partida. Falha fechada (exige root e cgroup v2; escape
  `RUNNER_ISOLATION_CGROUPS=off`). Spec `docs/specs/passo-14/01-isolamento-linux.md`. Go verde; troca de
  uid testada de verdade como root. Não validado: limites reais (container só tem cgroup v1) e o
  bubblewrap do Claude Code com uid sem entrada em `/etc/passwd`. Fora: ACL padrão para edição entre
  colegas, quota de disco/rede, navegador/desktop e broker de CLIs seguem como root.

- GUI-17 (In Review, sessão 6 de 17/12): PR #7, branch `claude/gui-17-design-chat`. Feita só sobre as
  superfícies do chat (decisão anterior, GUI-35 ainda aberta). Relatório `docs/design/auditoria-chat-gui-17.md`
  (impeccable, 14/20, esperado 17/20), spec `docs/specs/passo-12/07-auditoria-design-chat.md` (A1–A10).
  Corrigido: título do canal corta com reticências no celular, campos com 16px (sem zoom no iOS), alvos de
  44px, alerta quando "Tentar de novo" ou o log falham, botão "Ver o que aconteceu" com `aria-expanded`,
  foco no menu da mensagem, ícones lucide no lugar de glifos, só a última mensagem anima. Web 1130/1 (Toast).
  Não verificado renderizado: o Chromium não baixa neste ambiente (CDN bloqueada). Fora: telas que a GUI-35
  ainda vai migrar e os três avisos do `impeccable detect` (fontes 24/40px e raio 18px).

- GUI-23 (In Review, sessão 7 de 17/12): PR #8, branch `claude/gui-23-motion`. Sistema de motion só com
  tokens (`--ay-dur-exit` e `--ay-ease-in` novos; `--ay-dur-enter` 320 → 240 ms), nada acima de 300 ms em
  ações frequentes, toast com saída (`leaving`, `TOAST_EXIT_MS` = 160, total segue 5 s), barra de progresso
  com transição, `ay-check` em caixa de seleção e opção, movimento reduzido zera transições também.
  Listas longas: só a última mensagem anima (mesmo trecho do PR #7) e cartões a partir do 13º não animam;
  medido com `apps/web/scripts/measure-motion.ts` (500 → 1 e 500 → 12). Doc `docs/design/motion.md`, spec
  `docs/specs/passo-12/08-sistema-de-motion.md`. Web 1128/1 (Toast de tempo). Fora: saída animada de modais.

- GUI-24 (In Review, sessão 8 de 17/12): PR #9, branch `claude/gui-24-presenca-viva`. Spec
  `docs/specs/passo-12/09-presenca-viva.md` (A1–A16). `AgentDTO.activity` ganhou `detail`
  (`queued|thinking|tool|approval|question|agents|blocked`), `tool` e `channelId` (opcionais; `state` igual).
  Tarefa atribuída em `blocked` sem run aberta vira `waiting/blocked`. `redactActivity` tira `taskId`/`tool`
  de quem não vê a tarefa e `channelId`/`tool` de quem não vê o canal (REST e WebSocket). `agent.activity`
  sai também em `tool_call`/`tool_result` (`publishStepActivity`). Web: `chat/liveState.ts` +
  `components/LivePresence.tsx`; lateral, cabeçalho (DM e pilha), mensagens (`waiting_human` → bloqueado),
  perfil e cartão. Bloqueado: clique na lateral e botão "Ver pedido de ajuda" levam à tarefa ou ao canal.
  Ponto com forma por estado; movimento reduzido desliga. A16: o barramento (`withTaskAgentActivity`)
  publica `agent.activity` do agente atribuído quando sai `task.updated` (bloqueio e desbloqueio em tempo
  real; na reatribuição o agente antigo não é avisado). Engine 373/1 (A7 de tempo), server 254/0,
  web 1139/1 (Toast). Não verificado renderizado no navegador. Servidor antigo (sem `detail`) mantém os
  rótulos antigos.

- GUI-25 (In Review, sessão 8 de 17/12): PR #10, branch `claude/gui-25-linha-do-tempo`. Spec
  `docs/specs/passo-12/10-linha-do-tempo-ao-vivo.md` (A1–A13). Modelo `apps/web/src/chat/timeline.ts` e
  componente `RunTimeline.tsx` (só web; servidor e engine sem mudança). Últimos 8 passos + "Mostrar N passos
  anteriores", altura fixa por passo e esqueleto da mesma altura (sem salto), só o passo mais novo anima
  (160 ms), um `role="status"` anuncia o passo atual. Visibilidade pelo `followUp` da tarefa (herdado de
  `defaultFollowUp`); conversa sem tarefa é sempre ao vivo. "Ver log" usa o mesmo componente;
  `RunLogDTO.transcript` opcional no formato do PR #4 (a transcrição só aparece quando o PR #4 entrar).
  Run terminada fecha em "N passos" (teste 6.05 ajustado). Medição `apps/web/scripts/measure-timeline.tsx`:
  500 passos → 8 linhas no DOM. Web 1138/1 (Toast). Fora: `TaskActivity` segue com `StepsList`; saída
  completa das ferramentas ao vivo (o passo só traz a primeira linha). Não verificado no navegador.
- GUI-26 (In Review, sessão 9 de 17/12): PR #11, branch `claude/gui-26-paleta-de-comandos`. Spec
  `docs/specs/passo-12/11-paleta-de-comandos.md` (A1–A11). Servidor: `apps/server/src/search.ts` +
  `GET /orgs/:orgId/search?q=&limit=` (ILIKE com `%`/`_`/`\` escapados, mensagens só de canais/DMs em que a
  pessoa é membro, tarefas pela regra de `listTasks`, agentes não apagados; trecho de 40/80 caracteres;
  limite 5 por grupo, máx. 20; menos de 2 caracteres → vazio) e `GET /orgs/:orgId/approvals/pending`
  (pendentes que a pessoa pode decidir; subconjunto da regra do gateway, sem o caminho "vê a tarefa").
  Web: paleta com grupos (Ações, Canais, Agentes, Times, Tarefas, Páginas, Mensagens), `role="group"`,
  `role="status"` com a contagem, `<mark>` no termo, busca do servidor com debounce de 200 ms (resposta velha
  descartada, falha vira aviso), ações (novo agente/time só dono, nova tarefa via `/tasks?new=1`, novo canal,
  nova DM, tema, "Revisar pedido" → canal), páginas e abas de Configurações, folha de atalhos com `?`.
  Textos em `i18n/passo12palette.ts`. Server 252/1 (seed de tempo; passa com `--timeout 30000`),
  web 1133/1 (Toast). Fora: pausar/retomar agente (não existe no produto), aprovar direto pela paleta
  (decisão: o cartão com risco continua sendo o lugar), link para uma mensagem, acento-insensível, busca
  semântica (GUI-31). Não verificado no navegador.
- GUI-27 (In Review, sessão 9 de 17/12): PR #12, branch `claude/gui-27-onboarding-templates`. Spec
  `docs/specs/passo-12/12-onboarding-e-templates.md` (A1–A13). Só web (servidor e engine sem mudança).
  Catálogo bilíngue `apps/web/src/onboarding/templates.ts` (Dev, Conteúdo e redes, Atendimento, Pessoal):
  instruções, ferramentas nativas, regras e objetivos; o conteúdo segue a língua da interface na escolha;
  nenhum template pede segredo (teste); handle único (`dev_2`…). `TemplatePickerModal`: escolher → revisar e
  criar (3 passos com o botão "Começar com um template"), tudo editável; "Começar do zero" abre o assistente
  antigo (intocado); `?new=template`. Cria pelas rotas existentes (`POST /agents` com `tools`, depois uma regra
  e um objetivo por vez); não atômico: falha parcial avisa a contagem, `handle_taken` fica na revisão.
  `FirstUseGuide` na página Agentes (4 paradas: agente, @ no canal, tarefa, aprovação), visível enquanto a org
  não tem tarefas, dispensável por org (`localStorage`); o bot do workspace não conta como agente criado.
  Estados vazios: agentes (template primeiro), canal ("Como funciona aqui"), quadro de tarefas sem filtro
  (`TaskBoard.emptyHint`; o teste antigo das 4 colunas vazias mudou). Textos em `i18n/passo12onboarding.ts`,
  estilos em `onboarding.css`. Web 1137/1 (Toast). Fora: template de time, avatar/modelo/time no fluxo de
  template, skills/MCPs/conectores nos templates, progresso do guia além da parada 1. E2E não escrito: o
  Chromium não baixa aqui. Não verificado no navegador.
- GUI-28 (In Review, sessão 9 de 17/12): PR #13, branch `claude/gui-28-meu-dia`. Spec
  `docs/specs/passo-12/13-meu-dia.md` (A1–A11). Servidor: `apps/server/src/my-day.ts` (`loadMyDay`) +
  `GET /orgs/:orgId/my-day?scope=me|team`. Escopo `me` = agentes com `owner_member_id` da pessoa (owner leva
  também os sem dono); `team` = todos, só owner (membro recebe 403 `not_owner`; scope inválido 400).
  Visibilidade vence escopo: pergunta só para quem pode responder (canal ou tarefa), aprovação só para quem
  pode decidir (subconjunto da regra de `decideApproval`), tarefa por `canMemberSeeTask`, run falha só para
  membro do canal. Seções: objetivos ativos com risco (`blocked` se o agente tem impedimento visível,
  `stalled` se < 100% e parado há > 72 h, senão `on_track`), impedimentos (pergunta aberta, tarefa
  `blocked`, run de conversa `failed` em 7 dias), aprovações pendentes não expiradas, entregas (tarefas
  `done` em 7 dias, máx. 10). Web: `/my-day` (`MyDayPage.tsx`), item "Meu dia" no topo da seção Trabalho,
  `ApprovalCard`/`QuestionCard` reaproveitados, "Tentar de novo" (`retryRun`), "Responder ao impedimento"
  (`commentTask`, que já reabre a tarefa), troca Eu/Time só para owner, revalidação por `isMyDayEvent`
  em `useTeamRealtime` (task/run/approval/question/agent.*), textos em `i18n/passo12myday.ts`, estilos em
  `myday.css`. Server 6 testes novos (`my-day.test.ts`), web 6 (`passo12.myDay.test.tsx`).
  Server 254/1 (seed de tempo; passa com `--timeout 30000`), web 1125/1 (Toast); engine sem mudança. Fora: virar a tela inicial (E2E depende de
  `/` → canal; fica para a GUI-36), contador na lateral, reexecutar tarefa bloqueada por `run_failed` (PR #4).
  Limitação: o owner no time só recebe em tempo real os eventos de canais/tarefas que ele vê (e
  `agent.activity`, que vai à org toda). Não verificado no navegador.
- Conflito provável do #13: uma linha por língua no `i18n/index.ts` (como #9, #10, #11, #12), `router.tsx`
  (rota nova, como #11/#12), `Sidebar.tsx`, `chat/api.ts`/`types.ts`/`fakes.ts` (perto de `runLog`, como #11),
  `useTeamRealtime.ts` (GUI-29/#5 também mexe na revalidação de objetivos; o #5 troca `agent.updated` por
  `agent.goal.updated` nas rotas de objetivo: somar `agent.goal.updated` a `isMyDayEvent` no merge) e
  `styles.css` (uma linha, como #12). O #11 tem `GET /approvals/pending` com regra parecida à de `my-day.ts`.
- Conflito esperado entre PRs: #9 e #10 só se cruzam em `apps/web/src/i18n/index.ts` (registro de textos); #10 e #4
  tocam o tipo do log (`transcript`). #11 também põe uma linha por língua no `i18n/index.ts` e mexe em
  `AppLayout.tsx`, `TasksPage.tsx`, `router.tsx` e `chat/api.ts`/`fakes.ts` (perto do `runLog`).
  #12 também põe uma linha por língua no `i18n/index.ts`, uma linha no `styles.css`, e mexe em `router.tsx`
  (`new=template` na rota `/agents`), `TasksPage.tsx` (só a prop `emptyHint` do `TaskBoard`), `chat/api.ts`
  (`AgentInput.tools`) e `ChannelPage.tsx` (`ChannelEmpty`).
- GUI-30 (In Review, sessão 9 de 17/12): PR #14, branch `claude/gui-30-custo-orcamento`. Spec
  `docs/specs/passo-12/14-custo-e-orcamento.md` (A1–A12). Constatação: não havia orçamento nem reserva no
  caminho do modelo (o `gateway/` é de ferramentas); a fonte única é `usage_records`, que `insertUsage`
  (`execute-run.ts`) grava por evento `usage` (USD, sem câmbio). Engine `packages/engine/src/costs.ts`:
  `loadCostReport` (totais, por agente, por time, por dia no fuso da org; períodos `month|last_month|7d|30d`
  ou `from`/`to` até 366 dias), `projectMonthlySpend` (gasto do mês ÷ dia do mês × dias do mês),
  `budgetStatus` (`over` > `warning` ≥ limiar > `projected` ≥ orçamento > `ok`; sem orçamento `none`) e
  `setAgentBudget`. Migração **0045_agent_budget** (`agents.monthly_budget_usd` nulo, > 0 e ≤ 1.000.000;
  `agents.budget_alert_percent` 1–100, padrão 80), journal à mão, sem snapshot. Servidor:
  `GET /orgs/:orgId/costs?period=&from=&to=` (membro vê só agentes com `owner_member_id` dele, sem o uso sem
  agente; owner vê tudo; 400 `invalid_range`) e `PATCH /agents/:agentId/budget` (`requireAgentManager`,
  400 `invalid_body`/`invalid_budget`). Times somam só agentes visíveis; agente em dois times conta nos dois;
  sem time vai em "Sem time". Web: rota `/costs` (`costs/CostsPage.tsx`, `model.ts`, `types.ts`), item
  "Custos" na seção Trabalho com contador âmbar de alertas (`costAlerts`, consulta do mês em `AppLayout`),
  aviso no topo da página, resumo, gráfico por dia em barras CSS com resumo em texto e "Mostrar como
  tabela", barras por agente e por time com valor e % escritos, tabela de orçamento com medidor (projeção
  tracejada, marca do limiar), etiqueta com ícone + rótulo e diálogo de edição. `ChatApi.costs?` e
  `setAgentBudget?` opcionais (fakes sem mudança). Alerta só na interface, recarga a cada 60 s e no foco
  (sem evento realtime). Textos em `i18n/passo12costs.ts`, estilos em `costs.css`. Testes novos: engine 8
  (`costs.test.ts`, A1 pelo `executeRun` com cérebro falso), server 3 (`costs.test.ts`), web 12
  (`costs/passo12.costs.test.tsx`). Engine 375/1 (A7 de tempo), server 251/1 (seed de tempo; ambos passam
  com `--timeout 30000`), web 1131/1 (Toast), db 42/0, typecheck da raiz ok. Fora: bloquear o agente ao
  estourar, orçamento por org/time, custo por modelo/canal/tarefa, datas livres na web (a API aceita),
  realtime e notificação de alerta, item na paleta de comandos. Não verificado no navegador.
- Conflito provável do #14: uma linha por língua no `i18n/index.ts` e uma no `styles.css` (como #9–#13),
  `router.tsx` (rota nova, como #11–#13), `Sidebar.tsx` (prop nova perto de `pendingTasks` e item na seção
  Trabalho, onde o #13 põe "Meu dia"), `AppLayout.tsx` (consulta de custos; o #11 também mexe),
  `chat/api.ts` (fim da interface e do `fetchApi`), `engine/src/index.ts` (exports no fim),
  `db/src/schema.ts` (colunas e CHECKs em `agents`) e `apps/server/src/app.ts`: as rotas novas entram logo
  depois do `DELETE` de objetivo, cujas linhas o #5 muda (`agent.goal.updated`). Nenhum PR aberto registra
  migração nova, então 0045 deve seguir livre.
- GUI-31 (In Review, sessão 9 de 17/12): PR #15, branch `claude/gui-31-busca-semantica`. Spec
  `docs/specs/passo-12/15-busca-semantica.md` (A1–A10). Embeddings: interface `Embedder` em `packages/providers`
  (`embeddings.ts`); padrão `hash-ngram-v1:256`, local e determinístico (palavras + trigramas sem acento,
  feature hashing, L2), lexical-difuso (acento, flexão e cognatos; não traduz); opcional endpoint compatível com
  OpenAI (`EMBEDDINGS_URL` + `EMBEDDINGS_MODEL`, `EMBEDDINGS_API_KEY` opcional; pede `dimensions: 256`, trunca e
  renormaliza modelo Matryoshka). Custo: local ~µs de CPU por trecho; 1 KB por vetor + texto (≤ 1000) + HNSW.
  Dependência nova `@electric-sql/pglite-pgvector@0.0.17` (oficial da Electric, peer exato do pglite 0.5.16) em
  `packages/db`: `createTestDb` carrega o pgvector 0.8.7. Migração **0046_semantic_index** (0045 é do #14),
  journal à mão (idx 45, `when` 1797500000000), sem snapshot: extensão `vector`, `semantic_chunks`
  (`org_id`, `source_kind` message/run_summary/rule/agent_memory/team_memory, `source_id`, `chunk`,
  `channel_id`/`agent_id`/`team_id`, `content`, `content_hash`, `embedder`, `embedding vector(256)`), HNSW
  `vector_cosine_ops` + btree. Engine `semantic.ts`: `syncSemanticIndex` incremental e idempotente (imutáveis
  por anti-join, mutáveis por hash; roda no `maintenanceTick`, lote 500, e antes de cada busca, lote 100) e
  `semanticSearch` (`hnsw.iterative_scan = relaxed_order`, um resultado por fonte, `score ≥ 0,12`). Permissão:
  pessoa vê regras/memórias da org e mensagens/resumos só de canais em que está; agente vê só o canal da run,
  as próprias regras/memória e a memória dos próprios times. Ferramenta `recall` no gateway (toda run; até 8
  itens, trecho ≤ 300, JSON ≤ 2000; nada entra no prompt). Rota `GET /orgs/:orgId/search/semantic?q=&limit=&kinds=`
  (400 `invalid_query`, 403 fora da org, 503 `embeddings_unavailable`). Testes novos: db 2, providers 6, engine 8
  (`semantic.test.ts`, `semantic-recall.test.ts`), server 2 (`semantic-search.test.ts`); 4 listas exatas de
  ferramentas em `gateway.test.ts` ganharam `recall`. Db 44/0, providers 7/0, engine 375/1 (A7 de tempo),
  server 249/2 (seed de tempo e `MachineHub > A8: offline falha…`, que estourou 5 s até isolado, código não
  tocado e `createTestDb` com o mesmo tempo da base; os três passam com `--timeout 30000`), typecheck da raiz ok.
  Fora: interface web (a paleta do #11 é o lugar), `agent_records`, passos de ferramenta, mensagens só de
  tarefa, limpeza de linhas de embedder antigo, reindexação por rota. Não validado: Postgres real com a imagem
  pgvector (só PGlite) e Ollama de verdade (só `fetch` falso).
- Conflito provável do #15: `drizzle/meta/_journal.json` com o #14 (ao integrar, a entrada 0046 vira idx 46;
  integrar o #14 antes, porque banco que aplicou a 0046 pularia a 0045), `db/src/schema.ts` (fim do arquivo; o
  #14 mexe em `agents`), `engine/src/index.ts` (exports no fim), `apps/server/src/app.ts` (imports, parâmetros
  de `createApp` e a rota antes de `POST /questions/:id/answer`; o `/search` do #11 é outro caminho),
  `gateway.ts`/`gateway.test.ts` (união `ToolDef` e listas exatas), `routines.ts` (`maintenanceTick`),
  `apps/server/src/index.ts`, `.env.example`, `bun.lock` e os `package.json` de db e engine.
- GUI-32 (In Review, sessão 9 de 17/12): PR #16, branch `claude/gui-32-pwa`. Spec
  `docs/specs/passo-12/16-pwa-completa.md` (A1–A12). Web: manifest completo (`src/pwa/manifest.ts`, `id`,
  `scope`, cores, ícones PNG 192/512/maskable gerados por `scripts/gen-icons.py`), `checkDist` reprova o build
  sem manifest, ícone, maskable ou handlers do SW (substitui a categoria PWA do Lighthouse, que saiu na v12).
  Service worker próprio (`injectManifest`, `src/sw.ts` só cola, lógica em `src/sw/`): precache versionado,
  navegação → shell, NetworkFirst em lista fechada de GETs (`ay-api-v1`, 200 entradas, nunca `/api/auth`),
  `push` monta a notificação no idioma do payload e `notificationclick` foca/navega ou abre janela (outra origem
  vira `/`). Sessão sem rede (`pwa/offline.ts`: usuário lembrado só em falha de rede, troca de usuário ou sessão
  nula limpa cache e lembrado), `QueryClient` `offlineFirst` e faixa offline. Migração **0047_push_subscriptions**
  (`push_subscriptions` por dispositivo com 4 preferências; `push_dispatches` para envio único), journal à mão
  (idx 45, `when` 1797600000000), sem snapshot. Servidor: Web Push só com `node:crypto` (aes128gcm RFC 8291,
  JWT VAPID RFC 8292, vetor da RFC no teste), `bun run push:vapid`, rotas `/api/push/config` e
  `/api/orgs/:orgId/push/{subscription,test}` com lista anti-SSRF (FCM, Mozilla, WNS, Apple +
  `PUSH_EXTRA_HOSTS`), despachante no barramento (aprovação pendente, pergunta pendente, `task_blocked` e
  `task_done`; destinatários = subconjunto de quem pode decidir/ver, regras do gateway; preferências por
  dispositivo; sem "Mostrar detalhes" não leva agente nem título; `push_dispatches` evita repetição; 404/410
  apaga a inscrição). Sem as três `VAPID_*` tudo desliga limpo (config `enabled: false`, rotas 503
  `push_disabled`, despachante não assina; config parcial só avisa no log). Configurações → Notificações (grupo
  Pessoal, `?tab=notifications`): estados sem suporte (dica de instalar no iPhone), desligado no servidor e
  permissão negada; ativar/desativar o dispositivo, interruptor por tipo, enviar teste e "Instalar o app" via
  `beforeinstallprompt` (`push/install.ts`, ligado em `main.tsx`). Textos em `i18n/passo12pwa.ts`. Testes novos:
  server 26 (`push/`), web 55 (`sw/`, `pwa/`, `push/`) + casos no `checkDist.test.ts`, db 4 (`push.test.ts`);
  quatro testes de Configurações que fixavam cinco abas foram ajustados. Web 1192/1 (Toast), build ok
  (`check-dist: ok`), server 274/1 (seed de tempo), db 46/0, typecheck da raiz ok. Fora: DM e prazos, horário
  de silêncio, ações na notificação, badge, screenshots no manifest, botão "Sair", retentativa de envio,
  `pushsubscriptionchange`, sincronizar mutações offline. Não validado: Lighthouse real e push real em
  navegador (sem Chromium aqui).
- Conflito provável do #16: `drizzle/meta/_journal.json` com #14 e #15 (0047 também entrou como idx 45; ao
  integrar vira idx 47, depois do #14 e do #15), `db/src/schema.ts` (fim do arquivo), uma linha por língua no
  `i18n/index.ts`, `apps/server/src/app.ts` (parâmetro `push` de `createApp` e registro das rotas),
  `apps/server/src/index.ts` e `.env.example` (como #15), `SettingsPage.tsx` (aba nova no grupo Pessoal),
  `AppLayout.tsx` (faixa offline; #11 e #14 também mexem), `main.tsx`, `settings.css`, `shell.css`,
  `vite.config.ts` e `index.html`. "Meu dia" (#13) não está nesta base: o toque leva a canal ou tarefa.
- Sessão 8 trabalhou com subagentes para poupar contexto (um por issue); bom padrão para as próximas.

- GUI-36 (sessão 10 de 17/12): branch `claude/gui-36-e2e-ci` (a partir da `claude/eager-tesla-ab5qmm`). Spec
  `docs/specs/passo-12/17-e2e-ci.md` (A1–A15). Portas: a config do Playwright (`e2e/lib/config.ts` +
  `e2e/lib/ports.ts`) usa `E2E_API_PORT`/`E2E_WEB_PORT` ou pega portas livres e as passa à pilha; o Vite lê
  `WEB_PORT` (com `strictPort`) e `API_PROXY_TARGET` (`apps/web/src/devServer.ts`); a API aceita `WEB_ORIGIN` nas
  origens confiáveis (`trustedOriginsFor` em `apps/server/src/env.ts`; `localhost:5173` continua). Runner falso: a
  pilha compila o runner Go e o sobe com `CLAUDE_BIN=e2e/fake-runner/fake-claude.ts`, que fala `stream-json` e
  decide por marcadores (`[e2e:responder|aprovar|falhar-uma-vez:<id>]`; aprovação pela ferramenta `permission`
  da ponte MCP, retomada pelo estado da sessão; falha com `result` de erro não retentável na 1ª vez);
  `E2E_RUNNER=0` desliga. Specs novas (textos do i18n real via `e2e/i18n.ts`): tema (A9), rotinas (A10), arquivos
  (A11), resposta do agente (A12), aprovação (A13), "Tentar de novo" (A14), regressão visual de login, canal e
  Aparência em claro/escuro × desktop/celular (A15, projetos `visual-desktop`/`visual-celular`, só com
  `E2E_VISUAL=1`). Config: `screenshot: only-on-failure`, `trace: retain-on-failure`, relatório HTML + `github` no
  CI. CI novo `.github/workflows/ci.yml`: `check` (lint de `e2e/` bloqueante, `bun run lint` informativo,
  `bun run typecheck` com `tsc -p e2e`, `bun run test`) e `e2e` (serviço `pgvector/pgvector:pg17`,
  `bunx playwright install --with-deps chromium`, Go, `bun run e2e`; em falha sobe `e2e/playwright-report` e
  `e2e/test-results`); visual liga sozinho quando existir `e2e/visual/__screenshots__/`, e o `workflow_dispatch`
  com `update_snapshots` gera as referências como artefato. Raiz: `lint`/`format` incluem `e2e`, `test` roda
  `bun test ./e2e/lib` e `bun e2e/maybe-run.ts` (Playwright só com `E2E=1`), `test:e2e` novo, `--trace off` saiu do
  `e2e`. `THEME_STORAGE_KEY` exportada em `apps/web/src/lib/theme.ts`. Verde aqui: `e2e/lib` 25/0 (portas, config,
  workflow, CLI falso contra ponte MCP falsa), web 1122/1 (Toast de tempo; 3/0 isolado com `--timeout 30000`),
  server 249/1 (seed de tempo; passa isolado), engine 367/1 (A7 de tempo; passa isolado), db 42/0, ui 31/0,
  Go ok, `bun run typecheck` ok, `bunx biome check e2e` ok, `playwright test --list` lista 13 testes (25 com
  `E2E_VISUAL=1`), Vite smoke em `WEB_PORT=41999` com proxy seguindo `API_PROXY_TARGET`, runner compilado e
  iniciado com o CLI falso. Nenhum pacote novo.
- Não verificado aqui (sem Chromium, download bloqueado, e sem servidor Postgres): A9–A15 nunca rodaram; os
  seletores vieram dos testes unitários e do código, não de tela observada. O CLI falso não rodou contra o runner e
  a API reais (só contra a ponte MCP falsa); suposições a confirmar no 1º CI: o gateway devolve
  `approval_pending` para `Bash` com `dangerouslyDisableSandbox` e libera a mesma chamada após "Aprovar"; a
  retomada chega com `--resume`; `result` com `is_error` vira falha `unknown` sem retentativa e mostra
  "Tentar de novo". Workflow do GitHub não executado (sem push). Referências visuais não geradas (esperar a GUI-35).
- Achados: (a) `bun run lint` segue vermelho por dívida antiga (~36 arquivos de `apps/` fora do formato e a ordem
  dos imports de `apps/server/src/index.ts`): por isso o lint completo é informativo no CI; vale issue para zerar e
  torná-lo bloqueante. (b) As três falhas de tempo conhecidas (Toast, seed do servidor, A7 do engine) deixam o
  job `check` vermelho em máquina lenta até o PR #1 entrar e o seed ganhar correção (ainda sem issue). (c) Com o
  runner ligado, a tarefa do A4 vai para o primeiro agente e o CLI falso responde a ela; se a coluna mudar rápido,
  o A4 pode oscilar. (d) Ao integrar: o PR #3 (GUI-14) traz `e2e/browser/*.ts`, que passam a entrar no lint e no
  `tsc -p e2e` (formatar ou excluir) e conflita no `e2e/README.md`; o PR #16 toca `vite.config.ts`, `env.ts` e
  `index.ts` perto destas mudanças; o PR #5 traz um spec E2E novo que já cabe na config.
- Conflito provável da GUI-36: `e2e/README.md` (#3), `apps/web/vite.config.ts`, `apps/server/src/env.ts` e
  `apps/server/src/index.ts` (#16; #5 e #15 também mexem no `index.ts`), `package.json` (scripts) e `.gitignore`.

Próxima: a fila do Linear terminou (GUI-36 era a última). Próximo passo é do dono: revisar e fazer merge dos PRs
#11 a #17 em ordem (as migrações 0045 → 0046 → 0047 exigem #14 → #15 → #16), seguindo os conflitos anotados
acima. Candidatos a issue nova: tornar `bun run lint` bloqueante (zerar a dívida de
formatação), seed do servidor lento (`seed cria a org…`), gerar as referências visuais depois da GUI-35 e validar
no 1º CI o caminho do runner falso (aprovação e "Tentar de novo").
Lembrete: a branch de cada issue sai da `claude/eager-tesla-ab5qmm`. Em 17/12/2026 os PRs #1 a #17 entraram nela
(merge); o estado da integração está em "Integração dos PRs #1 a #18", no fim.
Container novo: rodar `bun install` antes dos testes. Não rodar `biome check --write` em arquivos inteiros:
reformata milhares de linhas antigas (ruído no diff).

Teste lento novo: server `seed cria a org com o fuso de SEED_TIMEZONE…` estoura 5 s neste container,
até isolado (passa com `--timeout 30000`). Mesmo tipo de problema da GUI-16; ainda sem issue.

## GUI-35 terminada (sessão de 17/12/2026, tarde)

- Branch `claude/project-thread-cxo8jd` a partir da `claude/eager-tesla-ab5qmm` (5a335a0); PR em rascunho com base
  `claude/eager-tesla-ab5qmm`. Não depende de nenhum PR aberto.
- Feito: telas restantes no mundo Linha (`pages.css`, `settings.css`, `routines.css`, `skills.css`, `connections.css`,
  `files.css`, `screen.css`); cabeçalho do canal sem corte (nome encolhe, contagem fica, no celular a pilha some e
  "Nova tarefa" vira ícone com nome acessível); aba do painel "Navegador e desktop" → "Computador"/"Computer";
  barra de endereço encolhe e mostra a URL no `title`; aba Objetivos no celular (linha na 2ª fileira, campo 16px);
  tema do sistema como padrão (`lib/theme.ts`: `ThemePref` system|light|dark, `watchSystemTheme`, opção
  "Sistema" em Aparência); aliases legados removidos; `TeamAvatar` com anel na cor de linha (`teamLine`);
  `StopLine` e `RiskSignal` em `packages/ui/src/signage` + `styles/signage.css`; emoji e glifos como ícone viraram
  lucide; DESIGN.md atualizado.
- Verde: web 1128/1 (Toast de tempo, corrigido no PR #1), ui 36/0, typecheck da raiz, `bun run build` com
  `check-dist: ok`, `impeccable detect` só com os 16px dos campos no celular e a animação do avatar.
- Não verificado renderizado: o Chromium do Playwright não baixa aqui e rodar um Chromium baixado do npm foi
  barrado pelas regras do ambiente. Sem capturas de antes e depois; E2E (GUI-34) não rodou nesta sessão.
- Conflito provável: este PR toca muitos `.tsx` (ícones) e os CSS de todas as telas; os PRs #7 a #16 mexem nos
  mesmos componentes do chat, tarefas, configurações e `i18n`. Integrar este por último ou resolver ícones à mão.
- Fica para depois: `⌕` no `::before` da busca de Configurações, `●/○` de estado e "▸ Atividade" em textos do i18n;
  referências visuais do CI (GUI-36) depois do merge deste.

## Integração dos PRs #1 a #18 (sessão de 17/12/2026, noite)

- Os 18 PRs entraram na `claude/eager-tesla-ab5qmm` por merge commit, na ordem #1 → #18 (#14 → #15 → #16 seguidos;
  migrações 0045 `agent_budget`, 0046 `semantic_index`, 0047 `push_subscriptions`). Nenhum PR mirava a `main` e
  nenhuma base mudou. As 18 issues do Linear (GUI-13 a 17, 23 a 33, 35 e 36) estão em Done.
- Conflitos resolvidos mantendo os dois lados. Decisões que mudam comportamento:
  - `execute-run.ts` (#4 × #5): fica o `retryRun` com reabertura da tarefa do #4 e, depois da transação, o
    `run.updated` da GUI-29.
  - Falha de run (#4 × #10): o "Ver log" mostra só a linha do tempo da GUI-25 (`RunTimeline`), sem a lista de
    transcrição duplicada; o teste A8 de `passo12.runFailure.test.tsx` agora procura `$ ls`.
  - Redesign (#18): ícones lucide, tema "Sistema" e transições do redesign; ficam o PWA do #16, os estados vazios
    com modelo, a aba Notificações em Configurações e a contagem do cabeçalho escondida no celular (comportamento
    testado da GUI-17). A paleta de comandos usa um só mapa de ícones lucide.
- Consertos feitos direto na base: c904bc2 (um symlink `node_modules` entrou no merge do #5; `.gitignore` agora
  ignora `node_modules` também como link) e 93ae874 (chave perdida em `.ay-offline-bar` no `shell.css`, que
  quebrava o Vite no E2E; formatação do `e2e/` para o lint bloqueante).
- Verificação: localmente db 48/0, protocol 2/0, providers 7/0, ui 36/0, engine 407/0, web 1318/0 e typecheck da
  raiz limpos (server 301/0, web 1318/0). No CI (93ae874) o E2E passou; o job `check` caiu só no Go do runner.
  Dois testes Go de antes da integração (22d1e20, 20/11) falham às vezes: `TestA12TurnScheduler…` (sobreposição
  por tempo; caiu no CI, passa 5 de 5 aqui) e `TestA6BridgeCloseRemovesConfigAndClosesPort` (a porta liberada
  volta a ser usada por outro teste; 1 falha em 5 rodadas). Candidatos a issue. `bun run lint` completo segue
  vermelho pela dívida antiga de formatação (informativo).
- Prints das telas: `e2e/visual/prints.spec.ts` na branch `claude/project-thread-cst3mt` gera login, canal, paleta,
  Meu dia, agentes, tarefas, rotinas, custos, arquivos e configurações, claro e escuro, desktop e celular, no
  workflow manual com `update_snapshots` (o artefato não baixa no container; o mesmo workflow imprime as imagens
  em base64 no log). As referências da regressão visual ainda não foram commitadas. Nos prints, Custos ainda usa o
  glifo `¤` como ícone (no menu e no estado vazio), fora do padrão lucide do redesign.

Próxima: abrir issues para o teste Go instável e para zerar o lint; commitar as referências visuais depois de olhar
os prints; decidir com o dono quando a `claude/eager-tesla-ab5qmm` vai para a `main`.

## GUI-37 e GUI-38 (sessão de 18/12/2026, madrugada)

- Branch única `claude/project-thread-u2w4j3` a partir da `claude/eager-tesla-ab5qmm` (66f2895), PR em rascunho
  contra a `claude/eager-tesla-ab5qmm` cobrindo as duas issues (esta sessão só podia publicar nesta branch).
- GUI-37 (spec `docs/specs/passo-12/19-icone-custos.md`; a fatia 18 é a dos conectores do PR #19): o `¤` virou o
  ícone `Coins` do lucide no cabeçalho de Custos (16 px), no estado vazio (30 px) e no item Custos da lateral
  (16 px). Cor por `currentColor`. Os prints mostraram que o preflight do Tailwind deixa `svg` em bloco: o ícone
  caía numa linha própria no cabeçalho e à esquerda no estado vazio (Arquivos tinha o mesmo defeito); duas regras
  em `shell.css` corrigem as duas telas. Testes A1–A3 no fim de `passo12.costs.test.tsx`; costs + shell
  60/0, typecheck da web ok. Prints de depois gerados pelo workflow manual (commit temporário com o
  `prints.spec.ts` da `claude/project-thread-cst3mt`, revertido em seguida); ficam em
  `/mnt/project-files/agents-yard-telas/custos/`.
- GUI-38 (spec `docs/specs/estabilidade/02-testes-go-do-runner.md`): `TestA12TurnScheduler…` prova o paralelismo
  com um encontro entre os dois processos do CLI falso (arquivo de fase + pasta de barreira), não com
  `sleep 0.25`; `TestA6BridgeClose…` checa o próprio listener (`Accept` → `net.ErrClosed`, com prazo "agora"
  para não travar), sem discar a porta antiga. 20/20 com `-count=20`, com `-cpu 1` e sob `-race`; pacote inteiro
  3/3. Conferido que o A6 falha se `close()` não fechar o listener.
  O 1º CI do PR #20 mostrou duas coisas que o container não pegava: um processo de fora entrava no encontro do
  A12 (agora só turnos com a marca `A12-SAME`/`A12-PARALLEL` no prompt participam) e `localMCP.close()` não
  fechava a porta se a goroutine do `Serve` ainda não tivesse rodado (bug real em `mcp.go`, corrigido).
- Glifos de texto que ainda sobram como ícone (fora da GUI-37): `☀` de Meu dia na lateral, `✓` no estado vazio de
  Tarefas, `⌕` da busca de Configurações. Candidatos a issue.

## GUI-39 conectores por categoria (sessão de 18/12/2026)

- Branch `claude/agents-yard-conectores-n8qqkd` a partir da `claude/eager-tesla-ab5qmm`. Spec
  `docs/specs/passo-12/18-conectores-por-categoria.md` (R1–R9, A1–A12).
- Engine: catálogo com 61 conectores em 9 categorias (produtividade, desenvolvimento, agenda, saúde e academia,
  comunicação, design, pesquisa, finanças, arquivos). Cada preset tem `category`, `source` (oficial ou comunidade)
  e `setupNote`; `presetSetup()` calcula `ready`, `credentials`, `oauth-app`, `local-login` ou `restricted`.
  Endereços MCP conferidos nas páginas oficiais; os que não se confirmaram ficaram de fora (Canva, Semgrep,
  WhatsApp Business, Vercel MCP).
- Servidor: a rota do catálogo devolve `setup`; instalar preset `oauthApp` exige `oauthClient` (client ID e
  secret cifrado em `oauthClientSecretCiphertext`); a autorização manda os escopos do preset.
- Web: filtro por categoria com contagem, galeria agrupada por categoria, selos "Comunidade" e "Precisa de
  configuração", formulário de app OAuth próprio e comando de login local no assistente, e um interruptor por agente
  no painel do conector instalado (só o dono). CSS em `settings.css`; no celular o filtro rola na horizontal.
- Suítes: web 1327 verdes, db 48, servidor e typecheck verdes. Prints (claro e escuro, desktop e celular) gerados
  pelo workflow manual com um spec temporário, já removido; estão em `agents-yard-telas/conectores/` nos arquivos
  do projeto. Os prints mostraram um vão abaixo da busca no celular (flex-basis em coluna), corrigido.
- Atenção: disparar o workflow manual logo depois de um push o faz ser cancelado pelo grupo de concorrência.

## Integração dos PRs #19 e #20 (18/12/2026, tarde)

- A pedido do dono, os PRs #20 (GUI-37 e GUI-38) e #19 (GUI-39) entraram na `claude/eager-tesla-ab5qmm`, nessa
  ordem. A `main` não foi tocada. Único conflito: este arquivo (as duas seções foram mantidas).
- Suítes na base depois do merge: typecheck ok; ui 36, protocol 2, providers 7, web 1329, db 48, engine 411,
  servidor 305, runner Go ok. Tudo verde no container.
- No CI, o job `check` dos dois PRs (e da base) ficou vermelho só por testes de banco que estouram 5 s sob carga
  (`seed cria a org com o fuso…` no servidor; às vezes A1 e a migração 0003–0014 no db). Passam isolados e no
  container; o lint completo segue informativo. GUI-37, GUI-38 e GUI-39 movidas para Done no Linear.

Próxima: issues para zerar o lint, para os glifos restantes (`☀`, `✓`, `⌕`) e para os testes de banco que
estouram 5 s no CI; decidir com o dono quando a `claude/eager-tesla-ab5qmm` vai para a `main`.

## WhatsApp local com whatsmiau, fatia 1 (GUI-50, 18/12/2026, noite)

- Série GUI-44 num só PR em rascunho, #23 (`claude/project-thread-b7448t` → `claude/eager-tesla-ab5qmm`), commits
  por fatia. GUI-50 entrou e está In Review; GUI-44 In Progress. Spec em `docs/specs/whatsapp/01-pareamento-recebimento.md`.
- Número a parear: o pessoal do dono. Padrões rígidos: nenhum agente responde conversa até o dono ligar uma por uma;
  toda resposta de agente passa por aprovação; sem envio em massa; limites baixos por minuto e por dia. Pareamento e
  envio reais ficam para o dono; tudo é testado com mocks do webhook e da API.
- Licença do whatsmiau: Elastic License 2.0 (uso próprio ok; serviço hospedado para terceiros não). Imagem fixada por
  digest (v1.9.0, só amd64); provedor atrás de `WhatsappProvider` (whatsmiau e fake) em `packages/engine/src/whatsapp`.
- Migração `0053_whatsapp` com `when` 1797700000000: conferir a ordem do journal ao integrar com outras threads.
- Compose: perfil `whatsapp`, `whatsmiau` e `redis` sem portas, rede `whatsapp` interna; liga com `WHATSMIAU_API_KEY`.
- Falta da fatia 1: prints da tela `/whatsapp` (claro/escuro, desktop/celular) em
  `agents-yard-telas/whatsapp/`. O e2e não tem WhatsApp configurado; para mostrar QR e conversas, o spec temporário
  precisa de um servidor com o provedor fake (ou interceptar `/api/orgs/*/whatsapp*` no Playwright).

Próxima: prints da fatia 1, depois GUI-54 (envio e resposta do agente com aprovação, liga por conversa, limites), GUI-55
(resumos e alertas) e GUI-56 (mídia, áudio transcrito e busca), no mesmo branch e PR.

## GUI-41 lint verde (18/12/2026, noite)

- Branch `claude/gui-41-lint-verde`. Commits separados: `organizeImports` do Biome, `bun run format` (rodado até
  estabilizar; o formatador não é idempotente em cadeias de chamadas), 6 correções manuais sem mudança de
  comportamento e o CI com o lint completo bloqueante.
- `bun run lint` passa (restam 122 avisos, que não reprovam). Formatação em massa: entrar antes dos outros PRs
  abertos ou reaplicar `bun run format` por último.
## GUI-40 banco de teste rápido (18/12/2026, noite)

- Branch `claude/gui-40-testes-banco-rapidos`, spec `docs/specs/estabilidade/02-banco-de-teste-rapido.md`.
- `createTestDb()` migra um banco modelo uma vez por processo e entrega cópias (`dumpDataDir`/`loadDataDir`
  do PGlite): ~0,25 s por banco em vez de ~1,7 s. `createBlankPGlite()` serve os testes de migração parcial,
  que ganharam limite próprio de 15 s (o resto segue em 5 s).
- Medido no container: db 61 s → 17 s; teste do seed com fuso 5,5 s → 1,4 s. Engine 411/0, servidor 305/0.
- No CI o primeiro teste de banco de cada processo ainda pagava a montagem do modelo (~5 s). Um preload do
  `bun test` (`bunfig.toml` + `src/test-preload.ts` em db, engine e servidor) monta o modelo antes dos testes.
## GUI-42 ícones que ainda eram texto (18/12/2026, noite)

- Branch `claude/gui-42-icones-redesign`, spec `docs/specs/passo-12/20-icones-em-texto.md`.
- Lucide no lugar de `☀` (Meu dia, lateral), `✓` (estado vazio de Tarefas), `⌕` (busca de conectores; o `::before`
  virou `.ay-search-ico` em JSX) e dos estados de orçamento em Custos (`⚠ – ✓ ↗ ! ✕`).
- Ficaram de propósito: as marcas de 8 px do selo do avatar e da presença (`!`, `✓`, `✕`, `z`) e o `▸` do
  resumo de atividade. Candidatos a issue se o dono quiser.
- Prints de antes e depois em `agents-yard-telas/icones/` nos arquivos do projeto (spec temporário revertido).
## Frente de workflows (GUI-43: GUI-49 → GUI-51 → GUI-60 → GUI-52), iniciada 18/12/2026

Pedido do dono: implementar as issues do Linear do roteiro (doc do roteiro ligado na GUI-43). Cada issue com
branch, testes, PR em rascunho contra `claude/eager-tesla-ab5qmm`, link no Linear, In Progress/In Review, sem merge.
Outras frentes em paralelo na mesma base: WhatsApp (GUI-50+), orçamento (GUI-45), CI/lint/ícones (GUI-40/41/42).

GUI-49 (motor durável), branch `claude/project-thread-9sdp29`:

- Spec `docs/specs/workflows/01-motor-duravel.md` (A1–A12).
- Definição e linguagem de expressões fechada (sem eval) em `packages/protocol/src/workflow.ts`.
- Tabelas `workflows`, `workflow_versions`, `workflow_runs`, `workflow_run_steps` e coluna
  `tasks.workflow_step_id` na migração `0048_workflows.sql` (escrita à mão, sem snapshot). Risco: outra frente
  pode criar outra 0048; quem integrar por último renumera.
- Motor em `packages/engine/src/workflows.ts`: passos por compare-and-set com `dedupe_key` único; job
  `workflow.step` só acorda o passo; o tick de manutenção (`processWorkflowTimers`, chamado em
  `maintenanceTick`) reenfileira passos parados, acorda esperas vencidas, fecha passos de agente cuja tarefa
  terminou e dispara gatilhos de horário. O nó de agente cria tarefa com `originKind 'workflow'` e
  `workflowStepId` único (não duplica tarefa após queda).
- Rotas em `apps/server/src/workflow-routes.ts` (registradas no fim de `createApp`): leitura para membros,
  escrita só owner. Erro de definição devolve 400 `invalid_workflow` com `details`.
- Fora desta fatia: editor (GUI-51), gatilhos webhook e app_event (GUI-51), nós avançados e workflow de
  erro (GUI-52), realtime.
- Próxima: GUI-51 (editor em lista e rotinas migradas), depois GUI-60 (canvas) e GUI-52.

GUI-51 (editor em lista), branch `claude/gui-51-workflows-editor` (empilhada sobre a da GUI-49, PR #24):

- Spec `docs/specs/workflows/02-editor-em-lista.md` (A1–A8). Decisão: rotinas continuam com tela e motor
  próprios (disparam igual por construção); a tela de workflows lista cada rotina como workflow de um passo.
- Modelo lista ↔ definição em `apps/web/src/workflows/model.ts` (Condição sempre no fim da sua lista; grafo com
  junção abre só leitura). Tela em `apps/web/src/workflows/WorkflowsPage.tsx`, rotas `/workflows` e
  `/workflows/$workflowId` (`new` cria), item na barra lateral, textos em `i18n/workflows.ts`, CSS `workflows.css`.
- Motor: coluna `workflow_run_steps.input` (migração `0049`), `retryWorkflowStep` e rota
  `POST /workflow-runs/:runId/steps/:stepId/retry` (409 `run_active`).
- Prints: workflow manual com `update_snapshots` e um `prints.spec.ts` temporário (revertido logo depois);
  PNGs em `/mnt/project-files/agents-yard-telas/workflows/`.
- Próxima: GUI-60 (canvas) sobre esta branch, depois GUI-52.
- Estado em 18/12/2026 23:30 UTC: PR #24 (GUI-49) e PR #27 (GUI-51) em rascunho, Linear em In Review. Sessão parou
  pelo limite de contexto antes da GUI-60. Próxima sessão: branch nova a partir de `claude/gui-51-workflows-editor`,
  ler a GUI-60 (canvas no desktop com `@xyflow/react`; a lista continua no celular; o canvas grava a mesma
  definição e pode criar junções, que o editor em lista abre só para leitura), depois GUI-52.
- CI das branches: o `lint` completo está vermelho na base (formatação antiga, GUI-41) e o teste Go
  `TestA12TurnScheduler…` falha por tempo às vezes (GUI-38); os pacotes TS passam.

GUI-60 (canvas no desktop), branch `claude/gui-60-workflows-canvas`, PR #28 (rascunho, base `claude/gui-51-workflows-editor`):

- Spec `docs/specs/workflows/03-editor-em-canvas.md` (A1–A9). `@xyflow/react` 12 adicionado em `apps/web`.
- Estado único do editor = grafo (`apps/web/src/workflows/graph.ts`); a lista é derivada (`graphToList`) e fica só
  leitura quando o grafo não cabe nela. Posições no campo opcional `layout` da definição (protocolo valida).
- Canvas em `WorkflowCanvas.tsx` (paleta, painel do nó com "Ligar a" e "Adicionar depois" para teclado, estado do
  passo mais recente por nó, enquadra ao carregar). Abaixo de 900 px só a lista (`useWide`). Campos do nó em `parts.tsx`.
- Testes de tela: `happyDOM.setViewport` + matchMedia falso por largura (outro teste troca o matchMedia global).
- Prints em `/mnt/project-files/agents-yard-telas/workflows/` (`desktop-workflows-canvas-*`, `celular-workflows-editor-*`),
  gerados pelo mesmo truque do `prints.spec.ts` temporário + revert.

GUI-52 (nós avançados), branch `claude/gui-52-workflows-nos-avancados`, PR #30 (rascunho, base a branch da GUI-60):

- Spec `docs/specs/workflows/04-nos-avancados.md` (A1–A8). Migração `0050_workflow_advanced_nodes.sql`.
- Motor: `forEach` e `subworkflow` abrem execuções filhas (`startRunTx`, `parent_step_id`, `depth`, `item_index` único);
  `join` tem um passo por execução (`<run>:join:<nó>`) e acumula `input.arrivals`; `retry` cria passo novo com
  `attempt + 1` e `wait_until`; `onError: 'continue'` segue pelas arestas `branch: 'error'`; `errorWorkflowId` inicia
  execução `trigger_kind = 'error'` quando uma execução de topo falha. Condição lê também `step.input`.
- Ids de nó só aceitam minúsculas: o canvas usa os prefixos `each-`, `sub-`, `join-`.
- Fora: Decidir com IA, Ferramenta, Aprovação humana e Mensagem (pedem issue própria; perguntar ao dono antes de criar).
- Estado em 19/12/2026 00:10 UTC: frente de workflows da GUI-43 com as 4 fatias em PR (#24 → #27 → #28 → #30), Linear em
  In Review. Merge é do dono, na ordem da pilha. Conflito previsto: migração 0048 do orçamento (#22) vs. 0048–0050 daqui.

GUI-68 (Decidir com IA, Ferramenta, Aprovação humana, Mensagem), branch `claude/project-thread-v3x27f`, PR #31 (rascunho, base a branch da GUI-52):

- Spec `docs/specs/workflows/05-nos-ia-ferramenta-aprovacao-mensagem.md` (A1–A9). **Sem migração nova** (nada de 0051+).
- Decisão: ferramentas e conectores só rodam dentro de agentes (máquina do agente, gateway, aprovações). Decidir com IA e
  Ferramenta criam tarefa para o agente indicado como o nó Agente (`taskSpec` em `workflows.ts`). Decidir lê a última linha
  `DECISAO: <id>` do resumo (`parseWorkflowDecision`); opção inválida falha com `invalid_decision`.
- Aprovação humana: passo `waiting`, `waitUntil` = prazo (padrão 24 h, até 7 dias), pedido guardado em `output.approval` até
  decidirem. Aparece em `GET /approvals/pending` (`kind: 'workflow'`, `channelId`/`agent` nulos) e é decidida por
  `POST /approvals/:id/decision` (id = passo; só `decision`, sem `validity`/`rememberRule`). Quem decide: owner ou criador do
  workflow. Vencido segue por `denied` com `decision: 'expired'`. A tabela `approvals` não foi tocada (exige run de agente).
- Mensagem: `app` grava mensagem de sistema no canal da org (real, interna); `whatsapp` chama a porta `EngineDeps.messaging`
  (`WorkflowMessageSender`), que o servidor **ainda não liga**: sem ela o passo falha `channel_unavailable`. A GUI-54 liga a
  porta e aplica "liberar conversa por conversa" (`blocked` → `conversation_not_enabled`). Chave de deduplicação = id do passo.
- Setas: `WorkflowEdge.branch` virou `string`; Decidir usa o id da opção, Aprovação `approved`/`denied`. O editor em lista abre
  só leitura quando há Decidir ou Aprovação; no canvas, saídas com nome por nó (`outputsOf`) e renomear uma saída leva a seta.
- Fora: Meu dia e push para aprovação de workflow; envio real por WhatsApp; e-mail.
## GUI-45 orçamento que bloqueia (18/12/2026, PR #22 em rascunho, branch `claude/project-thread-zaa8gt`)

- Spec `docs/specs/passo-12/20-orcamento-que-bloqueia.md` (R1–R9, A1–A10, notas de implementação no fim). Padrão ao
  estourar segue `warn` (pergunta do roadmap aberta). Migração 0048 à mão; outras frentes podem ter criado outra 0048:
  renumerar no merge se colidir.
- Feito: motor (`budget.ts`, reserva/acerto/aborto em `execute-run.ts`), API (modo, retomar, orçamento da org), push
  ao pausar, tela de Custos (modo, selo "Pausado" com "Retomar", orçamento da org). Suítes: db 51/0, engine 429/0,
  server 312/0, web costs 26/0, typecheck ok.
- CI do PR: `check` vermelho só pelo teste lento do seed (>5 s), que também falha na base; é a GUI-40.
- Falta: prints de Custos pelo workflow (rascunho de `e2e/visual/prints.spec.ts` em
  `/mnt/project-files/.task-notes/cmsg_01VZRJsLH9A5nRF34HDyTTpzUPDiQKV9rTxFefeEE83aYn/`; commit temporário + revert,
  como na GUI-37) em `/mnt/project-files/agents-yard-telas/orcamento/`; push com título próprio exige um tipo novo em
  `apps/web/src/sw/notification.ts` (hoje sai como `blocked`); limite por tempo de turno para cérebros sem custo;
  orçamento por execução de workflow quando a GUI-49 existir.
## GUI-46 Agents Yard como servidor MCP (sessão de 18/12/2026, noite)

- Branch `claude/project-thread-g847mn` a partir da `claude/eager-tesla-ab5qmm` (3e3de4b); PR em rascunho contra
  ela. Specs `docs/specs/mcp/01-servidor-mcp.md` (R1–R9, A1–A10) e `02-tela-de-tokens.md` (R1–R5, A1–A5).
- **Migração 0053** (`mcp_access_tokens`, `when` 1798300000000). Número escolhido de propósito: as frentes abertas já
  usam 0048 (workflows, WhatsApp e orçamento, cada uma a sua) e 0049 (workflows). Ao integrar, o journal conflita
  só por posição; manter a 0053 por último (o `when` dela é maior que o das outras).
- Servidor: `apps/server/src/mcp-server.ts`. `POST /mcp` é MCP "Streamable HTTP" sem estado (JSON-RPC escrito à
  mão, como o `runner/mcp.go`; sem SDK novo). Token pessoal `ay_pat_…` (só o SHA-256 no banco), escopos `read`,
  `tasks:create`, `workflows:run`, `approvals:decide`; padrão `read` + `tasks:create`. Ferramentas: `list_agents`,
  `list_tasks`, `get_task`, `create_task`, `my_day`, `list_pending_approvals`, `decide_approval`. Cada uma chama a
  rota REST por dentro (`app.fetch` com um principal num `WeakSet`, que ninguém de fora forja); o middleware de
  `/api/*` aceita esse principal como sessão, limita à org do token e pula só a checagem de `Origin`.
  Rotas de token (`/api/orgs/:orgId/mcp-tokens`) só com sessão do navegador; cada membro vê e revoga os seus.
- Web: aba "Servidor MCP" (`?tab=mcp`) em Conexões, `apps/web/src/mcp/`. Mostra o endereço, lista e revoga tokens,
  cria com escopos e mostra o token uma vez com o comando `claude mcp add --transport http …`. Textos em
  `i18n/mcpServer.ts`. Testes antigos que fixavam 6 abas passaram a 7.
- Verde: server 315/0 (inclui `mcp-server.test.ts` 10/0), web das pastas pages/push/mcp 436/0, db 48/0, typecheck
  da raiz. Conferido de ponta a ponta com o cliente oficial `@modelcontextprotocol/sdk` (instalado fora do repo):
  conecta, lista as 7 ferramentas, cria tarefa, lê concluída e recebe o erro de escopo.
- Fora: ferramenta `run_workflow` (o escopo existe; falta o motor da GUI-49 entrar na base); OAuth do MCP;
  Claude Code real não foi rodado contra um servidor no ar (só o SDK).
- Prints (claro e escuro, desktop e celular) em `agents-yard-telas/mcp/` nos arquivos do projeto, gerados pelo
  workflow manual com um spec temporário já removido. Os primeiros mostraram as etiquetas de escopo como "create" e
  "decide": chave com ":" vira namespace no i18next; as chaves agora usam "_" (teste cobre).
- Conflito provável ao integrar: `app.ts` (3 trechos no middleware e uma linha `registerMcpRoutes`), fim do
  `schema.ts`, `_journal.json`, `i18n/index.ts`, `settings.css` (bloco no fim) e `SettingsPage.tsx`.

## Integração dos PRs #21 a #31 (21/12/2026)

- Entraram na `claude/eager-tesla-ab5qmm` (main intocada), nesta ordem: #26 (lint), #21 (banco de teste rápido),
  #25 (ícones), workflows #24 → #27 → #28 → #30 → #31, #22 (orçamento) e #29 (servidor MCP). O #23 (WhatsApp)
  ficou de fora: a sessão dele rebaseia sobre a base nova.
- Migrações renumeradas: workflows ficam com 0048–0050; `0048_budget_enforcement` virou **0051** (idx 51,
  `when` 1797700300000); `0053_mcp_access_tokens` virou **0052** (idx 52, `when` 1797700400000). O WhatsApp
  (#23) deve usar 0053 em diante ao rebasear. Notas antigas acima que citam 0048 (orçamento) ou 0053 (MCP)
  estão desatualizadas.
- Conflitos: formatação do #26 contra o resto (resolvido formatando os dois lados e fazendo o merge de 3
  vias); imports/exports do orçamento junto dos workflows em `engine/src/index.ts`, `server/src/app.ts` e
  `execute-run.ts`; ícones lucide (#25) e estados de bloqueio (#22) no `CostsPage.tsx` (o `StatusIcon` recebe o
  `status` calculado pelo #22); tabelas de workflows, orçamento e MCP somadas no fim do `schema.ts`.
- Verde no HEAD: typecheck da raiz, `bun run lint` (0 erros, só avisos), protocol 16, providers 7, ui 36,
  db 56, web 1372, engine 462, server 324, `e2e/lib` 25, Go ok (o A12 instável não apareceu). Nenhuma falha de
  tempo desta vez.
- Pendente opcional: a ferramenta "disparar workflow" do servidor MCP (adiada no #29 até o #24 entrar).
- CI da base (run 50705119078): `e2e` verde; `check` vermelho só pelo teste Go A12 (falhou nas duas tentativas;
  passa localmente). Antes ele ficava escondido porque o CI parava nos testes de banco lentos. Aberta a
  **GUI-69** (Backlog, label claude) com o diagnóstico.
- PRs #28, #30 e #31 apontavam para branches empilhadas; o conteúdo está todo na base, então foram fechados
  (o GitHub não deixa retargetá-los sem commits novos). Linear: GUI-40/41/42/45/46/49/51/52/60/68 e a mãe
  GUI-43 em Done.

## GUI-69 · A12 do runner no CI (sessão de 21/12/2026)

- Spec `docs/specs/estabilidade/03-a12-no-ci.md`. Causa medida no próprio runner do GitHub com um traço
  temporário: `ubuntu-latest` é Ubuntu 26.04, com coreutils do uutils 0.10, cujo `mkdir` não é atômico (dois
  processos simultâneos podem criar a mesma pasta; 70/400 pares). A trava do CLI falso do A12 era esse
  `mkdir`, então nunca acusava sobreposição; o agendador estava certo.
- Correção: o CLI falso do A12 é o próprio binário de teste (`TestA12FakeClaudeProcess`, via script que só faz
  `exec`), com trava `os.Mkdir` e encontro por `os.ReadDir`. Em falha o teste mostra o traço do CLI falso.
- Provas: no runner do GitHub (uutils 0.10), workflow temporário já removido: `-count=50 -race` 50/50, `-cpu 1`
  20/20, pacote `-count=3` verde (o teste antigo falhou 5/5 ali). Local: as mesmas contagens, e com uutils 0.10 no PATH; o teste
  antigo falha com o uutils 0.10 local; com as duas camadas de série desligadas o novo acusa "same session
  overlapped".
- Lição para outros testes com CLI falso em `sh`: no CI as ferramentas são uutils; não usar `mkdir`/`ls`
  como trava ou contador entre processos.

Próxima: WhatsApp (GUI-54/55/56 sobre o #23 rebaseado), depois a fase "Próximo" (GUI-53, 61, 62) e o resto
do backlog que dependia dos workflows.

## WhatsApp, fatias 2 e 3 (GUI-54 e GUI-55, 21/12/2026, madrugada)

- PR em rascunho **#32** (`claude/project-thread-pfxe2h` → `claude/eager-tesla-ab5qmm`). Ele já contém os commits
  do #23 (fatia 1) e o merge da base integrada; o #23 ficou para trás (não deu para empurrar no ramo dele) e pode ser
  fechado quando o #32 entrar. GUI-54 e GUI-55 em In Review; GUI-56 In Progress, sem código ainda.
- Migrações renumeradas depois da integração: `0053_whatsapp`, `0054_whatsapp_agents`, `0055_whatsapp_digest`
  (`when` 1797800000000, …100000, …200000). A base tem workflows 0048–0050, orçamento 0051 e MCP 0052.
- GUI-54 (spec `docs/specs/whatsapp/02-envio-e-agente.md`): fila `whatsapp_outbox` com limites (6/min, 200/dia,
  `WHATSAPP_SEND_PER_MINUTE`/`_PER_DAY`), envio agendado, dono por conversa (`owner_kind`, `owner_agent_id`) e acesso
  dos agentes (`agent_access` none/approval/auto, padrão none), memória do contato (`whatsapp_contacts.notes`).
  Mensagem do contato numa conversa de agente empurra `reply_due_at` (8 s); `processWhatsappAgentReplies` cria uma
  tarefa `app_event` escondida com o histórico em `eventContext`. Ferramentas `whatsapp_send_text`,
  `whatsapp_mark_read`, `whatsapp_read_conversation` em `packages/engine/src/whatsapp/agent-tools.ts`; política pura
  em `policy.ts`; aprovação com `decider_scope = owner`; a fila promove a aprovação aprovada no próximo ciclo (o
  gateway não mexe em `decideApproval`). Servidor: `apps/server/src/whatsapp/worker.ts` roda a cada 3 s e as rotas
  chamam `kick`. Provedor: `sendText`/`markRead` no formato da Evolution API v2 — **conferir com o whatsmiau real**.
- GUI-55 (spec `docs/specs/whatsapp/03-resumos-e-avisos.md`): `classifyWhatsappAttention` (sem modelo) marca
  `whatsapp_messages.attention`; o webhook publica `whatsapp.attention` e o despachante de push manda aos donos
  (kind `whatsapp`, preferência `notify_whatsapp`, um por conversa a cada 5 min). Conversa privada (`is_private`)
  desliga agentes e fica fora de rotinas, tarefas, classificador, push e resumo. Resumo do dia
  (`buildWhatsappDigest`, sem modelo) em `GET /whatsapp/digest` com `ready` pela `digest_hour` no fuso da org;
  cartão "WhatsApp hoje" no Meu dia (`apps/web/src/whatsapp/DigestCard.tsx`). Resumo a pedido: o agente lê conversa
  sem acesso quando a execução nasceu de mensagem do próprio dono (menção, DM, chefe).
- A tela abre a conversa por `?c=<id>` (usado pelo push e pelo Meu dia).
- Suítes verdes no container: engine whatsapp 54 + gateway 122, db 59, server whatsapp e push, web 1337+ (whatsapp,
  sw, push, pages 410). Typecheck da raiz ok.

Próxima, nesta ordem: (1) prints da tela `/whatsapp` (claro/escuro, desktop/celular) em
`agents-yard-telas/whatsapp/` pelo workflow manual com spec temporário e API interceptada (conversa com dono
agente, fila pendente, motivo marcado, caixa de envio, cartão do Meu dia); (2) GUI-56: mídia (decidir guardar em
disco local num volume do servidor, baixar pelo provedor, `whatsapp_send_media`, envio de imagem pela tela),
transcrição local com whisper.cpp atrás de uma interface `Transcriber` (perfil do compose, fake nos testes) e busca
(`whatsapp_search` usando `semantic.ts`/pgvector, sem conversas privadas), no mesmo PR #32 e migração 0056.

## WhatsApp, fatia 4 (GUI-56, 21/12/2026)

- Ramo `claude/project-thread-8ya5n2`, empilhado sobre o do PR #32 (`claude/project-thread-pfxe2h`); PR em
  rascunho contra esse ramo, só com a GUI-56 (esta sessão só podia publicar no próprio ramo). Merge é do dono.
- Spec `docs/specs/whatsapp/04-midia-audio-busca.md` (R1–R7, A1–A9). Migração `0056_whatsapp_media`
  (`when` 1797800300000): mídia e transcrição em `whatsapp_messages`, `kind = media` na fila e tipo
  `whatsapp_message` em `semantic_chunks` (o `recall` não enxerga). Próxima livre: 0057.
- Engine: `media.ts` (disco local `WHATSAPP_MEDIA_DIR`, chaves `org/id`; `createWhisperCppTranscriber` com
  `ffmpeg` + `whisper-cli`; `processWhatsappMedia` baixa até 16 MiB, 3 tentativas, depois transcreve e
  reclassifica), `search.ts` (índice + busca semântica e por palavra; privada sai do índice ao virar privada),
  ferramentas `whatsapp_send_media` (reenvia arquivo já guardado) e `whatsapp_search`. Resposta do agente espera
  transcrição pendente por até 2 min. Histórico importado não baixa mídia.
- Servidor: rotas `POST /whatsapp/conversations/:id/media` (JSON base64, lista de MIME sem SVG/HTML),
  `GET /whatsapp/messages/:id/media` (nosniff, CSP sandbox, download fora de imagem/áudio/vídeo) e
  `GET /whatsapp/search`; o ciclo de 3 s roda mídia antes da fila. Compose: volume `whatsapp_media`.
  Transcrição só com `WHISPER_MODEL` e `whisper-cli`/`ffmpeg` no servidor: a imagem Docker ainda não traz
  os dois (sem eles, áudio fica com status `unavailable`).
- Provedor: `downloadMedia` (`/v1/chat/getBase64FromMediaMessage`) e `sendMedia` (`/v1/message/sendMedia`) no
  formato da Evolution API v2; a documentação do whatsmiau não foi encontrada para confirmar. Conferir antes de
  usar o número.
- Lint inteiro zerado (formatação antiga do WhatsApp e de push/rotinas). Suítes: db 59, engine 530, servidor 343,
  web 1385, todas verdes; typecheck da raiz ok.
- Prints: `prints.spec.ts` temporário + passo de base64 no log do workflow manual (revertidos); PNGs em
  `agents-yard-telas/whatsapp/` nos arquivos do projeto.

## Integração dos PRs #32, #33 e #34 (21/12/2026)

- Entraram na `claude/eager-tesla-ab5qmm` (main intocada), nesta ordem, sem conflitos: #32 (WhatsApp GUI-54/55, já com
  o #23), #33 (WhatsApp GUI-56, empilhado no #32) e #34 (A12 do runner estável no CI, GUI-69).
- Migrações do WhatsApp: 0053_whatsapp, 0054_whatsapp_agents, 0055_whatsapp_digest, 0056_whatsapp_media, depois da
  0052 do MCP. Próxima livre: 0057.
- Verde no HEAD local: `bun run lint` (0 erros, só avisos), typecheck da raiz, protocol 16, ui 36, db 59, web 1384,
  engine 530, server 343, `e2e/lib` 25, Go ok (A12 incluso).
- PRs #23, #32, #33 e #34 fechados com o link do merge; Linear GUI-44/50/54/55/56/69 em Done.
- Antes de usar o WhatsApp de verdade (fora desta integração): testar o formato do envio de mídia numa instância real do
  whatsmiau (seguimos a Evolution API v2) e pôr whisper.cpp + ffmpeg na imagem do servidor. O pareamento é do dono.

Próxima: fase "Próximo" (GUI-53, 61, 62) e o resto do backlog que dependia dos workflows e do WhatsApp. As notas
"Próxima" das seções acima já foram cumpridas.

## Conversas entre agentes (passo 12 · 20–25, 21/12/2026)

- Ramo `claude/conversas-entre-agentes` (não enviado ao remoto), sobre a base `claude/eager-tesla-ab5qmm`. Commits:
  `cd39b58f` (merge da base, migração de conversas renumerada para 0057), `01fb9d01` (fatias 2–3), `ba730df6` (fatia 4).
- Specs `docs/specs/passo-12/20` a `25` (contratos, contexto e controle, camada de inferência, inferência no
  orquestrador, API e encerramento, UI). Todas as fatias da 20 marcadas como concluídas.
- Entregue: `start_conversation` com orquestrador no servidor (turnos em `agent_runs.reason = 'conversation'`, `hop` 0,
  teto por `max_rounds`), `conversation_control` (`fala`, `próximo`, `encerrar`), pacote de contexto por turno,
  camada de inferência opcional (`InferenceProvider`, com limite de confiança), API de conversas, encerramento por
  falha de run, por saída de membro e pela UI, cartão da conversa no canal com botão de parar.
- Regras de agente→agente que mudaram: `CONVERSATION_MAX_HOPS = 10` (era 4); removido o bloqueio "já participou da
  cadeia" (só se recusa duplicata para a mesma mensagem-gatilho); @menção no texto final de agente não aciona ninguém
  fora de conversa. Notas de atualização datadas em `docs/specs/passo-3/00-contratos.md`, `02-motor.md`,
  `07-delegacao.md` e `docs/specs/passo-6/00-contratos.md`.
- Migrações 0057, 0058 e 0059. Próxima livre: 0060.
- Variáveis novas: `INFERENCE_PROVIDER`, `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY`, `INFERENCE_BASE_URL`,
  `INFERENCE_API_KEY`, `INFERENCE_MODEL`, `INFERENCE_MIN_CONFIDENCE`, `INFERENCE_TIMEOUT_MS`.
- Correções anteriores no mesmo ramo: descoberta OAuth do Google via OIDC e issuer com barra final em `mcp-oauth.ts`;
  nome de runtime do MCP em slug (ex.: "Google-Agenda"); DELETE do servidor MCP sem corpo; botão Conectar no banner
  pendente; aba do OAuth aberta no clique, com alternativa se o pop-up for bloqueado.
- Verificação: engine 573 pass/0 fail, server 351/0, db 59/0, web 1399 pass/1 fail (canvas A8 estoura tempo só na
  suíte completa; passa isolado).
- Em aberto: (1) não há wireframe em `docs/design/` para o cartão da conversa; precisa de revisão do responsável pelo
  design (divergência bloqueante pela regra de design); (2) sem chave configurada a inferência roda só com regras;
  (3) turno com `stay_silent` descarta uma inferência já calculada; (4) ramo não enviado, sem PR.
- Próxima fatia sugerida: validar com o dono o cartão da conversa (criar o wireframe e ajustar a UI), configurar uma
  chave de inferência e testar uma conversa real de ponta a ponta; depois, GUI-53, 61 e 62 ("Próximo").

## GUI-53 · modo ensaio (21/12/2026)
- Ramo `claude/project-thread-31esl0` a partir da `claude/conversas-entre-agentes` (o push novo do dono está nela,
  não na `claude/eager-tesla-ab5qmm`); PR em rascunho contra a `claude/conversas-entre-agentes`.
- Spec `docs/specs/workflows/06-modo-ensaio.md` (R1–R6, A1–A7). **Migração 0061_rehearsal** (`when` 1797800800000):
  `tasks.rehearsal`, `workflow_runs.rehearsal` e a tabela `rehearsal_writes`. Blocos reservados em paralelo:
  GUI-53 0061–0064, GUI-61 0065–0068, GUI-62 0069–0072.
- Engine: `rehearsal.ts` (classificação leitura/escrita, `isReadOnlyBash`, resumo da escrita, registro e
  `getRehearsalReport`). Gateway: `permission` nega escrita do runner em ensaio antes do YOLO (MCP sem
  classificação conta como escrita); `call` devolve sucesso simulado para ferramentas do Yard que escrevem.
  `execute-run`: em ensaio nenhum MCP é confiável (todo pedido passa pela permissão). Workflow: execução em
  ensaio passa a flag para tarefas dos passos, filhas e workflow de erro; Mensagem não envia, Aprovação segue
  por `approved` sem pedido, espera por tempo termina na hora.
- Rotas: `POST /workflows/:id/runs` com `rehearsal`; `POST /tasks` com `rehearsal`;
  `GET /workflow-runs/:runId/rehearsal` e `GET /tasks/:taskId/rehearsal`.
- Web: botão "Ensaiar" na lista de execuções, com dados de exemplo em JSON; marca "Ensaio" na execução e
  bloco "O que teria acontecido" acima da linha do tempo.
- Fora: marca e relatório na tela da tarefa (a rota existe); classificar ferramentas MCP pela tela; resultado
  simulado plausível para MCP (o agente recebe só o aviso do ensaio).
- Lint: o ramo do dono já chega com erros de formatação/imports em arquivos que esta issue não toca
  (`app.test.ts`, `realtime/*.ts`, `ChannelPage.tsx` etc.); os arquivos desta issue passam.
## Workflow por conversa no chat (GUI-61, 21/12/2026)
- Ramo `claude/project-thread-96aaak`, a partir da `claude/conversas-entre-agentes` (as mudanças do dono de 21/12 estão
  nela, não na `eager-tesla`); PR em rascunho com base na `claude/conversas-entre-agentes`.
- Spec `docs/specs/workflows/06-workflow-por-conversa.md` (R1–R8, A1–A13).
- Migração 0065 (`workflow_drafts`). 0061–0064 ficam para a GUI-53 e 0069–0072 para a GUI-62, que correm em paralelo.
  Journal com `when` crescente por número (0065 = 1797801200000), para os blocos entrarem em qualquer ordem.
- Protocol: `diffWorkflowDefinitions`, `WORKFLOW_NODE_CATALOG`, `workflowLeadExample` (`workflow-diff.ts`).
- Engine: `workflow-drafts.ts` (criar, listar, ler com diferença e `stale`, publicar por pessoa, descartar, contexto) e
  `workflow-draft-tools.ts` (`workflow_context`, `workflow_draft`, `workflow_propose_change`), anunciadas no gateway só
  para `role = 'workspace_bot'` e nunca em `verify`. Publicar mudança com base desatualizada dá `Conflict`.
- Servidor: `GET /workflow-drafts`, `GET /workflow-drafts/:id`, `POST .../publish` e `.../discard` (owner), sem corpo
  permitido na guarda de content-type.
- Web: seção "Rascunhos do bot" na lista de Workflows, página `/workflows/drafts/:id` (canvas só leitura no desktop,
  lista no celular, diferença, Publicar/Descartar), link relativo do markdown abre na mesma aba.
- Fora: ensaio antes de publicar (GUI-53), gatilho "mensagem recebida no WhatsApp" (o exemplo do lead usa gatilho
  manual com `input.contact`/`input.text`), editar o rascunho na tela.
- Lint: os 18 erros que restam são de arquivos da `conversas-entre-agentes` (organizeImports e um a11y), não desta fatia.
## Caixa de atendimento (GUI-62, 21/12/2026)
- Ramo `claude/project-thread-on6xz8` (a mesma história foi enviada antes como `claude/gui-62-caixa-atendimento`,
  que pode ser apagado), a partir da `claude/conversas-entre-agentes` (push do dono de 21/12, migrações 0057–0060).
  PR em rascunho com base nessa branch. Spec `docs/specs/whatsapp/05-caixa-de-atendimento.md` (R1–R10, A1–A11),
  wireframe `docs/design/wireframes/12-caixa-de-atendimento.html`.
- Migração `0069_whatsapp_inbox` (`when` 1797801600000). Blocos combinados entre as sessões paralelas: GUI-53 usa
  0061–0064, GUI-61 usa 0065–0068, GUI-62 usa 0069–0072 (só a 0069 foi usada).
- Engine: `whatsapp/inbox.ts` (fila, atribuição via dono da GUI-54, prazo, alerta, notas, etiquetas, resumo por regra,
  métricas, acesso) e `whatsapp/inbox-hooks.ts` (chamado no webhook e na fila de envio: entrada na fila e primeira
  resposta). Ciclos em `whatsapp_inbox_cycles`; notas em `whatsapp_inbox_notes`, fora do histórico do agente.
- Servidor: rotas `/whatsapp/inbox*`, `responseSlaMinutes` em `PATCH /whatsapp/settings`; o membro responsável (não
  dono) passa a ler, responder, enviar mídia e abrir mídia só das conversas atribuídas a ele (`requireOrg` no kit).
  O ciclo de 3 s publica `whatsapp.inbox_overdue`; o push vai ao responsável pessoa, ou aos donos.
- Web: página `/atendimento` (`apps/web/src/inbox/`), item "Atendimento" na barra lateral para todos. Atualiza a cada
  15 s (o aviso em tempo real do WhatsApp só vai aos donos).
- Fora: resumo com modelo, ferramenta do agente para resolver sozinho, tempo real para membros.
- Lint: os erros que restam são de arquivos da branch do dono (`conversations*.ts`, `chat/api.ts` import), não
  desta fatia.

## Integração dos PRs #35, #36 e #37 e lint verde (22/12/2026)

- Entraram na `claude/conversas-entre-agentes` (main intocada), nesta ordem: #35 (modo ensaio, GUI-53), #36 (workflow
  por conversa, GUI-61) e #37 (caixa de atendimento, GUI-62). Conflitos só aditivos (tipo `WorkflowEngine` e testes
  das rotas de workflow, `workflows.css`, journal do drizzle, este arquivo): ficaram as duas partes.
- Migrações em ordem no journal: 0061_rehearsal, 0065_workflow_drafts, 0069_whatsapp_inbox (`when` crescente). Livres:
  0062–0064, 0066–0068, 0071 em diante; a próxima migração nova deve usar 0071.
- Lint: commit separado com `biome check --write` só de formatação e imports nos arquivos que já falhavam
  (`app.test.ts`, `realtime/browser.ts`, `ConnectorsSettings.tsx`, `ChannelPage.tsx`, `useTeamRealtime.ts`,
  `ui.test.tsx`, `conversations*.ts`, `gateway.test.ts`, `passo8.settingsConnections.test.tsx`) e a faixa de
  conversas do `ChannelPage` virou `<section aria-label>` (a11y/useSemanticElements). `bun run lint`: 0 erros, só
  avisos. As notas "Lint: os erros que restam…" das seções GUI-53/61/62 acima não valem mais.
- Verde no HEAD local: typecheck da raiz, protocol 21, providers 7, ui 36, db 59, web 1412, engine 617, server 360,
  `e2e/lib` 25, Go ok. O E2E roda no CI.
- O ramo `claude/gui-62-caixa-atendimento` (cópia antiga da GUI-62) segue lá; apagar só com o ok do dono.

## Implantação remota (passo 15, 26/12/2026)

- Pedido do dono: rodar num notebook Windows em casa, por túnel da Cloudflare, e atualizar de longe com `git push`.
- Guia [`implantacao.md`](implantacao.md); spec `specs/passo-15/01-implantacao-remota.md`; scripts em `deploy/`; workflow
  `Publicar` (CI verde na `main` → ramo órfão `implantacao` → o notebook puxa a cada minuto).
- A partir daqui a `main` é a linha publicada: merge nela põe a versão no ar.
- Verificado numa VM Ubuntu 24.04 com systemd: instalação do zero, atualização com migração, servidor que não sobe,
  migração que falha, banco que volta e interrupção no meio.
- Não verificado: Windows/WSL2 de verdade, túnel e Access reais, turno com o Claude real no Linux.

## Provedores de IA na tela (passo 15 · 02, 26/12/2026)

- Pedido do dono: configurar pela tela os provedores de IA dos agentes e da camada de decisão (Jev ou outra).
- Spec `specs/passo-15/02-provedores-de-ia.md`; wireframe em `design/wireframes/08-configuracoes.html`; tela em
  Configurações → Modelos de IA (`?tab=models`) e campo Provedor no formulário do agente.
- Precedência: escolha do agente → padrão da organização → login do Claude no computador. Decisão: tela → variáveis
  `INFERENCE_*`. Agentes seguem no Claude Code, então só usam provedor que fala o protocolo da Anthropic.
- Migração 0070 e protocolo v12: servidor e runner precisam subir juntos (o `deploy/` já faz isso).
- O Claude Code repete 401 por minutos; o runner encerra na segunda recusa com `provider_rejected`.
- Verificado com o Claude Code 2.1.354 real contra uma API falsa: chave e modelo certos, chave fora do alcance do Bash,
  recusa mostrada na conversa em 1 s, custo zero no compatível. Não verificado: chaves reais de DeepSeek, OpenRouter,
  Jev e da API da Anthropic, e o sandbox do Linux.
- Limite conhecido: um comando aprovado para rodar fora do sandbox ainda enxerga a chave do turno.
- Revisão independente aplicada: conexão presa ao IP conferido (teste e decisão), edição do provedor com trava de linha,
  chave removida também do nome do modelo, formulário só envia provedor e modelo quando mudam. A proteção do Bash foi
  conferida à mão com o Claude Code real; não há teste automático dela.
- Em aberto: `mcp-oauth.ts` confere o DNS, mas ainda conecta pelo nome (mesmo problema corrigido aqui para provedores);
  `canvas.view.test.tsx` "A8: … Delete no nó selecionado" falha na suíte web completa neste Mac, também na `main`, e
  passa sozinho.

## Logo nova e anexos (passo 15 · 03, 26/12/2026)

- Pedido do dono: pôr a logo nova e poder mandar imagens e PDFs aos agentes. Vídeo fica para depois.
- Spec `specs/passo-15/03-logo-e-anexos.md`; wireframe `design/wireframes/01-canal.html`.
- Logo: `apps/web/public/logo.png` e ícones da PWA saem do arquivo do dono (`marca-videos/logo.png`, fora do
  repositório), só recortado. Componente `ui/Logo.tsx`. O `icon.svg` antigo saiu.
- Anexos: mensagem multipart → `message_attachments` (migração 0071) → `turn.attachments` (protocolo v13) → bloco nativo
  do Claude Code + cópia em `anexos/`, na pasta do agente. Regras em `packages/engine/src/attachments.ts`.
- Só a mensagem que aciona o agente vai embutida; o resto do contexto vai como arquivo, para não repetir o gasto.
- PDF recusado pela API não estraga a sessão: o Claude Code 2.1.354 retira o documento e segue (conferido).
- Revisão independente corrigida: arquivo cortado é recusado, tentativa sem resposta nem uso de ferramenta reenvia os anexos, o
  runner só troca o dono do que ele mesmo criou (conferido como root em contêiner Linux) e nunca grava por cima, e o
  navegador confirma o acesso a cada uso do anexo.
- Trocar de canal descarta a mensagem que falhou (com ou sem anexo), como já era com texto.
- Limites conhecidos: `anexos/` só cresce (o dono apaga pela tela Arquivos) e PDF longo aberto pelo caminho precisa do
  `poppler-utils` na máquina do runner.

## Primeiro acesso e instalador público (passo 15 · 05 e 06, 26/12/2026)

- Pedido do dono: um link que qualquer pessoa cola na IA para instalar, sem acesso ao repositório, e um cadastro de
  verdade no lugar da senha gerada no `.env`. Specs `specs/passo-15/05-primeiro-acesso.md` e `06-instalador.md`.
- Conta: `/setup#code=…` cria o dono (`setup-routes.ts`), `conta-cli.ts` gera os links de cadastro e de senha nova,
  Configurações → Conta troca a senha. Telas em `apps/web/src/account/`. O seed continua só para dev, testes e a
  máquina já instalada com `SEED_PASSWORD`. No notebook, `agents-yard nova-senha` vem de `deploy/agents-yard`.
- Instalador: `instalador/publico/` é a fonte de `agentsyard.faglionidev.com/instalar/`; `instalador/pacote/` vai dentro do
  pacote. Publicar: `bash instalador/publicar-landing.sh AAAA.M.D --enviar`.
  O script publica `design/landing/site` (gerado por `bun design/landing/build.ts`) mais a pasta `instalar/`.
- Landing (27/12/2026): o fonte veio da branch local `chore/install-ai-studio-skill`, sem as variações recusadas. Logo nova,
  selo Alpha e textos conferidos com o que o produto faz. A lista de espera saiu: estava no ar sem planilha e não
  guardava ninguém.
- Volta de versão (instalador e `deploy/aplicar.sh`): o banco trocado pela cópia fica guardado em `copias/descartado-*`
  ou `backups/descartado-*`; se não der para guardar, não restaura. `estado/em-andamento` do instalador tem duas linhas
  (versão que valia e cópia). Três rodadas de revisão independente; as correções da terceira foram conferidas com
  testes e uma atualização cortada de verdade no Mac, sem uma quarta revisão.
- `RUNNER_DENY_READ` tira `config/` e `copias/` do alcance do Bash dos agentes.
- O bun 1.4.4 ignora `bun --cwd X run Y` e sai com 0: usar `bun run --cwd X Y`.
- Fora: convites, Windows sem WSL, assinatura da Apple, atualização automática. WSL não foi testado de verdade.

Próxima: resto do backlog (GUI-47, 48, 57, 58, 59, 63–67). Fora destas fatias e ainda em aberto: ensaio antes de
publicar o rascunho do bot (GUI-61 × GUI-53), marca do ensaio na tela da tarefa, tempo real da caixa para membros.

## Passo 15 · fatia 07 — confirmação MCP (26/12/2026)

- Branch `fix/confirmacao-mcp`, criada a partir de `origin/main`. Spec e testes foram commitados antes da correção: `98d8dba2` (`docs: especifica confirmação de elicitation MCP`) e `32f499c3` (`test: cobre confirmação de elicitation MCP`).
- Causa provada no Claude Code 2.1.354: em modo `-p`, uma elicitation MCP sem hook recebe `action: cancel`; o servidor responde “The user declined the confirmation request.”. A permissão normal `mcp__calendar__delete_event` chegou ao Yard e foi aprovada, mas não responde à elicitation. O hook `Elicitation` do Claude roteado a `yard.permission` devolve a resposta MCP. Stdio e HTTP tiveram o mesmo comportamento.
- Feito: runner gera hooks `Elicitation` e `PostToolUse` para MCPs externos do turno, usando os quadros existentes `mcp.call`. Engine cria um cartão separado, aguarda a decisão, retorna `accept`/`decline`/`cancel` e instrui o agente sobre negação explícita ou ausência de resposta. URL e esquemas fora do suporte cancelam com motivo. Mensagem externa é limitada e aparece como texto simples. `ApprovalCard` mantém PT-BR e EN-US. Nenhum arquivo/versionamento de protocolo mudou.
- Revisão independente corrigida (branch `fix/confirmacao-mcp-2`): o hub espera 240 s só pela confirmação autenticada (o
  resto segue em 30 s); os hooks levam um segredo por turno, conferido e removido no runner, e o arquivo de settings é
  negado ao Bash (`denyRead`) e ao Read (`permissions.deny`, porque o `denyRead` não vale para o Read); tipo próprio de
  aprovação, que não colide com ferramenta real nem entra na retomada; o cartão mostra conector, ferramenta, campo e
  valor enviado; aviso neutro quando dois resultados não podem ser distinguidos.
- Prova com o Claude Code real e MCP falso (stdio e HTTP): aceitar (inclusive após 46 s) e recusar chegaram certos, e o
  agente não conseguiu usar o nome reservado nem ler o segredo. Google Agenda real não foi testado.
- Segunda revisão corrigida: o cartão só pode ser decidido enquanto a chamada espera neste processo (queda do runner ou
  reinício do servidor o invalidam), o servidor reconhece o hook pelo id do quadro (`hook:<turno>-<n>`), que o agente não
  controla, e o aviso ao agente é condicional quando não dá para saber de qual chamada é o resultado.
- Terceira revisão corrigida: o prazo do hub também encerra a chamada (sem chamada viva não nasce nem se decide cartão) e
  o aviso sem vínculo nunca diz quem recusou. Estas últimas correções foram conferidas só com testes, sem nova revisão.
- Limite: uma confirmação por vez em cada execução; a segunda simultânea é cancelada com motivo.
- Verificação: regressão do runner, gateway e web ficou vermelha antes da correção e passou depois. Engine 653/0; servidor 377/0; `bun run typecheck` passou; `go vet ./...` e `go test ./...` passaram. Biome nos arquivos tocados passou com 0 erros e 6 avisos antigos em linhas não alteradas.
- Web completo: 1451 passaram e o teste já existente “editor em canvas · A8” falhou em três execuções completas (inclusive com timeout maior); o arquivo isolado passou 5/5. A causa aparenta ser contenção/tempo do teste de canvas, que não foi alterado nesta fatia.
- Claude real + MCPs falsos, `claude-haiku-5-5`, sem agenda real: stdio/accept, stdio/decline, HTTP/accept, HTTP/decline passaram. O MCP falso registrou os quatro pedidos e as quatro respostas; a permissão normal também passou. Não foram testados OAuth real, Google Calendar real, espera real de 230 s nem interação com navegador; a UI foi coberta por teste de componente.

## Passo 15 · fatia 08 — decisões do agente visíveis (27/12/2026)

- Relato do dono: o agente que cuida de uma conversa do WhatsApp ficava "aguardando aprovação" e o cartão não aparecia.
  Causa: a resposta roda numa tarefa sem canal, e só "Meu dia" mostrava pedidos sem canal. Spec
  `specs/passo-15/08-decisoes-visiveis.md`.
- Feito: `PendingDecisions` (pedidos e perguntas) na DM do agente e no painel da tarefa; Aprovar/Negar na fila da
  conversa do WhatsApp, no lugar de Cancelar, com o texto inteiro; arquivo pendente aparece nessa fila;
  `GET /approvals/pending` e a paleta incluem pedidos sem canal.
- A fonte é `GET /decisions?agentId=|taskId=` (`my-day.ts`), sob a chave do "Meu dia", revalidada em tempo real. Nada muda em quem pode decidir.
- Duas revisões independentes. Da segunda, sem correção: descendentes de outra visibilidade só chegam a quem já pode
  decidir (o dono já as vê no "Meu dia" do time). Limites aceitos: aprovação gravada sem envio se o banco falhar entre as
  duas gravações (já era assim); dono fora do canal privado da tarefa só vê o pedido de WhatsApp ao reabrir a tela; mais de
  50 pedidos do mesmo agente cortam a lista; a paleta de membro comum não lista pedidos decidíveis só por ver a tarefa.
- Não conferido no navegador nem com WhatsApp real.

## WhatsApp: automático e envio repetido (27/12/2026)

- Relato do dono: no automático o agente pedia permissão a cada mensagem e a resposta saiu duas vezes. Causas: a regra de
  primeiro contato valia no automático enquanto nada tivesse saído; e a retomada dizia "Pode executar agora", embora a
  fila já enviasse o texto aprovado.
- Agora a conversa automática do próprio agente não pede no primeiro contato (assunto sensível e grupo continuam
  pedindo), a retomada manda não reenviar e repetir o mesmo envio na mesma execução não cria outro. Spec
  `specs/whatsapp/02-envio-e-agente.md` (R10, A10, A11).
- Uma resposta por vez por conversa (R8, A12): mensagem nova adia enquanto o agente trabalha e substitui a resposta que
  espera aprovação (`cancelTask` no ciclo do WhatsApp). Chamadas do WhatsApp da mesma execução rodam em fila no gateway.
- Limites que já existiam e ficam: se o provedor aceitar e a gravação local falhar, o envio aparece como falho e pode ser
  repetido; dois arquivos com mesmo nome e legenda na mesma execução disputam a mesma aprovação.

## Confirmação do Google Agenda e leitura de segredos (27/12/2026)

- Relato do dono: o cartão da exclusão nascia "expirado". Causa: o Google Workspace pede uma escolha
  (`approval_choice` com `ALLOW_ONCE`/`DENY_ONCE`, às vezes `ALLOW_*_ALWAYS`) e o gateway só aceitava sim/não.
  `specs/passo-15/07-confirmacao-mcp.md` R16, R17, A11, A12. Aprovar envia sempre `ALLOW_ONCE`; "permitir sempre" não é
  oferecido.
- Claude Code real (`claude-haiku-5-5`) com MCP falso no formato publicado: o esquema chega inteiro ao hook e o aceite com
  `ALLOW_ONCE` volta ao servidor. Conta real do Google não testada.
- `RUNNER_DENY_READ` agora também vira `permissions.deny` (`Read(//pasta)` e `Read(//pasta/**)`): Read e Grep não obedecem
  ao `denyRead` do sandbox. Provado com o Claude Code real para Read, Grep e Glob,
  e uma pasta vizinha continua legível.
- Uma revisão independente; os achados sobre rótulo do conector, esquema contraditório e limpeza de Markdown foram
  corrigidos e conferidos por testes, sem nova revisão.

## Assinatura do ChatGPT para os agentes (passo 15 · 04, 27/12/2026)

- Branch `feat/chatgpt-agentes`, com runner, servidor, engine, tela e implantação integrados. Spec
  `specs/passo-15/04-assinatura-chatgpt.md` (R1–R8, A1–A16). Protocolo v14: servidor e runner sobem juntos.
- O dono cria o provedor em Configurações → Modelos de IA e conecta cada computador por código. O login fica no
  computador; o servidor guarda estado, plano e e-mail mascarado (`model_provider_logins`, migração `0072`).
- O Codex só pensa. As ferramentas são as nossas, numa ponte MCP local por turno, com permissão antes de cada ação e
  execução em `codex sandbox`. Conectores funcionam: o runner é quem fala com eles. CLIs conectados não funcionam (sem
  rede) e `dangerouslyDisableSandbox` não tira o sandbox.
- Codex fixo em `deploy/codex-versao` (0.179.0), instalado por `deploy/codex.sh` com soma conferida. O pacote do npm não
  serve.
- Percorrido com navegador, servidor e runner reais: o Codex real gerou o código de login e cancelou. Conectar, turno com
  `Write` e `Bash` na conversa, desconectar e turno sem login foram com um Codex falso. 390 px sem sobra lateral.
- Suítes: engine 681/0, servidor 413/0, web 1502/1 (editor em canvas A8, por tempo; isolado 26/0), db 61/0, protocolo
  24/0, provedores 7/0, instalador e e2e/lib 58/0, `go test ./...` e typecheck ok. Codex em Ubuntu arm64: testes ok.
- Não verificado: login com conta real, turno com modelo real, WSL2 e x86_64.
- Revisão independente (27/12): corrigidos a chave do conector que seguia redirecionamento, a saída que não consultava o
  runner, a imagem lida da pasta do agente, o ambiente herdado pelo conector local e a falha do Codex que segurava a
  atualização. Recusado: pedir permissão para abrir o conector local; só o dono o cadastra, como no Claude Code.
- Segunda rodada: o conector local abria na pasta do agente e o `npx` podia rodar um pacote deixado ali, fora do sandbox.
  Provado e corrigido nos dois motores (também no Claude Code, já em produção): agora abre em `/`.
  Conector cadastrado com caminho relativo (`node ./x.js`) para de abrir e precisa do caminho completo.
- Terceira rodada: sem bloqueante. PR #47 na `main` em 28/12/2026, com ok do dono.
- Repositório público desde 01/01/2027: exemplos e testes sem nome, telefone ou repositório reais. Ficam o domínio da
  landing, a licença e o endereço de clone, que precisam ser os verdadeiros. O histórico não foi reescrito.
- Limite aceito: cancelar no instante em que o login conclui pode deixar a credencial no computador, com a tela dizendo
  desconectado, até o runner religar. Apagar o provedor com o computador no ar a remove.
- FAQ da landing cita a assinatura do ChatGPT; o pacote `2026.12.27.2` do instalador leva esta versão.
