# Fluxo de implementação

Como cada passo (`docs/passos/passo-N.md`) vira código.

## Papéis

| Papel                                     | Quem                               | Faz                                                                                                                                                                       |
| ----------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orquestrador                              | Thread principal (Claude Opus 5.5) | Quebra o passo em fatias, escreve o brief de cada uma, dispara subagentes, corrige achados pequenos, integra e verifica                                                   |
| Back-end, dados, motor, runner, protocolo | GPT-6 Luna, esforço xhigh          | Implementa fatias de servidor, banco, motor, Go                                                                                                                           |
| Frontend e UI                             | Claude Sonnet 5.5, esforço low     | Implementa fatias de web e `packages/ui`, seguindo `docs/design/` (telas, layout e checklist em `docs/design/instrucoes-agente-principal.md`) e `design/` (design system) |
| Revisão                                   | Gemini 4 Hydrogen, thinking high   | Revisa cada fatia antes do merge                                                                                                                                          |

## Método: SDD + TDD

- **SDD (Spec-Driven Development):** nenhuma linha de código sem spec. Cada fatia tem um arquivo
  `docs/specs/passo-N/<fatia>.md` com: objetivo, fora de escopo, requisitos numerados (`R1`, `R2`…),
  contratos (tipos, esquemas, rotas, mensagens do protocolo, tabelas), casos de borda e critérios de
  aceite numerados (`A1`, `A2`…), cada um ligado a um ou mais testes.
- **TDD:** fatias verticais, um critério por vez: teste que falha (vermelho), mínimo de código para
  passar (verde), repete. Nunca todos os testes primeiro. Refatoração fica para a revisão. O histórico
  mostra a ordem: o commit `test:` de cada critério vem antes do `feat:` que o satisfaz.
- **Seams (pontos de teste):** cada spec declara em quais interfaces públicas os testes ficam. Quem
  confirma é o revisor na revisão da spec, não o usuário (a skill `tdd` pede confirmação ao usuário;
  aqui essa confirmação é do revisor).
- **Rastreabilidade:** todo teste cita o critério que cobre (ex.: `it("A3: falha transitória volta a queued", …)`);
  todo critério tem pelo menos um teste. O revisor checa spec ↔ testes ↔ código.
- A spec é viva: se a implementação revelar algo, a spec muda **antes** do código, no mesmo branch.

## Ciclo de um passo

1. **Fatiar e especificar.** O orquestrador quebra o passo em fatias pequenas e verificáveis e escreve
   a spec de cada uma (SDD). O revisor (Hydrogen) revisa as specs antes de qualquer código: lacunas,
   contradições com os docs, critérios não testáveis. Fatias independentes rodam em paralelo.
2. **Implementar (TDD).** Cada fatia vai a um subagente num **worktree próprio**, numa branch
   `passo-N-<fatia>` criada a partir da branch do passo (`passo-N`), com a spec já commitada. O
   subagente escreve os testes dos critérios, confirma que falham, implementa até passarem e refatora,
   commitando nessa ordem.
3. **Revisar.** Um subagente revisor (Hydrogen) lê o diff contra a spec, os docs (`produto.md`,
   `arquitetura.md`, o passo, `docs/design/` e `design/`) e as armadilhas conhecidas; confere a rastreabilidade e a
   ordem teste→código; roda as verificações.
   Achado pequeno: o orquestrador corrige. Achado grande: volta para um novo implementador com a
   spec, os achados e as objeções.
4. **Integrar.** O orquestrador faz merge da fatia na branch `passo-N` e roda tudo: typecheck, lint,
   testes, build da web, `go build`/`go test`.
5. **Entregar.** No fim do passo, o orquestrador apresenta o resultado integrado. **O usuário aprova
   só no fim do passo**; o merge em `main` acontece depois da aprovação.

## Skills do projeto

Instaladas por projeto (de `mattpocock/skills`, MIT) em `.claude/skills/` (Claude) e `.agents/skills/`
(Codex e Antigravity), travadas em `skills-lock.json`:

| Skill             | Quem usa                                                             |
| ----------------- | -------------------------------------------------------------------- |
| `tdd`             | implementadores, em toda fatia                                       |
| `codebase-design` | orquestrador ao fatiar e escrever specs (módulos, interfaces, seams) |
| `domain-modeling` | orquestrador: glossário do domínio e ADRs                            |
| `code-review`     | revisor                                                              |
| `diagnosing-bugs` | quem estiver depurando uma falha                                     |

Não instaladas, de propósito: Superpowers (traz um fluxo próprio de brainstorm, plano e execução que
duplicaria e conflitaria com este) e Ponytail (otimiza para a menor mudança possível, o que briga com
specs completas, e não roda em `claude -p`).

## Regras para os subagentes

- Ler o passo e os docs antes de começar. `agentes-chat/` é só consulta, nunca cópia.
- Trabalhar só no escopo da fatia; nada fora dos arquivos combinados sem justificar.
- Testes unitários obrigatórios, sem rede, sem Postgres real (PGlite e cérebro falso).
- Relatar: o que mudou, resultado de cada verificação, decisões tomadas fora do brief.
