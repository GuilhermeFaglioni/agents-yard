# Estabilidade · 02 — Banco de teste rápido (GUI-40)

## Objetivo

No CI do GitHub, o job `check` fica vermelho por testes de banco que passam de 5 s sob carga: `seed cria a org
com o fuso…` (servidor), `A1: todas as tabelas do passo aceitam uma linha válida` e `migrations 0003–0014
preserve…` (db). Nenhum desses testes é lento por lógica própria. O custo vem de montar o banco:

- `createTestDb()` sobe um PGlite novo (o `initdb` em WASM leva ~1 s) e aplica as 48 migrações (mais ~0,7 s).
  Medido no CI: ~1,5–1,8 s por banco, em centenas de testes de db, engine e servidor.
- O teste do seed monta três bancos seguidos (~5,1 s no CI).
- Os testes de migração parcial também pagam o `initdb` antes de aplicar as primeiras migrações.

## Fora de escopo

Mudar o limite global do `bun test`, as migrações, o seed ou o comportamento de qualquer teste. Os testes de
migração parcial continuam aplicando as migrações uma a uma, porque é isso que verificam.

## Requisitos

- R1: `createTestDb()` aplica as migrações uma única vez por processo, num banco modelo, e guarda uma cópia do
  diretório de dados (`dumpDataDir`). Cada chamada devolve um PGlite novo carregado dessa cópia
  (`loadDataDir`), com pgvector, independente dos outros. Chamadas simultâneas compartilham o mesmo modelo; se a
  montagem do modelo falhar, a próxima chamada tenta de novo.
- R2: `createBlankPGlite()` devolve um PGlite vazio (sem migrações), carregado de uma cópia de um cluster recém
  criado, para os testes que aplicam só parte das migrações. Pula o `initdb` a cada teste.
- R3: os testes de migração parcial (`data.test.ts`, `passo10.test.ts`) usam `createBlankPGlite()`. Como aplicam
  migrações de verdade e populam dados, ganham um limite próprio de 15 s com o motivo escrito no teste. O
  limite global segue em 5 s para todo o resto.
- R4: o modelo migrado é montado antes do primeiro teste, num preload do `bun test` (`bunfig.toml`) dos pacotes
  que usam `createTestDb()` (db, engine e servidor). Sem isso, o primeiro teste de banco do processo pagava a
  montagem inteira (~5 s no CI) e estourava o limite. O preload não tem limite de tempo.

## Critérios de aceite

- A1 (R1): dois bancos de `createTestDb()` são isolados (o que se grava num não aparece no outro), têm todas as
  migrações do journal registradas em `drizzle.__drizzle_migrations` e aceitam o tipo `vector`.
- A2 (R1): chamadas simultâneas a `createTestDb()` devolvem bancos prontos e isolados.
- A3 (R2): `createBlankPGlite()` devolve um banco sem tabelas do projeto, em que as três primeiras migrações se
  aplicam pelo migrador do Drizzle.
- A4: as suítes de db, engine e servidor passam com o limite padrão. No container, o tempo por teste de banco cai
  de ~1,7 s para ~0,3 s (medido e registrado no PR).
- A6 (R4): `bunfig.toml` de db, engine e servidor carrega o preload, e um arquivo de teste rodado sozinho já
  encontra o modelo pronto antes de chamar `createTestDb()`.
- A5: o job `check` do CI fica verde no PR.
