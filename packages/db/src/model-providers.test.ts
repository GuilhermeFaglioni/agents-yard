import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

// Passo 15 · 02 (docs/specs/passo-15/02-provedores-de-ia.md)
it('A1: nome único por org, tipos e modos válidos, provider exige id da mesma org', async () => {
  const db = await createTestDb();
  const fails = async (query: ReturnType<typeof sql>) => {
    try {
      await db.execute(query);
      return false;
    } catch {
      return true;
    }
  };
  try {
    await db.execute(
      sql`insert into organizations (id, name, slug) values ('o1','Org1','org1'), ('o2','Org2','org2')`,
    );
    await db.execute(
      sql`insert into model_providers (id, org_id, name, kind) values ('p1','o1','API','anthropic'), ('p2','o2','API','jev'), ('p3','o1','Assinatura','chatgpt_subscription')`,
    );
    await db.execute(
      sql`insert into machines (id, org_id, name, token_hash) values ('m1','o1','M1','t1'), ('m2','o2','M2','t2')`,
    );
    await db.execute(
      sql`insert into model_provider_logins (provider_id, machine_id, org_id, status) values ('p3','m1','o1','connected')`,
    );
    expect(
      await fails(
        sql`insert into model_provider_logins (provider_id, machine_id, org_id, status) values ('p3','m2','o1','connected')`,
      ),
    ).toBe(true);
    expect(
      await fails(
        sql`insert into model_provider_logins (provider_id, machine_id, org_id, status) values ('p3','m1','o1','pending')`,
      ),
    ).toBe(true);
    await db.execute(sql`delete from model_providers where id = 'p3'`);
    const logins = (await db.execute(
      sql`select provider_id from model_provider_logins`,
    )) as { rows: unknown[] };
    expect(logins.rows).toEqual([]);
    expect(
      await fails(
        sql`insert into model_providers (id, org_id, name, kind) values ('p3','o1','API','jev')`,
      ),
    ).toBe(true);
    expect(
      await fails(
        sql`insert into model_providers (id, org_id, name, kind) values ('p3','o1','Outro','codex')`,
      ),
    ).toBe(true);
    await db.execute(
      sql`insert into agents (id, org_id, name, handle, instructions, brain) values ('a1','o1','A','a1x','','claude_code')`,
    );
    const agent = (await db.execute(
      sql`select model_provider_mode, model_provider_id from agents`,
    )) as { rows: unknown[] };
    expect(agent.rows).toEqual([
      { model_provider_mode: 'default', model_provider_id: null },
    ]);
    for (const query of [
      sql`update agents set model_provider_mode = 'provider'`,
      sql`update agents set model_provider_mode = 'x'`,
      sql`update agents set model_provider_id = 'p1'`,
      sql`update agents set model_provider_mode = 'provider', model_provider_id = 'p2'`,
      sql`insert into model_settings (org_id, decision_mode) values ('o1','provider')`,
      sql`insert into model_settings (org_id, agent_provider_id) values ('o1','p2')`,
      sql`insert into model_settings (org_id, decision_min_confidence) values ('o1', 1.5)`,
    ])
      expect(await fails(query)).toBe(true);
    await db.execute(
      sql`update agents set model_provider_mode = 'provider', model_provider_id = 'p1'`,
    );
    await db.execute(
      sql`insert into model_settings (org_id, agent_provider_id) values ('o1','p1')`,
    );
  } finally {
    await db.$client.close();
  }
});
