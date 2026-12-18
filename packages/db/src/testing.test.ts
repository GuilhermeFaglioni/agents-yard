import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import {
  createBlankPGlite,
  createTestDb,
  testDbTemplateReady,
} from './testing';

// Spec docs/specs/estabilidade/02-banco-de-teste-rapido.md.

// Capturado ao carregar o arquivo, antes de qualquer teste chamar createTestDb(): só o preload monta o modelo.
const templateReadyAtLoad = testDbTemplateReady();

const migrationsDir = fileURLToPath(new URL('../drizzle/', import.meta.url));
const journal = JSON.parse(
  await readFile(join(migrationsDir, 'meta/_journal.json'), 'utf8'),
) as {
  entries: { tag: string }[];
  [key: string]: unknown;
};

async function appliedMigrations(client: {
  query: <T>(sql: string) => Promise<{ rows: T[] }>;
}) {
  const result = await client.query<{ count: number }>(
    'select count(*)::int as count from drizzle.__drizzle_migrations',
  );
  return result.rows[0]?.count;
}

it('A1: bancos de createTestDb são isolados, migrados por inteiro e aceitam vector', async () => {
  const first = await createTestDb();
  const second = await createTestDb();
  try {
    await first.$client.exec(
      `insert into organizations (id, name, slug) values ('o1', 'Org', 'o1')`,
    );
    const inFirst = await first.$client.query('select id from organizations');
    const inSecond = await second.$client.query('select id from organizations');
    expect(inFirst.rows).toHaveLength(1);
    expect(inSecond.rows).toHaveLength(0);
    expect(await appliedMigrations(first.$client)).toBe(journal.entries.length);
    expect(await appliedMigrations(second.$client)).toBe(
      journal.entries.length,
    );
    const vector = await second.$client.query<{ v: string }>(
      `select '[1,2,3]'::vector as v`,
    );
    expect(vector.rows[0]?.v).toBe('[1,2,3]');
  } finally {
    await first.$client.close();
    await second.$client.close();
  }
});

it('A2: chamadas simultâneas a createTestDb devolvem bancos prontos e isolados', async () => {
  const dbs = await Promise.all([
    createTestDb(),
    createTestDb(),
    createTestDb(),
  ]);
  try {
    await dbs[0]?.$client.exec(
      `insert into organizations (id, name, slug) values ('o1', 'Org', 'o1')`,
    );
    const counts = await Promise.all(
      dbs.map(
        async (db) =>
          (await db.$client.query('select id from organizations')).rows.length,
      ),
    );
    expect(counts).toEqual([1, 0, 0]);
  } finally {
    await Promise.all(dbs.map((db) => db.$client.close()));
  }
});

it('A3: createBlankPGlite devolve um banco vazio que aceita só as primeiras migrações', async () => {
  const client = await createBlankPGlite();
  const dir = await mkdtemp(join(tmpdir(), 'agents-yard-blank-'));
  try {
    const tables = await client.query(
      `select table_name from information_schema.tables where table_schema = 'public'`,
    );
    expect(tables.rows).toHaveLength(0);
    await mkdir(join(dir, 'meta'), { recursive: true });
    for (const entry of journal.entries.slice(0, 3)) {
      await cp(
        join(migrationsDir, `${entry.tag}.sql`),
        join(dir, `${entry.tag}.sql`),
      );
    }
    await writeFile(
      join(dir, 'meta/_journal.json'),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, 3) }),
    );
    await migrate(drizzle(client), { migrationsFolder: dir });
    expect(await appliedMigrations(client)).toBe(3);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});

describe('A6: preload do banco de teste', () => {
  it('o modelo migrado já está pronto quando os testes começam', () => {
    expect(templateReadyAtLoad).toBe(true);
  });

  it('db, engine e servidor carregam o preload no bunfig.toml', () => {
    for (const pkg of ['packages/db', 'packages/engine', 'apps/server']) {
      const bunfig = readFileSync(
        fileURLToPath(new URL(`../../../${pkg}/bunfig.toml`, import.meta.url)),
        'utf8',
      );
      expect(bunfig).toContain('preload');
      expect(bunfig).toContain('test-preload.ts');
    }
  });
});
