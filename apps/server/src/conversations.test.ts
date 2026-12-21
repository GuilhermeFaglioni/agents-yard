import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Passo 12 · 24: API de conversas entre agentes (listar e encerrar).
const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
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
  const engine = createEngine({
    db,
    queue: new MemoryJobQueue(),
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway: {} as never },
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const outsider = await createTestSession(db);
  const orgId = newId();
  const otherOrgId = newId();
  const channelId = newId();
  const ownerMemberId = newId();
  const agentA = newId();
  const agentB = newId();
  await db.insert(schema.organizations).values([
    { id: orgId, name: 'Org', slug: orgId },
    { id: otherOrgId, name: 'Outra', slug: otherOrgId },
  ]);
  await db
    .insert(schema.members)
    .values({ id: ownerMemberId, orgId, userId: owner.user.id, role: 'owner' });
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'geral' });
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, memberId: ownerMemberId });
  await db.insert(schema.agents).values(
    [agentA, agentB].map((id, index) => ({
      id,
      orgId,
      name: index ? 'Beta' : 'Alfa',
      handle: index ? 'beta' : 'alfa',
      instructions: '',
      brain: 'claude_code' as const,
    })),
  );
  const openingId = newId();
  await db.insert(schema.messages).values({
    id: openingId,
    orgId,
    channelId,
    authorKind: 'system',
    body: 'abertura',
    hop: 0,
  });
  const addConversation = async (status: string, at: Date) => {
    const id = newId();
    const runId = newId();
    const triggerId = newId();
    await db.insert(schema.messages).values({
      id: triggerId,
      orgId,
      channelId,
      authorKind: 'system',
      body: 'abertura',
      hop: 0,
    });
    await db.insert(schema.conversations).values({
      id,
      orgId,
      channelId,
      startedByAgentId: agentA,
      topic: `Tema ${id}`,
      participantAgentIds: [agentA, agentB],
      status,
      nextAgentId: status === 'active' ? agentB : null,
      openingMessageId: triggerId,
      createdAt: at,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agentB,
      channelId,
      triggerMessageId: triggerId,
      status: 'queued',
      reason: 'conversation',
      hop: 0,
      turnSeq: 1,
      eventDepth: 0,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.conversationTurns).values({
      id: newId(),
      orgId,
      conversationId: id,
      seq: 1,
      agentId: agentB,
      runId,
    });
    return { id, runId, openingId: triggerId };
  };
  const call = (
    who: { cookie: string },
    method: string,
    path: string,
    withContentType = false,
  ) =>
    app.request(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        cookie: who.cookie,
        origin: 'http://localhost:3000',
        ...(withContentType ? { 'content-type': 'application/json' } : {}),
      },
    });
  const events: { type: string }[] = [];
  await eventBus.subscribe((ref) => {
    events.push(ref as { type: string });
  });
  return {
    app,
    db,
    orgId,
    otherOrgId,
    channelId,
    owner,
    outsider,
    agentA,
    agentB,
    openingId,
    addConversation,
    call,
    events,
  };
}

type Dto = {
  id: string;
  status: string;
  endedReason: string | null;
  nextAgentId: string | null;
  openingMessageId: string | null;
  participants: { agentId: string; handle: string; name: string }[];
};

it('S4: GET lista as conversas do canal, mais novas primeiro, com participantes', async () => {
  const f = await fixture();
  const old = await f.addConversation('done', new Date('2026-01-01'));
  const recent = await f.addConversation('active', new Date('2026-02-01'));
  const res = await f.call(
    f.owner,
    'GET',
    `/channels/${f.channelId}/conversations`,
  );
  expect(res.status).toBe(200);
  const { conversations } = (await res.json()) as { conversations: Dto[] };
  expect(conversations.map((c) => c.id)).toEqual([recent.id, old.id]);
  expect(conversations[0]).toMatchObject({
    status: 'active',
    nextAgentId: f.agentB,
    openingMessageId: recent.openingId,
    participants: [
      { agentId: f.agentA, handle: 'alfa', name: 'Alfa' },
      { agentId: f.agentB, handle: 'beta', name: 'Beta' },
    ],
  });
});

it('S4: quem não é da org recebe 403 e canal inexistente, 404', async () => {
  const f = await fixture();
  expect(
    (await f.call(f.outsider, 'GET', `/channels/${f.channelId}/conversations`))
      .status,
  ).toBe(403);
  expect(
    (await f.call(f.owner, 'GET', `/channels/${newId()}/conversations`)).status,
  ).toBe(404);
  const { id } = await f.addConversation('active', new Date());
  expect(
    (await f.call(f.outsider, 'POST', `/conversations/${id}/stop`)).status,
  ).toBe(403);
});

it('S4: POST stop sem corpo encerra, cancela o run pendente e publica o evento', async () => {
  const f = await fixture();
  const { id, runId } = await f.addConversation('active', new Date());
  const res = await f.call(f.owner, 'POST', `/conversations/${id}/stop`);
  expect(res.status).toBe(200);
  const { conversation } = (await res.json()) as { conversation: Dto };
  expect(conversation).toMatchObject({
    id,
    status: 'stopped',
    endedReason: 'stopped_by_member',
    nextAgentId: null,
  });
  const [run] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, runId));
  expect(run?.status).toBe('canceled');
  expect(f.events.some((e) => e.type === 'conversation.updated')).toBe(true);
});

it('S4: POST stop em conversa encerrada responde 409; inexistente ou de outra org, 404', async () => {
  const f = await fixture();
  const done = await f.addConversation('done', new Date());
  const res = await f.call(f.owner, 'POST', `/conversations/${done.id}/stop`);
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
    'conversation_not_active',
  );
  expect(
    (await f.call(f.owner, 'POST', `/conversations/${newId()}/stop`)).status,
  ).toBe(404);
  const active = await f.addConversation('active', new Date());
  // Mesmo id sob outra org: o dono é membro só da própria, então a barreira é 403.
  const cross = await f.app.request(
    `/api/orgs/${f.otherOrgId}/conversations/${active.id}/stop`,
    {
      method: 'POST',
      headers: { cookie: f.owner.cookie, origin: 'http://localhost:3000' },
    },
  );
  expect(cross.status).toBe(403);
  // Membro das duas orgs: a conversa não é da outra org, então 404.
  await f.db.insert(schema.members).values({
    id: newId(),
    orgId: f.otherOrgId,
    userId: f.owner.user.id,
    role: 'owner',
  });
  const crossMember = await f.app.request(
    `/api/orgs/${f.otherOrgId}/conversations/${active.id}/stop`,
    {
      method: 'POST',
      headers: { cookie: f.owner.cookie, origin: 'http://localhost:3000' },
    },
  );
  expect(crossMember.status).toBe(404);
});
