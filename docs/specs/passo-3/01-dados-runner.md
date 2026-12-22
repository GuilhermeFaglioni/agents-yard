# Fatia 01 — Dados e protocolo v5/runner

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-3-01-dados-runner`.

## Requisitos

- **R1** Migração `0003_passo3_time` exatamente como contratos §1 (inclui `deleted_at`, `reason`,
  `root_message_id`, índice único parcial do bot), com migração de dados do bot do workspace. Journal com
  timestamp crescente. Schema Drizzle atualizado.
- **R2** Seed: Yardie como `workspace_bot`, descrição de §1, `model` de `SEED_AGENT_MODEL`, `effort` de
  `SEED_AGENT_EFFORT` (default `low`); idempotente. `.env.example` atualizado (trocar `CLAUDE_EFFORT` por
  `SEED_AGENT_EFFORT`).
- **R3** Protocolo v5 (§5): JSON Schema, tipos TS e Go regenerados, paridade testada.
- **R4** Runner: `--effort` vindo de `turn.agent.effort`; remover `CLAUDE_EFFORT`. Manter o log de erro
  não reconhecido do CLI.
- **R5** Motor/servidor só o mínimo para compilar com v5 (`effort` do agente no turno, `RunDTO.reason`
  e `MessageDTO.rootMessageId` preenchidos com o que já existe: `reason` da coluna, `rootMessageId` da coluna).

## Critérios de aceite

- **A1** Migração aplica em PGlite limpo e em banco com dados do passo 2; org com 1 agente → ele vira bot;
  segunda inserção de `workspace_bot` na mesma org falha.
- **A2** Checks de `effort`, `role`, `reason`, `description ≤ 280`, `topic ≤ 280`.
- **A3** Argv com `--effort low` quando o agente tem esforço; sem a flag quando nulo.
- **A4** Paridade Go↔TS v5; `hello` v4 recusado.

## Verificação

`bun run typecheck && bun run lint && bun run test`; `cd runner && go build -o /dev/null ./... && go test ./... -race && go vet ./...`.
