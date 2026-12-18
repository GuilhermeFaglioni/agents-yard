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
