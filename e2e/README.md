# Suíte E2E (Playwright)

Rede de segurança funcional para o redesenho da UI (spec: `docs/specs/passo-13/01-suite-e2e.md`).
Os testes localizam elementos só por papel e rótulo acessível (`getByRole`, `getByLabel`), nunca por
classe CSS. Textos são os de PT-BR. Sem regressão visual por enquanto.

## Rodar

```sh
bun install
bun run e2e                 # sobe tudo, roda a suíte e derruba tudo
bun run e2e -- -g "A3"      # só os testes cujo título cita A3
```

`bun run e2e` usa `e2e/playwright.config.ts`, que inicia `bun e2e/stack.ts` como `webServer`:

1. Postgres **descartável**: cluster temporário em `/tmp/ay-e2e-pg`, porta `54329` (`E2E_PG_PORT`). Como root,
   o script usa o usuário `postgres` do sistema, porque o Postgres recusa rodar como root.
2. migrações (`drizzle-kit migrate`) e seed (`dev@agents.yard`, org `yard`, canal `geral`, agente `Yardie`);
3. API (`apps/server`, `:3000`) e web Vite (`apps/web`, `:5173`). As portas são fixas: o proxy do Vite aponta
   para `:3000`. Libere as duas antes de rodar.

### Por que Postgres real e não PGlite

O servidor usa `pg` Pool, `LISTEN/NOTIFY` (eventos em tempo real) e `graphile-worker` (filas), que precisam
de várias conexões. O PGlite (`packages/db/src/testing.ts`) é um banco de uma conexão em memória, feito para
testes unitários; não serve de banco para o servidor completo. No Docker (sem servidor Postgres instalado),
use `docker compose up -d postgres` e aponte `E2E_DATABASE_URL`.

### Variáveis

| Variável            | Efeito                                                                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E2E_DATABASE_URL`  | usa este Postgres em vez do temporário. **Ele recebe migrações e dados de teste: use um banco vazio e descartável.**                                      |
| `E2E_PG_PORT`       | porta do Postgres temporário (padrão 54329)                                                                                                               |
| `E2E_PASSWORD`      | senha do usuário seed (padrão `e2e-password-123`)                                                                                                         |
| `E2E_CHROMIUM_PATH` | executável do Chromium; sem ele vale o do Playwright. Browsers: `bunx playwright install chromium` (no container já vêm instalados em `/opt/pw-browsers`) |
| `E2E_REUSE_STACK=1` | reaproveita uma pilha já de pé (`bun e2e/stack.ts` noutro terminal) para iterar rápido                                                                    |

## Falhas

Cada falha salva um screenshot e um `error-context.md` (snapshot de acessibilidade da página) em
`e2e/test-results/` (ignorado pelo git). Traces ficam desligados (`--trace off`).

## Estrutura

- `tests/auth.setup.ts`: entra uma vez e salva `e2e/.tmp/auth.json`. O Better Auth limita o login por janela
  de tempo; entrar em cada teste dá falhas intermitentes.
- `tests/login.spec.ts` (A1), `agente.spec.ts` (A2), `mensagem.spec.ts` (A3), `tarefa.spec.ts` (A4),
  `objetivos.spec.ts` (A5). Cada título cita o critério da spec.
- Um worker, mesmo banco: os testes usam nomes únicos (`uid()`), então reexecutar com `E2E_REUSE_STACK=1` funciona.

## Limites conhecidos

- Sem runner conectado: o agente fica "offline" e nenhuma resposta de agente é testada.
- O fluxo "enviar mensagem" confirma a mensagem publicada e a menção, não a resposta.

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
