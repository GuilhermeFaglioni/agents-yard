# Agents Yard

Scaffold inicial do Agents Yard. Requer Bun, Go e Docker (para o Postgres).

1. Copie `.env.example` para `.env` e ajuste os segredos.
2. Inicie somente o banco: `docker compose up -d postgres`.
3. Instale dependências: `bun install`.
4. Aplique a migração: `bun run db:migrate`.
5. Inicie API e web: `bun run dev` (API em `:3000`, web em `:5173`).
6. Para testar o runner, em outro terminal: `cd runner && RUNNER_TOKEN=local-runner-token go run .`.

O acesso ao banco é necessário para autenticação. Cadastro fechado por convite ainda é TODO.
Para rodar em casa por um túnel e atualizar de longe, veja [`docs/implantacao.md`](docs/implantacao.md).
O protocolo e o runner estão em `packages/protocol` e `runner/`.
