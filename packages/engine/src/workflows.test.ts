import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import type { WorkflowDefinition } from '@agents-yard/protocol';
import { eq } from 'drizzle-orm';
import { createEngine, MemoryJobQueue } from './index';
import { insertTaskEvent } from './tasks';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
type Engine = Fixture['engine'];

const T0 = new Date('2026-12-18T12:00:00.000Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const DAY = 24 * 60 * 60_000;

function definition(
  agentId: string,
  overrides: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  return {
    version: 1,
    trigger: { kind: 'manual' },
    start: 'pesquisa',
    nodes: [
      {
        id: 'pesquisa',
        type: 'agent',
        agentId,
        title: 'Pesquisar preços',
        criteria: ['Lista com 3 preços'],
      },
      { id: 'checa', type: 'condition', expression: 'input.urgente == true' },
      {
        id: 'resumo',
        type: 'agent',
        agentId,
        title: 'Resumir',
        criteria: ['Resumo enviado'],
      },
      {
        id: 'espera',
        type: 'wait',
        mode: 'duration',
        seconds: 2 * 24 * 60 * 60,
      },
    ],
    edges: [
      { from: 'pesquisa', to: 'checa' },
      { from: 'checa', to: 'resumo', branch: 'true' },
      { from: 'checa', to: 'espera', branch: 'false' },
    ],
    ...overrides,
  };
}

const processed = new WeakMap<MemoryJobQueue, Set<string>>();
/** Roda os jobs `workflow.step` vencidos até a fila parar de crescer. */
async function drain(engine: Engine, queue: MemoryJobQueue, now: Date) {
  const done = processed.get(queue) ?? new Set<string>();
  processed.set(queue, done);
  for (let guard = 0; guard < 100; guard++) {
    const next = queue.jobs.find(
      (job) =>
        job.name === 'workflow.step' &&
        !done.has(job.jobKey) &&
        (!job.runAt || job.runAt <= now),
    );
    if (!next) return;
    done.add(next.jobKey);
    await engine.executeWorkflowStep(next.payload.stepId, now);
  }
  throw new Error('drain did not settle');
}

async function finishTask(
  fx: Fixture,
  taskId: string,
  status: 'done' | 'canceled',
  summary = 'Feito',
) {
  await fx.db.transaction(async (tx) => {
    await tx
      .update(schema.tasks)
      .set({ status, completedAt: T0 })
      .where(eq(schema.tasks.id, taskId));
    if (status === 'done')
      await insertTaskEvent(tx, {
        taskId,
        orgId: fx.orgId,
        kind: 'submitted',
        actor: { kind: 'agent', id: fx.yardieId },
        data: { summary, evidence: [] },
      });
  });
}

async function steps(fx: Fixture, runId: string) {
  return fx.db
    .select()
    .from(schema.workflowRunSteps)
    .where(eq(schema.workflowRunSteps.runId, runId))
    .orderBy(schema.workflowRunSteps.seq);
}

async function workflowTasks(fx: Fixture) {
  return fx.db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.originKind, 'workflow'));
}

async function runRow(fx: Fixture, runId: string) {
  const [row] = await fx.db
    .select()
    .from(schema.workflowRuns)
    .where(eq(schema.workflowRuns.id, runId));
  return row!;
}

let fx: Fixture;
afterEach(async () => {
  await fx?.close();
});

async function setup(def?: (agentId: string) => WorkflowDefinition) {
  fx = await createEngineFixture();
  const { workflow } = await fx.engine.createWorkflow(
    {
      orgId: fx.orgId,
      name: 'Cotação',
      createdByMemberId: fx.memberId,
      definition: (def ?? definition)(fx.yardieId),
    },
    T0,
  );
  return workflow;
}

describe('workflow engine', () => {
  it('A3: Agente → Condição → Agente roda e grava cada passo', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: true } },
      T0,
    );
    expect(run.status).toBe('running');
    await drain(fx.engine, fx.queue, T0);
    let rows = await steps(fx, run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['pesquisa', 'waiting'],
    ]);
    const [first] = await workflowTasks(fx);
    expect(first).toMatchObject({
      title: 'Pesquisar preços',
      workflowStepId: rows[0]!.id,
      createdByMemberId: fx.memberId,
    });

    await finishTask(fx, first!.id, 'done', 'Três preços');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    rows = await steps(fx, run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['pesquisa', 'succeeded'],
      ['checa', 'succeeded'],
      ['resumo', 'waiting'],
    ]);
    expect(rows[0]!.output).toEqual({
      taskId: first!.id,
      status: 'done',
      summary: 'Três preços',
    });
    expect(rows[1]!.output).toEqual({ result: true });

    const second = (await workflowTasks(fx)).find(
      (task) => task.id !== first!.id,
    )!;
    await finishTask(fx, second.id, 'done');
    await fx.engine.processWorkflowTimers(later(120_000));
    await drain(fx.engine, fx.queue, later(120_000));
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const detail = await fx.engine.getWorkflowRun(fx.orgId, run.id);
    expect(detail?.steps.length).toBe(3);
  });

  it('A3: ramo false vai para Esperar', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: false } },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const [task] = await workflowTasks(fx);
    await finishTask(fx, task!.id, 'done');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    const rows = await steps(fx, run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['pesquisa', 'succeeded'],
      ['checa', 'succeeded'],
      ['espera', 'waiting'],
    ]);
    expect(rows[1]!.output).toEqual({ result: false });
  });

  it('A4: com a fila perdida, o tick retoma do passo certo e jobs repetidos não duplicam nada', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: true } },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const [task] = await workflowTasks(fx);
    await finishTask(fx, task!.id, 'done');

    // "Reinício": motor novo, fila nova (os jobs em memória somem), mesmo banco.
    const queue = new MemoryJobQueue();
    const restarted = createEngine({
      db: fx.db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    await restarted.processWorkflowTimers(later(5 * 60_000));
    await drain(restarted, queue, later(5 * 60_000));
    let rows = await steps(fx, run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['pesquisa', 'succeeded'],
      ['checa', 'succeeded'],
      ['resumo', 'waiting'],
    ]);

    // Entrega repetida de todos os jobs e ticks repetidos.
    for (const row of rows)
      await restarted.executeWorkflowStep(row.id, later(6 * 60_000));
    for (const row of rows)
      await fx.engine.executeWorkflowStep(row.id, later(6 * 60_000));
    await restarted.processWorkflowTimers(later(7 * 60_000));
    await drain(restarted, queue, later(7 * 60_000));
    rows = await steps(fx, run.id);
    expect(rows.length).toBe(3);
    expect((await workflowTasks(fx)).length).toBe(2);
    expect((await runRow(fx, run.id)).stepCount).toBe(3);
  });

  it('A4: passo pendente sem job é reenfileirado pelo tick', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: {} },
      T0,
    );
    const queue = new MemoryJobQueue();
    const restarted = createEngine({
      db: fx.db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    await restarted.processWorkflowTimers(later(2 * 60_000));
    await drain(restarted, queue, later(2 * 60_000));
    const rows = await steps(fx, run.id);
    expect(rows.map((row) => row.status)).toEqual(['waiting']);
    expect((await workflowTasks(fx)).length).toBe(1);
  });

  it('A5: tarefa já criada para o passo é reaproveitada na retomada', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: {} },
      T0,
    );
    const [step] = await steps(fx, run.id);
    const taskId = newId();
    await fx.db.insert(schema.tasks).values({
      id: taskId,
      orgId: fx.orgId,
      title: 'Pesquisar preços',
      criteria: [{ id: 'c1', text: 'Lista com 3 preços' }],
      status: 'open',
      createdByMemberId: fx.memberId,
      assigneeAgentId: fx.yardieId,
      originKind: 'workflow',
      originId: run.id,
      workflowStepId: step!.id,
    });
    await drain(fx.engine, fx.queue, T0);
    const rows = await steps(fx, run.id);
    expect(rows[0]).toMatchObject({ status: 'waiting', taskId });
    expect((await workflowTasks(fx)).length).toBe(1);
  });

  it('A6: Esperar 2 dias é estado no banco e retoma com relógio falso', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      start: 'espera',
      edges: [{ from: 'espera', to: 'resumo' }],
    }));
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    let [wait] = await steps(fx, run.id);
    expect(wait).toMatchObject({
      status: 'waiting',
      waitUntil: later(2 * DAY),
    });

    const queue = new MemoryJobQueue();
    const restarted = createEngine({
      db: fx.db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    await restarted.processWorkflowTimers(later(DAY));
    await drain(restarted, queue, later(DAY));
    [wait] = await steps(fx, run.id);
    expect(wait!.status).toBe('waiting');

    await restarted.processWorkflowTimers(later(2 * DAY + 60_000));
    await drain(restarted, queue, later(2 * DAY + 60_000));
    const rows = await steps(fx, run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['espera', 'succeeded'],
      ['resumo', 'waiting'],
    ]);
    expect(rows[0]!.output).toEqual({
      waitedUntil: later(2 * DAY).toISOString(),
    });
  });

  it('A6: o job agendado também acorda a espera no prazo', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      start: 'espera',
      edges: [{ from: 'espera', to: 'resumo' }],
    }));
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    await drain(fx.engine, fx.queue, later(2 * DAY));
    expect((await steps(fx, run.id)).map((row) => row.status)).toEqual([
      'succeeded',
      'waiting',
    ]);
  });

  it('A7: Esperar evento retoma com o payload; com prazo, retoma por tempo', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      start: 'aprovacao',
      nodes: [
        ...definition(agentId).nodes,
        {
          id: 'aprovacao',
          type: 'wait',
          mode: 'event',
          event: 'aprovado',
          timeoutSeconds: 3600,
        },
      ],
      edges: [{ from: 'aprovacao', to: 'resumo' }],
    }));
    const first = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    const second = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    expect((await steps(fx, first.id))[0]).toMatchObject({
      status: 'waiting',
      waitEvent: 'aprovado',
    });

    expect(
      await fx.engine.signalWorkflowEvent(
        { orgId: fx.orgId, runId: first.id, event: 'outro' },
        later(1000),
      ),
    ).toBe(0);
    expect(
      await fx.engine.signalWorkflowEvent(
        {
          orgId: fx.orgId,
          runId: first.id,
          event: 'aprovado',
          payload: { por: 'Ana' },
        },
        later(1000),
      ),
    ).toBe(1);
    await drain(fx.engine, fx.queue, later(1000));
    const firstRows = await steps(fx, first.id);
    expect(firstRows[0]!.output).toEqual({
      event: 'aprovado',
      payload: { por: 'Ana' },
    });
    expect(firstRows.map((row) => row.nodeId)).toEqual(['aprovacao', 'resumo']);

    await fx.engine.processWorkflowTimers(later(3600_000 + 60_000));
    await drain(fx.engine, fx.queue, later(3600_000 + 60_000));
    const secondRows = await steps(fx, second.id);
    expect(secondRows[0]!.output).toEqual({ timedOut: true });
    expect(secondRows.map((row) => row.status)).toEqual([
      'succeeded',
      'waiting',
    ]);
  });

  it('A8: execução em andamento segue a versão em que começou', async () => {
    const workflow = await setup();
    const old = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: true } },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const v2 = definition(fx.yardieId);
    v2.nodes = v2.nodes.map((node) =>
      node.id === 'resumo' ? { ...node, title: 'Resumo v2' } : node,
    );
    const version = await fx.engine.publishWorkflowVersion(
      fx.orgId,
      workflow.id,
      v2,
      later(1000),
    );
    expect(version.version).toBe(2);

    const [task] = await workflowTasks(fx);
    await finishTask(fx, task!.id, 'done');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    expect((await workflowTasks(fx)).map((row) => row.title).sort()).toEqual([
      'Pesquisar preços',
      'Resumir',
    ]);

    const fresh = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: true } },
      later(2000),
    );
    expect(fresh.versionId).toBe(version.id);
    expect(fresh.versionId).not.toBe(old.versionId);
  });

  it('A9: laço acima de maxSteps falha com max_steps', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      start: 'laco',
      nodes: [{ id: 'laco', type: 'condition', expression: 'true' }],
      edges: [{ from: 'laco', to: 'laco', branch: 'true' }],
      limits: { maxSteps: 5 },
    }));
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    expect(await runRow(fx, run.id)).toMatchObject({
      status: 'failed',
      errorCode: 'max_steps',
      stepCount: 5,
    });
    expect((await steps(fx, run.id)).length).toBe(5);
  });

  it('A9: disparo além do limite diário fica skipped', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      limits: { dailyRuns: 2 },
    }));
    await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    const third = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    expect(third).toMatchObject({
      status: 'skipped',
      errorCode: 'daily_limit',
    });
    expect((await steps(fx, third.id)).length).toBe(0);
    const nextDay = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      later(DAY),
    );
    expect(nextDay.status).toBe('running');
  });

  it('A10: tarefa cancelada falha o passo e a execução', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const [task] = await workflowTasks(fx);
    await finishTask(fx, task!.id, 'canceled');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    expect((await steps(fx, run.id))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'agent_task_canceled',
    });
    expect(await runRow(fx, run.id)).toMatchObject({
      status: 'failed',
      errorCode: 'agent_task_canceled',
    });
  });

  it('A11: gatilho de horário dispara uma vez por ocorrência', async () => {
    const workflow = await setup((agentId) => ({
      ...definition(agentId),
      trigger: {
        kind: 'cron',
        cron: '0 9 * * *',
        timezone: 'America/Sao_Paulo',
      },
    }));
    expect(workflow.nextRunAt).toEqual(new Date('2026-12-19T12:00:00.000Z'));
    const at = new Date('2026-12-19T12:00:30.000Z');
    await fx.engine.processWorkflowTimers(at);
    await fx.engine.processWorkflowTimers(at);
    await fx.engine.processWorkflowTimers(new Date('2026-12-19T12:01:00.000Z'));
    const runs = await fx.db
      .select()
      .from(schema.workflowRuns)
      .where(eq(schema.workflowRuns.workflowId, workflow.id));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      triggerKind: 'schedule',
      triggerKey: 'cron:2026-12-19T12:00:00.000Z',
    });
  });

  it('A1: recusa definição inválida e agente de outra org', async () => {
    fx = await createEngineFixture();
    await expect(
      fx.engine.createWorkflow(
        {
          orgId: fx.orgId,
          name: 'X',
          createdByMemberId: fx.memberId,
          definition: { version: 1 } as never,
        },
        T0,
      ),
    ).rejects.toThrow('Invalid workflow');
    await expect(
      fx.engine.createWorkflow(
        {
          orgId: fx.otherOrgId,
          name: 'X',
          createdByMemberId: fx.memberId,
          definition: definition(fx.yardieId),
        },
        T0,
      ),
    ).rejects.toThrow('Unknown agent');
  });

  it('GUI-51 A4: passos gravam a entrada (execução no primeiro, saída anterior nos demais)', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: true } },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const [task] = await workflowTasks(fx);
    await finishTask(fx, task!.id, 'done', 'Três preços');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    const rows = await steps(fx, run.id);
    expect(rows[0]!.input).toEqual({ urgente: true });
    expect(rows[1]!.input).toEqual(rows[0]!.output);
    expect(rows[2]!.input).toEqual({ result: true });
  });

  it('GUI-51 A5: reexecutar um passo de execução que falhou roda o nó de novo com a mesma entrada', async () => {
    const workflow = await setup();
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: workflow.id, input: { urgente: false } },
      T0,
    );
    await drain(fx.engine, fx.queue, T0);
    const [task] = await workflowTasks(fx);
    const failedStep = (await steps(fx, run.id))[0]!;
    await expect(
      fx.engine.retryWorkflowStep(fx.orgId, run.id, failedStep.id, T0),
    ).rejects.toMatchObject({ code: 'Conflict' });
    await finishTask(fx, task!.id, 'canceled');
    await fx.engine.processWorkflowTimers(later(60_000));
    await drain(fx.engine, fx.queue, later(60_000));
    expect((await runRow(fx, run.id)).status).toBe('failed');

    const reopened = await fx.engine.retryWorkflowStep(
      fx.orgId,
      run.id,
      failedStep.id,
      later(120_000),
    );
    expect(reopened).toMatchObject({ status: 'running', errorCode: null });
    await drain(fx.engine, fx.queue, later(120_000));
    const retried = (await steps(fx, run.id)).at(-1)!;
    expect(retried).toMatchObject({
      nodeId: 'pesquisa',
      status: 'waiting',
      input: { urgente: false },
    });
    const fresh = (await workflowTasks(fx)).find((t) => t.id !== task!.id)!;
    expect(fresh.workflowStepId).toBe(retried.id);
    await finishTask(fx, fresh.id, 'done');
    await fx.engine.processWorkflowTimers(later(180_000));
    await drain(fx.engine, fx.queue, later(180_000));
    const after = await steps(fx, run.id);
    expect(after.at(-1)).toMatchObject({ nodeId: 'espera', status: 'waiting' });
    await fx.engine.processWorkflowTimers(later(3 * DAY));
    await drain(fx.engine, fx.queue, later(3 * DAY));
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
  });
});

// ---------------------------------------------------------------- GUI-52
// Spec: docs/specs/workflows/04-nos-avancados.md (A2–A7).

const manual = { kind: 'manual' } as const;

async function create(name: string, def: WorkflowDefinition) {
  const { workflow } = await fx.engine.createWorkflow(
    { orgId: fx.orgId, name, createdByMemberId: fx.memberId, definition: def },
    T0,
  );
  return workflow;
}

/** Avança o relógio em passos, rodando o tick e a fila, até a execução terminar. */
async function runUntilDone(
  runId: string,
  stepMs: number,
  onTick?: () => Promise<void>,
  maxTicks = 60,
) {
  let now = T0;
  await drain(fx.engine, fx.queue, now);
  for (let i = 0; i < maxTicks; i++) {
    await onTick?.();
    if ((await runRow(fx, runId)).status !== 'running') return now;
    now = new Date(now.getTime() + stepMs);
    await fx.engine.processWorkflowTimers(now);
    await drain(fx.engine, fx.queue, now);
  }
  throw new Error('run did not finish');
}

async function childRuns(parentStepId?: string) {
  const rows = await fx.db.select().from(schema.workflowRuns);
  return rows.filter((r) =>
    parentStepId ? r.parentStepId === parentStepId : r.parentStepId !== null,
  );
}

describe('workflow advanced nodes (GUI-52)', () => {
  it('GUI-52 A2: Para cada sobre 20 itens respeita a concorrência 3 e junta os resultados na ordem', async () => {
    fx = await createEngineFixture();
    const body = await create('Item', {
      version: 1,
      trigger: manual,
      start: 'espera',
      limits: { dailyRuns: 1000 },
      nodes: [
        { id: 'espera', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'grande', type: 'condition', expression: 'input.item > 10' },
      ],
      edges: [{ from: 'espera', to: 'grande' }],
    });
    const parent = await create('Lote', {
      version: 1,
      trigger: manual,
      start: 'cada',
      nodes: [
        {
          id: 'cada',
          type: 'forEach',
          items: 'input.lista',
          workflowId: body.id,
          concurrency: 3,
        },
      ],
      edges: [],
    });
    const lista = Array.from({ length: 20 }, (_, i) => i + 1);
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: parent.id, input: { lista } },
      T0,
    );
    let maxRunning = 0;
    await runUntilDone(run.id, 61_000, async () => {
      const running = (await childRuns()).filter((r) => r.status === 'running');
      maxRunning = Math.max(maxRunning, running.length);
    });
    expect(maxRunning).toBe(3);
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const [cada] = await steps(fx, run.id);
    expect(cada!.status).toBe('succeeded');
    expect(cada!.output).toEqual({
      results: lista.map((n) => ({ result: n > 10 })),
    });
    const children = await childRuns(cada!.id);
    expect(children.length).toBe(20);
    expect(children.every((c) => c.depth === 1)).toBe(true);
  });

  const fork = (mode: 'all' | 'first', longSeconds: number) =>
    ({
      version: 1,
      trigger: manual,
      start: 'abre',
      nodes: [
        { id: 'abre', type: 'wait', mode: 'duration', seconds: 1 },
        { id: 'curto', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'longo', type: 'wait', mode: 'duration', seconds: longSeconds },
        { id: 'junta', type: 'join', mode },
      ],
      edges: [
        { from: 'abre', to: 'curto' },
        { from: 'abre', to: 'longo' },
        { from: 'curto', to: 'junta' },
        { from: 'longo', to: 'junta' },
      ],
    }) satisfies WorkflowDefinition;

  it('GUI-52 A3: Juntar "o primeiro" segue com o ramo mais rápido e cancela o outro', async () => {
    fx = await createEngineFixture();
    const wf = await create('Corrida', fork('first', DAY / 1000));
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: wf.id },
      T0,
    );
    await runUntilDone(run.id, 61_000, undefined, 5);
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const rows = await steps(fx, run.id);
    const by = Object.fromEntries(rows.map((r) => [r.nodeId, r]));
    expect(by.longo!.status).toBe('skipped');
    expect(by.junta!.status).toBe('succeeded');
    expect(by.junta!.output).toMatchObject({ from: 'curto' });
    expect(rows.filter((r) => r.nodeId === 'junta').length).toBe(1);
  });

  it('GUI-52 A4: Juntar "todos" espera os dois ramos', async () => {
    fx = await createEngineFixture();
    const wf = await create('Ambos', fork('all', 120));
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: wf.id },
      T0,
    );
    await runUntilDone(run.id, 61_000, undefined, 6);
    const rows = await steps(fx, run.id);
    const junta = rows.filter((r) => r.nodeId === 'junta');
    expect(junta.length).toBe(1);
    expect(junta[0]!.status).toBe('succeeded');
    expect(
      Object.keys(
        (junta[0]!.output as { arrivals: Record<string, unknown> }).arrivals,
      ).sort(),
    ).toEqual(['curto', 'longo']);
  });

  it('GUI-52 A4: Juntar "todos" com um ramo cortado por Condição segue quando nada mais está aberto', async () => {
    fx = await createEngineFixture();
    const wf = await create('Cortado', {
      version: 1,
      trigger: manual,
      start: 'c',
      nodes: [
        { id: 'c', type: 'condition', expression: 'input.x == 1' },
        { id: 'a', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'b', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'junta', type: 'join', mode: 'all' },
      ],
      edges: [
        { from: 'c', to: 'a', branch: 'true' },
        { from: 'c', to: 'b', branch: 'false' },
        { from: 'a', to: 'junta' },
        { from: 'b', to: 'junta' },
      ],
    });
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: wf.id, input: { x: 1 } },
      T0,
    );
    await runUntilDone(run.id, 61_000, undefined, 4);
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const junta = (await steps(fx, run.id)).find((r) => r.nodeId === 'junta');
    expect(junta?.output).toEqual({ arrivals: { a: expect.anything() } });
  });

  const failing = (
    agentId: string,
    extra: Partial<WorkflowDefinition> = {},
    node: Record<string, unknown> = {},
  ) =>
    ({
      version: 1,
      trigger: manual,
      start: 'pesquisa',
      nodes: [
        {
          id: 'pesquisa',
          type: 'agent',
          agentId,
          title: 'Pesquisar',
          criteria: ['ok'],
          ...node,
        } as WorkflowDefinition['nodes'][number],
        {
          id: 'trata',
          type: 'condition',
          expression: "step.input.errorCode == 'agent_task_canceled'",
        },
      ],
      edges: node.onError
        ? [{ from: 'pesquisa', to: 'trata', branch: 'error' }]
        : [],
      ...extra,
    }) as WorkflowDefinition;

  /** Cancela toda tarefa de workflow aberta (o agente "falha"). */
  async function cancelOpenTasks() {
    for (const task of await workflowTasks(fx))
      if (task.status !== 'canceled') await finishTask(fx, task.id, 'canceled');
  }

  it('GUI-52 A5: tenta de novo duas vezes e, esgotado, segue pela porta de erro', async () => {
    fx = await createEngineFixture();
    const wf = await create(
      'Teimoso',
      failing(
        fx.yardieId,
        {},
        {
          retry: { max: 2, delaySeconds: 60 },
          onError: 'continue',
        },
      ),
    );
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: wf.id },
      T0,
    );
    await runUntilDone(run.id, 61_000, cancelOpenTasks, 10);
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const rows = await steps(fx, run.id);
    const tries = rows.filter((r) => r.nodeId === 'pesquisa');
    expect(tries.map((r) => [r.attempt, r.status])).toEqual([
      [1, 'failed'],
      [2, 'failed'],
      [3, 'failed'],
    ]);
    expect(tries[1]!.input).toEqual(tries[0]!.input);
    const trata = rows.find((r) => r.nodeId === 'trata');
    expect(trata?.status).toBe('succeeded');
    expect(trata?.output).toEqual({ result: true });
    expect((await workflowTasks(fx)).length).toBe(3);
  });

  it('GUI-52 A6: sem continuar em falha, a execução falha e inicia o workflow de erro', async () => {
    fx = await createEngineFixture();
    const errors = await create('Erros', {
      version: 1,
      trigger: manual,
      start: 'avisa',
      nodes: [
        {
          id: 'avisa',
          type: 'condition',
          expression: "input.errorCode == 'agent_task_canceled'",
        },
      ],
      edges: [],
    });
    const wf = await create(
      'Frágil',
      failing(fx.yardieId, { errorWorkflowId: errors.id }),
    );
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: wf.id },
      T0,
    );
    await runUntilDone(run.id, 61_000, cancelOpenTasks, 4);
    expect((await runRow(fx, run.id)).status).toBe('failed');
    const all = await fx.db.select().from(schema.workflowRuns);
    const errorRun = all.find((r) => r.workflowId === errors.id);
    expect(errorRun).toMatchObject({
      triggerKind: 'error',
      input: {
        workflowId: wf.id,
        runId: run.id,
        nodeId: 'pesquisa',
        errorCode: 'agent_task_canceled',
      },
    });
    await drain(fx.engine, fx.queue, later(10 * 60_000));
    expect((await runRow(fx, errorRun!.id)).status).toBe('succeeded');
  });

  it('GUI-52 A7: Subworkflow devolve a saída da filha; recursão falha com max_depth no sexto nível', async () => {
    fx = await createEngineFixture();
    const child = await create('Filha', {
      version: 1,
      trigger: manual,
      start: 'confere',
      nodes: [{ id: 'confere', type: 'condition', expression: 'input.n == 2' }],
      edges: [],
    });
    const parent = await create('Mãe', {
      version: 1,
      trigger: manual,
      start: 'sub',
      nodes: [
        {
          id: 'sub',
          type: 'subworkflow',
          workflowId: child.id,
          input: 'input',
        },
      ],
      edges: [],
    });
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: parent.id, input: { n: 2 } },
      T0,
    );
    await runUntilDone(run.id, 61_000, undefined, 3);
    expect((await runRow(fx, run.id)).status).toBe('succeeded');
    const [sub] = await steps(fx, run.id);
    expect(sub!.output).toEqual({ result: true });

    const self = await create('Espelho', {
      version: 1,
      trigger: manual,
      start: 'x',
      limits: { dailyRuns: 1000 },
      nodes: [{ id: 'x', type: 'condition', expression: 'true' }],
      edges: [],
    });
    await fx.engine.publishWorkflowVersion(
      fx.orgId,
      self.id,
      {
        version: 1,
        trigger: manual,
        start: 'x',
        limits: { dailyRuns: 1000 },
        nodes: [{ id: 'x', type: 'subworkflow', workflowId: self.id }],
        edges: [],
      },
      T0,
    );
    const deep = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: self.id },
      T0,
    );
    await runUntilDone(deep.id, 61_000, undefined, 5);
    const top = await runRow(fx, deep.id);
    expect(top).toMatchObject({
      status: 'failed',
      errorCode: 'subworkflow_failed',
    });
    const allSteps = await fx.db.select().from(schema.workflowRunSteps);
    const limit = allSteps.find((s) => s.errorCode === 'max_depth');
    expect(limit?.output).toEqual({
      message: 'Subworkflow passou do limite de profundidade (5 níveis).',
      depth: 6,
    });
    expect(Math.max(...(await childRuns()).map((r) => r.depth))).toBe(5);
  });
});
