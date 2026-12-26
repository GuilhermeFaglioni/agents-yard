# Registros por agente — dados estruturados além da memória

## Objetivo

Dar a cada agente um armazenamento estruturado e privado para dados que crescem ao longo do
tempo (renda, contas, lançamentos, aportes, orçamento…). A memória de texto (`agents.memory`)
passa a valer só para **comportamento e preferências**: ela é reescrita inteira, tem teto de 8000
caracteres e entra no prompt em todo turno, então não serve como livro-caixa.

## Fora de escopo

- Aba "Dados" na tela do agente. Depende de decisão de design (`docs/design/`): a lista de abas do
  painel do agente está nos wireframes 07 e 10, e a divergência é bloqueante. Fica para uma fatia própria.
- Compartilhar registros entre agentes ou com times. Registros são sempre de um único agente.
- Migrar os dados já guardados em texto na memória do agente Financeiro. Isso é feito depois, com
  confirmação do dono.
- Diminuir o teto de `agents.memory`. O banco hoje já tem linhas de 3027 caracteres; baixar o teto
  com uma migração quebraria essas linhas. O efeito de comportamento vem do prompt e da descrição
  da tool, não do teto.
- Consultas com junção entre coleções, JOIN ou SQL livre. Só filtros, ordenação e agregação simples.

## Modelo de dados

**R1 — `agent_collections`.** Colunas: `id text pk`, `org_id text not null references organizations
on delete cascade`, `agent_id text not null references agents on delete cascade`, `name text not
null`, `fields jsonb not null`, `source_run_id text null`, `created_at`, `updated_at`.
Unique `(agent_id, name)`. Check: `name ~ '^[a-z][a-z0-9_]{0,39}$'`.

**R2 — `agent_records`.** Colunas: `id text pk`, `org_id text not null references organizations
on delete cascade`, `agent_id text not null references agents on delete cascade`, `collection_id
text not null references agent_collections on delete cascade`, `data jsonb not null`,
`source_run_id text null`, `created_at`, `updated_at`, `deleted_at timestamptz null`.
Índice `(agent_id, collection_id, created_at)` onde `deleted_at is null`.

**R3 — Aditiva.** Uma migração nova em `packages/db/drizzle/`. Nenhuma migração anterior é alterada.

## Contratos de campos

Cada coleção declara `fields`: lista de 1 a 30 objetos `{ name, type, required?, values? }`.

| `type`    | Valor aceito                             | Restrições                                                                |
| --------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| `text`    | string                                   | até 2000 caracteres                                                       |
| `number`  | número finito                            | —                                                                         |
| `date`    | string `YYYY-MM-DD` válida no calendário | —                                                                         |
| `boolean` | `true` ou `false`                        | —                                                                         |
| `enum`    | uma das `values`                         | `values`: 1 a 50 strings de até 80 caracteres; obrigatório só para `enum` |

`name` de campo segue `^[a-z][a-z0-9_]{0,39}$`, sem repetir dentro da coleção. `required` é `false`
por padrão. Campo não declarado em um registro é erro (`unknown_field`). Um registro serializado
tem no máximo 8 KB.

## Limites

- 20 coleções ativas por agente.
- 20.000 registros ativos (não apagados) por agente.
- `records_query` lê no máximo 20.000 linhas por chamada e retorna no máximo 500 linhas (padrão 100).

## Tools do agente

Disponíveis nas execuções com `reason !== 'verify'`, como `update_memory`. Todas são confinadas por
`org_id` e `agent_id` do run. Erros de entrada devolvem `isError: true` com mensagem em português.

**R4 — `records_define`** `{ collection, fields }`. Cria a coleção. Nome duplicado → `collection_exists`.

**R5 — `records_insert`** `{ collection, data }`. Valida `data` contra os campos. Retorna o id.

**R6 — `records_update`** `{ collection, id, data }`. Mescla os campos enviados no registro e valida
o resultado. Registro apagado ou de outro agente → `not_found`.

**R7 — `records_delete`** `{ collection, id }`. Exclusão lógica (`deleted_at`).

**R8 — `records_query`** `{ collection, filters?, dateField?, from?, to?, orderBy?, dir?, limit?,
aggregate? }`.

- `filters`: até 10 objetos `{ field, op, value }` com `op` em `eq|neq|gt|gte|lt|lte|contains`.
  `gt/gte/lt/lte` valem só para `number` e `date`; `contains` só para `text`. Campo inexistente → `unknown_field`.
- `dateField`, `from`, `to` (`YYYY-MM-DD`, inclusivos): recorte por campo `date`.
- `orderBy` (campo) e `dir` (`asc|desc`, padrão `asc`). Sem `orderBy`, a ordem é do mais recente para o mais antigo.
- `aggregate`: `{ op, field?, groupBy? }` com `op` em `count|sum|avg|min|max`. `sum|avg|min|max`
  exigem `field` do tipo `number`. `groupBy` é um campo `text|enum|boolean|date`.
- Retorno: `{ rows }` ou `{ groups: [{ key, value }] }` para agregação com `groupBy`, ou `{ value }`
  para agregação sem `groupBy`. A agregação é feita pelo banco ou pelo motor, nunca pelo modelo.

## Acesso humano (API do dono)

**R9.** Só o dono da organização lê ou apaga registros de agente. Membro comum recebe 403.

- `GET /api/orgs/:orgId/agents/:agentId/collections` → coleções com campos.
- `GET /api/orgs/:orgId/agents/:agentId/collections/:name/records?limit=` → registros ativos, mais
  recentes primeiro, até 200.
- `DELETE /api/orgs/:orgId/agents/:agentId/records/:recordId` → exclusão lógica.

## Prompt e memória

**R10.** O prompt do agente (`execute-run.ts`) ganha uma regra: dado pessoal, financeiro ou qualquer
registro que cresce vai para `records_*`, não para a memória; a memória guarda só comportamento e
preferências. A descrição da tool `update_memory` repete essa regra.

## Critérios de aceite

- **A1** `records_define` cria coleção válida e recusa nome inválido, campo duplicado, `enum` sem
  `values` e coleção duplicada (`collection_exists`). Testes: `records.test.ts`.
- **A2** `records_insert` aceita registro válido e recusa tipo errado, data inexistente (`2026-02-30`),
  campo não declarado e campo `required` ausente.
- **A3** `records_update` mescla campos e revalida. Coleção de outro agente retorna `collection_not_found`; registro apagado ou inexistente retorna `not_found`.
- **A4** `records_delete` é lógico: o registro some das consultas e o id não é reutilizado.
- **A5** `records_query` aplica filtros, recorte de datas inclusivo, ordenação e limite (padrão 100, máximo 500).
- **A6** Agregação: `sum` e `avg` por `groupBy`; `sum` em campo `text` é recusado.
- **A7** Isolamento: um agente não vê coleções nem registros de outro agente da mesma org (`collection_not_found`).
- **A8** Limite de 20 coleções e de 20.000 registros ativos são aplicados.
- **A9** Execução com `reason: 'verify'` não usa as tools de registros (recebe erro).
- **A10** Rota de dono: owner lista coleções e registros e apaga registro; membro recebe 403 nas três rotas. Testes: `app.test.ts`.
- **A11** A migração é aditiva e as linhas existentes de `agents` e `messages` não mudam.

## Casos de borda

- Apagar um registro não libera limite de contagem por soma: a contagem é só de ativos, então apagar libera espaço.
- Atualização que deixa um `required` vazio é recusada e o registro antigo fica intacto.
- `number` aceita inteiros e decimais, mas `NaN` e `Infinity` são recusados.
- Filtro `eq` em `number` compara valor numérico, não string.
