# Fatia 01 — Dados

**Dono:** back-end (GPT-6 Luna). **Depende de:** nada. **Branch:** `passo-1/01-dados`.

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
- **R3** `createDb(connection)` exportado: recebe um pool `pg` ou uma instância PGlite e devolve o
  cliente Drizzle tipado. O `db` padrão continua existindo para o servidor.
- **R4** `newId()` exportado, gerando UUID v7.
- **R5** Script `bun run db:seed` idempotente: cria (se não existirem) a org `yard`, um usuário
  `dev@agents.yard` com senha vinda de `SEED_PASSWORD` (via Better Auth, não SQL direto — ou, se a
  fatia não tiver acesso ao Better Auth, deixa o usuário para a fatia 04 e documenta), o membro, o canal
  `geral`, a máquina `local` com `token_hash = sha256(RUNNER_TOKEN)` e o agente `@yardie`
  (`brain = claude_code`, instruções curtas), todos membros de `geral`.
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
- **A6** Mensagem com `author_kind = 'agent'` sem `author_agent_id` é rejeitada.
- **A7** `handle` com maiúscula ou espaço é rejeitado; dois agentes com o mesmo `handle` na mesma org falham.
- **A8** Toda tabela nova tem coluna `org_id not null` (teste lê o catálogo do banco).
- **A9** `newId()` gera IDs únicos e ordenáveis no tempo (dois IDs gerados em sequência ordenam corretamente).
- **A10** Rodar o seed duas vezes não duplica nada (teste contra PGlite, com o passo do Better Auth isolado).

## Verificação
`bun run typecheck`, `bun run lint`, `bun test` do pacote, `bun run db:generate` sem diferença pendente.
