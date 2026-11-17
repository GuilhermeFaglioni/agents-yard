# Fatia 01 — Dados

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-1-01-dados`.

## Objetivo

Criar o esquema do passo 1 (contratos §2) em `packages/db`, com migração, um acesso ao banco que aceite
conexão injetada (para testes) e um seed de desenvolvimento.

## Fora de escopo

Regras de negócio (menções, execuções): ficam na fatia 03. Rotas: fatia 04.

## Requisitos

- **R1** Tabelas `members`, `channels`, `channel_members`, `agents`, `machines`, `messages`,
  `agent_runs`, `agent_run_steps`, `usage_records` exatamente como em contratos §2, com FKs, únicos,
  checks (`status`, `kind`, `author_kind`, exatamente-um em `channel_members` e no autor da mensagem,
  formato de `handle` e de `name` do canal) e índices.
- **R2** Uma nova migração gerada pelo drizzle-kit; a migração 0000 não muda.
- **R3** Tipo `Db` (cliente Drizzle com o esquema, comum aos drivers) e `createDb(pool)` para o pool
  `pg`; o PGlite fica só em `@agents-yard/db/testing` para não entrar no bundle do servidor. O `db`
  padrão continua existindo para o servidor.
- **R4** `newId()` exportado, gerando UUID v7.
- **R5** Função `seedWorkspace(db, { ownerUserId, runnerTokenHash })` idempotente: cria (se não
  existirem) a org `yard`, o membro `owner` ligado ao usuário recebido, o canal `geral`, a máquina
  `local` com o `token_hash` recebido e o agente `@yardie` (`brain = claude_code`, `machine_id` = `local`,
  instruções curtas), com o membro e o agente em `geral`. Devolve os ids. **Não** cria usuário nem senha:
  o CLI `db:seed` com Better Auth é da fatia 04.
- **R6** Helper de teste `createTestDb()` (PGlite em memória com as migrações aplicadas), exportado de
  um subpath só de teste (`@agents-yard/db/testing`).

## Seams

- `createTestDb()` + o cliente Drizzle: os testes inserem e leem por ele.

## Critérios de aceite

- **A1** Em PGlite com as migrações aplicadas, todas as tabelas do §2 existem e aceitam uma linha válida.
- **A2** Inserir duas execuções com o mesmo `(trigger_message_id, agent_id)` falha por unicidade.
- **A3** Inserir dois passos com o mesmo `(run_id, seq)` falha por unicidade.
- **A4** `agent_runs.status` fora do conjunto do §2 é rejeitado pelo banco.
- **A5** `channel_members` com `member_id` e `agent_id` ambos preenchidos (ou ambos nulos) é rejeitado.
- **A6** Check do autor da mensagem: `agent` sem `author_agent_id` é rejeitada; `member` com
  `author_agent_id` é rejeitada; `system` com os dois nulos é aceita; corpo só com espaços é rejeitado.
- **A6b** Duas máquinas com o mesmo `token_hash` falham; duas mensagens com o mesmo `client_id` no
  mesmo canal falham, e com `client_id` nulo não.
- **A7** `handle` com maiúscula ou espaço é rejeitado; dois agentes com o mesmo `handle` na mesma org falham.
- **A8** Toda tabela nova tem coluna `org_id not null` (teste lê o catálogo do banco).
- **A9** `newId()` gera IDs únicos e ordenáveis no tempo (dois IDs gerados em sequência ordenam corretamente).
- **A10** `seedWorkspace` chamado duas vezes (com um `user` inserido pelo teste) não duplica nada e
  devolve os mesmos ids.

## Verificação

`bun run typecheck`, `bun run lint`, `bun test` do pacote, `bun run db:generate` sem diferença pendente.
