import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

// Passo 11 · fatia 3 · A1 (R1): agents.owner_member_id é opcional e, quando preenchido,
// precisa apontar para um membro da mesma organização.
async function seed(db: Awaited<ReturnType<typeof createTestDb>>) {
  await db.execute(
    sql`insert into organizations (id, name, slug) values ('o1','Org1','org1'), ('o2','Org2','org2')`,
  );
  await db.execute(
    sql`insert into "user" (id, name, email) values ('u1','A','a@x.io'), ('u2','B','b@x.io')`,
  );
  await db.execute(
    sql`insert into members (id, org_id, user_id, role) values ('m1','o1','u1','owner'), ('m2','o2','u2','owner')`,
  );
}

it('A1 (fatia 3): owner_member_id é nulo por padrão e aceita membro da mesma org', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await db.execute(
      sql`insert into agents (id, org_id, name, handle, instructions, brain) values ('a1','o1','Ag','ag','','claude_code')`,
    );
    await db.execute(
      sql`insert into agents (id, org_id, name, handle, instructions, brain, owner_member_id) values ('a2','o1','Bg','bg','','claude_code','m1')`,
    );
    const rows = await db.execute(
      sql`select id, owner_member_id from agents order by id`,
    );
    expect((rows as { rows: unknown[] }).rows).toEqual([
      { id: 'a1', owner_member_id: null },
      { id: 'a2', owner_member_id: 'm1' },
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A1 (fatia 3): owner_member_id de membro de outra organização é rejeitado', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    const insert = async () =>
      await db.execute(
        sql`insert into agents (id, org_id, name, handle, instructions, brain, owner_member_id) values ('a3','o1','Cg','cg','','claude_code','m2')`,
      );
    await expect(insert()).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});
