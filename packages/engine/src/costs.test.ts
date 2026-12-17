import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { loadCostReport } from './costs';
import { type BrainEvent, createEngine } from './index';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const fixtures: Fixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});
async function setup() {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  return fixture;
}

const usage = (
  over: Partial<Extract<BrainEvent, { type: 'usage' }>>,
): Extract<BrainEvent, { type: 'usage' }> => ({
  type: 'usage',
  source: 'api',
  model: 'm',
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
  partial: false,
  ...over,
});

async function insertRun(f: Fixture, agentId: string) {
  const triggerMessageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: triggerMessageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: 'oi',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId,
    channelId: f.channelId,
    triggerMessageId,
    status: 'queued',
    hop: 0,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

/** Mesmas colunas que `insertUsage` (execute-run.ts) grava, com a data escolhida. */
async function recordUsage(
  f: Fixture,
  agentId: string | null,
  costUsd: number,
  createdAt: Date,
  source: 'api' | 'plan' = 'api',
) {
  await f.db.insert(schema.usageRecords).values({
    id: newId(),
    orgId: f.orgId,
    agentId,
    runId: null,
    kind: 'agent',
    source,
    model: 'm',
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: String(costUsd),
    partial: false,
    createdAt,
  });
}

async function addAgent(f: Fixture, handle: string) {
  const id = newId();
  await f.db.insert(schema.agents).values({
    id,
    orgId: f.orgId,
    name: handle,
    handle,
    instructions: '',
    brain: 'claude_code',
  });
  return id;
}

async function addTeam(f: Fixture, name: string, agentIds: string[]) {
  const id = newId();
  await f.db.insert(schema.teams).values({
    id,
    orgId: f.orgId,
    name,
    leaderAgentId: f.yardieId,
  });
  await f.db
    .insert(schema.teamMembers)
    .values(agentIds.map((agentId) => ({ teamId: id, agentId })));
  return id;
}

const owner = (f: Fixture) => ({
  memberId: f.memberId,
  role: 'owner' as const,
});

it('A1: totais por agente batem com o uso gravado pelo executeRun', async () => {
  const f = await setup();
  await f.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: f.orgId,
    channelId: f.channelId,
    agentId: f.outsiderAgentId,
  });
  const byAgent: Record<string, Extract<BrainEvent, { type: 'usage' }>[]> = {
    [f.yardieId]: [
      usage({
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        costUsd: 0.012345,
      }),
      usage({ source: 'plan', inputTokens: 7, costUsd: 0.5, partial: true }),
    ],
    [f.outsiderAgentId]: [
      usage({ inputTokens: 1000, outputTokens: 300, costUsd: 1.25 }),
    ],
  };
  const engine = createEngine({
    db: f.db,
    queue: f.queue,
    brainFor: (agent) => ({
      kind: 'claude_code',
      async *run() {
        yield* byAgent[agent.id] ?? [];
        yield { type: 'done', text: 'ok', sessionId: null };
      },
    }),
    events: { publish() {} },
  });
  for (const agentId of [f.yardieId, f.yardieId, f.outsiderAgentId])
    await engine.executeRun(await insertRun(f, agentId));
  expect(await f.db.select().from(schema.usageRecords)).toHaveLength(5);

  const report = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
  });
  expect(report.currency).toBe('USD');
  expect(report.scope).toBe('all');
  expect(report.totals.costUsd).toBeCloseTo(2 * (0.012345 + 0.5) + 1.25, 6);
  expect(report.totals.apiCostUsd).toBeCloseTo(2 * 0.012345 + 1.25, 6);
  expect(report.totals).toMatchObject({
    inputTokens: 2 * 107 + 1000,
    outputTokens: 2 * 50 + 300,
    cacheReadTokens: 20,
    cacheWriteTokens: 10,
    runs: 3,
  });
  expect(report.byAgent.map((a) => a.agentId)).toEqual([
    f.outsiderAgentId,
    f.yardieId,
  ]);
  const yardie = report.byAgent[1];
  expect(yardie?.costUsd).toBeCloseTo(1.02469, 6);
  expect(yardie).toMatchObject({ handle: 'yardie', runs: 2, deleted: false });
  expect(report.byAgent[0]?.costUsd).toBeCloseTo(1.25, 6);
});

it('A2: por dia no fuso da org, filtro de período e soma por time', async () => {
  const f = await setup();
  await f.db
    .update(schema.organizations)
    .set({ timezone: 'America/Sao_Paulo' })
    .where(eq(schema.organizations.id, f.orgId));
  const soloId = await addAgent(f, 'solo');
  const teamA = await addTeam(f, 'Time A', [f.yardieId, f.outsiderAgentId]);
  const teamB = await addTeam(f, 'Time B', [f.yardieId]);
  // 01:00 UTC do dia 2 = 22:00 do dia 1 em São Paulo.
  await recordUsage(f, f.yardieId, 1, new Date('2026-03-02T01:00:00Z'));
  await recordUsage(f, f.yardieId, 2, new Date('2026-03-05T12:00:00Z'));
  await recordUsage(f, f.outsiderAgentId, 4, new Date('2026-03-05T13:00:00Z'));
  await recordUsage(f, soloId, 16, new Date('2026-03-03T15:00:00Z'), 'plan');
  await recordUsage(f, f.yardieId, 8, new Date('2026-02-20T12:00:00Z'));
  const now = new Date('2026-03-10T15:00:00Z');

  const month = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    now,
  });
  expect(month).toMatchObject({
    period: 'month',
    from: '2026-03-01',
    to: '2026-03-10',
    timezone: 'America/Sao_Paulo',
  });
  expect(month.byDay).toHaveLength(10);
  expect(month.byDay[0]).toEqual({ day: '2026-03-01', costUsd: 1 });
  expect(month.byDay[1]).toEqual({ day: '2026-03-02', costUsd: 0 });
  expect(month.byDay[2]).toEqual({ day: '2026-03-03', costUsd: 16 });
  expect(month.byDay[4]).toEqual({ day: '2026-03-05', costUsd: 6 });
  expect(month.totals.costUsd).toBe(23);
  expect(month.totals.apiCostUsd).toBe(7);
  expect(month.byTeam).toEqual([
    expect.objectContaining({ teamId: null, name: null, costUsd: 16 }),
    expect.objectContaining({ teamId: teamA, name: 'Time A', costUsd: 7 }),
    expect.objectContaining({ teamId: teamB, name: 'Time B', costUsd: 3 }),
  ]);

  const last = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    period: 'last_month',
    now,
  });
  expect(last).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
  expect(last.byDay).toHaveLength(28);
  expect(last.totals.costUsd).toBe(8);

  const week = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    period: '7d',
    now,
  });
  expect(week).toMatchObject({ from: '2026-03-04', to: '2026-03-10' });
  expect(week.totals.costUsd).toBe(6);

  const custom = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    from: '2026-03-05',
    to: '2026-03-05',
    now,
  });
  expect(custom.period).toBe('custom');
  expect(custom.byDay).toEqual([{ day: '2026-03-05', costUsd: 6 }]);
});

it('A2: intervalo inválido é rejeitado com invalid_range', async () => {
  const f = await setup();
  const base = { orgId: f.orgId, viewer: owner(f) };
  await expect(
    loadCostReport(f.db, { ...base, from: '2026-03-05', to: '2026-03-01' }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_range' });
  await expect(
    loadCostReport(f.db, { ...base, from: '2026-3-5', to: '2026-03-06' }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_range' });
  await expect(
    loadCostReport(f.db, { ...base, from: '2025-01-01', to: '2026-03-01' }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_range' });
  await expect(
    loadCostReport(f.db, { ...base, period: 'year' as never }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_range' });
});

it('A3: membro comum vê só os próprios agentes; owner vê tudo', async () => {
  const f = await setup();
  await f.db
    .update(schema.agents)
    .set({ ownerMemberId: f.outsiderMemberId })
    .where(eq(schema.agents.id, f.yardieId));
  await f.db
    .update(schema.agents)
    .set({ ownerMemberId: f.memberId })
    .where(eq(schema.agents.id, f.outsiderAgentId));
  const team = await addTeam(f, 'Misto', [f.yardieId, f.outsiderAgentId]);
  const now = new Date();
  await recordUsage(f, f.yardieId, 1, now);
  await recordUsage(f, f.outsiderAgentId, 2, now);
  await recordUsage(f, null, 4, now);

  const mine = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: { memberId: f.outsiderMemberId, role: 'member' },
    now,
  });
  expect(mine.scope).toBe('own');
  expect(mine.totals.costUsd).toBe(1);
  expect(mine.byAgent.map((a) => a.agentId)).toEqual([f.yardieId]);
  expect(mine.byTeam).toEqual([
    expect.objectContaining({ teamId: team, costUsd: 1 }),
  ]);
  expect(mine.budget.agents.map((a) => a.agentId)).toEqual([f.yardieId]);

  const all = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    now,
  });
  expect(all.scope).toBe('all');
  expect(all.totals.costUsd).toBe(7);
  expect(all.byAgent.map((a) => a.agentId)).toEqual([
    null,
    f.outsiderAgentId,
    f.yardieId,
  ]);
  expect(all.budget.agents.map((a) => a.agentId).sort()).toEqual(
    [f.yardieId, f.outsiderAgentId].sort(),
  );
});
