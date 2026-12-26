# Guia de engenharia para agentes

Escopo: todo o repositório (monorepo Bun com `apps/*`, `packages/*` e o runner em Go).
Propósito: dizer onde está cada autoridade do projeto e quando ler. Este mapa não dá
permissão de execução, não substitui as fontes que aponta e não prova que testes passam.

## Mapa do código

| Área                 | Papel                                                                                   | Onde olhar primeiro                                                                              |
| -------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `apps/server`        | API Hono, autenticação (better-auth), filas (graphile-worker)                           | `src/index.ts`, `src/server.integration.test.ts`                                                 |
| `apps/web`           | Web em Vite + React 19, TanStack Router/Query, i18n PT-BR e EN-US                       | `src/`, fakes de tela em `src/chat/fake*.ts` e `src/files/fakeFiles.ts`                          |
| `packages/engine`    | Regras de domínio: agentes, tarefas, times, rotinas, gateway, conectores, `execute-run` | `src/index.ts`, `src/test-utils.ts` (cérebro falso via `brainFor`)                               |
| `packages/db`        | Esquema drizzle, migrações, banco de teste em PGlite                                    | `src/schema.ts`, `src/testing.ts`, `drizzle/`                                                    |
| `packages/protocol`  | Protocolo servidor ↔ runner; fonte em JSON Schema                                       | `schema/frames.schema.json` (gera `src/generated.ts`); espelho Go em `runner/protocol/frames.go` |
| `packages/ui`        | Componentes React compartilhados e estilos                                              | `src/`                                                                                           |
| `packages/providers` | Provedores de modelo                                                                    | `src/index.ts`                                                                                   |
| `runner/`            | Runner em Go: navegador, desktop, CLI, MCP, worktrees                                   | `main.go`, `client.go`, `testdata/`                                                              |

## Fontes e quando ler

| Assunto                               | Ler quando                                         | Fonte                                                                                                                                                     |
| ------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado atual e próxima fatia          | Início de toda sessão e antes de escolher trabalho | [Handoff vivo](handoff.md)                                                                                                                                |
| Produto e conceitos                   | Planejar ou mudar comportamento visível            | [Produto](produto.md)                                                                                                                                     |
| Arquitetura e decisões de plataforma  | Mudar interfaces, módulos, dados ou o runner       | [Arquitetura](arquitetura.md), seções 7 a 9                                                                                                               |
| Processo (SDD + TDD, fatias, revisão) | Planejar, implementar, verificar ou revisar        | [Fluxo de implementação](fluxo-implementacao.md)                                                                                                          |
| Passos e requisitos                   | Planejar uma fatia                                 | [Passos](passos/) e specs em `specs/passo-N/NN-slug.md` (R1…, A1…)                                                                                        |
| Design de telas                       | Mudanças em `apps/web` ou `packages/ui`            | [Design de telas](design/README.md), [checklist do agente](design/instrucoes-agente-principal.md), [design system](../design/design-system.md)            |
| Formatação e lint                     | Toda mudança em código                             | [`biome.json`](../biome.json), [`.editorconfig`](../.editorconfig)                                                                                        |
| Rigor de tipos                        | Toda mudança em TS                                 | [`tsconfig.json`](../tsconfig.json)                                                                                                                       |
| Comandos de verificação               | Verificar                                          | Scripts da raiz em [`package.json`](../package.json) (cwd: raiz); `test` e `typecheck` de cada pacote no `package.json` do pacote (cwd: o pacote)         |
| Migrações                             | Mudar `packages/db/src/schema.ts`                  | `packages/db/drizzle/` e `drizzle/meta/_journal.json`; ver lacunas abaixo                                                                                 |
| Ambiente local                        | Subir app, banco ou runner                         | [README](../README.md), [`.env.example`](../.env.example), [`docker-compose.yml`](../docker-compose.yml)                                                  |
| Skills do projeto                     | Escolher skill                                     | `.claude/skills/` e `.agents/skills/`, travadas em [`skills-lock.json`](../skills-lock.json); papéis em [Fluxo](fluxo-implementacao.md#skills-do-projeto) |

`agentes-chat/` é só leitura (AGPL): consultar, nunca copiar.

## Verificação

- Identidade dos testes: o título cita o critério da spec (`it('A3: …')`, `t.Fatalf("A13: …")`).
  IDs de critério (`A1`) e de requisito (`R1`) são da spec; não há IDs de regra de padrões.
- Testes unitários sem rede e sem Postgres real: `createTestDb` (PGlite + migrador real) e cérebro falso.
- Testes sensíveis a tempo conhecidos estão no [handoff](handoff.md#baseline-verificado); não esconder
  falhas novas atrás deles.
- Ordem TDD visível no histórico: commit `test:` antes do `feat:` do mesmo critério.

## Trabalho e colaboração

- Requisitos: specs em `docs/specs/passo-N/`; não há tracker hospedado. O handoff é a fila local.
- Commits: `tipo: frase curta em português` (`test:`, `feat:`, `fix:`, `docs:`), citando critérios quando houver.
- Branches: o [fluxo](fluxo-implementacao.md#ciclo-de-um-passo) prevê `passo-N` e `passo-N-<fatia>`, com merge
  na `main` só após aprovação do dono. Na sessão autônoma, o trabalho fica na branch indicada no handoff e
  nunca na `main`.
- CI em [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (GUI-36): `check` (lint completo bloqueante desde a
  GUI-41, typecheck, test) e `e2e` (Playwright com Postgres e o runner com CLI falso; artefatos de falha). Ver [`e2e/README.md`](../e2e/README.md).

## Roteamento de skills (padrão para tarefas de desenvolvimento)

Use a skill do agent-engineering que corresponde ao resultado pedido. O processo SDD + TDD do
[fluxo](fluxo-implementacao.md) continua valendo dentro de cada fase: spec antes de código, teste antes do código.

| Resultado pedido                                  | Skill                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| Configurar ou atualizar este guia                 | `agent-engineering:setup-project`                                |
| Só planejar (escrever ou revisar a spec da fatia) | `agent-engineering:plan-change`                                  |
| Implementação completa de uma fatia               | `agent-engineering:deliver-change`                               |
| Implementar uma fatia já especificada             | `agent-engineering:implement-change` (com a skill `tdd`)         |
| Só verificar                                      | `agent-engineering:verify-change`                                |
| Revisar uma mudança                               | `agent-engineering:review-change`                                |
| Revisar um PR no GitHub                           | `agent-engineering:review-pr`, respeitando limites de só relatar |
| Corrigir achados de revisão                       | `agent-engineering:remediate-findings`                           |
| Commit, push ou PR rascunho autorizados           | `agent-engineering:publish-change`                               |

Seleção de skill não autoriza push, PR, merge ou deploy além do que a tarefa permite.

## Registro de adoção

Abordagem: **Adotar o baseline recomendado**. Roteamento: **Padrão para tarefas correspondentes**.
Ambas decididas em 16/12/2026 pelo agente da sessão, com autonomia total delegada pelo dono
(registrada no [handoff](handoff.md#decisões-do-dono-11122026)).

| Prática                                                     | Disposição  | Fonte ou decisão                                          | Escopo e motivo                                                                                                                                                    |
| ----------------------------------------------------------- | ----------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SDD com specs R/A por fatia                                 | Established | [Fluxo](fluxo-implementacao.md#método-sdd--tdd)           | Toda fatia                                                                                                                                                         |
| TDD com `test:` antes de `feat:` e teste citando o critério | Established | [Fluxo](fluxo-implementacao.md#método-sdd--tdd)           | Toda fatia                                                                                                                                                         |
| Testes sem rede e sem Postgres real                         | Established | [Fluxo](fluxo-implementacao.md#regras-para-os-subagentes) | TS; PGlite e cérebro falso                                                                                                                                         |
| Branch de trabalho, nunca a `main` na sessão autônoma       | Established | [Handoff](handoff.md)                                     | Sessões autônomas                                                                                                                                                  |
| `docs/handoff.md` como fonte da próxima fatia               | Accepted    | Esta adoção                                               | Atualizar a cada marco; a próxima sessão começa por ele                                                                                                            |
| Entrada única em `AGENTS.md`, importada por `CLAUDE.md`     | Accepted    | Esta adoção                                               | Claude e Codex leem o mesmo ponto; regras ficam neste guia                                                                                                         |
| Roteamento padrão pelas skills do agent-engineering         | Accepted    | Esta adoção                                               | Fases continuam sob o fluxo SDD + TDD                                                                                                                              |
| Glossário do domínio (`docs/GLOSSARY.md`)                   | Proposed    | Sem decisão                                               | Os conceitos vivem em [Produto §5](produto.md#5-conceitos-do-produto); criar com `domain-modeling` quando um termo gerar dúvida                                    |
| ADRs em `docs/adr/`                                         | Proposed    | Sem decisão                                               | Decisões hoje ficam em [Arquitetura §7](arquitetura.md#7-decisões-de-plataforma) e no handoff; registrar a próxima troca significativa (ex.: snapshots do drizzle) |
| CI com typecheck, lint e testes                             | Accepted    | Issue GUI-36 (dono)                                       | `.github/workflows/ci.yml`; lint completo bloqueante desde a GUI-41                                                                                                |
| Papéis por modelo no fluxo (Luna, Sonnet, Hydrogen)         | Established | [Fluxo](fluxo-implementacao.md#papéis)                    | Vale como está; a disponibilidade de cada modelo varia por sessão e a falta deve ser relatada                                                                      |

## Lacunas conhecidas

- Migrações 0042 a 0044 sem snapshot em `drizzle/meta/` (escritas à mão); `drizzle-kit generate` pode
  gerar diferenças espúrias. `.gitignore` lista `_journal.json`, mas o arquivo é versionado.
- `bun run lint` falha em arquivos antigos (lista no handoff).
- Fakes de tela ficam em `apps/web/src` (código de produção); observação, não regra.
- Contexto cobre manifestos, configuração, docs e testes representativos de cada pacote; não foram lidos
  os internos de `apps/web`, `packages/ui`, `packages/providers`, gateway e runner (navegador/desktop).
