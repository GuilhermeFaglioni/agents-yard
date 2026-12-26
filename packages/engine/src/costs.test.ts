import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq, sql } from 'drizzle-orm';
import {
  budgetStatus,
  loadCostReport,
  projectMonthlySpend,
  setAgentBudget,
} from './costs';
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

it('A4: projeção pela fórmula linear do mês, inclusive no dia 1', () => {
  expect(projectMonthlySpend(3, 10, 31)).toBeCloseTo(9.3, 6);
  expect(projectMonthlySpend(5, 1, 30)).toBe(150);
  expect(projectMonthlySpend(0, 15, 30)).toBe(0);
});

it('A4: estados do orçamento na ordem over, warning, projected, ok', () => {
  const s = (
    spentUsd: number,
    projectedUsd: number,
    budgetUsd: number | null = 10,
  ) => budgetStatus({ budgetUsd, alertPercent: 80, spentUsd, projectedUsd });
  expect(s(50, 50, null)).toBe('none');
  expect(s(10, 30)).toBe('over');
  expect(s(8, 30)).toBe('warning');
  expect(s(7.99, 10)).toBe('projected');
  expect(s(7.99, 9.99)).toBe('ok');
  expect(
    budgetStatus({
      budgetUsd: 10,
      alertPercent: 50,
      spentUsd: 5,
      projectedUsd: 5,
    }),
  ).toBe('warning');
});

it('A4: bloco de orçamento usa o mês atual no fuso da org e conta os alertas', async () => {
  const f = await setup();
  await f.db
    .update(schema.organizations)
    .set({ timezone: 'America/Sao_Paulo' })
    .where(eq(schema.organizations.id, f.orgId));
  const soloId = await addAgent(f, 'solo');
  const overId = await addAgent(f, 'gastao');
  const budget = (agentId: string, usd: number, percent = 80) =>
    f.db.execute(
      sql`update agents set monthly_budget_usd = ${String(usd)}, budget_alert_percent = ${percent} where id = ${agentId}`,
    );
  await budget(f.yardieId, 20);
  await budget(f.outsiderAgentId, 5);
  await budget(soloId, 40);
  await budget(overId, 1, 90);
  await recordUsage(f, f.yardieId, 3, new Date('2026-03-05T12:00:00Z'));
  await recordUsage(f, f.outsiderAgentId, 4, new Date('2026-03-05T12:00:00Z'));
  await recordUsage(f, soloId, 16, new Date('2026-03-03T12:00:00Z'));
  await recordUsage(f, overId, 2, new Date('2026-03-09T12:00:00Z'));
  // Fora do mês atual no fuso da org (28/02 22:00 em São Paulo): não conta no orçamento.
  await recordUsage(f, f.yardieId, 100, new Date('2026-03-01T01:00:00Z'));

  const report = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    period: '7d',
    now: new Date('2026-03-10T15:00:00Z'),
  });
  expect(report.budget).toMatchObject({
    month: '2026-03',
    dayOfMonth: 10,
    daysInMonth: 31,
  });
  const row = (id: string) =>
    report.budget.agents.find((a) => a.agentId === id);
  expect(row(f.yardieId)).toMatchObject({
    monthlyBudgetUsd: 20,
    alertPercent: 80,
    spentUsd: 3,
    remainingUsd: 17,
    usedPercent: 15,
    status: 'ok',
  });
  expect(row(f.yardieId)?.projectedUsd).toBeCloseTo(9.3, 6);
  expect(row(f.outsiderAgentId)).toMatchObject({
    status: 'warning',
    usedPercent: 80,
  });
  expect(row(soloId)).toMatchObject({
    status: 'projected',
    projectedUsd: 49.6,
  });
  expect(row(overId)).toMatchObject({
    status: 'over',
    remainingUsd: -1,
    alertPercent: 90,
  });
  expect(report.alerts).toBe(3);
  expect(report.budget.totals.budgetUsd).toBe(66);
  expect(report.budget.totals.spentUsd).toBe(25);
  expect(report.budget.totals.remainingUsd).toBe(41);
  expect(report.budget.totals.projectedUsd).toBeCloseTo(
    9.3 + 12.4 + 49.6 + 6.2,
    6,
  );
});

it('A5: grava e remove orçamento e limiar, com validação', async () => {
  const f = await setup();
  expect(
    await setAgentBudget(f.db, f.orgId, f.yardieId, {
      monthlyBudgetUsd: 12.5,
      alertPercent: 70,
    }),
  ).toMatchObject({
    agentId: f.yardieId,
    monthlyBudgetUsd: 12.5,
    alertPercent: 70,
  });
  const now = new Date();
  let report = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    now,
  });
  expect(
    report.budget.agents.find((a) => a.agentId === f.yardieId),
  ).toMatchObject({
    monthlyBudgetUsd: 12.5,
    alertPercent: 70,
    status: 'ok',
  });
  // Sem alertPercent: mantém o limiar atual.
  expect(
    await setAgentBudget(f.db, f.orgId, f.yardieId, { monthlyBudgetUsd: null }),
  ).toMatchObject({
    agentId: f.yardieId,
    monthlyBudgetUsd: null,
    alertPercent: 70,
  });
  report = await loadCostReport(f.db, {
    orgId: f.orgId,
    viewer: owner(f),
    now,
  });
  expect(
    report.budget.agents.find((a) => a.agentId === f.yardieId)?.status,
  ).toBe('none');

  for (const bad of [
    { monthlyBudgetUsd: 0 },
    { monthlyBudgetUsd: -1 },
    { monthlyBudgetUsd: 1_000_001 },
    { monthlyBudgetUsd: Number.NaN },
    { monthlyBudgetUsd: 10, alertPercent: 0 },
    { monthlyBudgetUsd: 10, alertPercent: 101 },
    { monthlyBudgetUsd: 10, alertPercent: 50.5 },
  ])
    await expect(
      setAgentBudget(f.db, f.orgId, f.yardieId, bad),
    ).rejects.toMatchObject({
      status: 400,
      code: 'invalid_budget',
    });
  await expect(
    setAgentBudget(f.db, f.otherOrgId, f.yardieId, { monthlyBudgetUsd: 10 }),
  ).rejects.toMatchObject({ status: 404 });
});
