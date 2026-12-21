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

// WhatsApp · fatia 2 · R1 (GUI-54): dono da conversa, acesso dos agentes e fila de envio.
it('R1: dono e acesso com padrão rígido e a fila de envio valida estado e origem', async () => {
  const db = await createTestDb();
  try {
    await db.execute(
      sql`insert into organizations (id, name, slug) values ('o1','Org1','org1')`,
    );
    await db.execute(
      sql`insert into whatsapp_conversations (id, org_id, jid) values ('c1','o1','5511@s.whatsapp.net')`,
    );
    expect(
      await rows(
        db,
        sql`select owner_kind, owner_agent_id, agent_access from whatsapp_conversations`,
      ),
    ).toEqual([
      { owner_kind: 'none', owner_agent_id: null, agent_access: 'none' },
    ]);
    // Dono agente sem agente, ou agente com dono "me", são recusados.
    expect(
      await fails(
        db,
        sql`update whatsapp_conversations set owner_kind = 'agent' where id = 'c1'`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`update whatsapp_conversations set agent_access = 'always' where id = 'c1'`,
      ),
    ).toBe(true);
    await db.execute(
      sql`insert into whatsapp_outbox (id, org_id, conversation_id, body, status, origin) values ('x1','o1','c1','oi','scheduled','member')`,
    );
    expect(
      await fails(
        db,
        sql`insert into whatsapp_outbox (id, org_id, conversation_id, body, status, origin) values ('x2','o1','c1','oi','queued','member')`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`insert into whatsapp_outbox (id, org_id, conversation_id, body, status, origin) values ('x3','o1','c1',${'a'.repeat(4097)},'scheduled','agent')`,
      ),
    ).toBe(true);
    expect(
      await fails(
        db,
        sql`update whatsapp_contacts set notes = ${'a'.repeat(2001)}`,
      ),
    ).toBe(false);
  } finally {
    await db.$client.close();
  }
});

// WhatsApp · fatia 3 · R1 (GUI-55): privada, motivos, hora do resumo e preferência de push.
it('R1: conversa privada, motivos em lista, hora entre 0 e 23', async () => {
  const db = await createTestDb();
  try {
    await db.execute(
      sql`insert into organizations (id, name, slug) values ('o1','Org1','org1')`,
    );
    await db.execute(
      sql`insert into whatsapp_instances (id, org_id, provider, instance_name, webhook_secret) values ('i1','o1','fake','ay-o1','v1.x')`,
    );
    await db.execute(
      sql`insert into whatsapp_conversations (id, org_id, jid) values ('c1','o1','5511@s.whatsapp.net')`,
    );
    await db.execute(
      sql`insert into whatsapp_messages (id, org_id, conversation_id, provider_message_id, from_me, kind, sent_at) values ('m1','o1','c1','P1',false,'text',now())`,
    );
    expect(
      await rows(
        db,
        sql`select c.is_private, m.attention, i.digest_hour from whatsapp_conversations c, whatsapp_messages m, whatsapp_instances i`,
      ),
    ).toEqual([{ is_private: false, attention: [], digest_hour: 20 }]);
    expect(
      await fails(db, sql`update whatsapp_instances set digest_hour = 24`),
    ).toBe(true);
  } finally {
    await db.$client.close();
  }
});
