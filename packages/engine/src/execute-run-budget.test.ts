import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import type { Brain, BrainEvent, BrainTurn } from './index';
import { createEngineFixture } from './test-utils';

// Passo 12 · 20 (GUI-45): o motor reserva, checa e para antes de gastar.
type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
type Usage = Extract<BrainEvent, { type: 'usage' }>;
const fixtures: Fixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

type Script = (
  turn: BrainTurn,
  signal: AbortSignal,
  f: Fixture,
) => AsyncIterable<BrainEvent>;
async function setup(script?: Script) {
  const calls: BrainTurn[] = [];
  const signals: AbortSignal[] = [];
  let fixture: Fixture | undefined;
  const brain: Brain = {
    kind: 'claude_code',
    async *run(turn, signal) {
      calls.push(structuredClone(turn));
      signals.push(signal);
      if (script && fixture) {
        yield* script(turn, signal, fixture);
        return;
      }
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  };
  fixture = await createEngineFixture(() => brain);
  fixtures.push(fixture);
  return { f: fixture, calls, signals };
}

const usage = (costUsd: number, model = 'm'): Usage => ({
  type: 'usage',
  source: 'api',
  model,
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
  partial: false,
});

async function insertRun(f: Fixture) {
  const triggerMessageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: triggerMessageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: 'faça o relatório',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId,
    status: 'queued',
    hop: 0,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

async function setAgent(
  f: Fixture,
  values: Partial<typeof schema.agents.$inferInsert>,
) {
  await f.db
    .update(schema.agents)
    .set(values)
    .where(eq(schema.agents.id, f.yardieId));
}

async function spend(f: Fixture, costUsd: number, agentId = f.yardieId) {
  await f.db.insert(schema.usageRecords).values({
    id: newId(),
    orgId: f.orgId,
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
}

const runRow = async (f: Fixture, runId: string) =>
  (
    await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId))
  )[0];
const agentRow = async (f: Fixture) =>
  (
    await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId))
  )[0];
const runUsage = async (f: Fixture, runId: string) =>
  await f.db
    .select()
    .from(schema.usageRecords)
    .where(eq(schema.usageRecords.runId, runId));
const budgetEvents = (f: Fixture) =>
  (f.events as Array<Record<string, unknown>>).filter(
    (e) => e.type === 'agent.updated' || e.type === 'agent.budget_paused',
  );

it('A1: modo pause com orçamento estourado não chama o cérebro e pausa o agente', async () => {
  const { f, calls } = await setup();
  await setAgent(f, { budgetMode: 'pause', monthlyBudgetUsd: '1' });
  await spend(f, 1);
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(calls).toHaveLength(0);
  const run = await runRow(f, runId);
  expect(run?.status).toBe('failed');
  expect(run?.errorCode).toBe('budget_exceeded');
  expect(f.queue.jobs.filter((j) => j.payload.runId === runId)).toHaveLength(0);
  const agent = await agentRow(f);
  expect(agent?.budgetPausedAt).not.toBeNull();
  expect(agent?.budgetPausedScope).toBe('agent');
  expect(budgetEvents(f)).toEqual([
    { type: 'agent.updated', orgId: f.orgId, agentId: f.yardieId },
    {
      type: 'agent.budget_paused',
      orgId: f.orgId,
      agentId: f.yardieId,
      scope: 'agent',
    },
  ]);
  expect(await f.db.select().from(schema.budgetReservations)).toHaveLength(0);
});

it('A2: estouro no meio do turno aborta, grava o uso recebido e pausa', async () => {
  let afterAbort = 0;
  const { f, signals } = await setup(async function* () {
    yield usage(0.6);
    yield usage(0.6);
    afterAbort++;
    yield usage(0.3);
    yield { type: 'done', text: 'ok', sessionId: null };
  });
  await setAgent(f, { budgetMode: 'pause', monthlyBudgetUsd: '1' });
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(signals[0]?.aborted).toBe(true);
  expect(afterAbort).toBe(0);
  expect(
    (await runUsage(f, runId)).map((u) => Number(u.costUsd)).sort(),
  ).toEqual([0.6, 0.6]);
  const run = await runRow(f, runId);
  expect(run?.status).toBe('failed');
  expect(run?.errorCode).toBe('budget_exceeded');
  expect((await agentRow(f))?.budgetPausedScope).toBe('agent');
  expect(budgetEvents(f).map((e) => e.type)).toEqual([
    'agent.updated',
    'agent.budget_paused',
  ]);
  expect(await f.db.select().from(schema.budgetReservations)).toHaveLength(0);
});

it('A3: modo switch_model estourado manda o modelo de reserva e grava o custo', async () => {
  const { f, calls } = await setup(async function* (turn) {
    yield usage(0.2, `${turn.agent.model}-20261201`);
    yield { type: 'done', text: 'ok', sessionId: null };
  });
  await setAgent(f, {
    model: 'opus',
    budgetMode: 'switch_model',
    budgetFallbackModel: 'haiku',
    monthlyBudgetUsd: '1',
  });
  await spend(f, 1);
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(calls[0]?.agent.model).toBe('haiku');
  expect((await runRow(f, runId))?.status).toBe('done');
  const [record] = await runUsage(f, runId);
  expect(record?.model).toBe('haiku-20261201');
  expect(record?.costUsd).toBe('0.2');
  expect((await agentRow(f))?.budgetPausedAt).toBeNull();
});

it('A3: modo switch_model dentro do orçamento usa o modelo do agente', async () => {
  const { f, calls } = await setup();
  await setAgent(f, {
    model: 'opus',
    budgetMode: 'switch_model',
    budgetFallbackModel: 'haiku',
    monthlyBudgetUsd: '10',
  });
  await f.engine.executeRun(await insertRun(f));
  expect(calls[0]?.agent.model).toBe('opus');
});

it('A4: modo warn estourado roda com o modelo do agente, sem pausa', async () => {
  const { f, calls } = await setup(async function* () {
    yield usage(5);
    yield { type: 'done', text: 'ok', sessionId: null };
  });
  await setAgent(f, {
    model: 'opus',
    monthlyBudgetUsd: '1',
    runBudgetUsd: '1',
  });
  await spend(f, 3);
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.agent.model).toBe('opus');
  expect((await runRow(f, runId))?.status).toBe('done');
  expect(await runUsage(f, runId)).toHaveLength(1);
  expect((await agentRow(f))?.budgetPausedAt).toBeNull();
  expect(budgetEvents(f)).toEqual([]);
});

it('A5: a reserva existe durante o turno e some no acerto, com sucesso e com falha', async () => {
  const seen: unknown[] = [];
  let failNext = false;
  const { f } = await setup(async function* (turn, _signal, fx) {
    seen.push(
      (
        await fx.db
          .select()
          .from(schema.budgetReservations)
          .where(eq(schema.budgetReservations.runId, turn.runId))
      ).map((r) => r.amountUsd),
    );
    yield usage(0.1);
    if (failNext)
      yield {
        type: 'error',
        code: 'cli_missing',
        message: 'sem CLI',
        retryable: false,
      };
    else yield { type: 'done', text: 'ok', sessionId: null };
  });
  const ok = await insertRun(f);
  await f.engine.executeRun(ok);
  expect((await runRow(f, ok))?.status).toBe('done');
  failNext = true;
  const bad = await insertRun(f);
  await f.engine.executeRun(bad);
  expect((await runRow(f, bad))?.status).toBe('failed');
  expect(seen).toEqual([['0.5'], ['0.1']]);
  expect(await f.db.select().from(schema.budgetReservations)).toHaveLength(0);
});

it('A6: limite por execução dispara o modo pause com escopo run', async () => {
  const { f, calls } = await setup();
  await setAgent(f, { budgetMode: 'pause', runBudgetUsd: '0.3' });
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(calls).toHaveLength(0);
  expect((await runRow(f, runId))?.errorCode).toBe('budget_exceeded');
  expect((await agentRow(f))?.budgetPausedScope).toBe('run');
});

it('A6: limite da org dispara o modo do agente com escopo org', async () => {
  const { f, calls } = await setup();
  await setAgent(f, { budgetMode: 'pause' });
  await f.db
    .update(schema.organizations)
    .set({ monthlyBudgetUsd: '1' })
    .where(eq(schema.organizations.id, f.orgId));
  await spend(f, 0.8, f.outsiderAgentId);
  const runId = await insertRun(f);
  await f.engine.executeRun(runId);
  expect(calls).toHaveLength(0);
  expect((await agentRow(f))?.budgetPausedScope).toBe('org');
  expect(
    (f.events as Array<{ type: string; scope?: string }>).find(
      (e) => e.type === 'agent.budget_paused',
    )?.scope,
  ).toBe('org');
});

it('A7: agente pausado não roda; depois de retomar roda; pausa de mês anterior não vale', async () => {
  const { f, calls } = await setup();
  await setAgent(f, {
    budgetMode: 'pause',
    budgetPausedAt: new Date(),
    budgetPausedScope: 'agent',
  });
  const blocked = await insertRun(f);
  await f.engine.executeRun(blocked);
  expect(calls).toHaveLength(0);
  expect((await runRow(f, blocked))?.errorCode).toBe('budget_exceeded');
  // Já estava pausado: não publica outra pausa.
  expect(budgetEvents(f)).toEqual([]);

  await setAgent(f, { budgetPausedAt: null, budgetPausedScope: null });
  const resumed = await insertRun(f);
  await f.engine.executeRun(resumed);
  expect(calls).toHaveLength(1);
  expect((await runRow(f, resumed))?.status).toBe('done');

  const lastMonth = new Date();
  lastMonth.setUTCDate(1);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  await setAgent(f, { budgetPausedAt: lastMonth, budgetPausedScope: 'agent' });
  const next = await insertRun(f);
  await f.engine.executeRun(next);
  expect(calls).toHaveLength(2);
  expect((await runRow(f, next))?.status).toBe('done');
});
