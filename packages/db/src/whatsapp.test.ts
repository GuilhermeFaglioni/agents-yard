import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { createTestDb } from './testing';

// WhatsApp · fatia 1 · A2 (R4): tabelas de instância, contatos, conversas e mensagens.
type Db = Awaited<ReturnType<typeof createTestDb>>;
const rows = async (db: Db, q: ReturnType<typeof sql>) =>
  ((await db.execute(q)) as { rows: Record<string, unknown>[] }).rows;
const fails = async (db: Db, q: ReturnType<typeof sql>) => {
  try {
    await db.execute(q);
    return false;
  } catch {
    return true;
  }
};

it('A2: cria as quatro tabelas com unicidade por org e valores válidos', async () => {
  const db = await createTestDb();
  try {
    await db.execute(
      sql`insert into organizations (id, name, slug) values ('o1','Org1','org1'), ('o2','Org2','org2')`,
    );
    await db.execute(
      sql`insert into whatsapp_instances (id, org_id, provider, instance_name, webhook_secret) values ('i1','o1','whatsmiau','ay-o1','v1.x')`,
    );
    expect(
      await rows(db, sql`select status, phone_jid from whatsapp_instances`),
    ).toEqual([{ status: 'disconnected', phone_jid: null }]);
    expect(
      await fails(
        db,
        sql`insert into whatsapp_instances (id, org_id, provider, instance_name, webhook_secret) values ('i2','o1','whatsmiau','ay-o1b','v1.x')`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`insert into whatsapp_instances (id, org_id, provider, instance_name, webhook_secret, status) values ('i3','o2','whatsmiau','ay-o2','v1.x','weird')`,
      ),
    ).toBe(true);

    await db.execute(
      sql`insert into whatsapp_conversations (id, org_id, jid, title) values ('c1','o1','5531@s.whatsapp.net','Ana'), ('c2','o2','5531@s.whatsapp.net','Ana')`,
    );
    expect(
      await fails(
        db,
        sql`insert into whatsapp_conversations (id, org_id, jid) values ('c3','o1','5531@s.whatsapp.net')`,
      ),
    ).toBe(true);
    expect(
      await rows(
        db,
        sql`select unread_count, is_group from whatsapp_conversations where id = 'c1'`,
      ),
    ).toEqual([{ unread_count: 0, is_group: false }]);

    await db.execute(
      sql`insert into whatsapp_messages (id, org_id, conversation_id, provider_message_id, from_me, kind, body, sent_at) values ('m1','o1','c1','P1',false,'text','oi',now())`,
    );
    expect(
      await fails(
        db,
        sql`insert into whatsapp_messages (id, org_id, conversation_id, provider_message_id, from_me, kind, body, sent_at) values ('m2','o1','c1','P1',false,'text','oi',now())`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`insert into whatsapp_messages (id, org_id, conversation_id, provider_message_id, from_me, kind, body, sent_at) values ('m3','o1','c1','P3',false,'gif','oi',now())`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`insert into whatsapp_messages (id, org_id, conversation_id, provider_message_id, from_me, kind, body, sent_at, status) values ('m4','o1','c1','P4',true,'text','oi',now(),'lost')`,
      ),
    ).toBe(true);

    await db.execute(
      sql`insert into whatsapp_contacts (id, org_id, jid, name) values ('k1','o1','5531@s.whatsapp.net','Ana')`,
    );
    expect(
      await fails(
        db,
        sql`insert into whatsapp_contacts (id, org_id, jid) values ('k2','o1','5531@s.whatsapp.net')`,
      ),
    ).toBe(true);
  } finally {
    await db.$client.close();
  }
});
