import { expect, it } from 'bun:test';
import { sql } from 'drizzle-orm';
import { messageAttachments } from './schema';
import { createTestDb } from './testing';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md), R3
it('A2: anexo segue a mensagem e só pessoa manda mensagem sem texto', async () => {
  const db = await createTestDb();
  try {
    await db.execute(
      sql`insert into organizations (id, name, slug) values ('o1','Um','um')`,
    );
    await db.execute(
      sql`insert into "user" (id, name, email) values ('u1','Ana','ana@test')`,
    );
    await db.execute(
      sql`insert into members (id, org_id, user_id, role) values ('m1','o1','u1','owner')`,
    );
    await db.execute(
      sql`insert into channels (id, org_id, name) values ('c1','o1','geral')`,
    );
    await db.execute(
      sql`insert into messages (id, org_id, channel_id, author_kind, author_member_id, body, hop) values ('g1','o1','c1','member','m1','',0)`,
    );
    const failed = async (query: ReturnType<typeof sql>) =>
      db.execute(query).then(
        () => false,
        () => true,
      );
    expect(
      await failed(
        sql`insert into messages (id, org_id, channel_id, author_kind, body, hop) values ('g2','o1','c1','system','',0)`,
      ),
    ).toBe(true);
    const add = (id: string, position: number, type: string) =>
      sql`insert into message_attachments (id, message_id, position, name, media_type, size, content) values (${id},'g1',${position},'a',${type},1,'\\x00')`;
    await db.execute(add('a1', 0, 'image/png'));
    expect(await failed(add('a2', 0, 'image/png'))).toBe(true);
    expect(await failed(add('a3', 1, 'video/mp4'))).toBe(true);
    await db.execute(sql`delete from messages where id = 'g1'`);
    expect(await db.select().from(messageAttachments)).toEqual([]);
  } finally {
    await db.$client.close();
  }
});
