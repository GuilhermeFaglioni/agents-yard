import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import {
  budgetReservationAmount,
  checkRunBudget,
  DEFAULT_TURN_RESERVE_USD,
  exceededBudgetScope,
  loadBudgetSnapshot,
  pauseAgentForBudget,
  pausedInMonth,
  reserveRunBudget,
  resumeAgentBudget,
  settleRunBudget,
} from './budget';
import { createEngineFixture } from './test-utils';

// Passo 12 · 20 (GUI-45): reserva, checagem dos três limites e pausa por mês da org.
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

async function insertRun(f: Fixture, agentId = f.yardieId) {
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
    status: 'running',
    hop: 0,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

async function recordUsage(
  f: Fixture,
  input: {
    agentId?: string;
    runId?: string | null;
    costUsd: number;
    createdAt?: Date;
  },
) {
  await f.db.insert(schema.usageRecords).values({
    id: newId(),
    orgId: f.orgId,
    agentId: input.agentId ?? f.yardieId,
    runId: input.runId ?? null,
    kind: 'agent',
    source: 'api',
    model: 'm',
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: String(input.costUsd),
    partial: false,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
}

const NOW = new Date('2026-12-18T15:00:00Z');
const LAST_MONTH = new Date('2026-11-20T15:00:00Z');

it('A5: reserva sem histórico no mês usa o padrão de US$ 0,50', async () => {
  const f = await setup();
  await recordUsage(f, {
    runId: await insertRun(f),
    costUsd: 9,
    createdAt: LAST_MONTH,
  });
  expect(
    await budgetReservationAmount(f.db, {
      orgId: f.orgId,
      agentId: f.yardieId,
      now: NOW,
    }),
  ).toBe(DEFAULT_TURN_RESERVE_USD);
});

it('A5: reserva é a média por run do agente no mês, com até 20 runs', async () => {
  const f = await setup();
  const r1 = await insertRun(f);
  const r2 = await insertRun(f);
  await recordUsage(f, { runId: r1, costUsd: 1, createdAt: NOW });
  await recordUsage(f, { runId: r1, costUsd: 1, createdAt: NOW });
  await recordUsage(f, { runId: r2, costUsd: 4, createdAt: NOW });
  // Outro agente e uso sem run não entram na média.
  await recordUsage(f, {
    agentId: f.outsiderAgentId,
    runId: await insertRun(f, f.outsiderAgentId),
    costUsd: 100,
    createdAt: NOW,
  });
  await recordUsage(f, { runId: null, costUsd: 50, createdAt: NOW });
  expect(
    await budgetReservationAmount(f.db, {
      orgId: f.orgId,
      agentId: f.yardieId,
      now: NOW,
    }),
  ).toBe(3);

  const g = await setup();
  for (let i = 0; i < 22; i++) {
    const runId = await insertRun(g);
    await recordUsage(g, {
      runId,
      costUsd: i < 2 ? 1000 : 1,
      createdAt: new Date(NOW.getTime() - (22 - i) * 60_000),
    });
  }
  // As duas runs mais antigas (caras) ficam fora das 20 últimas.
  expect(
    await budgetReservationAmount(g.db, {
      orgId: g.orgId,
      agentId: g.yardieId,
      now: NOW,
    }),
  ).toBe(1);
});

it('A5: reservar grava uma linha por run (upsert) e acertar apaga', async () => {
  const f = await setup();
  const runId = await insertRun(f);
  const input = { orgId: f.orgId, agentId: f.yardieId, runId, now: NOW };
  expect(await reserveRunBudget(f.db, input)).toBe(0.5);
  expect(await reserveRunBudget(f.db, input)).toBe(0.5);
  const rows = await f.db
    .select()
    .from(schema.budgetReservations)
    .where(eq(schema.budgetReservations.runId, runId));
  expect(rows).toHaveLength(1);
  expect(rows[0]?.amountUsd).toBe('0.5');
  await settleRunBudget(f.db, runId);
  expect(await f.db.select().from(schema.budgetReservations)).toHaveLength(0);
});

it('A5: reservas ativas de outras runs contam; com mais de 1 hora não', async () => {
  const f = await setup();
  await f.db
    .update(schema.agents)
    .set({ monthlyBudgetUsd: '2' })
    .where(eq(schema.agents.id, f.yardieId));
  const other = await insertRun(f);
  const stale = await insertRun(f);
  const mine = await insertRun(f);
  await f.db.insert(schema.budgetReservations).values([
    {
      id: newId(),
      orgId: f.orgId,
      agentId: f.yardieId,
      runId: other,
      amountUsd: '1',
      createdAt: new Date(NOW.getTime() - 10 * 60_000),
    },
    {
      id: newId(),
      orgId: f.orgId,
      agentId: f.yardieId,
      runId: stale,
      amountUsd: '50',
      createdAt: new Date(NOW.getTime() - 61 * 60_000),
    },
  ]);
  await recordUsage(f, { costUsd: 0.4, createdAt: NOW });
  await reserveRunBudget(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId: mine,
    now: NOW,
  });
  // 0,4 gasto + 1 (outra run) + 0,5 (esta) = 1,9 ≤ 2
  const ok = await checkRunBudget(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId: mine,
    now: NOW,
  });
  expect(ok.exceeded).toBeNull();
  expect(ok.snapshot.base.agent).toBe(1.4);
  await recordUsage(f, { costUsd: 0.2, createdAt: NOW });
  const over = await checkRunBudget(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId: mine,
    now: NOW,
  });
  expect(over.exceeded).toBe('agent');
});

it('A6: limite por execução soma o uso já gravado da run e a reserva', async () => {
  const f = await setup();
  await f.db
    .update(schema.agents)
    .set({ runBudgetUsd: '1' })
    .where(eq(schema.agents.id, f.yardieId));
  const runId = await insertRun(f);
  // Uso de outra run e de meses anteriores não conta para o limite desta run.
  await recordUsage(f, { runId: await insertRun(f), costUsd: 30 });
  await recordUsage(f, { runId, costUsd: 0.4 });
  await reserveRunBudget(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId,
    now: new Date(),
  });
  const snap = await loadBudgetSnapshot(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId,
    now: new Date(),
  });
  expect(snap.base.run).toBe(0.4);
  // Reserva = média do mês = (30 + 0,4) / 2 = 15,2 → estoura.
  expect(exceededBudgetScope(snap, snap.reservationUsd)).toBe('run');
  // No meio do turno, o custo real do turno substitui a reserva.
  expect(exceededBudgetScope(snap, 0.5)).toBeNull();
  expect(exceededBudgetScope(snap, 0.7)).toBe('run');
});

it('A6: limite da org soma o uso de todos os agentes no mês', async () => {
  const f = await setup();
  await f.db
    .update(schema.organizations)
    .set({ monthlyBudgetUsd: '5' })
    .where(eq(schema.organizations.id, f.orgId));
  await recordUsage(f, {
    agentId: f.outsiderAgentId,
    costUsd: 4.8,
    createdAt: NOW,
  });
  await recordUsage(f, { costUsd: 100, createdAt: LAST_MONTH });
  const runId = await insertRun(f);
  const snap = await loadBudgetSnapshot(f.db, {
    orgId: f.orgId,
    agentId: f.yardieId,
    runId,
    now: NOW,
  });
  expect(snap.limits).toEqual({ run: null, agent: null, org: 5 });
  expect(snap.base.org).toBe(4.8);
  expect(exceededBudgetScope(snap, 0.1)).toBeNull();
  expect(exceededBudgetScope(snap, 0.5)).toBe('org');
});

it('A6: ordem de escopo é run, agente, org; já no limite estoura mesmo com reserva zero', async () => {
  const snap = {
    timezone: 'UTC',
    limits: { run: 1, agent: 1, org: 1 },
    base: { run: 1, agent: 1, org: 1 },
    reservationUsd: 0,
  };
  expect(exceededBudgetScope(snap, 0)).toBe('run');
  expect(
    exceededBudgetScope(
      { ...snap, limits: { run: null, agent: 1, org: 1 } },
      0,
    ),
  ).toBe('agent');
  expect(
    exceededBudgetScope(
      { ...snap, limits: { run: null, agent: null, org: 1 } },
      0,
    ),
  ).toBe('org');
  expect(
    exceededBudgetScope(
      { ...snap, limits: { run: null, agent: null, org: null } },
      99,
    ),
  ).toBeNull();
});

it('A7: pausa vale só no mês da org em que foi feita', () => {
  expect(pausedInMonth(null, 'UTC', NOW)).toBe(false);
  expect(pausedInMonth(new Date('2026-12-01T00:10:00Z'), 'UTC', NOW)).toBe(
    true,
  );
  expect(pausedInMonth(LAST_MONTH, 'UTC', NOW)).toBe(false);
  // 1º/12 00:30 UTC ainda é novembro em São Paulo.
  expect(
    pausedInMonth(
      new Date('2026-12-01T00:30:00Z'),
      'America/Sao_Paulo',
      new Date('2026-12-01T12:00:00Z'),
    ),
  ).toBe(false);
});

it('A7: pausar grava escopo uma vez; retomar limpa', async () => {
  const f = await setup();
  const input = { orgId: f.orgId, agentId: f.yardieId, now: NOW };
  expect(await pauseAgentForBudget(f.db, { ...input, scope: 'org' })).toBe(
    true,
  );
  expect(
    await pauseAgentForBudget(f.db, {
      ...input,
      scope: 'agent',
      now: new Date(NOW.getTime() + 60_000),
    }),
  ).toBe(false);
  let [agent] = await f.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, f.yardieId));
  expect(agent?.budgetPausedScope).toBe('org');
  expect(agent?.budgetPausedAt?.toISOString()).toBe(NOW.toISOString());
  expect(await resumeAgentBudget(f.db, f.orgId, f.yardieId)).toBe(true);
  [agent] = await f.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, f.yardieId));
  expect(agent?.budgetPausedAt).toBeNull();
  expect(agent?.budgetPausedScope).toBeNull();
  // Pausa de um mês anterior é substituída por uma nova.
  await f.db
    .update(schema.agents)
    .set({ budgetPausedAt: LAST_MONTH, budgetPausedScope: 'run' })
    .where(eq(schema.agents.id, f.yardieId));
  expect(await pauseAgentForBudget(f.db, { ...input, scope: 'agent' })).toBe(
    true,
  );
});
