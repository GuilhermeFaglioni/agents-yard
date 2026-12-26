import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

async function seed(db: Awaited<ReturnType<typeof createTestDb>>) {
  await db.execute(
    sql`insert into organizations (id, name, slug) values ('o1','Org','org')`,
  );
  await db.execute(
    sql`insert into agents (id, org_id, name, handle, role, instructions, brain) values ('a1','o1','Ag','ag','agent','','claude_code')`,
  );
}

it('A1: agent_goals rejeita texto em branco, texto longo e status inválido', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    const ins = async (text: string, status = 'active') =>
      await db.execute(
        sql`insert into agent_goals (id, org_id, agent_id, text, status) values (${crypto.randomUUID()},'o1','a1',${text},${status})`,
      );
    await ins('Fechar o relatório');
    await expect(ins('   ')).rejects.toThrow();
    await expect(ins('x'.repeat(501))).rejects.toThrow();
    await expect(ins('ok', 'paused')).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A2: apagar o agente apaga seus objetivos', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await db.execute(
      sql`insert into agent_goals (id, org_id, agent_id, text, status) values ('g1','o1','a1','Meta','active')`,
    );
    await db.execute(sql`delete from agents where id='a1'`);
    const rows = await db.execute(sql`select id from agent_goals`);
    expect((rows as { rows: unknown[] }).rows).toHaveLength(0);
  } finally {
    await db.$client.close();
  }
});

it('A1 (fatia 2): progress padrão 0 e aceita só valores de 0 a 100', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await db.execute(
      sql`insert into agent_goals (id, org_id, agent_id, text) values ('g2','o1','a1','Meta')`,
    );
    const rows = await db.execute(
      sql`select progress from agent_goals where id='g2'`,
    );
    expect(
      (rows as unknown as { rows: { progress: number }[] }).rows[0]?.progress,
    ).toBe(0);
    const set = async (value: number) =>
      await db.execute(
        sql`update agent_goals set progress = ${value} where id='g2'`,
      );
    await set(100);
    await expect(set(-1)).rejects.toThrow();
    await expect(set(101)).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});
