import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createFakeWhatsappProvider,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from '../app';
import { createAuth } from '../auth';
import {
  createEngineEvents,
  createMemoryEventBus,
  type EventReference,
} from '../realtime/events';
import { createTestSession } from '../test-auth';
import { runWhatsappTick } from './worker';

// GUI-62 (docs/specs/whatsapp/05-caixa-de-atendimento.md): rotas da caixa de atendimento.
const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
const previousKey = process.env.SECRETS_KEY;
process.env.SECRETS_KEY = randomBytes(32).toString('base64');
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});
process.on('exit', () => {
  process.env.SECRETS_KEY = previousKey;
});

const ana = '5531999990000@s.whatsapp.net';
const bia = '5531988880000@s.whatsapp.net';
const upsert = (id: string, text: string, jid = ana, fromMe = false) => ({
  instance: 'x',
  event: 'messages.upsert',
  data: {
    key: { remoteJid: jid, fromMe, id },
    pushName: 'Ana',
    message: { conversation: text },
    messageTimestamp: Math.floor(Date.now() / 1000),
  },
});

async function fixture() {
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
    whatsapp: { provider, webhookBaseUrl: 'http://server:3000' },
  });
  const owner = await createTestSession(db);
  const member = await createTestSession(db);
  const orgId = newId();
  const ownerMemberId = newId();
  const memberId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: ownerMemberId, orgId, userId: owner.user.id, role: 'owner' },
    { id: memberId, orgId, userId: member.user.id, role: 'member' },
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
  await call(owner, 'POST', '/whatsapp/connect');
  const [name] = [...provider.instances.keys()];
  provider.setState(name!, 'connected');
  await db.update(schema.whatsappInstances).set({ status: 'connected' });
  const [instance] = [...provider.instances.values()];
  const hook = (body: unknown) =>
    app.request(new URL(instance!.webhookUrl).pathname, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  await hook(upsert('IN1', 'Oi, quero um orçamento'));
  await hook(upsert('IN2', 'Bom dia', bia));
  const conversationIdOf = async (jid: string) => {
    const [row] = await db
      .select({ id: schema.whatsappConversations.id })
      .from(schema.whatsappConversations)
      .where(eq(schema.whatsappConversations.jid, jid));
    return row!.id;
  };
  const tick = (now?: Date) =>
    runWhatsappTick({
      db,
      provider,
      queue: new MemoryJobQueue(),
      events: { publish() {} },
      publish: async (event) => {
        published.push(event);
      },
      ...(now ? { now: () => now } : {}),
    });
  return {
    db,
    provider,
    published,
    owner,
    member,
    orgId,
    ownerMemberId,
    memberId,
    call,
    hook,
    tick,
    anaId: await conversationIdOf(ana),
    biaId: await conversationIdOf(bia),
  };
}

type Item = {
  id: string;
  inbox: {
    status: string;
    assignee: { kind: string; memberId?: string } | null;
    overdue: boolean;
    tags: string[];
    summary: string | null;
    noteCount: number;
  };
};
const items = async (res: Response) =>
  ((await res.json()) as { items: Item[] }).items;

describe('caixa de atendimento', () => {
  it('A10: o membro só vê, lê e responde as conversas atribuídas a ele; não atribui nem muda o prazo', async () => {
    const f = await fixture();
    const all = await items(await f.call(f.owner, 'GET', '/whatsapp/inbox'));
    expect(all.map((i) => i.id).sort()).toEqual([f.anaId, f.biaId].sort());
    expect(
      await items(await f.call(f.member, 'GET', '/whatsapp/inbox')),
    ).toEqual([]);
    expect(
      (
        await f.call(
          f.member,
          'GET',
          `/whatsapp/conversations/${f.anaId}/messages`,
        )
      ).status,
    ).toBe(403);

    const assigned = await f.call(
      f.owner,
      'PATCH',
      `/whatsapp/inbox/${f.anaId}`,
      {
        assignee: { kind: 'member', memberId: f.memberId },
      },
    );
    expect(assigned.status).toBe(200);
    const mine = await items(await f.call(f.member, 'GET', '/whatsapp/inbox'));
    expect(mine.map((i) => i.id)).toEqual([f.anaId]);
    const messages = await f.call(
      f.member,
      'GET',
      `/whatsapp/conversations/${f.anaId}/messages`,
    );
    expect(messages.status).toBe(200);
    expect(
      (
        await f.call(
          f.member,
          'GET',
          `/whatsapp/conversations/${f.biaId}/messages`,
        )
      ).status,
    ).toBe(403);
    const sent = await f.call(
      f.member,
      'POST',
      `/whatsapp/conversations/${f.anaId}/messages`,
      { text: 'Oi Ana, já preparo.' },
    );
    expect(sent.status).toBe(201);
    await f.tick();
    expect(f.provider.sent.map((s) => s.text)).toEqual(['Oi Ana, já preparo.']);

    expect(
      (
        await f.call(f.member, 'PATCH', `/whatsapp/inbox/${f.anaId}`, {
          assignee: null,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await f.call(f.member, 'PATCH', `/whatsapp/inbox/${f.biaId}`, {
          status: 'waiting',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await f.call(f.member, 'PATCH', '/whatsapp/settings', {
          responseSlaMinutes: 10,
        })
      ).status,
    ).toBe(403);
    expect(
      (await f.call(f.member, 'GET', '/whatsapp/inbox/metrics')).status,
    ).toBe(403);
    const waiting = await f.call(
      f.member,
      'PATCH',
      `/whatsapp/inbox/${f.anaId}`,
      {
        status: 'waiting',
        tags: ['orçamento'],
      },
    );
    expect(waiting.status).toBe(200);
    expect(((await waiting.json()) as { item: Item }).item.inbox).toMatchObject(
      {
        status: 'waiting',
        tags: ['orçamento'],
      },
    );
  });

  it('A6: nota interna fica na caixa e nunca vira envio', async () => {
    const f = await fixture();
    const created = await f.call(
      f.owner,
      'POST',
      `/whatsapp/inbox/${f.anaId}/notes`,
      { body: 'Cliente antigo, dar prioridade' },
    );
    expect(created.status).toBe(201);
    expect(
      (
        await f.call(f.owner, 'POST', `/whatsapp/inbox/${f.anaId}/notes`, {
          body: '',
        })
      ).status,
    ).toBe(400);
    await f.tick();
    expect(f.provider.sent).toEqual([]);
    expect(await f.db.select().from(schema.whatsappOutbox)).toEqual([]);
    const notes = (await (
      await f.call(f.owner, 'GET', `/whatsapp/inbox/${f.anaId}/notes`)
    ).json()) as { notes: { id: string; body: string; authorName: string }[] };
    expect(notes.notes.map((n) => n.body)).toEqual([
      'Cliente antigo, dar prioridade',
    ]);
    expect(
      (await f.call(f.member, 'GET', `/whatsapp/inbox/${f.anaId}/notes`))
        .status,
    ).toBe(403);
    expect(
      (
        await f.call(
          f.owner,
          'DELETE',
          `/whatsapp/inbox/${f.anaId}/notes/${notes.notes[0]!.id}`,
        )
      ).status,
    ).toBe(200);
  });

  it('A5: prazo vencido publica um alerta para o responsável; resposta limpa o prazo', async () => {
    const f = await fixture();
    expect(
      (
        await f.call(f.owner, 'PATCH', '/whatsapp/settings', {
          responseSlaMinutes: 5,
        })
      ).status,
    ).toBe(200);
    await f.hook(upsert('IN3', 'Alguém aí?', bia));
    await f.call(f.owner, 'PATCH', `/whatsapp/inbox/${f.anaId}`, {
      assignee: { kind: 'member', memberId: f.memberId },
    });
    const later = new Date(Date.now() + 40 * 60_000);
    await f.tick(later);
    const alerts = f.published.filter(
      (e) => e.type === 'whatsapp.inbox_overdue',
    );
    expect(alerts).toContainEqual({
      type: 'whatsapp.inbox_overdue',
      orgId: f.orgId,
      conversationId: f.anaId,
      memberIds: [f.memberId],
    });
    expect(alerts).toContainEqual({
      type: 'whatsapp.inbox_overdue',
      orgId: f.orgId,
      conversationId: f.biaId,
      memberIds: [f.ownerMemberId],
    });
    await f.tick(later);
    expect(
      f.published.filter((e) => e.type === 'whatsapp.inbox_overdue'),
    ).toHaveLength(2);
    expect(
      (await f.call(f.owner, 'GET', '/whatsapp/inbox?filter=overdue')).status,
    ).toBe(200);
    expect(
      (await f.call(f.owner, 'GET', '/whatsapp/inbox?filter=nope')).status,
    ).toBe(400);

    // Resposta pelo celular limpa o prazo.
    await f.hook(upsert('OUT1', 'Estou vendo', bia, true));
    const [row] = await f.db
      .select()
      .from(schema.whatsappConversations)
      .where(eq(schema.whatsappConversations.id, f.biaId));
    expect(row?.responseDueAt).toBeNull();
  });

  it('A8/A9: resolver grava o resumo e entra nas métricas', async () => {
    const f = await fixture();
    await f.call(
      f.owner,
      'POST',
      `/whatsapp/conversations/${f.anaId}/messages`,
      {
        text: 'Mando hoje à tarde.',
      },
    );
    await f.tick();
    const resolved = await f.call(
      f.owner,
      'PATCH',
      `/whatsapp/inbox/${f.anaId}`,
      {
        status: 'resolved',
        lang: 'en-US',
      },
    );
    expect(resolved.status).toBe(200);
    const { item } = (await resolved.json()) as { item: Item };
    expect(item.inbox.status).toBe('resolved');
    expect(item.inbox.summary).toContain(
      'Contact asked: Oi, quero um orçamento',
    );
    expect(item.inbox.summary).toContain('Mando hoje à tarde.');
    const metrics = (await (
      await f.call(f.owner, 'GET', '/whatsapp/inbox/metrics?days=7')
    ).json()) as Record<string, number>;
    expect(metrics).toMatchObject({
      resolved: 1,
      resolvedByAgent: 0,
      agentResolutionRate: 0,
      open: 1,
      responded: 1,
    });
    expect(metrics.firstResponseAvgMs).toBeGreaterThanOrEqual(0);
    const members = (await (
      await f.call(f.owner, 'GET', '/whatsapp/inbox/members')
    ).json()) as { members: { id: string }[] };
    expect(members.members.map((m) => m.id).sort()).toEqual(
      [f.ownerMemberId, f.memberId].sort(),
    );
    expect(
      (
        await f.call(f.owner, 'PATCH', `/whatsapp/inbox/${f.anaId}`, {
          tags: ['a', 'A'],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await f.call(f.owner, 'PATCH', `/whatsapp/inbox/${f.anaId}`, {
          assignee: { kind: 'robot' },
        })
      ).status,
    ).toBe(400);
  });
});
