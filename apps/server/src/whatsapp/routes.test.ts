import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createFakeWhatsappProvider,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { createApp } from '../app';
import { createAuth } from '../auth';
import {
  createEngineEvents,
  createMemoryEventBus,
  type EventReference,
} from '../realtime/events';
import { createTestSession } from '../test-auth';

const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
const previousKey = process.env.SECRETS_KEY;
process.env.SECRETS_KEY = randomBytes(32).toString('base64');
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});
process.on('exit', () => {
  process.env.SECRETS_KEY = previousKey;
});

async function fixture(opts: { configured?: boolean } = {}) {
  const db = await createTestDb();
  dbs.push(db);
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const eventBus = createMemoryEventBus();
  const published: EventReference[] = [];
  await eventBus.subscribe((ref) => {
    published.push(ref);
  });
  const engine = createEngine({
    db,
    queue: new MemoryJobQueue(),
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const provider = createFakeWhatsappProvider();
  const app = createApp({
    db,
    auth,
    engine: engine as never,
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
    ...(opts.configured === false
      ? {}
      : { whatsapp: { provider, webhookBaseUrl: 'http://server:3000' } }),
  });
  const owner = await createTestSession(db);
  const member = await createTestSession(db);
  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: newId(), orgId, userId: owner.user.id, role: 'owner' },
    { id: newId(), orgId, userId: member.user.id, role: 'member' },
  ]);
  const call = (
    who: { cookie: string },
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        cookie: who.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const hook = (url: string, body: unknown) =>
    app.request(new URL(url).pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { db, app, provider, published, owner, member, orgId, call, hook };
}
const upsert = (id: string, text: string) => ({
  instance: 'x',
  event: 'messages.upsert',
  data: {
    key: { remoteJid: '5531999990000@s.whatsapp.net', fromMe: false, id },
    pushName: 'Ana',
    message: { conversation: text },
    messageTimestamp: 1797000000,
  },
});

describe('rotas do dono', () => {
  it('A8: só o dono acessa; sem configuração o estado é unconfigured', async () => {
    const f = await fixture();
    expect((await f.call(f.member, 'GET', '/whatsapp')).status).toBe(403);
    expect(await (await f.call(f.owner, 'GET', '/whatsapp')).json()).toEqual({
      state: 'none',
      phoneJid: null,
      profileName: null,
    });
    const off = await fixture({ configured: false });
    expect(
      await (await off.call(off.owner, 'GET', '/whatsapp')).json(),
    ).toEqual({ state: 'unconfigured', phoneJid: null, profileName: null });
    expect(
      (await off.call(off.owner, 'POST', '/whatsapp/connect')).status,
    ).toBe(503);
  });

  it('A8: conectar cria a instância uma vez, aponta o webhook e devolve o QR', async () => {
    const f = await fixture();
    const first = await f.call(f.owner, 'POST', '/whatsapp/connect');
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      connected: false,
      qr: expect.stringMatching(/^data:image\/png;base64,/),
      pairingCode: 'FAKE-0000',
    });
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    expect(f.provider.instances.size).toBe(1);
    const [instance] = [...f.provider.instances.values()];
    expect(instance?.webhookUrl).toMatch(
      /^http:\/\/server:3000\/whatsapp\/webhook\/[^/]+\/[A-Za-z0-9_-]{43}$/,
    );
    expect(
      await (await f.call(f.owner, 'GET', '/whatsapp')).json(),
    ).toMatchObject({ state: 'connecting' });
  });
});

describe('webhook', () => {
  it('A7: token errado e instância desconhecida dão 404; token certo grava e avisa', async () => {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const url = [...f.provider.instances.values()][0]!.webhookUrl;
    const wrong = url.replace(/.$/, (ch) => (ch === 'a' ? 'b' : 'a'));
    expect((await f.hook(wrong, upsert('M1', 'oi'))).status).toBe(404);
    expect(
      (
        await f.hook(
          url.replace(/webhook\/[^/]+/, 'webhook/nope'),
          upsert('M1', 'oi'),
        )
      ).status,
    ).toBe(404);
    expect((await f.hook(url, upsert('M1', 'oi'))).status).toBe(200);
    expect((await f.hook(url, '{bad json')).status).toBe(400);

    const conversations = (await (
      await f.call(f.owner, 'GET', '/whatsapp/conversations')
    ).json()) as { conversations: { id: string; unreadCount: number }[] };
    expect(conversations.conversations).toHaveLength(1);
    expect(conversations.conversations[0]?.unreadCount).toBe(1);
    expect(f.published).toContainEqual({
      type: 'whatsapp.updated',
      orgId: f.orgId,
      conversationId: conversations.conversations[0]!.id,
    });

    const id = conversations.conversations[0]!.id;
    const messages = (await (
      await f.call(f.owner, 'GET', `/whatsapp/conversations/${id}/messages`)
    ).json()) as { messages: { body: string }[] };
    expect(messages.messages.map((m) => m.body)).toEqual(['oi']);
    expect(
      (await f.call(f.member, 'GET', `/whatsapp/conversations/${id}/messages`))
        .status,
    ).toBe(403);
    expect(
      (await f.call(f.owner, 'POST', `/whatsapp/conversations/${id}/read`))
        .status,
    ).toBe(200);
    const after = (await (
      await f.call(f.owner, 'GET', '/whatsapp/conversations')
    ).json()) as { conversations: { unreadCount: number }[] };
    expect(after.conversations[0]?.unreadCount).toBe(0);
    expect(
      (
        await f.call(
          f.owner,
          'GET',
          `/whatsapp/conversations/${newId()}/messages`,
        )
      ).status,
    ).toBe(404);
  });

  it('A7: corpo acima de 1 MB dá 413 e a conexão aberta muda o estado', async () => {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const url = [...f.provider.instances.values()][0]!.webhookUrl;
    expect(
      (await f.hook(url, upsert('BIG', 'a'.repeat(1_100_000)))).status,
    ).toBe(413);
    await f.hook(url, {
      event: 'connection.update',
      data: {
        state: 'open',
        wuid: '5531900001111@s.whatsapp.net',
        profileName: 'Gui',
      },
    });
    expect(await (await f.call(f.owner, 'GET', '/whatsapp')).json()).toEqual({
      state: 'connected',
      phoneJid: '5531900001111@s.whatsapp.net',
      profileName: 'Gui',
    });
    expect((await f.call(f.owner, 'POST', '/whatsapp/logout')).status).toBe(
      200,
    );
    expect(
      await (await f.call(f.owner, 'GET', '/whatsapp')).json(),
    ).toMatchObject({ state: 'disconnected' });
  });
});
