import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

// Passo 12 · 20 (GUI-45), R1/R2/R4/R8: colunas do orçamento que bloqueia e reservas por run.
type Db = Awaited<ReturnType<typeof createTestDb>>;
const rows = async (db: Db, q: ReturnType<typeof sql>) =>
  ((await db.execute(q)) as { rows: Record<string, unknown>[] }).rows;

async function seed(db: Db) {
  await db.execute(
    sql`insert into organizations (id, name, slug) values ('o1','Org1','org1')`,
  );
  await db.execute(
    sql`insert into agents (id, org_id, name, handle, instructions, brain) values ('a1','o1','A','a1','','claude_code')`,
  );
  await db.execute(
    sql`insert into "user" (id, name, email) values ('u1','A','a@x.io')`,
  );
  await db.execute(
    sql`insert into members (id, org_id, user_id, role) values ('m1','o1','u1','owner')`,
  );
  await db.execute(
    sql`insert into channels (id, org_id, name) values ('c1','o1','geral')`,
  );
  await db.execute(
    sql`insert into messages (id, org_id, channel_id, author_kind, author_member_id, body, hop) values ('msg1','o1','c1','member','m1','oi',0)`,
  );
  await db.execute(
    sql`insert into agent_runs (id, org_id, agent_id, channel_id, trigger_message_id, status, hop, turn_seq, transcript) values ('r1','o1','a1','c1','msg1','running',0,1,'{"version":1,"turns":[]}')`,
  );
}

const fails = async (db: Db, q: ReturnType<typeof sql>) => {
  let error: unknown;
  try {
    await db.execute(q);
  } catch (e) {
    error = e;
  }
  expect(error).toBeDefined();
};

it('A1: agente nasce em modo warn, sem pausa; org sem orçamento', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    expect(
      await rows(
        db,
        sql`select budget_mode, budget_fallback_model, run_budget_usd, budget_paused_at, budget_paused_scope from agents where id = 'a1'`,
      ),
    ).toEqual([
      {
        budget_mode: 'warn',
        budget_fallback_model: null,
        run_budget_usd: null,
        budget_paused_at: null,
        budget_paused_scope: null,
      },
    ]);
    expect(
      await rows(
        db,
        sql`select monthly_budget_usd from organizations where id = 'o1'`,
      ),
    ).toEqual([{ monthly_budget_usd: null }]);
  } finally {
    await db.$client.close();
  }
});

it('A9: o banco rejeita modo, escopo e limites fora do contrato', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await fails(db, sql`update agents set budget_mode = 'stop'`);
    await fails(db, sql`update agents set budget_paused_scope = 'team'`);
    await fails(db, sql`update agents set run_budget_usd = 0`);
    await fails(db, sql`update agents set run_budget_usd = 1000001`);
    await fails(db, sql`update organizations set monthly_budget_usd = -1`);
    await db.execute(
      sql`update agents set budget_mode = 'switch_model', budget_fallback_model = 'haiku', run_budget_usd = 2.5, budget_paused_at = now(), budget_paused_scope = 'run'`,
    );
    await db.execute(sql`update organizations set monthly_budget_usd = 100`);
  } finally {
    await db.$client.close();
  }
});

it('A5: uma reserva por run, apagada junto com a run', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await db.execute(
      sql`insert into budget_reservations (id, org_id, agent_id, run_id, amount_usd) values ('b1','o1','a1','r1',0.5)`,
    );
    await fails(
      db,
      sql`insert into budget_reservations (id, org_id, agent_id, run_id, amount_usd) values ('b2','o1','a1','r1',0.5)`,
    );
    expect(
      await rows(
        db,
        sql`select amount_usd, created_at is not null as has_created from budget_reservations`,
      ),
    ).toEqual([{ amount_usd: '0.5', has_created: true }]);
    await db.execute(sql`delete from agent_runs where id = 'r1'`);
    expect(
      await rows(db, sql`select id from budget_reservations`),
    ).toHaveLength(0);
  } finally {
    await db.$client.close();
  }
});
