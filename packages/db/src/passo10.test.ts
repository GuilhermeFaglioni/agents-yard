import { expect, it } from 'bun:test';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createBlankPGlite, createTestDb } from './testing';

// Aplica as migrações até o passo 9 e a do passo 10 sobre dados populados; o custo é do próprio teste (spec
// docs/specs/estabilidade/02-banco-de-teste-rapido.md, R3). O limite global segue em 5 s para o resto.
const MIGRATION_TEST_TIMEOUT_MS = 15_000;

const drizzleDir = fileURLToPath(new URL('../drizzle/', import.meta.url));
const journal = JSON.parse(
  readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'),
) as {
  entries: Array<{ idx: number; tag: string }>;
};
const passo10 = journal.entries.find((e) => e.tag.includes('passo10'));

it('A32: a migração do passo 10 existe, é a última do passo 10 e é aditiva', () => {
  expect(passo10).toBeDefined();
  // Migrações posteriores (ex.: channel_display) vêm depois dela no journal;
  // o que importa é que nenhuma outra migração do passo 10 venha depois.
  const later = journal.entries.filter(
    (e) => e.idx > (passo10?.idx ?? Infinity),
  );
  expect(later.some((e) => e.tag.includes('passo10'))).toBe(false);
  const sql = readFileSync(join(drizzleDir, `${passo10?.tag}.sql`), 'utf8');
  expect(sql).not.toMatch(/DROP TABLE|DROP COLUMN/i);
  for (const name of [
    'agent_browser_domains',
    'agent_desktop_apps',
    'screen_sessions',
    'profile_deletions',
    'run_evidence',
    'run_human_help',
    'browser_enabled',
    'desktop_enabled',
    'browser_profile_reset_at',
    'decider_scope',
    'waiting_human',
    'evidence_id',
    'screenshot',
  ])
    expect(sql).toContain(name);
  expect(sql).toMatch(/waiting_agents/);
});

it(
  'A32/A31: aplicada sobre uma base do passo 9, preserva dados e zera o preset playwright-mcp',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    mkdirSync(join(dir, 'meta'));
    const before = journal.entries.filter((e) => e.idx < (passo10?.idx ?? 0));
    for (const e of before)
      copyFileSync(join(drizzleDir, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    const fullJournal = JSON.parse(
      readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'),
    );
    writeFileSync(
      join(dir, 'meta/_journal.json'),
      JSON.stringify({ ...fullJournal, entries: before }),
    );
    const client = await createBlankPGlite();
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: dir });
    await client.exec(`insert into organizations (id, name, slug) values ('o1','Org','o1');
    insert into machines (id, org_id, name, token_hash) values ('m1','o1','Runner','h');
    insert into agents (id, org_id, name, handle, instructions, brain) values ('a1','o1','Ag','ag','x','claude_code');
    insert into mcp_servers (id, org_id, name, transport, preset_key) values ('s1','o1','playwright','stdio','playwright-mcp');`);
    const sql = readFileSync(join(drizzleDir, `${passo10?.tag}.sql`), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint'))
      if (statement.trim()) await client.exec(statement);
    const agent = await client.query<{
      browser_enabled: boolean;
      desktop_enabled: boolean;
    }>('select browser_enabled, desktop_enabled from agents');
    expect(agent.rows[0]).toEqual({
      browser_enabled: false,
      desktop_enabled: false,
    });
    const mcp = await client.query<{ preset_key: string | null }>(
      `select preset_key from mcp_servers where id = 's1'`,
    );
    expect(mcp.rows[0]?.preset_key).toBeNull();
    await client.close();
  },
  MIGRATION_TEST_TIMEOUT_MS,
);

it('A32: índices únicos e checks do passo 10', async () => {
  const db = await createTestDb();
  const c = db.$client;
  await c.exec(`insert into organizations (id, name, slug) values ('o1','Org','o1');
    insert into machines (id, org_id, name, token_hash) values ('m1','o1','Runner','h');
    insert into agents (id, org_id, name, handle, instructions, brain) values ('a1','o1','Ag','ag','x','claude_code'),('a2','o1','Ag2','ag2','x','claude_code');
    insert into channels (id, org_id, name) values ('c1','o1','geral');
    insert into messages (id, org_id, channel_id, author_kind, body, hop) values ('msg1','o1','c1','system','x',0);
    insert into agent_runs (id, org_id, agent_id, channel_id, trigger_message_id, status, hop, transcript) values
      ('r1','o1','a1','c1','msg1','waiting_human',1,'{}'),('r2','o1','a2','c1','msg1','waiting_agents',1,'{}');`);
  const session = (id: string, agent: string, run: string, kind: string) =>
    c.exec(
      `insert into screen_sessions (id, org_id, agent_id, run_id, kind, machine_id, started_at) values ('${id}','o1','${agent}','${run}','${kind}','m1', now())`,
    );
  await session('s1', 'a1', 'r1', 'browser');
  await expect(session('s2', 'a1', 'r1', 'browser')).rejects.toThrow(); // um por (agente, tipo)
  await session('s3', 'a1', 'r1', 'desktop');
  await expect(session('s4', 'a2', 'r2', 'desktop')).rejects.toThrow(); // um desktop por máquina
  await c.exec(
    `update screen_sessions set ended_at = now(), end_reason = 'idle' where id = 's1'`,
  );
  await session('s5', 'a1', 'r1', 'browser');
  await expect(
    c.exec(`update approvals set decider_scope = 'x'`),
  ).resolves.toBeDefined(); // sem linhas
  await expect(
    c.exec(
      `insert into agent_run_steps (id, org_id, run_id, seq, kind, data) values ('st','o1','r1',1,'screenshot','{}')`,
    ),
  ).resolves.toBeDefined();
  await c.close();
});
