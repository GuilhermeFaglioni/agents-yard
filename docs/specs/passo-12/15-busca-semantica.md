# Passo 12 · Fatia 15 — Busca semântica na memória e no histórico (GUI-31)

## Objetivo

Buscar por significado (vetores no pgvector) em memória, regras, mensagens e resumos de run dos agentes,
para a pessoa (rota da API) e para o agente (ferramenta `recall`), sem inflar o prompt. Só self-host: nada
de serviço externo obrigatório.

## Constatações

- `docker-compose.yml` usa `pgvector/pgvector:pg17`: a extensão `vector` está disponível em produção.
- O PGlite dos testes (`@electric-sql/pglite` 0.5.16) **não** traz mais `@electric-sql/pglite/vector`; a
  extensão saiu para o pacote oficial `@electric-sql/pglite-pgvector` (mesmo repositório da Electric,
  Apache-2.0, 66 KB). A versão `0.0.17` tem `peerDependencies` exatamente `@electric-sql/pglite@0.5.16`.
  Ela traz o pgvector 0.8.7 (HNSW, `<=>`, `hnsw.iterative_scan`).
- "Memória" no produto é texto: `agents.memory` e `teams.memory` (até 8000 caracteres cada), já postos
  inteiros no prompt. Não há tabela de memória.
- "Registros de run": o passo `agent_run_steps.kind = 'message'` guarda `data.text` (resumo final) quando a
  run não postou mensagem; quando postou, a mensagem já é indexada como mensagem.
- `agent_records` (registros estruturados, dados pessoais e financeiros) só são lidos por quem gerencia o
  agente (`requireAgentManager`) e já têm `records_query` para o agente: ficam fora desta fatia.

## Decisões

### Dependência nova (inevitável)

`@electric-sql/pglite-pgvector@0.0.17` (exata) em `packages/db`. Sem ela a migração com `CREATE EXTENSION
vector` quebraria todas as suítes (todas migram no PGlite), e a SQL real (índice, operador, filtros de
permissão) ficaria sem teste. A alternativa (migração condicional com `real[]` no PGlite) faria o esquema
de teste divergir do de produção. `createTestDb` carrega a extensão; custo medido: ~35 ms por banco.

### Modelo de embeddings e custo

Interface `Embedder` em `packages/providers` (`id`, `dimensions`, `local`, `embed(texts)`):

- **Padrão: `hash-ngram-v1:256`, local e determinístico.** Normaliza (NFKD, sem acento, minúsculas), tira
  stopwords curtas de PT-BR e EN-US, e soma por _feature hashing_ (FNV-1a, sinal por bit) palavras (peso 1)
  e trigramas de caracteres de cada palavra (peso 0,5); normaliza L2. Sem rede, sem modelo para baixar.
  É **lexical-difuso**: casa variações de acento, caixa, flexão e cognatos (deploy/deploy,
  servidor/server parcialmente), não sinônimos nem tradução. Texto sem nenhuma palavra (só emoji) usa o
  texto cru como feature, então o vetor nunca é zero.
- **Opcional: endpoint compatível com OpenAI** (`POST {EMBEDDINGS_URL}/embeddings`, ex.: Ollama
  `http://localhost:11434/v1` com `nomic-embed-text` ou `bge-m3`, ou um provedor pago) ligado só se
  `EMBEDDINGS_URL` e `EMBEDDINGS_MODEL` existirem (`EMBEDDINGS_API_KEY` opcional). Pede `dimensions: 256`;
  vetor maior é truncado e renormalizado (válido para modelos Matryoshka: nomic-embed-text v1.5,
  text-embedding-3-*); vetor menor é erro. Id `openai:<modelo>:256`.
- **Dimensão: 256** (tamanho Matryoshka oficial dos modelos acima; bom equilíbrio para o hashing).
- **Custo:** local ≈ 1–5 µs de CPU por trecho curto (sem custo por token). Armazenamento: 256 × 4 B =
  1 KB por vetor + ~8 B de cabeçalho + texto do trecho (≤ 1000 caracteres); HNSW (m = 16) acrescenta da
  ordem de 1–2 KB por linha. 100 mil trechos ≈ 300 MB no pior caso. Provedor pago: preço por token do
  provedor (ex.: text-embedding-3-small cobra por milhão de tokens); só os trechos novos ou alterados são
  enviados. Ollama local: só CPU/GPU da máquina.
- Cada linha guarda `embedder`; a busca só compara vetores do embedder ativo. Trocar de embedder faz a
  sincronização reindexar tudo aos poucos (as linhas antigas ficam até a limpeza; ver lacunas).

### Tabela e índice (migração 0046)

- Migração **0046_semantic_index** escrita à mão, journal à mão (sem snapshot), `when` 1797500000000.
  Número 0046 porque o PR #14 (GUI-30) usa 0045; ao integrar os dois, o journal fica com 0045 antes de
  0046 (o `when` desta é maior). Banco que aplicou esta branch antes do #14 pularia a 0045 (o migrador
  do drizzle compara `when`): integrar o #14 primeiro.
- `CREATE EXTENSION IF NOT EXISTS vector` (no compose o usuário do banco é superusuário).
- Tabela `semantic_chunks`: `id`, `org_id` (cascade), `source_kind` (`message`, `run_summary`, `rule`,
  `agent_memory`, `team_memory`), `source_id`, `chunk` (≥ 0), `channel_id`, `agent_id`, `team_id`
  (cascade), `content` (1–1000 caracteres), `content_hash`, `embedder`, `embedding vector(256)`,
  `source_created_at`, `created_at`. Único `(embedder, source_kind, source_id, chunk)`.
- Índices: HNSW `embedding vector_cosine_ops` (m = 16, ef_construction = 64, padrões); btree
  `(org_id, source_kind)` e `(channel_id)`.
- Consulta com filtro: `SET LOCAL hnsw.iterative_scan = relaxed_order` e `hnsw.ef_search = 100` numa
  transação, resultado materializado e reordenado (receita do pgvector 0.8 para filtro + HNSW).

### Quando indexar

Sincronização incremental e idempotente `syncSemanticIndex` (sem gancho em cada escrita):

- Mensagens (`member`/`agent`, com canal) e resumos de run (passo `message` com `data.text`, run com canal)
  são imutáveis: entra o que não tem linha para o embedder ativo, mais novos primeiro, em lotes.
- Regras e memórias (mutáveis e poucas): compara o hash do texto atual com o guardado; insere o novo,
  troca o alterado e apaga o órfão (regra apagada, memória vazia, agente ou time apagado).
- Roda no `maintenanceTick` (a cada minuto, lote 500, falha só registrada no log) e antes de cada busca da
  org (lote 100), o que deixa a busca fresca com o embedder local. Inserção com `ON CONFLICT DO NOTHING`
  (duas sincronizações ao mesmo tempo não duplicam).
- Fatiamento: texto em trechos de até 800 caracteres em quebra de parágrafo/frase/espaço, no máximo 8
  trechos por fonte; memória quebra por parágrafo e linha.

### Permissão

- Pessoa (`member`): só a própria org; `message`/`run_summary` só de canais (inclui DMs) em que ela está em
  `channel_members` e que não foram apagados (regra estrita, a mesma da busca por palavra-chave do PR #11);
  `rule`/`agent_memory` de agentes não apagados da org e `team_memory` de times não apagados (as rotas de
  leitura de regras e memória já liberam para qualquer membro da org).
- Agente (na run): `message`/`run_summary` só do **canal da run** (nada de outros canais em que ele está,
  para não vazar para quem não os vê); `rule`/`agent_memory` só dele; `team_memory` só dos times em que ele
  é membro ou líder. Run sem canal não vê mensagens.

### Uso pelo agente

Ferramenta nativa `recall` (busca sob demanda), anunciada em toda run (só leitura). Nada é injetado no
prompt: o agente pede quando precisa. Entrada `{ query (2–500), limit? (1–8, padrão 5) }`. Saída JSON com
no máximo `limit` itens, trecho de até 300 caracteres e orçamento total de 2000 caracteres.

### Rota

`GET /api/orgs/:orgId/search/semantic?q=&limit=&kinds=`: `q` com 2 a 500 caracteres após `trim` (senão 400
`invalid_query`), `limit` 1–20 (padrão 10), `kinds` lista separada por vírgula dos tipos acima. Resposta
`{ embedder, results: [{ kind, sourceId, channelId, agentId, teamId, snippet, score, createdAt }] }`,
um resultado por fonte (o melhor trecho), `score` = 1 − distância de cosseno, só `score ≥ 0,12`.
Embedder fora do ar: 503 `embeddings_unavailable`.

## Fora de escopo

- Interface web (a paleta de comandos do PR #11 é o lugar natural; fica para depois para não conflitar).
- `agent_records`, passos de ferramenta (`tool_call`/`tool_result`: saída crua pode ter segredo), mensagens
  só de tarefa (sem canal), tarefas e skills.
- Limpeza das linhas de embedder antigo após troca de modelo, e reindexação forçada por rota.
- Tradução entre idiomas com o embedder local (precisa do modelo opcional multilíngue).

## Requisitos

- R1 (db): migração 0046 cria a extensão, a tabela e os índices; o PGlite de teste carrega pgvector.
- R2 (providers): embedder local determinístico de 256 dimensões, normalizado, sem rede.
- R3 (providers): embedder compatível com OpenAI configurável por ambiente, desligado por padrão.
- R4 (engine): `syncSemanticIndex` indexa as cinco fontes de forma incremental e idempotente.
- R5 (engine): `semanticSearch` ordena por similaridade e aplica a permissão de pessoa ou de agente.
- R6 (engine): ferramenta `recall` com orçamento de saída, sem mudar o prompt.
- R7 (servidor): rota de busca semântica com validação, permissão e erro de embedder.
- R8 (engine): o `maintenanceTick` sincroniza o índice sem quebrar se o embedder falhar.

## Seams

`createTestDb` (PGlite + migrador real), `createHashEmbedder`/`createOpenAICompatibleEmbedder` (com
`fetch` injetado), `syncSemanticIndex`/`semanticSearch` (engine, banco real em PGlite),
`createToolGateway().listTools/call` com cérebro falso (`createEngineFixture`), `createApp().request`.

## Critérios de aceite

- A1 (R1): depois das migrações existem a extensão `vector`, a tabela `semantic_chunks` com
  `embedding vector(256)` e o índice HNSW com `vector_cosine_ops`; a CHECK de `source_kind` recusa tipo
  desconhecido.
- A2 (R2): o embedder local devolve 256 números com norma 1, igual para a mesma entrada, igual com e sem
  acento/caixa, e não zero para texto só com emoji.
- A3 (R3): `embedderFromEnv` sem `EMBEDDINGS_URL` devolve o local; com URL e modelo chama
  `POST {url}/embeddings` com `model`, `input` e `dimensions: 256` (e `Authorization` se houver chave),
  trunca e renormaliza vetor maior e falha com vetor menor.
- A4 (R4): a sincronização indexa mensagem de pessoa e de agente (não de sistema), resumo de run, regra,
  memória de agente e de time; a segunda chamada não insere nada; regra editada troca o trecho e regra
  apagada some.
- A5 (R5): com dados em PT-BR e EN-US, consulta em português traz primeiro o conteúdo português
  relevante e consulta em inglês o inglês; o irrelevante fica atrás ou fora.
- A6 (R5): pessoa só vê a própria org, só mensagens de canais em que está; canal apagado e agente apagado
  somem.
- A7 (R5): agente só vê mensagens do canal da run, as próprias regras e memória e a memória dos próprios
  times.
- A8 (R6): `recall` aparece em `listTools`; chamado pelo cérebro falso devolve resultados do canal da run,
  respeita o orçamento (≤ limit itens, trecho ≤ 300, total ≤ 2000) e o prompt do sistema não traz o
  histórico; entrada inválida vira `isError`.
- A9 (R7): a rota responde 400 para `q` curto ou longo, 403 fora da org, devolve só o que a pessoa pode ver
  (um resultado por fonte) e 503 `embeddings_unavailable` quando o embedder falha.
- A10 (R8): `maintenanceTick` indexa o pendente; com embedder que falha, o tick termina e reagenda.
