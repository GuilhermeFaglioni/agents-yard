import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Passo 12 · 14 (GUI-30): rotas do painel de custo e do orçamento por agente.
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
  const queue = new MemoryJobQueue();
  const engine = createEngine({
    db,
    queue,
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const gateway = createToolGateway({ db, queue, events: { publish() {} } });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const member = await createTestSession(db);
  const other = await createTestSession(db);
  const outsider = await createTestSession(db);
  const orgId = newId();
  const ownerMemberId = newId();
  const memberMemberId = newId();
  const otherMemberId = newId();
  const mineId = newId();
  const theirsId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: ownerMemberId, orgId, userId: owner.user.id, role: 'owner' },
    { id: memberMemberId, orgId, userId: member.user.id, role: 'member' },
    { id: otherMemberId, orgId, userId: other.user.id, role: 'member' },
  ]);
  await db.insert(schema.agents).values([
    {
      id: mineId,
      orgId,
      name: 'Meu',
      handle: 'meu',
      instructions: '',
      brain: 'claude_code',
      ownerMemberId: memberMemberId,
    },
    {
      id: theirsId,
      orgId,
      name: 'Do outro',
      handle: 'do_outro',
      instructions: '',
      brain: 'claude_code',
      ownerMemberId: otherMemberId,
    },
  ]);
  const record = (agentId: string, costUsd: number) =>
    db.insert(schema.usageRecords).values({
      id: newId(),
      orgId,
      agentId,
      runId: null,
      kind: 'agent',
      source: 'api',
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: String(costUsd),
      partial: false,
    });
  await record(mineId, 1.5);
  await record(theirsId, 2.25);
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
  return { owner, member, other, outsider, mineId, theirsId, call };
}

type Report = {
  scope: string;
  period: string;
  totals: { costUsd: number };
  byAgent: { agentId: string; costUsd: number }[];
  budget: {
    agents: {
      agentId: string;
      monthlyBudgetUsd: number | null;
      alertPercent: number;
    }[];
  };
};

it('A6: GET /costs devolve só os agentes da pessoa; o owner vê todos', async () => {
  const f = await fixture();
  const mine = await f.call(f.member, 'GET', '/costs');
  expect(mine.status).toBe(200);
  const own = (await mine.json()) as Report;
  expect(own.scope).toBe('own');
  expect(own.period).toBe('month');
  expect(own.totals.costUsd).toBe(1.5);
  expect(own.byAgent.map((a) => a.agentId)).toEqual([f.mineId]);
  expect(own.budget.agents.map((a) => a.agentId)).toEqual([f.mineId]);

  const all = (await (
    await f.call(f.owner, 'GET', '/costs?period=30d')
  ).json()) as Report;
  expect(all.scope).toBe('all');
  expect(all.period).toBe('30d');
  expect(all.totals.costUsd).toBe(3.75);
  expect(all.byAgent.map((a) => a.agentId)).toEqual([f.theirsId, f.mineId]);
});

it('A6: período inválido responde 400 invalid_range; quem não é da org, 403', async () => {
  const f = await fixture();
  for (const query of [
    '?period=year',
    '?from=2026-03-05&to=2026-03-01',
    '?from=2026-03-05',
  ]) {
    const res = await f.call(f.owner, 'GET', `/costs${query}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: 'invalid_range' },
    });
  }
  const custom = await f.call(
    f.owner,
    'GET',
    '/costs?from=2026-01-01&to=2026-01-31',
  );
  expect(custom.status).toBe(200);
  expect(await custom.json()).toMatchObject({
    period: 'custom',
    from: '2026-01-01',
    to: '2026-01-31',
  });
  expect((await f.call(f.outsider, 'GET', '/costs')).status).toBe(403);
});

it('A7: PATCH /budget pelo dono do agente grava; outro membro recebe 403; corpo inválido, 400', async () => {
  const f = await fixture();
  const saved = await f.call(f.member, 'PATCH', `/agents/${f.mineId}/budget`, {
    monthlyBudgetUsd: 25,
    alertPercent: 90,
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({
    budget: { agentId: f.mineId, monthlyBudgetUsd: 25, alertPercent: 90 },
  });
  const report = (await (
    await f.call(f.member, 'GET', '/costs')
  ).json()) as Report;
  expect(report.budget.agents[0]).toMatchObject({
    monthlyBudgetUsd: 25,
    alertPercent: 90,
  });

  const denied = await f.call(f.other, 'PATCH', `/agents/${f.mineId}/budget`, {
    monthlyBudgetUsd: 1,
  });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({
    error: { code: 'not_agent_owner' },
  });

  const byOwner = await f.call(f.owner, 'PATCH', `/agents/${f.mineId}/budget`, {
    monthlyBudgetUsd: null,
  });
  expect(byOwner.status).toBe(200);

  for (const body of [
    {},
    { monthlyBudgetUsd: '10' },
    { monthlyBudgetUsd: 10, extra: 1 },
  ]) {
    const res = await f.call(
      f.member,
      'PATCH',
      `/agents/${f.mineId}/budget`,
      body,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_body' } });
  }
  const tooBig = await f.call(f.member, 'PATCH', `/agents/${f.mineId}/budget`, {
    monthlyBudgetUsd: 2_000_000,
  });
  expect(tooBig.status).toBe(400);
  expect(await tooBig.json()).toMatchObject({
    error: { code: 'invalid_budget' },
  });
});
