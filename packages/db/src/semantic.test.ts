import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { newId } from './index';
import { createTestDb } from './testing';

type Rows<T> = { rows: T[] };

it('A1: migração 0046 cria a extensão vector, a tabela semantic_chunks e o índice HNSW de cosseno', async () => {
  const db = await createTestDb();
  try {
    const ext = (await db.execute(
      sql`select extname from pg_extension where extname = 'vector'`,
    )) as Rows<{ extname: string }>;
    expect(ext.rows).toHaveLength(1);
    const column = (await db.execute(
      sql`select format_type(a.atttypid, a.atttypmod) as type from pg_attribute a where a.attrelid = 'semantic_chunks'::regclass and a.attname = 'embedding'`,
    )) as Rows<{ type: string }>;
    expect(column.rows[0]?.type).toBe('vector(256)');
    const indexes = (await db.execute(
      sql`select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'semantic_chunks'`,
    )) as Rows<{ indexname: string; indexdef: string }>;
    const hnsw = indexes.rows.find(
      (row) => row.indexname === 'semantic_chunks_embedding_hnsw',
    );
    expect(hnsw?.indexdef).toContain('USING hnsw');
    expect(hnsw?.indexdef).toContain('vector_cosine_ops');
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'semantic_chunks_org_kind_idx',
        'semantic_chunks_channel_idx',
        'semantic_chunks_source_unique',
      ]),
    );
  } finally {
    await db.$client.close();
  }
});

it('A1: a CHECK de source_kind recusa tipo desconhecido e a distância de cosseno funciona', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId();
    await db.execute(
      sql`insert into organizations (id, name, slug) values (${orgId}, 'Org', ${orgId})`,
    );
    const vec = (first: number) =>
      `[${[first, ...Array(255).fill(0)].join(',')}]`;
    const insert = (kind: string, embedding: string) =>
      db.execute(sql`insert into semantic_chunks (id, org_id, source_kind, source_id, chunk, content, content_hash, embedder, embedding, source_created_at)
        values (${newId()}, ${orgId}, ${kind}, ${newId()}, 0, 'texto', 'h', 'test', ${embedding}::vector, now())`);
    await insert('rule', vec(1));
    await expect(Promise.resolve(insert('task', vec(1)))).rejects.toThrow();
    const distance = (await db.execute(
      sql`select embedding <=> ${vec(1)}::vector as d from semantic_chunks`,
    )) as Rows<{ d: number }>;
    expect(Number(distance.rows[0]?.d)).toBeCloseTo(0, 5);
  } finally {
    await db.$client.close();
  }
});
