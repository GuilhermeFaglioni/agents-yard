/**
 * Busca semântica (docs/specs/passo-12/15-busca-semantica.md): sincronização incremental do índice
 * `semantic_chunks` e consulta por similaridade com permissão de pessoa ou de agente.
 */
import { createHash } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { Embedder } from '@agents-yard/providers';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  type SQL,
  sql,
} from 'drizzle-orm';

export type SemanticSourceKind = schema.SemanticSourceKind;
export const SEMANTIC_KINDS: readonly SemanticSourceKind[] = [
  'message',
  'run_summary',
  'rule',
  'agent_memory',
  'team_memory',
];
const CHUNK_MAX = 800;
const MESSAGE_MAX_CHUNKS = 8;
const MEMORY_MAX_CHUNKS = 40;
const EMBED_BATCH = 64;
/** Similaridade mínima (1 − distância de cosseno) para um trecho entrar no resultado. */
export const SEMANTIC_MIN_SCORE = 0.12;
const SNIPPET_MAX = 240;

/** O embedder não conseguiu gerar o vetor da consulta (provedor fora do ar, resposta inválida). */
export class SemanticEmbedderError extends Error {
  constructor(readonly causeError: unknown) {
    super('embeddings_unavailable');
  }
}

export type SemanticViewer =
  | { kind: 'member'; memberId: string }
  | { kind: 'agent'; agentId: string; channelId: string | null };

export type SemanticResult = {
  kind: SemanticSourceKind;
  sourceId: string;
  channelId: string | null;
  agentId: string | null;
  teamId: string | null;
  snippet: string;
  score: number;
  createdAt: string;
};

export type SemanticChunkInput = {
  orgId: string;
  sourceKind: SemanticSourceKind;
  sourceId: string;
  channelId: string | null;
  agentId: string | null;
  teamId: string | null;
  text: string;
  hash: string;
  sourceCreatedAt: Date;
};

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function hardSplit(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = rest.lastIndexOf(' ', max);
    const at = cut > max / 2 ? cut : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Mensagens e resumos: parágrafos e frases juntados até `CHUNK_MAX`, no máximo 8 trechos. */
export function chunkMessage(text: string): string[] {
  const pieces = text
    .split(/\n\s*\n/)
    .flatMap((paragraph) => paragraph.split(/(?<=[.!?])\s+/))
    .flatMap((piece) => hardSplit(piece, CHUNK_MAX));
  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + 1 + piece.length > CHUNK_MAX) {
      chunks.push(current);
      current = piece;
    } else current = current ? `${current} ${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks.slice(0, MESSAGE_MAX_CHUNKS);
}

/** Memória: uma linha por trecho (cada linha costuma ser um fato), no máximo 40 trechos. */
export function chunkMemory(text: string): string[] {
  return text
    .split('\n')
    .flatMap((line) => hardSplit(line, CHUNK_MAX))
    .filter(Boolean)
    .slice(0, MEMORY_MAX_CHUNKS);
}

async function embedAll(embedder: Embedder, texts: string[]) {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH)
    vectors.push(...(await embedder.embed(texts.slice(i, i + EMBED_BATCH))));
  return vectors;
}

export async function insertSemanticChunks(
  db: Db,
  embedder: Embedder,
  sources: { input: SemanticChunkInput; chunks: string[] }[],
) {
  const flat = sources.flatMap(({ input, chunks }) =>
    chunks.map((content, chunk) => ({ input, content, chunk })),
  );
  if (flat.length === 0) return 0;
  const vectors = await embedAll(
    embedder,
    flat.map(({ content }) => content),
  );
  let inserted = 0;
  for (let i = 0; i < flat.length; i += 200) {
    const rows = flat.slice(i, i + 200).map(({ input, content, chunk }, j) => ({
      id: newId(),
      orgId: input.orgId,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      chunk,
      channelId: input.channelId,
      agentId: input.agentId,
      teamId: input.teamId,
      content,
      contentHash: input.hash,
      embedder: embedder.id,
      embedding: vectors[i + j] as number[],
      sourceCreatedAt: input.sourceCreatedAt,
    }));
    const result = await db
      .insert(schema.semanticChunks)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: schema.semanticChunks.id });
    inserted += result.length;
  }
  return inserted;
}

const indexed = (
  db: Db,
  embedder: Embedder,
  kind: SemanticSourceKind,
  sourceId: SQL | unknown,
) =>
  notExists(
    db
      .select({ one: sql`1` })
      .from(schema.semanticChunks)
      .where(
        and(
          eq(schema.semanticChunks.sourceKind, kind),
          sql`${schema.semanticChunks.sourceId} = ${sourceId}`,
          eq(schema.semanticChunks.embedder, embedder.id),
        ),
      ),
  );

/** Fontes mutáveis: insere o que falta ou mudou e apaga o órfão, comparando o hash do texto inteiro. */
async function syncMutable(
  db: Db,
  embedder: Embedder,
  kind: 'rule' | 'agent_memory' | 'team_memory',
  orgId: string | undefined,
  desired: { input: SemanticChunkInput; chunks: string[] }[],
) {
  const existing = await db
    .selectDistinct({
      sourceId: schema.semanticChunks.sourceId,
      contentHash: schema.semanticChunks.contentHash,
    })
    .from(schema.semanticChunks)
    .where(
      and(
        eq(schema.semanticChunks.sourceKind, kind),
        eq(schema.semanticChunks.embedder, embedder.id),
        orgId ? eq(schema.semanticChunks.orgId, orgId) : undefined,
      ),
    );
  const want = new Map(desired.map((item) => [item.input.sourceId, item]));
  const stale = existing
    .filter((row) => want.get(row.sourceId)?.input.hash !== row.contentHash)
    .map((row) => row.sourceId);
  const fresh = new Set(
    existing
      .filter((row) => want.get(row.sourceId)?.input.hash === row.contentHash)
      .map((row) => row.sourceId),
  );
  let deleted = 0;
  for (let i = 0; i < stale.length; i += 500) {
    const removed = await db
      .delete(schema.semanticChunks)
      .where(
        and(
          eq(schema.semanticChunks.sourceKind, kind),
          eq(schema.semanticChunks.embedder, embedder.id),
          inArray(schema.semanticChunks.sourceId, stale.slice(i, i + 500)),
        ),
      )
      .returning({ sourceId: schema.semanticChunks.sourceId });
    deleted += new Set(removed.map((row) => row.sourceId)).size;
  }
  const missing = desired.filter((item) => !fresh.has(item.input.sourceId));
  const inserted = await insertSemanticChunks(db, embedder, missing);
  return { inserted, deleted };
}

/**
 * Sincroniza o índice semântico de uma org (ou de todas). Idempotente: mensagens e resumos de run sem
 * linha entram (mais novos primeiro, até `batch` de cada), regras e memórias são comparadas por hash.
 */
export async function syncSemanticIndex(
  db: Db,
  embedder: Embedder,
  options: { orgId?: string; batch?: number } = {},
): Promise<{ inserted: number; deleted: number }> {
  const { orgId } = options;
  const batch = options.batch ?? 200;
  let inserted = 0;
  let deleted = 0;

  const messages = await db
    .select({
      id: schema.messages.id,
      orgId: schema.messages.orgId,
      channelId: schema.messages.channelId,
      authorAgentId: schema.messages.authorAgentId,
      body: schema.messages.body,
      createdAt: schema.messages.createdAt,
    })
    .from(schema.messages)
    .innerJoin(
      schema.channels,
      eq(schema.channels.id, schema.messages.channelId),
    )
    .where(
      and(
        orgId ? eq(schema.messages.orgId, orgId) : undefined,
        inArray(schema.messages.authorKind, ['member', 'agent']),
        // só com anexo: sem texto não há o que indexar, e a linha voltaria a cada rodada
        ne(schema.messages.body, ''),
        isNull(schema.channels.deletedAt),
        indexed(db, embedder, 'message', schema.messages.id),
      ),
    )
    .orderBy(desc(schema.messages.createdAt))
    .limit(batch);
  inserted += await insertSemanticChunks(
    db,
    embedder,
    messages.map((row) => ({
      input: {
        orgId: row.orgId,
        sourceKind: 'message',
        sourceId: row.id,
        channelId: row.channelId,
        agentId: row.authorAgentId,
        teamId: null,
        text: row.body,
        hash: sha256(row.body),
        sourceCreatedAt: row.createdAt,
      },
      chunks: chunkMessage(row.body),
    })),
  );

  const summaryText = sql<string>`${schema.agentRunSteps.data}->>'text'`;
  const summaries = await db
    .select({
      id: schema.agentRunSteps.id,
      orgId: schema.agentRunSteps.orgId,
      channelId: schema.agentRuns.channelId,
      agentId: schema.agentRuns.agentId,
      text: summaryText,
      createdAt: schema.agentRunSteps.createdAt,
    })
    .from(schema.agentRunSteps)
    .innerJoin(
      schema.agentRuns,
      eq(schema.agentRuns.id, schema.agentRunSteps.runId),
    )
    .where(
      and(
        orgId ? eq(schema.agentRunSteps.orgId, orgId) : undefined,
        eq(schema.agentRunSteps.kind, 'message'),
        isNotNull(schema.agentRuns.channelId),
        sql`length(btrim(coalesce(${summaryText}, ''))) > 0`,
        indexed(db, embedder, 'run_summary', schema.agentRunSteps.id),
      ),
    )
    .orderBy(desc(schema.agentRunSteps.createdAt))
    .limit(batch);
  inserted += await insertSemanticChunks(
    db,
    embedder,
    summaries.map((row) => ({
      input: {
        orgId: row.orgId,
        sourceKind: 'run_summary',
        sourceId: row.id,
        channelId: row.channelId,
        agentId: row.agentId,
        teamId: null,
        text: row.text,
        hash: sha256(row.text),
        sourceCreatedAt: row.createdAt,
      },
      chunks: chunkMessage(row.text),
    })),
  );

  const rules = await db
    .select({
      id: schema.agentRules.id,
      orgId: schema.agentRules.orgId,
      agentId: schema.agentRules.agentId,
      text: schema.agentRules.text,
      createdAt: schema.agentRules.createdAt,
    })
    .from(schema.agentRules)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.agentRules.agentId))
    .where(
      and(
        orgId ? eq(schema.agentRules.orgId, orgId) : undefined,
        isNull(schema.agents.deletedAt),
      ),
    );
  const ruleSync = await syncMutable(
    db,
    embedder,
    'rule',
    orgId,
    rules.map((row) => ({
      input: {
        orgId: row.orgId,
        sourceKind: 'rule',
        sourceId: row.id,
        channelId: null,
        agentId: row.agentId,
        teamId: null,
        text: row.text,
        hash: sha256(row.text),
        sourceCreatedAt: row.createdAt,
      },
      chunks: chunkMessage(row.text),
    })),
  );

  const agents = await db
    .select({
      id: schema.agents.id,
      orgId: schema.agents.orgId,
      memory: schema.agents.memory,
      createdAt: schema.agents.createdAt,
    })
    .from(schema.agents)
    .where(
      and(
        orgId ? eq(schema.agents.orgId, orgId) : undefined,
        isNull(schema.agents.deletedAt),
        ne(schema.agents.memory, ''),
      ),
    );
  const agentSync = await syncMutable(
    db,
    embedder,
    'agent_memory',
    orgId,
    agents
      .map((row) => ({
        input: {
          orgId: row.orgId,
          sourceKind: 'agent_memory' as const,
          sourceId: row.id,
          channelId: null,
          agentId: row.id,
          teamId: null,
          text: row.memory,
          hash: sha256(row.memory),
          sourceCreatedAt: row.createdAt,
        },
        chunks: chunkMemory(row.memory),
      }))
      .filter((item) => item.chunks.length > 0),
  );

  const teams = await db
    .select({
      id: schema.teams.id,
      orgId: schema.teams.orgId,
      memory: schema.teams.memory,
      createdAt: schema.teams.createdAt,
    })
    .from(schema.teams)
    .where(
      and(
        orgId ? eq(schema.teams.orgId, orgId) : undefined,
        isNull(schema.teams.deletedAt),
        ne(schema.teams.memory, ''),
      ),
    );
  const teamSync = await syncMutable(
    db,
    embedder,
    'team_memory',
    orgId,
    teams
      .map((row) => ({
        input: {
          orgId: row.orgId,
          sourceKind: 'team_memory' as const,
          sourceId: row.id,
          channelId: null,
          agentId: null,
          teamId: row.id,
          text: row.memory,
          hash: sha256(row.memory),
          sourceCreatedAt: row.createdAt,
        },
        chunks: chunkMemory(row.memory),
      }))
      .filter((item) => item.chunks.length > 0),
  );
  for (const result of [ruleSync, agentSync, teamSync]) {
    inserted += result.inserted;
    deleted += result.deleted;
  }
  return { inserted, deleted };
}

function visibility(orgId: string, viewer: SemanticViewer): SQL {
  if (viewer.kind === 'member')
    return sql`(
      (sc.source_kind in ('rule', 'agent_memory') and sc.agent_id in (
        select a.id from agents a where a.org_id = ${orgId} and a.deleted_at is null))
      or (sc.source_kind = 'team_memory' and sc.team_id in (
        select t.id from teams t where t.org_id = ${orgId} and t.deleted_at is null))
      or (sc.source_kind in ('message', 'run_summary') and sc.channel_id in (
        select cm.channel_id from channel_members cm
        join channels c on c.id = cm.channel_id
        where cm.org_id = ${orgId} and cm.member_id = ${viewer.memberId} and c.deleted_at is null))
    )`;
  const own = sql`(sc.source_kind in ('rule', 'agent_memory') and sc.agent_id = ${viewer.agentId})
      or (sc.source_kind = 'team_memory' and sc.team_id in (
        select t.id from teams t
        where t.org_id = ${orgId} and t.deleted_at is null
          and (t.leader_agent_id = ${viewer.agentId} or exists (
            select 1 from team_members tm where tm.team_id = t.id and tm.agent_id = ${viewer.agentId}))))`;
  if (!viewer.channelId) return sql`(${own})`;
  return sql`(${own}
      or (sc.source_kind in ('message', 'run_summary') and sc.channel_id = ${viewer.channelId}
        and exists (select 1 from channels c where c.id = sc.channel_id and c.deleted_at is null)))`;
}

const snippet = (text: string, max = SNIPPET_MAX) => {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > max
    ? `${chars.slice(0, max - 1).join('')}…`
    : chars.join('');
};

/**
 * Busca por significado no que o leitor pode ver. Sincroniza a org antes (lote pequeno; falha da
 * sincronização não impede a busca). Um resultado por fonte (o melhor trecho), por similaridade.
 */
export async function semanticSearch(
  db: Db,
  embedder: Embedder,
  input: {
    orgId: string;
    viewer: SemanticViewer;
    query: string;
    limit?: number;
    kinds?: readonly SemanticSourceKind[];
    sync?: boolean;
    snippetMax?: number;
  },
): Promise<SemanticResult[]> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 10));
  if (input.sync !== false) {
    try {
      await syncSemanticIndex(db, embedder, { orgId: input.orgId, batch: 100 });
    } catch (error) {
      console.error('semantic index sync failed', {
        orgId: input.orgId,
        error,
      });
    }
  }
  let vector: number[] | undefined;
  try {
    [vector] = await embedder.embed([input.query]);
  } catch (error) {
    throw new SemanticEmbedderError(error);
  }
  if (!vector) return [];
  const literal = `[${vector.join(',')}]`;
  const kinds = input.kinds?.length
    ? sql`and sc.source_kind in (${sql.join(
        input.kinds.map((kind) => sql`${kind}`),
        sql`, `,
      )})`
    : sql``;
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
    await tx.execute(sql`set local hnsw.ef_search = 100`);
    const result = await tx.execute(sql`
      with hits as materialized (
        select sc.source_kind, sc.source_id, sc.channel_id, sc.agent_id, sc.team_id, sc.content,
          sc.source_created_at, sc.embedding <=> ${literal}::vector as distance
        from semantic_chunks sc
        where sc.org_id = ${input.orgId} and sc.embedder = ${embedder.id}
          and ${visibility(input.orgId, input.viewer)} ${kinds}
        order by sc.embedding <=> ${literal}::vector
        limit ${limit * 4}
      )
      select * from hits order by distance`);
    return (result as unknown as { rows: Record<string, unknown>[] }).rows;
  });
  const seen = new Set<string>();
  const out: SemanticResult[] = [];
  for (const row of rows) {
    const score = 1 - Number(row.distance);
    const key = `${row.source_kind}:${row.source_id}`;
    if (!(score >= SEMANTIC_MIN_SCORE) || seen.has(key)) continue;
    seen.add(key);
    const createdAt = row.source_created_at;
    out.push({
      kind: row.source_kind as SemanticSourceKind,
      sourceId: String(row.source_id),
      channelId: (row.channel_id as string | null) ?? null,
      agentId: (row.agent_id as string | null) ?? null,
      teamId: (row.team_id as string | null) ?? null,
      snippet: snippet(String(row.content), input.snippetMax),
      score: Math.round(score * 1000) / 1000,
      createdAt: (createdAt instanceof Date
        ? createdAt
        : new Date(String(createdAt))
      ).toISOString(),
    });
    if (out.length >= limit) break;
  }
  return out;
}

export const RECALL_TOOL_NAME = 'recall';
const RECALL_SNIPPET_MAX = 300;
const RECALL_BUDGET = 2000;
const RECALL_KEYS = ['query', 'limit'];

/**
 * Executa `recall`: busca por significado no que o agente pode ver nesta run (canal da run, as próprias
 * regras e memória e a memória dos próprios times). Saída com orçamento: até `limit` itens (padrão 5,
 * máximo 8), trecho de até 300 caracteres e JSON de até 2000 caracteres. Erros viram `isError: true`.
 */
export async function runRecallTool(
  db: Db,
  embedder: Embedder,
  actor: { orgId: string; agentId: string; channelId: string | null },
  input: unknown,
): Promise<{ content: string; isError: boolean }> {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    return { content: 'Entrada inválida: envie um objeto.', isError: true };
  const extra = Object.keys(input).find((key) => !RECALL_KEYS.includes(key));
  if (extra)
    return { content: `Campo não permitido: ${extra}.`, isError: true };
  const args = input as { query?: unknown; limit?: unknown };
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 2 || query.length > 500)
    return {
      content: 'query precisa ter de 2 a 500 caracteres.',
      isError: true,
    };
  const limit = args.limit ?? 5;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 8
  )
    return { content: 'limit precisa ser inteiro de 1 a 8.', isError: true };
  let found: SemanticResult[];
  try {
    found = await semanticSearch(db, embedder, {
      orgId: actor.orgId,
      viewer: {
        kind: 'agent',
        agentId: actor.agentId,
        channelId: actor.channelId,
      },
      query,
      limit,
      snippetMax: RECALL_SNIPPET_MAX,
    });
  } catch (error) {
    console.error('recall failed', { agentId: actor.agentId, error });
    return {
      content: 'A busca por significado está indisponível agora.',
      isError: true,
    };
  }
  const results: {
    kind: string;
    snippet: string;
    score: number;
    createdAt: string;
  }[] = [];
  for (const row of found) {
    const next = [
      ...results,
      {
        kind: row.kind,
        snippet: row.snippet,
        score: row.score,
        createdAt: row.createdAt,
      },
    ];
    if (JSON.stringify({ results: next }).length > RECALL_BUDGET) break;
    results.push(next[next.length - 1] as (typeof results)[number]);
  }
  return { content: JSON.stringify({ results }), isError: false };
}
