import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

// Passo 12 · fatia 16 · A6 (R6): inscrições de push por dispositivo e marca de envio único.
type Db = Awaited<ReturnType<typeof createTestDb>>;
const rows = async (db: Db, q: ReturnType<typeof sql>) =>
  ((await db.execute(q)) as { rows: Record<string, unknown>[] }).rows;

async function seed(db: Db) {
  await db.execute(
    sql`insert into organizations (id, name, slug) values ('o1','Org1','org1')`,
  );
  await db.execute(
    sql`insert into "user" (id, name, email) values ('u1','A','a@x.io'), ('u2','B','b@x.io')`,
  );
  await db.execute(
    sql`insert into members (id, org_id, user_id, role) values ('m1','o1','u1','owner'), ('m2','o1','u2','member')`,
  );
}
const insertSub = async (
  db: Db,
  id: string,
  member: string,
  endpoint: string,
) =>
  await db.execute(
    sql`insert into push_subscriptions (id, org_id, member_id, endpoint, p256dh, auth) values (${id}, 'o1', ${member}, ${endpoint}, 'k', 'a')`,
  );

it('A6: push_subscriptions nasce com idioma pt-BR e tudo ligado', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await insertSub(db, 's1', 'm1', 'https://fcm.googleapis.com/fcm/send/abc');
    expect(
      await rows(
        db,
        sql`select locale, notify_approval, notify_blocked, notify_done, show_preview, created_at is not null as has_created from push_subscriptions`,
      ),
    ).toEqual([
      {
        locale: 'pt-BR',
        notify_approval: true,
        notify_blocked: true,
        notify_done: true,
        show_preview: true,
        has_created: true,
      },
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A6: endpoint é único e idioma fora de pt-BR/en-US é rejeitado', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await insertSub(db, 's1', 'm1', 'https://e/1');
    await expect(insertSub(db, 's2', 'm2', 'https://e/1')).rejects.toThrow();
    await expect(
      (async () =>
        await db.execute(
          sql`insert into push_subscriptions (id, org_id, member_id, endpoint, p256dh, auth, locale) values ('s3','o1','m1','https://e/3','k','a','fr-FR')`,
        ))(),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A6: apagar o membro apaga as inscrições dele', async () => {
  const db = await createTestDb();
  try {
    await seed(db);
    await insertSub(db, 's1', 'm2', 'https://e/1');
    await insertSub(db, 's2', 'm1', 'https://e/2');
    await db.execute(sql`delete from members where id = 'm2'`);
    expect(await rows(db, sql`select id from push_subscriptions`)).toEqual([
      { id: 's2' },
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A6: push_dispatches guarda cada chave uma vez só', async () => {
  const db = await createTestDb();
  try {
    const first = await rows(
      db,
      sql`insert into push_dispatches (key) values ('approval:a1') on conflict do nothing returning key`,
    );
    const second = await rows(
      db,
      sql`insert into push_dispatches (key) values ('approval:a1') on conflict do nothing returning key`,
    );
    expect(first).toEqual([{ key: 'approval:a1' }]);
    expect(second).toEqual([]);
  } finally {
    await db.$client.close();
  }
});
