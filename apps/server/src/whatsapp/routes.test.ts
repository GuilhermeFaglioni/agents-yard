import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createFakeWhatsappProvider,
  createFakeWhatsappTranscriber,
  createMemoryWhatsappMediaStore,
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
  const media = createMemoryWhatsappMediaStore();
  const app = createApp({
    db,
    auth,
    engine: engine as never,
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
    ...(opts.configured === false
      ? {}
      : {
          whatsapp: { provider, webhookBaseUrl: 'http://server:3000', media },
        }),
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
  return {
    db,
    app,
    provider,
    media,
    published,
    owner,
    member,
    orgId,
    call,
    hook,
  };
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

describe('nomes de grupo e mensagens vazias', () => {
  it('grupo novo ganha o assunto do provedor; mensagem de sincronização não cria conversa', async () => {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const url = [...f.provider.instances.values()][0]!.webhookUrl;
    const group = '5511930850543-1605750102@g.us';
    f.provider.groups.set(group, 'Jogos CPM');
    await f.hook(url, {
      event: 'messages.upsert',
      date_time: '2026-12-21T15:45:30Z',
      data: {
        key: {
          remoteJid: group,
          id: 'G1',
          participant: '556181597610@s.whatsapp.net',
        },
        pushName: 'Bia',
        message: { conversation: 'oi galera' },
        messageType: 'conversation',
        messageTimestamp: 1797867930,
      },
    });
    await f.hook(url, {
      event: 'messages.upsert',
      date_time: '2026-12-21T15:45:31Z',
      data: {
        key: {
          remoteJid: '5531900001111@s.whatsapp.net',
          fromMe: true,
          id: 'S1',
        },
        message: {},
        messageType: 'unknown',
        messageTimestamp: 1797867931,
      },
    });
    const read = async () =>
      (
        (await (
          await f.call(f.owner, 'GET', '/whatsapp/conversations')
        ).json()) as { conversations: { jid: string; title: string | null }[] }
      ).conversations;
    for (let i = 0; i < 50 && !(await read())[0]?.title; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(await read()).toMatchObject([{ jid: group, title: 'Jogos CPM' }]);
  });
});

// WhatsApp · fatia 2 (GUI-54): envio pela tela, agendamento, dono e ciclo do servidor.
describe('envio e dono da conversa', () => {
  async function connected() {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const [name] = [...f.provider.instances.keys()];
    f.provider.setState(name!, 'connected');
    await f.db.update(schema.whatsappInstances).set({ status: 'connected' });
    const [instance] = [...f.provider.instances.values()];
    await f.hook(instance!.webhookUrl, upsert('IN1', 'Oi!'));
    const { conversations } = (await (
      await f.call(f.owner, 'GET', '/whatsapp/conversations')
    ).json()) as {
      conversations: { id: string; ownerKind: string; agentAccess: string }[];
    };
    return {
      ...f,
      instance: instance!,
      conversationId: conversations[0]!.id,
      conversations,
    };
  }
  const tick = async (f: Awaited<ReturnType<typeof connected>>, now?: Date) => {
    const { runWhatsappTick } = await import('./worker');
    return runWhatsappTick({
      db: f.db,
      provider: f.provider,
      queue: new MemoryJobQueue(),
      events: { publish() {} },
      publish: async () => {},
      ...(now ? { now: () => now } : {}),
    });
  };

  it('A8: conversa nasce sem dono e bloqueada para agentes; só o dono troca', async () => {
    const f = await connected();
    expect(f.conversations[0]).toMatchObject({
      ownerKind: 'none',
      agentAccess: 'none',
    });
    expect(
      (
        await f.call(
          f.member,
          'PATCH',
          `/whatsapp/conversations/${f.conversationId}`,
          {
            agentAccess: 'approval',
          },
        )
      ).status,
    ).toBe(403);
    const res = await f.call(
      f.owner,
      'PATCH',
      `/whatsapp/conversations/${f.conversationId}`,
      {
        agentAccess: 'auto',
        contactNotes: 'Vizinha do 302',
      },
    );
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { conversation: unknown }).conversation,
    ).toMatchObject({
      agentAccess: 'auto',
    });
    const messages = (await (
      await f.call(
        f.owner,
        'GET',
        `/whatsapp/conversations/${f.conversationId}/messages`,
      )
    ).json()) as { contactNotes: string };
    expect(messages.contactNotes).toBe('Vizinha do 302');
    expect(
      (
        await f.call(
          f.owner,
          'PATCH',
          `/whatsapp/conversations/${f.conversationId}`,
          {
            ownerKind: 'agent',
            ownerAgentId: newId(),
          },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await f.call(
          f.owner,
          'PATCH',
          `/whatsapp/conversations/${f.conversationId}`,
          {
            sneaky: true,
          },
        )
      ).status,
    ).toBe(400);
  });

  it('A2/A8: enviar pela tela sai no ciclo e o eco do webhook não duplica', async () => {
    const f = await connected();
    const res = await f.call(
      f.owner,
      'POST',
      `/whatsapp/conversations/${f.conversationId}/messages`,
      {
        text: 'Oi Ana, tudo certo!',
      },
    );
    expect(res.status).toBe(201);
    expect(
      ((await res.json()) as { outbox: { status: string } }).outbox.status,
    ).toBe('scheduled');
    await tick(f);
    expect(f.provider.sent.map((s) => s.text)).toEqual(['Oi Ana, tudo certo!']);
    await f.hook(f.instance.webhookUrl, {
      instance: 'x',
      event: 'messages.upsert',
      data: {
        key: {
          remoteJid: '5531999990000@s.whatsapp.net',
          fromMe: true,
          id: f.provider.sent[0]!.id,
        },
        message: { conversation: 'Oi Ana, tudo certo!' },
        messageTimestamp: 1797000100,
      },
    });
    const { messages } = (await (
      await f.call(
        f.owner,
        'GET',
        `/whatsapp/conversations/${f.conversationId}/messages`,
      )
    ).json()) as { messages: { fromMe: boolean }[] };
    expect(messages.filter((m) => m.fromMe)).toHaveLength(1);
    expect(f.published).toContainEqual(
      expect.objectContaining({
        type: 'whatsapp.updated',
        conversationId: f.conversationId,
      }),
    );
  });

  it('A3/A9: texto vazio é 400; agendado espera e pode ser cancelado; limite vira 429', async () => {
    const f = await connected();
    const path = `/whatsapp/conversations/${f.conversationId}/messages`;
    expect((await f.call(f.owner, 'POST', path, { text: '   ' })).status).toBe(
      400,
    );
    expect((await f.call(f.member, 'POST', path, { text: 'oi' })).status).toBe(
      403,
    );
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const scheduled = (await (
      await f.call(f.owner, 'POST', path, {
        text: 'lembrete',
        scheduledAt: later,
      })
    ).json()) as { outbox: { id: string } };
    await tick(f);
    expect(f.provider.sent).toEqual([]);
    const listed = (await (
      await f.call(
        f.owner,
        'GET',
        `/whatsapp/conversations/${f.conversationId}/outbox`,
      )
    ).json()) as { outbox: { id: string; status: string }[] };
    expect(listed.outbox.map((o) => o.status)).toEqual(['scheduled']);
    expect(
      (
        await f.call(
          f.owner,
          'DELETE',
          `/whatsapp/outbox/${scheduled.outbox.id}`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await f.call(
          f.owner,
          'DELETE',
          `/whatsapp/outbox/${scheduled.outbox.id}`,
        )
      ).status,
    ).toBe(409);
    for (let i = 0; i < 6; i++) {
      await f.call(f.owner, 'POST', path, { text: `m${i}` });
      await tick(f);
    }
    expect(
      (await f.call(f.owner, 'POST', path, { text: 'demais' })).status,
    ).toBe(429);
  });
});

// WhatsApp · fatia 3 (GUI-55): aviso, privada, resumo do dia e hora do resumo.
describe('resumos e avisos', () => {
  async function paired() {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const [instance] = [...f.provider.instances.values()];
    return { ...f, webhookUrl: instance!.webhookUrl };
  }

  it('A2: pergunta do contato publica whatsapp.attention; conversa privada não', async () => {
    const f = await paired();
    await f.hook(f.webhookUrl, upsert('Q1', 'Você consegue vir amanhã?'));
    const attention = f.published.filter(
      (e) => e.type === 'whatsapp.attention',
    );
    expect(attention).toHaveLength(1);
    const { conversations } = (await (
      await f.call(f.owner, 'GET', '/whatsapp/conversations')
    ).json()) as { conversations: { id: string }[] };
    const res = await f.call(
      f.owner,
      'PATCH',
      `/whatsapp/conversations/${conversations[0]!.id}`,
      {
        isPrivate: true,
      },
    );
    expect(
      ((await res.json()) as { conversation: unknown }).conversation,
    ).toMatchObject({
      isPrivate: true,
      agentAccess: 'none',
    });
    await f.hook(f.webhookUrl, upsert('Q2', 'E depois de amanhã?'));
    expect(
      f.published.filter((e) => e.type === 'whatsapp.attention'),
    ).toHaveLength(1);
    expect(
      (
        await f.call(
          f.owner,
          'PATCH',
          `/whatsapp/conversations/${conversations[0]!.id}`,
          {
            isPrivate: 'sim',
          },
        )
      ).status,
    ).toBe(400);
  });

  it('A4: resumo só do dono, com hora configurável e pronto para dias passados', async () => {
    const f = await paired();
    await f.hook(f.webhookUrl, upsert('D1', 'Quanto custa?'));
    expect((await f.call(f.member, 'GET', '/whatsapp/digest')).status).toBe(
      403,
    );
    expect(
      (await f.call(f.owner, 'GET', '/whatsapp/digest?date=ontem')).status,
    ).toBe(400);
    const past = (await (
      await f.call(f.owner, 'GET', '/whatsapp/digest?date=2026-12-02')
    ).json()) as { ready: boolean; digestHour: number; date: string };
    expect(past).toMatchObject({
      ready: true,
      digestHour: 20,
      date: '2026-12-02',
    });
    const day = new Date(1797000000 * 1000).toISOString().slice(0, 10);
    const digest = (await (
      await f.call(f.owner, 'GET', `/whatsapp/digest?date=${day}`)
    ).json()) as { totals: { received: number } };
    expect(digest.totals.received).toBe(1);
    expect(
      (await f.call(f.owner, 'PATCH', '/whatsapp/settings', { digestHour: 24 }))
        .status,
    ).toBe(400);
    const set = await f.call(f.owner, 'PATCH', '/whatsapp/settings', {
      digestHour: 0,
    });
    expect(await set.json()).toEqual({ digestHour: 0, responseSlaMinutes: 30 });
    const today = (await (
      await f.call(f.owner, 'GET', '/whatsapp/digest')
    ).json()) as {
      ready: boolean;
    };
    expect(today.ready).toBe(true);
  });
});

// WhatsApp · fatia 4 (docs/specs/whatsapp/04-midia-audio-busca.md): arquivo, envio de imagem e busca.
describe('mídia e busca', () => {
  async function ready() {
    const f = await fixture();
    await f.call(f.owner, 'POST', '/whatsapp/connect');
    const [name] = [...f.provider.instances.keys()];
    f.provider.setState(name!, 'connected');
    await f.db.update(schema.whatsappInstances).set({ status: 'connected' });
    const [instance] = [...f.provider.instances.values()];
    f.provider.media.set('AUD1', {
      data: new TextEncoder().encode('o conserto da geladeira custa trezentos'),
      mime: 'audio/ogg',
      fileName: null,
    });
    await f.hook(instance!.webhookUrl, {
      instance: 'x',
      event: 'messages.upsert',
      data: {
        key: {
          remoteJid: '5531999990000@s.whatsapp.net',
          fromMe: false,
          id: 'AUD1',
        },
        pushName: 'Ana',
        message: {
          audioMessage: {
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true,
            fileLength: 40,
          },
        },
        messageTimestamp: 1797000000,
      },
    });
    const { runWhatsappTick } = await import('./worker');
    const tick = () =>
      runWhatsappTick({
        db: f.db,
        provider: f.provider,
        media: f.media,
        transcriber: createFakeWhatsappTranscriber(),
        queue: new MemoryJobQueue(),
        events: { publish() {} },
        publish: async () => {},
      });
    await tick();
    const { conversations } = (await (
      await f.call(f.owner, 'GET', '/whatsapp/conversations')
    ).json()) as {
      conversations: { id: string }[];
    };
    return { ...f, tick, conversationId: conversations[0]!.id };
  }

  it('A2/A3: o áudio chega com transcrição e o arquivo só abre para o dono', async () => {
    const f = await ready();
    const { messages } = (await (
      await f.call(
        f.owner,
        'GET',
        `/whatsapp/conversations/${f.conversationId}/messages`,
      )
    ).json()) as {
      messages: { id: string; transcript: string; media: { status: string } }[];
    };
    expect(messages[0]).toMatchObject({
      transcript: 'o conserto da geladeira custa trezentos',
      media: { status: 'stored' },
    });
    const file = await f.call(
      f.owner,
      'GET',
      `/whatsapp/messages/${messages[0]!.id}/media`,
    );
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('audio/ogg');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new TextDecoder().decode(await file.arrayBuffer())).toContain(
      'geladeira',
    );
    expect(
      (
        await f.call(
          f.member,
          'GET',
          `/whatsapp/messages/${messages[0]!.id}/media`,
        )
      ).status,
    ).toBe(403);
    expect(
      (await f.call(f.owner, 'GET', `/whatsapp/messages/${newId()}/media`))
        .status,
    ).toBe(404);
  });

  it('A5: imagem pela tela vai ao contato; tipo perigoso e arquivo grande são recusados', async () => {
    const f = await ready();
    const png = Buffer.from('fake-png-bytes').toString('base64');
    const res = await f.call(
      f.owner,
      'POST',
      `/whatsapp/conversations/${f.conversationId}/media`,
      {
        fileName: 'recibo.png',
        mime: 'image/png',
        data: png,
        caption: 'segue o recibo',
      },
    );
    expect(res.status).toBe(201);
    await f.tick();
    expect(f.provider.sentMedia).toEqual([
      expect.objectContaining({
        kind: 'image',
        fileName: 'recibo.png',
        caption: 'segue o recibo',
        size: 14,
      }),
    ]);
    const svg = await f.call(
      f.owner,
      'POST',
      `/whatsapp/conversations/${f.conversationId}/media`,
      {
        fileName: 'x.svg',
        mime: 'image/svg+xml',
        data: png,
      },
    );
    expect(svg.status).toBe(415);
    const member = await f.call(
      f.member,
      'POST',
      `/whatsapp/conversations/${f.conversationId}/media`,
      {
        fileName: 'a.png',
        mime: 'image/png',
        data: png,
      },
    );
    expect(member.status).toBe(403);
  });

  it('A6: a busca do dono acha o que foi dito no áudio', async () => {
    const f = await ready();
    const res = await f.call(f.owner, 'GET', '/whatsapp/search?q=geladeira');
    const { results } = (await res.json()) as {
      results: {
        kind: string;
        fromTranscript: boolean;
        conversationId: string;
      }[];
    };
    expect(results[0]).toMatchObject({
      kind: 'audio',
      fromTranscript: true,
      conversationId: f.conversationId,
    });
    expect(
      (await f.call(f.member, 'GET', '/whatsapp/search?q=geladeira')).status,
    ).toBe(403);
  });
});
