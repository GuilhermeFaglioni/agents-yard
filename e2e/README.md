# Suíte E2E (Playwright)

Rede de segurança funcional e visual da UI. Specs: `docs/specs/passo-13/01-suite-e2e.md` (GUI-34, A1–A5) e
`docs/specs/passo-12/17-e2e-ci.md` (GUI-36: CI, portas livres, runner falso, mais fluxos e regressão visual).
Os testes localizam elementos só por papel e rótulo acessível (`getByRole`, `getByLabel`), nunca por classe CSS.
Os testes novos leem os textos PT-BR do i18n real da web (`e2e/i18n.ts`).

## Rodar

```sh
bun install
bunx playwright install chromium     # uma vez (no CI: --with-deps)
bun run e2e                          # sobe tudo, roda a suíte e derruba tudo
bun run e2e -g "A3"                  # só os testes cujo título cita A3
E2E=1 bun run test                   # unitários + Go + E2E
```

`bun run test` sem `E2E=1` roda os unitários (inclusive os do próprio E2E em `e2e/lib/`) e pula o Playwright com
um aviso, para funcionar em máquinas sem navegador nem Postgres. `bun run test:e2e` é o mesmo que `bun run e2e`.

`bun run e2e` usa `e2e/playwright.config.ts` (montada por `e2e/lib/config.ts`), que inicia `bun e2e/stack.ts` como
`webServer`:

1. Postgres **descartável**: cluster temporário em `/tmp/ay-e2e-pg`, porta `54329` (`E2E_PG_PORT`). Como root,
   o script usa o usuário `postgres` do sistema, porque o Postgres recusa rodar como root.
2. migrações (`drizzle-kit migrate`) e seed (`dev@agents.yard`, org `yard`, canal `geral`, agente `Yardie`);
3. API (`apps/server`) e web Vite (`apps/web`) em **portas livres** escolhidas pela config (ou as de
   `E2E_API_PORT`/`E2E_WEB_PORT`). A pilha passa ao Vite `WEB_PORT` e `API_PROXY_TARGET` e à API `WEB_ORIGIN`;
   3000 e 5173 não precisam estar livres.
4. o **runner Go** (compilado com `go build`) com um **CLI falso** no lugar do Claude Code
   (`e2e/fake-runner/fake-claude.ts`). Precisa do Go instalado; `E2E_RUNNER=0` desliga.

### CLI falso do runner

Fala o mesmo `stream-json` do Claude Code e decide o turno por marcadores na mensagem (contrato em
`e2e/fake-runner/plan.ts`, que os testes importam para montar a mensagem e a resposta esperada):

| Marcador                    | O que o CLI falso faz                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `[e2e:responder:<id>]`      | responde `Resposta do agente falso: <id>`                                                     |
| `[e2e:aprovar:<id>]`        | pede permissão de `Bash` (`echo e2e-<id>` fora do sandbox) pela ponte MCP; aprovado, confirma |
| `[e2e:falhar-uma-vez:<id>]` | a 1ª execução termina com erro não retentável; a 2ª (após "Tentar de novo") responde          |
| sem marcador                | `Resposta do agente falso.`                                                                   |

Vale o último marcador do prompt. Na retomada (`--resume`) o marcador vem do estado da sessão em
`e2e/.tmp/fake-claude`. Unitários em `e2e/lib/fake-claude.test.ts`.

### Por que Postgres real e não PGlite

O servidor usa `pg` Pool, `LISTEN/NOTIFY` (eventos em tempo real) e `graphile-worker` (filas), que precisam
de várias conexões. O PGlite (`packages/db/src/testing.ts`) é um banco de uma conexão em memória, feito para
testes unitários; não serve de banco para o servidor completo. No Docker (sem servidor Postgres instalado),
use `docker compose up -d postgres` e aponte `E2E_DATABASE_URL`.

### Variáveis

| Variável                        | Efeito                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `E2E_DATABASE_URL`              | usa este Postgres em vez do temporário. **Ele recebe migrações e dados de teste: use um banco vazio e descartável.**     |
| `E2E_PG_PORT`                   | porta do Postgres temporário (padrão 54329)                                                                              |
| `E2E_API_PORT` / `E2E_WEB_PORT` | portas da API e do web; sem elas, a config pega portas livres                                                            |
| `E2E_RUNNER=0`                  | não sobe o runner: o agente fica offline e os testes de resposta, aprovação, "Tentar de novo" e arquivos são pulados     |
| `E2E_VISUAL=1`                  | inclui os projetos de regressão visual (`visual-desktop`, `visual-celular`)                                              |
| `E2E_PASSWORD`                  | senha do usuário seed (padrão `e2e-password-123`)                                                                        |
| `E2E_CHROMIUM_PATH`             | executável do Chromium; sem ele vale o do Playwright                                                                     |
| `E2E_REUSE_STACK=1`             | reaproveita uma pilha já de pé (`bun e2e/stack.ts` noutro terminal); sem portas definidas, as duas pontas usam 3000/5173 |

## Falhas

Cada falha guarda captura de tela e trace (`retain-on-failure`) em `e2e/test-results/` e entra no relatório HTML
em `e2e/playwright-report/` (`bunx playwright show-report e2e/playwright-report`; abrir um trace:
`bunx playwright show-trace <arquivo.zip>`). Os dois diretórios são ignorados pelo git.

## CI (`.github/workflows/ci.yml`)

- `check`: `bunx biome check e2e` (bloqueante), `bun run lint` (informativo até zerar a dívida de formatação antiga
  de `apps/`), `bun run typecheck` (inclui `tsc -p e2e`) e `bun run test` (TS, Go e `e2e/lib`).
- `e2e`: Postgres como serviço (`E2E_DATABASE_URL`), `bunx playwright install --with-deps chromium`, Go para o
  runner e `bun run e2e`. Em falha, sobe `e2e/playwright-report` e `e2e/test-results` como artefato `e2e-falhas`
  (relatório, traces e capturas). O repórter `github` anota a falha no próprio PR.

## Regressão visual

`e2e/visual/telas.spec.ts`: login, canal `geral` e Configurações → Aparência, em claro e escuro, nos projetos
`visual-desktop` (1280×800) e `visual-celular` (Pixel 7). Lista de canais e mensagens ficam mascaradas.

- Fora da execução padrão: só com `E2E_VISUAL=1`. No CI liga sozinha quando existe `e2e/visual/__screenshots__/`.
- **Referências ainda não existem**: geram-se depois que o redesign (GUI-35) estabilizar, no CI (Linux, para bater
  com o ambiente que compara). Rode o workflow CI à mão (`workflow_dispatch`) com `update_snapshots` marcado,
  baixe o artefato `capturas-de-referencia` e faça commit em `e2e/visual/__screenshots__/`. Localmente:
  `E2E_VISUAL=1 bun run e2e --project=setup --project=visual-desktop --project=visual-celular --update-snapshots`
  (só para olhar; referência gerada fora do Linux do CI não deve ir para o repositório).

## Estrutura

- `tests/auth.setup.ts`: entra uma vez e salva `e2e/.tmp/auth.json`. O Better Auth limita o login por janela
  de tempo; entrar em cada teste dá falhas intermitentes.
- GUI-34: `login.spec.ts` (A1), `agente.spec.ts` (A2), `mensagem.spec.ts` (A3), `tarefa.spec.ts` (A4),
  `objetivos.spec.ts` (A5).
- GUI-36: `tema.spec.ts` (A9), `rotinas.spec.ts` (A10), `arquivos.spec.ts` (A11), `agente-responde.spec.ts`
  (A12 resposta, A13 aprovação, A14 "Tentar de novo"), `visual/telas.spec.ts` (A15).
- `lib/`: portas, config e unitários (`bun test ./e2e/lib`). `fake-runner/`: CLI falso. `maybe-run.ts`: E2E no
  `bun run test` com `E2E=1`.
- Um worker, mesmo banco: os testes usam nomes únicos (`uid()`), então reexecutar com `E2E_REUSE_STACK=1` funciona.

## Limites conhecidos

- Respostas de agente vêm do CLI falso, não de um modelo: cobrem o caminho runner ↔ API ↔ web, não o prompt.
- A tarefa criada em A4 é atribuída ao primeiro agente; com o runner ligado, o CLI falso responde a ela também.

## Navegador do agente de ponta a ponta (GUI-14)

`bun e2e/browser/verify.ts` sobe esta pilha, uma página em `127.0.0.1:8787`, o runner com um CLI falso no
lugar do Claude Code (`e2e/browser/fake-claude.ts`, sem modelo) e `RUNNER_DEV_BROWSER_LOOPBACK=1`. Ele liga
o navegador do Yardie, pede a tarefa no canal, aprova a navegação e salva capturas em
`docs/verificacao/gui-14/`. Spec: `docs/specs/passo-10/06-verificacao-ponta-a-ponta.md`.

Antes: `cd runner && RUNNER_HOME=<dir> go run . browser-install` (o driver vem do npm). Se o Chromium da
máquina não tiver a revisão que o driver espera (1.57.0 espera a 1200), crie uma pasta com links
`chromium-1200` e `chromium_headless_shell-1200` para o Chromium disponível e passe
`RUNNER_PLAYWRIGHT_BROWSERS_PATH=<pasta>`. Use o mesmo `RUNNER_HOME`. `VERIFY_RUNNER_BIN` evita recompilar.

`RUNNER_DEV_BROWSER_LOOPBACK=1` é só para desenvolvimento: libera apenas IPs de loopback no proxy anti-SSRF.
