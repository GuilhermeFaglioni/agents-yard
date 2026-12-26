# Passo 12 · Fatia 17 — E2E no CI, mais fluxos e regressão visual (GUI-36)

Continuação da GUI-34 (`docs/specs/passo-13/01-suite-e2e.md`). A suíte existe e passa, mas ainda não protege o
repositório sozinha: roda só à mão, nas portas fixas 3000 e 5173, sem runner (nenhuma resposta de agente) e sem
capturas de referência.

## Objetivo

Uma falha de fluxo ou de visual quebra o CI com captura anexada; as portas 3000 e 5173 deixam de ser requisito.

## Fora de escopo

- Gerar as capturas de referência da regressão visual: só depois que o redesign (GUI-35) estabilizar, e no CI
  (Linux), nunca nesta máquina. Esta fatia deixa a regressão visual pronta e desligada até existirem referências.
- Pagar a dívida de formatação antiga do `bun run lint` (dezenas de arquivos de `apps/` fora do formato; ver
  handoff). No CI o lint completo roda, mas não bloqueia; o que bloqueia é o lint do código novo (`e2e/`).
- Postgres do E2E em porta livre: o cluster temporário continua em `54329` (`E2E_PG_PORT`); no CI o E2E usa um
  serviço Postgres via `E2E_DATABASE_URL`.

## Decisões

- **Portas.** A config do Playwright escolhe as portas e as passa para a pilha (`e2e/stack.ts`) por
  `E2E_API_PORT` e `E2E_WEB_PORT`. Sem as variáveis, pega duas portas livres do sistema (porta 0). Com
  `E2E_REUSE_STACK=1` e sem as variáveis, usa 3000/5173, as mesmas que `bun e2e/stack.ts` usa sozinho, para as duas
  pontas combinarem. A config grava as portas escolhidas em `process.env`, então os workers do Playwright (processos
  filhos) leem os mesmos valores.
- **Vite.** O servidor de dev lê `WEB_PORT` (com `strictPort`, para falhar em vez de trocar de porta calado) e
  `API_PROXY_TARGET` (alvo do proxy de `/api` e `/hooks`). Sem elas, 5173 e `http://localhost:3000`, como antes.
- **Origem confiável da API.** O servidor já lia `WEB_ORIGIN` (retorno do OAuth de MCP). Agora `WEB_ORIGIN` também
  entra nas origens confiáveis (Better Auth e checagem de `Origin`), além de `BETTER_AUTH_URL` e
  `http://localhost:5173`, que continuam (compatível com o que já existe).
- **`bun run test`.** Continua rodando sem navegador: unitários dos pacotes, Go e os unitários do próprio E2E
  (`bun test ./e2e/lib`). A suíte Playwright entra quando `E2E=1` (`bun e2e/maybe-run.ts`); `bun run test:e2e` é o
  atalho explícito. Motivo: quem não tem Chromium nem Postgres (como este container) precisa de um `test` verde.
- **Runner falso.** A pilha compila o runner Go e o sobe com `CLAUDE_BIN` apontando para um CLI falso
  (`e2e/fake-runner/fake-claude.ts`), que fala o mesmo `stream-json` do Claude Code e decide o turno por marcadores
  na mensagem: `[e2e:responder:<id>]`, `[e2e:aprovar:<id>]` e `[e2e:falhar-uma-vez:<id>]`. Sem modelo, sem rede,
  determinístico. `E2E_RUNNER=0` desliga (os testes que dependem dele são pulados).
- **Textos.** Os testes novos leem os textos do i18n real (`e2e/i18n.ts` importa `apps/web/src/i18n`) em vez de
  repetir strings; os seletores seguem só por papel e rótulo (R2 da GUI-34).
- **Falhas no CI.** `screenshot: 'only-on-failure'`, `trace: 'retain-on-failure'`, relatório HTML e o repórter do
  GitHub no CI. O workflow anexa `e2e/playwright-report` e `e2e/test-results` quando o job falha.
- **Regressão visual.** Projeto `visual` à parte, ligado só com `E2E_VISUAL=1`. No CI ele liga sozinho quando
  existirem referências em `e2e/visual/__screenshots__/`. As referências são geradas no CI pelo
  `workflow_dispatch` com `update_snapshots`, que sobe as imagens como artefato para commit.

## Requisitos

- R1: as portas da API e do web vêm de `E2E_API_PORT`/`E2E_WEB_PORT` ou são escolhidas livres; nada no E2E
  depende de 3000 ou 5173 estarem livres.
- R2: o proxy do Vite e a porta do web vêm do ambiente.
- R3: a API aceita a origem do web configurada em `WEB_ORIGIN`.
- R4: um CLI falso permite testar resposta de agente, aprovação e falha de run com o runner real.
- R5: a config do Playwright guarda captura e trace das falhas, publica relatório no CI e mantém a regressão
  visual fora da execução padrão.
- R6: o CI roda lint, typecheck, testes unitários e o E2E (com Postgres e Chromium) e anexa os artefatos
  de falha; `e2e/` entra no `lint` da raiz e o E2E entra no `bun run test` com `E2E=1`.
- R7: a suíte cobre troca de tema, rotinas, arquivos, aprovação, "Tentar de novo" e resposta de agente.
- R8: regressão visual de telas-chave em claro/escuro × desktop/celular, ligada por flag.

## Contratos

- `e2e/lib/ports.ts`: `resolvePorts(env, pickFreePort) → { api, web }`; `parsePort(name, value)`.
- `apps/web/src/devServer.ts`: `devServerOptions(env) → { port, strictPort, proxy }`.
- `apps/server/src/env.ts`: `trustedOriginsFor(env) → string[]`.
- `e2e/lib/config.ts`: `buildConfig({ env, ports }) → PlaywrightTestConfig`.
- `e2e/fake-runner/plan.ts`: `findMarker(text)`, `planTurn(...)`; `e2e/fake-runner/fake-claude.ts` (executável).
- `e2e/maybe-run.ts`: `shouldRunE2E(env)`.
- `.github/workflows/ci.yml`: jobs `check` e `e2e`.

## Casos de borda

- Porta fora de 1–65535, não numérica ou API = web: erro com o nome da variável.
- Marcador repetido no histórico do canal: vale o último do prompt (a mensagem que disparou o turno).
- Retomada depois da aprovação (`--resume`): o CLI falso recupera o marcador pelo arquivo de estado da sessão.

## Critérios de aceite

- A1 (R1): `resolvePorts` usa `E2E_API_PORT`/`E2E_WEB_PORT` quando definidas, recusa valores inválidos e portas
  iguais, escolhe portas livres e distintas quando não definidas e usa 3000/5173 com `E2E_REUSE_STACK=1`.
- A2 (R2): `devServerOptions` lê `WEB_PORT` (com `strictPort`) e `API_PROXY_TARGET`; sem elas, 5173 e
  `http://localhost:3000`.
- A3 (R3): `trustedOriginsFor` inclui `WEB_ORIGIN` quando definida, sem repetir, e mantém `BETTER_AUTH_URL` e
  `http://localhost:5173`.
- A4 (R4): o CLI falso responde `--version`, ecoa o marcador `responder` numa resposta final e responde algo
  não vazio sem marcador.
- A5 (R4): com `aprovar`, o CLI falso pede permissão de `Bash` pela ponte MCP; aprovação pendente encerra o turno
  avisando; permissão concedida termina com a confirmação; na retomada o marcador vem do estado da sessão.
- A6 (R4): com `falhar-uma-vez`, a primeira execução termina com `result` de erro (falha não retentável) e a
  segunda, com o mesmo id, responde normalmente.
- A7 (R5): `buildConfig` usa as portas resolvidas em `baseURL` e `webServer`, passa as portas à pilha, guarda
  captura e trace só em falha, usa relatório HTML + GitHub com `CI` e só inclui o projeto `visual` com
  `E2E_VISUAL=1`.
- A8 (R6): o `lint` da raiz inclui `e2e`; `test` roda os unitários do E2E e `maybe-run`; `shouldRunE2E` só liga
  com `E2E=1`; o workflow tem `check` (lint, typecheck, test) e `e2e` (Postgres, `playwright install --with-deps
  chromium`, upload de `playwright-report` e `test-results` em falha).
- A9 (R7): o botão "Alternar tema" troca o tema, e a escolha em Configurações → Aparência persiste após recarregar.
- A10 (R7): criar uma rotina pelo assistente, pausar e retomar.
- A11 (R7): em Arquivos, criar pasta, subir um arquivo de texto, ver a prévia e apagar.
- A12 (R7, runner falso): mensagem para `@yardie` recebe a resposta do agente no canal.
- A13 (R7, runner falso): o pedido de aprovação aparece no canal; "Aprovar" leva à resposta final.
- A14 (R7, runner falso): run que falha mostra "Tentar de novo"; clicar reexecuta e a resposta aparece.
- A15 (R8): telas de login, canal e Configurações → Aparência comparadas por `toHaveScreenshot` em claro e escuro,
  desktop e celular, só no projeto `visual`.

## Seams

- Unitários (`bun test`): `e2e/lib/*.test.ts` (A1, A4–A8), `apps/web/src/devServer.test.ts` (A2),
  `apps/server/src/env.test.ts` (A3).
- E2E (Playwright, Chromium real contra a pilha): `e2e/tests/*.spec.ts` (A9–A14) e `e2e/visual/*.spec.ts` (A15).

## Verificação neste ambiente

O container não tem Chromium (o download é bloqueado) nem servidor Postgres: A9–A15 só foram checados por
typecheck, lint e `playwright test --list`; rodam de fato no CI. A1–A8 rodam aqui.
