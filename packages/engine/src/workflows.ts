/**
 * Motor durável de workflows (GUI-49). Spec: docs/specs/workflows/01-motor-duravel.md
 *
 * Cada transição de passo é um compare-and-set no banco (`update … where status in (…) returning`);
 * só quem vence cria os próximos passos, na mesma transação, com `dedupe_key` única. O job
 * `workflow.step` só acorda o passo, então entregar o mesmo job duas vezes é inofensivo, e o tick de
 * manutenção reenfileira o que tiver ficado para trás depois de um reinício.
 */

import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import {
  evaluateWorkflowExpression,
  renderWorkflowTemplate,
  validateWorkflowDefinition,
  WORKFLOW_APPROVAL_DEFAULT_SECONDS,
  WORKFLOW_DEFAULT_DAILY_RUNS,
  WORKFLOW_DEFAULT_MAX_STEPS,
  WORKFLOW_FOREACH_MAX_ITEMS,
  WORKFLOW_MAX_DEPTH,
  type WorkflowApprovalNode,
  type WorkflowDecideNode,
  type WorkflowDefinition,
  type WorkflowForEachNode,
  type WorkflowJoinNode,
  type WorkflowMessageNode,
  type WorkflowNode,
  type WorkflowSubworkflowNode,
  type WorkflowToolNode,
} from '@agents-yard/protocol';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Tx } from './queue';
import { recordRehearsalWrite, rootWorkflowRunId } from './rehearsal';
import { nextCronOccurrence } from './routines';
import { cancelTask, createTask } from './tasks';
import type { EngineDeps } from './types';
import { EngineError } from './types';

type Deps = Pick<
  EngineDeps,
  | 'db'
  | 'queue'
  | 'events'
  | 'clock'
  | 'gateway'
  | 'cancelTaskRuns'
  | 'cleanupDevWorktree'
  | 'messaging'
>;
type StepRow = typeof schema.workflowRunSteps.$inferSelect;
type RunRow = typeof schema.workflowRuns.$inferSelect;
type WorkflowRow = typeof schema.workflows.$inferSelect;
type StepStatus = 'pending' | 'waiting' | 'succeeded' | 'failed' | 'skipped';

const PENDING_RETRY_AFTER_MS = 30_000;

export type WorkflowCreate = {
  orgId: string;
  name: string;
  createdByMemberId: string;
  definition: unknown;
};

export type WorkflowRunStart = {
  orgId: string;
  workflowId: string;
  input?: Record<string, unknown>;
  triggerKind?: 'manual' | 'schedule';
  triggerKey?: string;
  /** Modo ensaio (GUI-53): nada sai; as escritas vão para o relatório. */
  rehearsal?: boolean;
};
/** Início interno: execuções filhas (GUI-52) e de erro. */
type RunStartTx = Omit<WorkflowRunStart, 'triggerKind'> & {
  triggerKind?: 'manual' | 'schedule' | 'subworkflow' | 'error';
  parentStepId?: string;
  depth?: number;
  itemIndex?: number;
};

export function assertDefinition(input: unknown): WorkflowDefinition {
  const result = validateWorkflowDefinition(input);
  if (!result.ok)
    throw new EngineError(
      'ValidationError',
      `Invalid workflow: ${result.errors.join('; ')}`,
    );
  return result.value;
}

export async function assertAgents(
  db: Db | Tx,
  orgId: string,
  definition: WorkflowDefinition,
) {
  const agentIds = [
    ...new Set(
      definition.nodes.flatMap((node) =>
        node.type === 'agent' || node.type === 'decide' || node.type === 'tool'
          ? [node.agentId]
          : [],
      ),
    ),
  ];
  if (!agentIds.length) return;
  const found = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(
      and(eq(schema.agents.orgId, orgId), inArray(schema.agents.id, agentIds)),
    );
  if (found.length !== agentIds.length)
    throw new EngineError('ValidationError', 'Unknown agent in workflow');
}

function triggerFields(definition: WorkflowDefinition, now: Date) {
  if (definition.trigger.kind !== 'cron')
    return {
      triggerKind: 'manual' as const,
      cronExpression: null,
      timezone: 'UTC',
      nextRunAt: null,
    };
  const { cron, timezone } = definition.trigger;
  return {
    triggerKind: 'cron' as const,
    cronExpression: cron,
    timezone,
    nextRunAt: nextCronOccurrence(cron, timezone, now),
  };
}

export async function createWorkflow(
  deps: Pick<Deps, 'db'>,
  input: WorkflowCreate,
  now = new Date(),
) {
  const definition = assertDefinition(input.definition);
  const name = input.name.trim();
  if (!name || name.length > 120)
    throw new EngineError('ValidationError', 'Invalid workflow name');
  await assertAgents(deps.db, input.orgId, definition);
  const trigger = triggerFields(definition, now);
  return deps.db.transaction(async (tx) => {
    const workflowId = newId();
    const versionId = newId();
    await tx.insert(schema.workflows).values({
      id: workflowId,
      orgId: input.orgId,
      name,
      createdByMemberId: input.createdByMemberId,
      ...trigger,
      createdAt: now,
      updatedAt: now,
    });
    const [version] = await tx
      .insert(schema.workflowVersions)
      .values({
        id: versionId,
        orgId: input.orgId,
        workflowId,
        version: 1,
        definition,
        createdAt: now,
      })
      .returning();
    const [workflow] = await tx
      .update(schema.workflows)
      .set({ publishedVersionId: versionId })
      .where(eq(schema.workflows.id, workflowId))
      .returning();
    return { workflow: workflow!, version: version! };
  });
}

export async function publishWorkflowVersion(
  deps: Pick<Deps, 'db'>,
  orgId: string,
  workflowId: string,
  input: unknown,
  now = new Date(),
) {
  const definition = assertDefinition(input);
  await assertAgents(deps.db, orgId, definition);
  const trigger = triggerFields(definition, now);
  return deps.db.transaction(async (tx) => {
    const [workflow] = await tx
      .select()
      .from(schema.workflows)
      .where(
        and(
          eq(schema.workflows.id, workflowId),
          eq(schema.workflows.orgId, orgId),
          isNull(schema.workflows.deletedAt),
        ),
      )
      .for('update');
    if (!workflow) throw new EngineError('NotFound', 'Workflow not found');
    const [latest] = await tx
      .select({ version: schema.workflowVersions.version })
      .from(schema.workflowVersions)
      .where(eq(schema.workflowVersions.workflowId, workflowId))
      .orderBy(desc(schema.workflowVersions.version))
      .limit(1);
    const [version] = await tx
      .insert(schema.workflowVersions)
      .values({
        id: newId(),
        orgId,
        workflowId,
        version: (latest?.version ?? 0) + 1,
        definition,
        createdAt: now,
      })
      .returning();
    await tx
      .update(schema.workflows)
      .set({ publishedVersionId: version!.id, ...trigger, updatedAt: now })
      .where(eq(schema.workflows.id, workflowId));
    return version!;
  });
}

export async function listWorkflows(db: Db, orgId: string) {
  return db
    .select()
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.orgId, orgId),
        isNull(schema.workflows.deletedAt),
      ),
    )
    .orderBy(asc(schema.workflows.name));
}

export async function getWorkflow(db: Db, orgId: string, workflowId: string) {
  const [workflow] = await db
    .select()
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.id, workflowId),
        eq(schema.workflows.orgId, orgId),
        isNull(schema.workflows.deletedAt),
      ),
    );
  if (!workflow) return null;
  const [version] = workflow.publishedVersionId
    ? await db
        .select()
        .from(schema.workflowVersions)
        .where(eq(schema.workflowVersions.id, workflow.publishedVersionId))
    : [];
  return { workflow, version: version ?? null };
}

export async function listWorkflowRuns(
  db: Db,
  orgId: string,
  workflowId: string,
) {
  return db
    .select()
    .from(schema.workflowRuns)
    .where(
      and(
        eq(schema.workflowRuns.orgId, orgId),
        eq(schema.workflowRuns.workflowId, workflowId),
      ),
    )
    .orderBy(desc(schema.workflowRuns.createdAt))
    .limit(100);
}

export async function getWorkflowRun(db: Db, orgId: string, runId: string) {
  const [run] = await db
    .select()
    .from(schema.workflowRuns)
    .where(
      and(
        eq(schema.workflowRuns.id, runId),
        eq(schema.workflowRuns.orgId, orgId),
      ),
    );
  if (!run) return null;
  const steps = await db
    .select()
    .from(schema.workflowRunSteps)
    .where(eq(schema.workflowRunSteps.runId, runId))
    .orderBy(asc(schema.workflowRunSteps.seq));
  return { run, steps };
}

const definitionCache = new Map<string, WorkflowDefinition>();
async function loadDefinition(db: Db | Tx, versionId: string) {
  const cached = definitionCache.get(versionId);
  if (cached) return cached;
  const [version] = await db
    .select()
    .from(schema.workflowVersions)
    .where(eq(schema.workflowVersions.id, versionId));
  if (!version) throw new EngineError('NotFound', 'Workflow version not found');
  const definition = version.definition as WorkflowDefinition;
  // Versões são imutáveis, então o cache nunca fica velho.
  definitionCache.set(versionId, definition);
  return definition;
}

function enqueueStep(
  deps: Pick<Deps, 'queue'>,
  tx: Tx,
  stepId: string,
  reason: string,
  runAt?: Date,
) {
  return deps.queue.enqueue(tx, {
    name: 'workflow.step',
    payload: { stepId },
    jobKey: `workflow-step:${stepId}:${reason}`,
    priority: 1,
    ...(runAt ? { runAt } : {}),
  });
}

export async function startWorkflowRun(
  deps: Deps,
  input: WorkflowRunStart,
  now = new Date(),
): Promise<RunRow> {
  return deps.db.transaction(async (tx) => {
    const run = await startRunTx(deps, tx, input, now);
    return run as RunRow;
  });
}

/** Cria a execução e o primeiro passo na transação dada. Null se a filha (pai + item) já existe. */
async function startRunTx(
  deps: Pick<Deps, 'queue'>,
  tx: Tx,
  input: RunStartTx,
  now: Date,
): Promise<RunRow | null> {
  const [workflow] = await tx
    .select()
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.id, input.workflowId),
        eq(schema.workflows.orgId, input.orgId),
        isNull(schema.workflows.deletedAt),
      ),
    )
    .for('update');
  if (!workflow) throw new EngineError('NotFound', 'Workflow not found');
  if (!workflow.publishedVersionId)
    throw new EngineError('Conflict', 'Workflow has no published version');
  if (input.triggerKey) {
    const [existing] = await tx
      .select()
      .from(schema.workflowRuns)
      .where(
        and(
          eq(schema.workflowRuns.workflowId, workflow.id),
          eq(schema.workflowRuns.triggerKey, input.triggerKey),
        ),
      );
    if (existing) return existing;
  }
  const definition = await loadDefinition(tx, workflow.publishedVersionId);
  const dailyRuns = definition.limits?.dailyRuns ?? WORKFLOW_DEFAULT_DAILY_RUNS;
  const timezone =
    definition.trigger.kind === 'cron'
      ? definition.trigger.timezone
      : workflow.timezone;
  // O lock na linha do workflow deixa a contagem diária atômica.
  const today =
    await tx.execute(sql`select count(*)::int as total from workflow_runs
      where workflow_id = ${workflow.id} and status <> 'skipped'
      and (created_at at time zone ${timezone})::date = (${now.toISOString()}::timestamptz at time zone ${timezone})::date`);
  const total = Number(
    (today as { rows?: { total: number }[] }).rows?.[0]?.total ?? 0,
  );
  const overLimit = total >= dailyRuns;
  const runId = newId();
  const [run] = await tx
    .insert(schema.workflowRuns)
    .values({
      id: runId,
      orgId: workflow.orgId,
      workflowId: workflow.id,
      versionId: workflow.publishedVersionId,
      status: overLimit ? 'skipped' : 'running',
      triggerKind: input.triggerKind ?? 'manual',
      triggerKey: input.triggerKey ?? null,
      input: input.input ?? {},
      stepCount: overLimit ? 0 : 1,
      errorCode: overLimit ? 'daily_limit' : null,
      parentStepId: input.parentStepId ?? null,
      depth: input.depth ?? 0,
      itemIndex: input.itemIndex ?? null,
      rehearsal: input.rehearsal === true,
      createdAt: now,
      finishedAt: overLimit ? now : null,
    })
    .onConflictDoNothing()
    .returning();
  if (!run) return null;
  if (overLimit) return run;
  const stepId = newId();
  await tx.insert(schema.workflowRunSteps).values({
    id: stepId,
    orgId: workflow.orgId,
    runId,
    nodeId: definition.start,
    seq: 1,
    dedupeKey: `${runId}:start:${definition.start}`,
    input: input.input ?? {},
    createdAt: now,
  });
  await enqueueStep(deps, tx, stepId, 'start');
  return run;
}

/** Fecha a execução se nada mais estiver aberto. Devolve se fechou. */
async function finishRunIfIdle(tx: Tx, runId: string, now: Date) {
  const open = await tx
    .select({ id: schema.workflowRunSteps.id })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.runId, runId),
        inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
      ),
    )
    .limit(1);
  if (open.length) return false;
  const closed = await tx
    .update(schema.workflowRuns)
    .set({ status: 'succeeded', finishedAt: now })
    .where(
      and(
        eq(schema.workflowRuns.id, runId),
        eq(schema.workflowRuns.status, 'running'),
      ),
    )
    .returning({ id: schema.workflowRuns.id });
  return closed.length > 0;
}

type StepResult =
  | { status: 'succeeded'; output: unknown; branch?: string }
  | { status: 'failed'; errorCode: string; output?: unknown };

/**
 * Execução terminou (GUI-52): acorda o passo pai (Subworkflow/Para cada) e, se uma execução de topo falhou,
 * inicia o workflow de erro com o contexto. Execução de erro não dispara outra.
 */
async function onRunEnded(
  deps: Pick<Deps, 'db' | 'queue'>,
  tx: Tx,
  run: RunRow,
  failure: { nodeId: string; errorCode: string } | null,
  now: Date,
) {
  if (run.parentStepId) {
    await enqueueStep(deps, tx, run.parentStepId, `child:${run.id}`);
    return;
  }
  if (!failure || run.triggerKind === 'error') return;
  const definition = await loadDefinition(tx, run.versionId);
  if (!definition.errorWorkflowId) return;
  try {
    await startRunTx(
      deps,
      tx,
      {
        orgId: run.orgId,
        workflowId: definition.errorWorkflowId,
        triggerKind: 'error',
        rehearsal: run.rehearsal,
        input: {
          workflowId: run.workflowId,
          runId: run.id,
          nodeId: failure.nodeId,
          errorCode: failure.errorCode,
        },
      },
      now,
    );
  } catch (error) {
    console.error('workflow error handler failed to start', {
      runId: run.id,
      error,
    });
  }
}

/**
 * Cria os passos dos nós de destino. Um Juntar tem um passo só por execução: a chegada seguinte só grava
 * mais um item em `input.arrivals` e acorda o passo. Devolve false se estourou `maxSteps` (execução falhou).
 */
async function scheduleTargets(
  deps: Pick<Deps, 'db' | 'queue'>,
  tx: Tx,
  run: RunRow,
  step: StepRow,
  definition: WorkflowDefinition,
  targets: string[],
  input: unknown,
  now: Date,
) {
  const maxSteps = definition.limits?.maxSteps ?? WORKFLOW_DEFAULT_MAX_STEPS;
  if (run.stepCount + targets.length > maxSteps) {
    await tx
      .update(schema.workflowRuns)
      .set({ status: 'failed', errorCode: 'max_steps', finishedAt: now })
      .where(eq(schema.workflowRuns.id, run.id));
    await onRunEnded(
      deps,
      tx,
      run,
      { nodeId: step.nodeId, errorCode: 'max_steps' },
      now,
    );
    return false;
  }
  let seq = run.stepCount;
  for (const nodeId of targets) {
    const isJoin =
      definition.nodes.find((n) => n.id === nodeId)?.type === 'join';
    const arrival = [{ from: step.nodeId, value: input ?? null }];
    const [created] = await tx
      .insert(schema.workflowRunSteps)
      .values({
        id: newId(),
        orgId: run.orgId,
        runId: run.id,
        nodeId,
        seq: seq + 1,
        dedupeKey: isJoin
          ? `${run.id}:join:${nodeId}`
          : `${run.id}:${step.id}:${nodeId}`,
        input: isJoin ? { arrivals: arrival } : (input ?? null),
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (created) {
      seq++;
      await enqueueStep(deps, tx, created.id, 'start');
      continue;
    }
    if (!isJoin) continue;
    const col = schema.workflowRunSteps.input;
    const [joined] = await tx
      .update(schema.workflowRunSteps)
      .set({
        input: sql`jsonb_set(coalesce(${col}, '{}'::jsonb), '{arrivals}', coalesce(${col}->'arrivals', '[]'::jsonb) || ${JSON.stringify(arrival)}::jsonb)`,
      })
      .where(
        and(
          eq(schema.workflowRunSteps.dedupeKey, `${run.id}:join:${nodeId}`),
          inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
        ),
      )
      .returning({ id: schema.workflowRunSteps.id });
    if (joined) await enqueueStep(deps, tx, joined.id, `arrive:${step.id}`);
  }
  if (seq !== run.stepCount)
    await tx
      .update(schema.workflowRuns)
      .set({ stepCount: seq })
      .where(eq(schema.workflowRuns.id, run.id));
  return true;
}

/** Se só sobraram Juntar abertos, acorda-os: um ramo cortado por Condição não pode travar a execução. */
async function wakeIdleJoins(
  deps: Pick<Deps, 'queue'>,
  tx: Tx,
  runId: string,
  definition: WorkflowDefinition,
  now: Date,
) {
  const joins = new Set(
    definition.nodes.filter((n) => n.type === 'join').map((n) => n.id),
  );
  if (!joins.size) return;
  const open = await tx
    .select({
      id: schema.workflowRunSteps.id,
      nodeId: schema.workflowRunSteps.nodeId,
    })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.runId, runId),
        inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
      ),
    );
  if (!open.length || !open.every((s) => joins.has(s.nodeId))) return;
  for (const s of open)
    await enqueueStep(deps, tx, s.id, `idle:${now.toISOString()}`);
}

/** Fecha o passo se ele ainda estiver num dos estados esperados e agenda os próximos. Devolve se venceu. */
async function completeStep(
  deps: Pick<Deps, 'db' | 'queue'>,
  stepId: string,
  from: StepStatus[],
  result: StepResult,
  now: Date,
) {
  return deps.db.transaction(async (tx) => {
    const [step] = await tx
      .update(schema.workflowRunSteps)
      .set({
        status: result.status,
        output: result.output ?? null,
        errorCode: result.status === 'failed' ? result.errorCode : null,
        finishedAt: now,
      })
      .where(
        and(
          eq(schema.workflowRunSteps.id, stepId),
          inArray(schema.workflowRunSteps.status, from),
        ),
      )
      .returning();
    if (!step) return false;
    const [run] = await tx
      .select()
      .from(schema.workflowRuns)
      .where(eq(schema.workflowRuns.id, step.runId))
      .for('update');
    if (!run || run.status !== 'running') return true;
    const definition = await loadDefinition(tx, run.versionId);
    const node = definition.nodes.find((n) => n.id === step.nodeId);
    let targets: string[];
    let nextInput: unknown;
    if (result.status === 'failed') {
      // GUI-52: tentar de novo com a mesma entrada depois do intervalo.
      if (node?.retry && step.attempt <= node.retry.max) {
        const waitUntil = new Date(
          now.getTime() + node.retry.delaySeconds * 1000,
        );
        const [again] = await tx
          .insert(schema.workflowRunSteps)
          .values({
            id: newId(),
            orgId: run.orgId,
            runId: run.id,
            nodeId: step.nodeId,
            seq: run.stepCount + 1,
            dedupeKey: `${run.id}:${step.id}:retry`,
            input: step.input,
            attempt: step.attempt + 1,
            waitUntil,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (again) {
          await tx
            .update(schema.workflowRuns)
            .set({ stepCount: run.stepCount + 1 })
            .where(eq(schema.workflowRuns.id, run.id));
          await enqueueStep(deps, tx, again.id, 'retry', waitUntil);
        }
        return true;
      }
      if (node?.onError !== 'continue') {
        await tx
          .update(schema.workflowRuns)
          .set({
            status: 'failed',
            errorCode: result.errorCode,
            finishedAt: now,
          })
          .where(eq(schema.workflowRuns.id, run.id));
        await onRunEnded(
          deps,
          tx,
          run,
          { nodeId: step.nodeId, errorCode: result.errorCode },
          now,
        );
        return true;
      }
      // Continuar em falha: segue pela porta de erro com o código.
      targets = definition.edges
        .filter((e) => e.from === step.nodeId && e.branch === 'error')
        .map((e) => e.to);
      nextInput = {
        errorCode: result.errorCode,
        output: result.output ?? null,
      };
    } else {
      targets = definition.edges
        .filter(
          (edge) =>
            edge.from === step.nodeId &&
            edge.branch !== 'error' &&
            (edge.branch === undefined || edge.branch === result.branch),
        )
        .map((edge) => edge.to);
      nextInput = result.output;
    }
    const ok = await scheduleTargets(
      deps,
      tx,
      run,
      step,
      definition,
      targets,
      nextInput,
      now,
    );
    if (!ok) return true;
    await wakeIdleJoins(deps, tx, run.id, definition, now);
    if (await finishRunIfIdle(tx, run.id, now))
      await onRunEnded(deps, tx, run, null, now);
    return true;
  });
}

async function runData(db: Db, run: RunRow) {
  const done = await db
    .select({
      nodeId: schema.workflowRunSteps.nodeId,
      output: schema.workflowRunSteps.output,
    })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.runId, run.id),
        eq(schema.workflowRunSteps.status, 'succeeded'),
      ),
    )
    .orderBy(asc(schema.workflowRunSteps.seq));
  const steps: Record<string, { output: unknown }> = {};
  for (const row of done) steps[row.nodeId] = { output: row.output };
  return { input: run.input, steps };
}

function truthy(value: unknown) {
  return (
    value !== null &&
    value !== undefined &&
    value !== false &&
    value !== 0 &&
    value !== ''
  );
}

async function latestSummary(db: Db, taskId: string) {
  const [event] = await db
    .select({ data: schema.taskEvents.data })
    .from(schema.taskEvents)
    .where(
      and(
        eq(schema.taskEvents.taskId, taskId),
        eq(schema.taskEvents.kind, 'submitted'),
      ),
    )
    .orderBy(desc(schema.taskEvents.createdAt))
    .limit(1);
  const summary = (event?.data as { summary?: unknown } | undefined)?.summary;
  return typeof summary === 'string' ? summary : null;
}

/** Nós que viram tarefa de agente: Agente, Decidir com IA e Ferramenta (GUI-68). */
type TaskNode =
  | Extract<WorkflowNode, { type: 'agent' }>
  | WorkflowDecideNode
  | WorkflowToolNode;

/** Última linha `DECISAO: <id>` do resumo, se for uma das opções. */
export function parseWorkflowDecision(
  summary: string | null,
  options: { id: string }[],
) {
  const matches = Array.from(
    (summary ?? '').matchAll(/DECIS(?:AO|ÃO)\s*:\s*`?([A-Za-z0-9_-]+)`?/gi),
  );
  const picked = matches.at(-1)?.[1]?.toLowerCase();
  return picked && options.some((option) => option.id === picked)
    ? picked
    : null;
}

async function settleAgentStep(
  deps: Deps,
  step: StepRow,
  node: TaskNode,
  now: Date,
) {
  if (!step.taskId) return;
  const [task] = await deps.db
    .select({ status: schema.tasks.status })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, step.taskId));
  if (task?.status === 'done') {
    const summary = await latestSummary(deps.db, step.taskId);
    let result: StepResult = {
      status: 'succeeded',
      output: { taskId: step.taskId, status: 'done', summary },
    };
    if (node.type === 'tool')
      result = {
        status: 'succeeded',
        output: {
          tool: node.tool,
          taskId: step.taskId,
          status: 'done',
          summary,
        },
      };
    else if (node.type === 'decide') {
      const decision = parseWorkflowDecision(summary, node.options);
      result = decision
        ? {
            status: 'succeeded',
            output: { decision, taskId: step.taskId, summary },
            branch: decision,
          }
        : {
            status: 'failed',
            errorCode: 'invalid_decision',
            output: { taskId: step.taskId, summary },
          };
    }
    await completeStep(deps, step.id, ['waiting'], result, now);
  } else if (!task || task.status === 'canceled')
    await completeStep(
      deps,
      step.id,
      ['waiting'],
      {
        status: 'failed',
        errorCode: 'agent_task_canceled',
        output: { taskId: step.taskId, status: task?.status ?? null },
      },
      now,
    );
}

const asJson = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value);

/** Título, descrição e critérios da tarefa que o nó cria. Lança se a expressão de entrada falhar. */
function taskSpec(node: TaskNode, data: unknown) {
  if (node.type === 'agent')
    return {
      title: node.title,
      ...(node.description ? { description: node.description } : {}),
      criteria: node.criteria,
    };
  const input =
    node.input !== undefined
      ? evaluateWorkflowExpression(node.input, data)
      : undefined;
  if (node.type === 'decide')
    return {
      title: `Decidir: ${node.question}`.slice(0, 200),
      description: [
        'Escolha uma das opções para a pergunta abaixo e explique a escolha em poucas linhas.',
        `Pergunta: ${node.question}`,
        `Opções:\n${node.options.map((o) => `- ${o.id}: ${o.label}`).join('\n')}`,
        ...(input !== undefined ? [`Dados: ${asJson(input)}`] : []),
        'Termine o resumo da entrega com uma linha no formato DECISAO: <id>, usando o id de uma das opções.',
      ].join('\n\n'),
      criteria: [
        'Escolher exatamente uma das opções e terminar o resumo com DECISAO: <id>',
      ],
    };
  return {
    title: `Usar a ferramenta ${node.tool}`.slice(0, 200),
    description: [
      `Use a ferramenta ou conector "${node.tool}" neste passo de workflow.`,
      ...(node.instructions ? [node.instructions] : []),
      ...(input !== undefined ? [`Entrada: ${asJson(input)}`] : []),
      'Devolva no resumo da entrega o resultado da ferramenta.',
    ].join('\n\n'),
    criteria: [
      `Usar a ferramenta ${node.tool} e devolver o resultado no resumo`,
    ],
  };
}

async function startAgentStep(
  deps: Deps,
  workflow: WorkflowRow,
  run: RunRow,
  step: StepRow,
  spec: { title: string; description?: string; criteria: string[] },
  agentId: string,
  now: Date,
) {
  const findTask = async () => {
    const [task] = await deps.db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(eq(schema.tasks.workflowStepId, step.id));
    return task?.id;
  };
  let taskId = await findTask();
  if (!taskId) {
    try {
      taskId = (
        await createTask(
          {
            db: deps.db,
            queue: deps.queue,
            events: deps.events,
            clock: () => now,
          },
          {
            orgId: run.orgId,
            author: { kind: 'member', memberId: workflow.createdByMemberId },
            title: spec.title,
            ...(spec.description ? { description: spec.description } : {}),
            criteria: spec.criteria,
            assignee: { kind: 'agent', id: agentId },
            originKind: 'workflow',
            originId: run.id,
            workflowStepId: step.id,
            rehearsal: run.rehearsal,
          },
        )
      ).id;
    } catch (error) {
      // Outro entregador do mesmo job venceu a corrida pelo índice único.
      taskId = await findTask();
      if (!taskId) throw error;
    }
  }
  const [updated] = await deps.db
    .update(schema.workflowRunSteps)
    .set({ status: 'waiting', taskId, startedAt: now })
    .where(
      and(
        eq(schema.workflowRunSteps.id, step.id),
        eq(schema.workflowRunSteps.status, 'pending'),
      ),
    )
    .returning();
  return updated ?? null;
}

async function runWaitStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: Extract<WorkflowNode, { type: 'wait' }>,
  now: Date,
) {
  let current = step;
  if (current.status === 'pending') {
    // Ensaio (GUI-53, R4): esperas por tempo terminam na hora.
    const waitUntil =
      run.rehearsal && node.mode !== 'event'
        ? now
        : node.mode === 'duration'
          ? new Date(now.getTime() + node.seconds * 1000)
          : node.mode === 'until'
            ? new Date(node.at)
            : node.timeoutSeconds
              ? new Date(now.getTime() + node.timeoutSeconds * 1000)
              : null;
    const [updated] = await deps.db.transaction(async (tx) => {
      const rows = await tx
        .update(schema.workflowRunSteps)
        .set({
          status: 'waiting',
          startedAt: now,
          waitUntil,
          waitEvent: node.mode === 'event' ? node.event : null,
        })
        .where(
          and(
            eq(schema.workflowRunSteps.id, step.id),
            eq(schema.workflowRunSteps.status, 'pending'),
          ),
        )
        .returning();
      if (rows.length && waitUntil && waitUntil > now)
        await enqueueStep(deps, tx, step.id, 'wake', waitUntil);
      return rows;
    });
    if (!updated) return;
    current = updated;
  }
  if (
    current.status !== 'waiting' ||
    !current.waitUntil ||
    current.waitUntil > now
  )
    return;
  await completeStep(
    deps,
    current.id,
    ['waiting'],
    {
      status: 'succeeded',
      output:
        node.mode === 'event'
          ? { timedOut: true }
          : { waitedUntil: current.waitUntil.toISOString() },
    },
    now,
  );
}

/** Handler do job `workflow.step`. Idempotente: pode ser chamado de novo a qualquer momento. */
export async function executeWorkflowStep(
  deps: Deps,
  stepId: string,
  now = new Date(),
) {
  const [step] = await deps.db
    .select()
    .from(schema.workflowRunSteps)
    .where(eq(schema.workflowRunSteps.id, stepId));
  if (!step || (step.status !== 'pending' && step.status !== 'waiting')) return;
  // Nova tentativa (GUI-52) espera o intervalo antes de rodar.
  if (step.status === 'pending' && step.waitUntil && step.waitUntil > now)
    return;
  const [run] = await deps.db
    .select()
    .from(schema.workflowRuns)
    .where(eq(schema.workflowRuns.id, step.runId));
  if (!run || run.status !== 'running') {
    await deps.db
      .update(schema.workflowRunSteps)
      .set({ status: 'skipped', finishedAt: now })
      .where(
        and(
          eq(schema.workflowRunSteps.id, step.id),
          inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
        ),
      );
    return;
  }
  const definition = await loadDefinition(deps.db, run.versionId);
  const node = definition.nodes.find(
    (candidate) => candidate.id === step.nodeId,
  );
  if (!node) {
    await completeStep(
      deps,
      step.id,
      ['pending', 'waiting'],
      { status: 'failed', errorCode: 'unknown_node' },
      now,
    );
    return;
  }
  if (node.type === 'condition') {
    if (step.status !== 'pending') return;
    let result: boolean;
    try {
      result = truthy(
        evaluateWorkflowExpression(node.expression, {
          ...(await runData(deps.db, run)),
          step: { input: step.input },
        }),
      );
    } catch {
      await completeStep(
        deps,
        step.id,
        ['pending'],
        { status: 'failed', errorCode: 'expression_error' },
        now,
      );
      return;
    }
    await completeStep(
      deps,
      step.id,
      ['pending'],
      {
        status: 'succeeded',
        output: { result },
        branch: result ? 'true' : 'false',
      },
      now,
    );
    return;
  }
  if (node.type === 'wait') return runWaitStep(deps, run, step, node, now);
  if (node.type === 'join') {
    await runJoinStep(deps, run, step, node, definition, now);
    return;
  }
  if (node.type === 'subworkflow' || node.type === 'forEach') {
    await runChildrenStep(deps, run, step, node, now);
    return;
  }
  if (node.type === 'approval')
    return runApprovalStep(deps, run, step, node, now);
  if (node.type === 'message')
    return runMessageStep(deps, run, step, node, now);
  let current: StepRow | null = step;
  if (step.status === 'pending') {
    const [workflow] = await deps.db
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.id, run.workflowId));
    if (!workflow) return;
    let spec: ReturnType<typeof taskSpec>;
    try {
      spec = taskSpec(node, {
        ...(await runData(deps.db, run)),
        step: { input: step.input },
      });
    } catch {
      await completeStep(
        deps,
        step.id,
        ['pending'],
        { status: 'failed', errorCode: 'expression_error' },
        now,
      );
      return;
    }
    current = await startAgentStep(
      deps,
      workflow,
      run,
      step,
      spec,
      node.agentId,
      now,
    );
    if (!current) {
      const [reloaded] = await deps.db
        .select()
        .from(schema.workflowRunSteps)
        .where(eq(schema.workflowRunSteps.id, step.id));
      if (!reloaded || reloaded.status !== 'waiting') return;
      current = reloaded;
    }
  }
  await settleAgentStep(deps, current, node, now);
}

/** Retoma uma espera por evento. Devolve quantos passos foram retomados. */
/** Reabre uma execução terminada e roda de novo o nó do passo, com a mesma entrada (GUI-51 R5). */
export async function retryWorkflowStep(
  deps: Deps,
  orgId: string,
  runId: string,
  stepId: string,
  now = new Date(),
): Promise<RunRow> {
  return deps.db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(schema.workflowRuns)
      .where(
        and(
          eq(schema.workflowRuns.id, runId),
          eq(schema.workflowRuns.orgId, orgId),
        ),
      )
      .for('update');
    if (!run) throw new EngineError('NotFound', 'Workflow run not found');
    const [step] = await tx
      .select()
      .from(schema.workflowRunSteps)
      .where(
        and(
          eq(schema.workflowRunSteps.id, stepId),
          eq(schema.workflowRunSteps.runId, run.id),
        ),
      );
    if (!step) throw new EngineError('NotFound', 'Workflow step not found');
    if (run.status === 'running')
      throw new EngineError('Conflict', 'Workflow run is still running');
    const seq = run.stepCount + 1;
    const [reopened] = await tx
      .update(schema.workflowRuns)
      .set({
        status: 'running',
        errorCode: null,
        finishedAt: null,
        stepCount: seq,
      })
      .where(eq(schema.workflowRuns.id, run.id))
      .returning();
    const id = newId();
    await tx.insert(schema.workflowRunSteps).values({
      id,
      orgId: run.orgId,
      runId: run.id,
      nodeId: step.nodeId,
      seq,
      dedupeKey: `${run.id}:retry:${seq}`,
      input: step.input,
      createdAt: now,
    });
    await enqueueStep(deps, tx, id, 'start');
    return reopened!;
  });
}

export async function signalWorkflowEvent(
  deps: Deps,
  input: { orgId: string; runId: string; event: string; payload?: unknown },
  now = new Date(),
) {
  const waiting = await deps.db
    .select({ id: schema.workflowRunSteps.id })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.orgId, input.orgId),
        eq(schema.workflowRunSteps.runId, input.runId),
        eq(schema.workflowRunSteps.status, 'waiting'),
        eq(schema.workflowRunSteps.waitEvent, input.event),
      ),
    );
  let resumed = 0;
  for (const { id } of waiting) {
    const won = await completeStep(
      deps,
      id,
      ['waiting'],
      {
        status: 'succeeded',
        output: { event: input.event, payload: input.payload ?? null },
      },
      now,
    );
    if (won) resumed++;
  }
  return resumed;
}

/** Chamado pelo tick de manutenção: gatilhos de horário, esperas vencidas, tarefas concluídas e passos parados. */
export async function processWorkflowTimers(deps: Deps, now = new Date()) {
  const due = await deps.db
    .select()
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.enabled, true),
        isNull(schema.workflows.deletedAt),
        eq(schema.workflows.triggerKind, 'cron'),
        lte(schema.workflows.nextRunAt, now),
      ),
    );
  for (const workflow of due) {
    if (!workflow.nextRunAt || !workflow.cronExpression) continue;
    try {
      // Dispara antes de avançar: se cair no meio, a próxima rodada reencontra a mesma chave.
      await startWorkflowRun(
        deps,
        {
          orgId: workflow.orgId,
          workflowId: workflow.id,
          triggerKind: 'schedule',
          triggerKey: `cron:${workflow.nextRunAt.toISOString()}`,
        },
        now,
      );
      await deps.db
        .update(schema.workflows)
        .set({
          nextRunAt: nextCronOccurrence(
            workflow.cronExpression,
            workflow.timezone,
            now,
          ),
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.workflows.id, workflow.id),
            eq(schema.workflows.nextRunAt, workflow.nextRunAt),
          ),
        );
    } catch (error) {
      console.error('workflow cron trigger failed', {
        workflowId: workflow.id,
        error,
      });
    }
  }

  const stamp = now.toISOString();
  const open = await deps.db
    .select({
      id: schema.workflowRunSteps.id,
      status: schema.workflowRunSteps.status,
      createdAt: schema.workflowRunSteps.createdAt,
      waitUntil: schema.workflowRunSteps.waitUntil,
      taskStatus: schema.tasks.status,
    })
    .from(schema.workflowRunSteps)
    .innerJoin(
      schema.workflowRuns,
      eq(schema.workflowRuns.id, schema.workflowRunSteps.runId),
    )
    .leftJoin(schema.tasks, eq(schema.tasks.id, schema.workflowRunSteps.taskId))
    .where(
      and(
        eq(schema.workflowRuns.status, 'running'),
        inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
      ),
    );
  const wake = open.filter((step) =>
    step.status === 'pending'
      ? step.waitUntil
        ? step.waitUntil <= now
        : step.createdAt.getTime() <= now.getTime() - PENDING_RETRY_AFTER_MS
      : (step.waitUntil !== null && step.waitUntil <= now) ||
        step.taskStatus === 'done' ||
        step.taskStatus === 'canceled',
  );
  // GUI-52: Subworkflow/Para cada esperando filhas que já terminaram.
  const waitingIds = open
    .filter((step) => step.status === 'waiting')
    .map((step) => step.id);
  if (waitingIds.length) {
    const ended = await deps.db
      .selectDistinct({ id: schema.workflowRuns.parentStepId })
      .from(schema.workflowRuns)
      .where(
        and(
          inArray(schema.workflowRuns.parentStepId, waitingIds),
          sql`${schema.workflowRuns.status} <> 'running'`,
        ),
      );
    const known = new Set(wake.map((step) => step.id));
    for (const { id } of ended)
      if (id && !known.has(id)) {
        known.add(id);
        wake.push(open.find((step) => step.id === id) as (typeof open)[number]);
      }
  }
  for (const step of wake)
    await deps.db.transaction((tx) =>
      enqueueStep(deps, tx, step.id, `tick:${stamp}`),
    );
  return { triggered: due.length, woken: wake.length };
}

// ---------------------------------------------------------------- GUI-52: Juntar, Subworkflow, Para cada

/** Saída de uma execução: a do último passo concluído. */
async function runResult(db: Db, runId: string) {
  const [last] = await db
    .select({ output: schema.workflowRunSteps.output })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.runId, runId),
        eq(schema.workflowRunSteps.status, 'succeeded'),
      ),
    )
    .orderBy(desc(schema.workflowRunSteps.seq))
    .limit(1);
  return last?.output ?? null;
}

type Arrival = { from: string; value: unknown };

async function runJoinStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: WorkflowJoinNode,
  definition: WorkflowDefinition,
  now: Date,
) {
  const arrivals = (
    (step.input as { arrivals?: Arrival[] } | null)?.arrivals ?? []
  ).filter(Boolean);
  const first = arrivals[0];
  if (!first) return;
  if (node.mode === 'first') {
    // Cancela os outros ramos antes de fechar o Juntar, para a execução terminar quando ele seguir.
    const skipped = await deps.db
      .update(schema.workflowRunSteps)
      .set({ status: 'skipped', finishedAt: now })
      .where(
        and(
          eq(schema.workflowRunSteps.runId, run.id),
          inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
          sql`${schema.workflowRunSteps.id} <> ${step.id}`,
        ),
      )
      .returning({ taskId: schema.workflowRunSteps.taskId });
    for (const { taskId } of skipped)
      if (taskId) await cancelStepTask(deps, taskId);
    await completeStep(
      deps,
      step.id,
      ['pending', 'waiting'],
      { status: 'succeeded', output: { from: first.from, value: first.value } },
      now,
    );
    return;
  }
  const incoming = definition.edges.filter((e) => e.to === node.id).length;
  const others = await deps.db
    .select({ id: schema.workflowRunSteps.id })
    .from(schema.workflowRunSteps)
    .where(
      and(
        eq(schema.workflowRunSteps.runId, run.id),
        inArray(schema.workflowRunSteps.status, ['pending', 'waiting']),
        sql`${schema.workflowRunSteps.id} <> ${step.id}`,
      ),
    )
    .limit(1);
  if (arrivals.length >= incoming || !others.length) {
    await completeStep(
      deps,
      step.id,
      ['pending', 'waiting'],
      {
        status: 'succeeded',
        output: {
          arrivals: Object.fromEntries(arrivals.map((a) => [a.from, a.value])),
        },
      },
      now,
    );
    return;
  }
  await deps.db
    .update(schema.workflowRunSteps)
    .set({ status: 'waiting', startedAt: now })
    .where(
      and(
        eq(schema.workflowRunSteps.id, step.id),
        eq(schema.workflowRunSteps.status, 'pending'),
      ),
    );
}

async function cancelStepTask(deps: Deps, taskId: string) {
  const [task] = await deps.db
    .select({
      orgId: schema.tasks.orgId,
      status: schema.tasks.status,
      memberId: schema.tasks.createdByMemberId,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId));
  if (!task?.memberId || task.status === 'done' || task.status === 'canceled')
    return;
  try {
    await cancelTask(deps, {
      orgId: task.orgId,
      taskId,
      memberId: task.memberId,
    });
  } catch (error) {
    console.error('workflow branch task cancel failed', { taskId, error });
  }
}

const asInput = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value: value ?? null };

/** Subworkflow e Para cada: abre as execuções filhas e, quando elas terminam, junta o resultado. */
async function runChildrenStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: WorkflowSubworkflowNode | WorkflowForEachNode,
  now: Date,
) {
  const fail = (errorCode: string, output?: unknown) =>
    completeStep(
      deps,
      step.id,
      ['pending', 'waiting'],
      { status: 'failed', errorCode, output },
      now,
    );
  if (step.status === 'pending') {
    const depth = run.depth + 1;
    if (depth > WORKFLOW_MAX_DEPTH)
      return fail('max_depth', {
        message: `Subworkflow passou do limite de profundidade (${WORKFLOW_MAX_DEPTH} níveis).`,
        depth,
      });
    const scope = {
      ...(await runData(deps.db, run)),
      step: { input: step.input },
    };
    let items: unknown[] = [null];
    let childInput: Record<string, unknown> = asInput(step.input ?? {});
    try {
      if (node.type === 'forEach') {
        const value = evaluateWorkflowExpression(node.items, scope);
        if (!Array.isArray(value)) return fail('items_not_list');
        if (value.length > WORKFLOW_FOREACH_MAX_ITEMS)
          return fail('too_many_items', { count: value.length });
        items = value;
      } else if (node.input)
        childInput = asInput(evaluateWorkflowExpression(node.input, scope));
    } catch {
      return fail('expression_error');
    }
    if (!items.length)
      return completeStep(
        deps,
        step.id,
        ['pending'],
        { status: 'succeeded', output: { results: [] } },
        now,
      );
    const width = node.type === 'forEach' ? node.concurrency : 1;
    try {
      await deps.db.transaction(async (tx) => {
        const [claimed] = await tx
          .update(schema.workflowRunSteps)
          .set({
            status: 'waiting',
            startedAt: now,
            output: node.type === 'forEach' ? { items } : null,
          })
          .where(
            and(
              eq(schema.workflowRunSteps.id, step.id),
              eq(schema.workflowRunSteps.status, 'pending'),
            ),
          )
          .returning();
        if (!claimed) return;
        for (let index = 0; index < Math.min(width, items.length); index++)
          await startChild(
            deps,
            tx,
            run,
            claimed,
            node,
            index,
            items,
            childInput,
            now,
          );
      });
    } catch (error) {
      if (error instanceof EngineError) return fail('subworkflow_not_found');
      throw error;
    }
    return;
  }
  // Esperando: confere as filhas.
  const children = await deps.db
    .select()
    .from(schema.workflowRuns)
    .where(eq(schema.workflowRuns.parentStepId, step.id))
    .orderBy(asc(schema.workflowRuns.itemIndex));
  const broken = children.find(
    (c) => c.status !== 'running' && c.status !== 'succeeded',
  );
  if (broken)
    return fail(
      node.type === 'forEach' ? 'item_failed' : 'subworkflow_failed',
      {
        childRunId: broken.id,
        index: broken.itemIndex,
        errorCode: broken.errorCode,
      },
    );
  if (node.type === 'subworkflow') {
    const child = children[0];
    if (child?.status === 'succeeded')
      await completeStep(
        deps,
        step.id,
        ['waiting'],
        { status: 'succeeded', output: await runResult(deps.db, child.id) },
        now,
      );
    return;
  }
  const items = (step.output as { items?: unknown[] } | null)?.items ?? [];
  const done = children.filter((c) => c.status === 'succeeded');
  if (done.length === items.length) {
    const results = [];
    for (const child of done) results.push(await runResult(deps.db, child.id));
    await completeStep(
      deps,
      step.id,
      ['waiting'],
      { status: 'succeeded', output: { results } },
      now,
    );
    return;
  }
  let running = children.length - done.length;
  let next = children.length;
  if (running >= node.concurrency || next >= items.length) return;
  await deps.db.transaction(async (tx) => {
    while (running < node.concurrency && next < items.length) {
      await startChild(deps, tx, run, step, node, next, items, {}, now);
      running++;
      next++;
    }
  });
}

async function startChild(
  deps: Deps,
  tx: Tx,
  run: RunRow,
  step: StepRow,
  node: WorkflowSubworkflowNode | WorkflowForEachNode,
  index: number,
  items: unknown[],
  childInput: Record<string, unknown>,
  now: Date,
) {
  const child = await startRunTx(
    deps,
    tx,
    {
      orgId: run.orgId,
      workflowId: node.workflowId,
      triggerKind: 'subworkflow',
      input:
        node.type === 'forEach'
          ? { item: items[index] ?? null, index }
          : childInput,
      parentStepId: step.id,
      depth: run.depth + 1,
      itemIndex: index,
      rehearsal: run.rehearsal,
    },
    now,
  );
  // Filha pulada pelo limite diário já terminou: acorda o pai para ele falhar.
  if (child && child.status !== 'running')
    await enqueueStep(deps, tx, step.id, `child:${child.id}`);
}

// ---------------------------------------------------------------- GUI-68: Aprovação humana e Mensagem

const approvalTimeoutMs = (node: WorkflowApprovalNode) =>
  (node.timeoutSeconds ?? WORKFLOW_APPROVAL_DEFAULT_SECONDS) * 1000;

/** Passo de Aprovação: fica `waiting` com o pedido em `output.approval` até decidirem ou vencer o prazo. */
async function runApprovalStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: WorkflowApprovalNode,
  now: Date,
) {
  if (run.rehearsal && (step.status === 'pending' || step.status === 'waiting'))
    return rehearseStep(
      deps,
      run,
      step,
      {
        tool: 'approval',
        summary: `Pediria aprovação: ${node.title}`,
        input: { title: node.title },
        output: { rehearsal: true, decision: 'approved' },
        branch: 'approved',
      },
      now,
    );
  if (step.status === 'pending') {
    let detail: string | null = null;
    try {
      if (node.detail)
        detail = renderWorkflowTemplate(node.detail, {
          ...(await runData(deps.db, run)),
          step: { input: step.input },
        });
    } catch {
      await completeStep(
        deps,
        step.id,
        ['pending'],
        { status: 'failed', errorCode: 'expression_error' },
        now,
      );
      return;
    }
    const expiresAt = new Date(now.getTime() + approvalTimeoutMs(node));
    await deps.db.transaction(async (tx) => {
      const rows = await tx
        .update(schema.workflowRunSteps)
        .set({
          status: 'waiting',
          startedAt: now,
          waitUntil: expiresAt,
          output: {
            approval: {
              title: node.title,
              detail,
              expiresAt: expiresAt.toISOString(),
            },
          },
        })
        .where(
          and(
            eq(schema.workflowRunSteps.id, step.id),
            eq(schema.workflowRunSteps.status, 'pending'),
          ),
        )
        .returning();
      if (rows.length)
        await enqueueStep(deps, tx, step.id, 'expire', expiresAt);
    });
    return;
  }
  if (step.status !== 'waiting' || !step.waitUntil || step.waitUntil > now)
    return;
  await completeStep(
    deps,
    step.id,
    ['waiting'],
    {
      status: 'succeeded',
      output: {
        decision: 'expired',
        decidedByMemberId: null,
        decidedAt: step.waitUntil.toISOString(),
      },
      branch: 'denied',
    },
    now,
  );
}

export type WorkflowApprovalDecision = {
  orgId: string;
  approvalId: string;
  member: { id: string; role: string };
  decision: 'approve' | 'deny';
};

async function approvalContext(db: Db, orgId: string, stepId: string) {
  const [row] = await db
    .select({
      step: schema.workflowRunSteps,
      run: schema.workflowRuns,
      workflow: schema.workflows,
    })
    .from(schema.workflowRunSteps)
    .innerJoin(
      schema.workflowRuns,
      eq(schema.workflowRuns.id, schema.workflowRunSteps.runId),
    )
    .innerJoin(
      schema.workflows,
      eq(schema.workflows.id, schema.workflowRuns.workflowId),
    )
    .where(
      and(
        eq(schema.workflowRunSteps.id, stepId),
        eq(schema.workflowRunSteps.orgId, orgId),
      ),
    );
  if (!row) return null;
  const definition = await loadDefinition(db, row.run.versionId);
  const node = definition.nodes.find((n) => n.id === row.step.nodeId);
  return node?.type === 'approval' ? { ...row, node } : null;
}

const canDecideWorkflowApproval = (
  member: { id: string; role: string },
  workflow: WorkflowRow,
) => member.role === 'owner' || workflow.createdByMemberId === member.id;

/** Existe aprovação de workflow com esse id na org? A rota de aprovações usa para escolher o caminho. */
export async function isWorkflowApproval(
  db: Db,
  orgId: string,
  approvalId: string,
) {
  return (await approvalContext(db, orgId, approvalId)) !== null;
}

/** Decide a Aprovação humana. Quem pode: owner da org ou quem criou o workflow. */
export async function decideWorkflowApproval(
  deps: Deps,
  input: WorkflowApprovalDecision,
  now = new Date(),
) {
  const context = await approvalContext(deps.db, input.orgId, input.approvalId);
  if (!context) throw new EngineError('NotFound', 'Approval not found');
  if (!canDecideWorkflowApproval(input.member, context.workflow))
    throw new EngineError('Forbidden', 'Member cannot decide this approval');
  const { step } = context;
  const conflict = () => {
    const decision = (step.output as { decision?: string } | null)?.decision;
    return new EngineError(
      'Conflict',
      decision === 'expired' ? 'expired' : 'already_decided',
    );
  };
  if (step.status !== 'waiting' || context.run.status !== 'running')
    throw conflict();
  if (step.waitUntil && step.waitUntil <= now)
    throw new EngineError('Conflict', 'expired');
  const decision = input.decision === 'approve' ? 'approved' : 'denied';
  const output = {
    decision,
    decidedByMemberId: input.member.id,
    decidedAt: now.toISOString(),
  };
  const ok = await completeStep(
    deps,
    step.id,
    ['waiting'],
    { status: 'succeeded', output, branch: decision },
    now,
  );
  if (!ok) throw new EngineError('Conflict', 'already_decided');
  return { id: step.id, status: decision, ...output };
}

export type PendingWorkflowApproval = {
  id: string;
  title: string;
  detail: string | null;
  expiresAt: string;
  workflow: { id: string; name: string; runId: string };
};

/** Aprovações de workflow que o membro pode decidir agora (mais antigas primeiro). */
export async function listPendingWorkflowApprovals(
  db: Db,
  orgId: string,
  member: { id: string; role: string },
  now = new Date(),
): Promise<PendingWorkflowApproval[]> {
  const rows = await db
    .select({
      id: schema.workflowRunSteps.id,
      output: schema.workflowRunSteps.output,
      runId: schema.workflowRuns.id,
      workflowId: schema.workflows.id,
      workflowName: schema.workflows.name,
      createdByMemberId: schema.workflows.createdByMemberId,
    })
    .from(schema.workflowRunSteps)
    .innerJoin(
      schema.workflowRuns,
      eq(schema.workflowRuns.id, schema.workflowRunSteps.runId),
    )
    .innerJoin(
      schema.workflows,
      eq(schema.workflows.id, schema.workflowRuns.workflowId),
    )
    .where(
      and(
        eq(schema.workflowRunSteps.orgId, orgId),
        eq(schema.workflowRunSteps.status, 'waiting'),
        eq(schema.workflowRuns.status, 'running'),
        sql`(${schema.workflowRunSteps.output} -> 'approval') is not null`,
        sql`${schema.workflowRunSteps.waitUntil} > ${now.toISOString()}`,
        member.role === 'owner'
          ? undefined
          : eq(schema.workflows.createdByMemberId, member.id),
      ),
    )
    .orderBy(asc(schema.workflowRunSteps.createdAt))
    .limit(20);
  return rows.map((row) => {
    const approval = (
      row.output as {
        approval: { title: string; detail: string | null; expiresAt: string };
      }
    ).approval;
    return {
      id: row.id,
      title: approval.title,
      detail: approval.detail,
      expiresAt: approval.expiresAt,
      workflow: {
        id: row.workflowId,
        name: row.workflowName,
        runId: row.runId,
      },
    };
  });
}

/**
 * Passo de Mensagem. Reserva o passo (`pending` → `waiting`) antes de enviar, então só um entregador envia;
 * `waitUntil = agora` faz o tick retomar um passo que ficou parado no meio.
 */
async function runMessageStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: WorkflowMessageNode,
  now: Date,
) {
  const fail = (errorCode: string, from: StepStatus[] = ['pending']) =>
    completeStep(deps, step.id, from, { status: 'failed', errorCode }, now);
  if (run.rehearsal) {
    // Ensaio (GUI-53, R4): nada sai, nem na retomada.
    let text = '';
    try {
      text = renderWorkflowTemplate(node.text, {
        ...(await runData(deps.db, run)),
        step: { input: step.input },
      });
    } catch {
      if (step.status === 'pending')
        return void (await fail('expression_error'));
    }
    if (!text.trim() && step.status === 'pending')
      return void (await fail('empty_message'));
    return rehearseStep(
      deps,
      run,
      step,
      {
        tool: `message:${node.channel}`,
        summary:
          node.channel === 'whatsapp'
            ? `Enviaria no WhatsApp para ${node.to}: ${clipText(text)}`
            : `Enviaria no canal ${node.to}: ${clipText(text)}`,
        input: { channel: node.channel, to: node.to, text },
        output: { rehearsal: true, channel: node.channel, to: node.to, text },
      },
      now,
    );
  }
  if (step.status === 'waiting') {
    // Retomada: o canal interno já gravou a mensagem; o WhatsApp reenvia com a mesma chave.
    const saved = step.output as { messageId?: string } | null;
    if (node.channel === 'app' && saved?.messageId)
      await completeStep(
        deps,
        step.id,
        ['waiting'],
        { status: 'succeeded', output: saved },
        now,
      );
    else if (node.channel === 'whatsapp')
      await sendExternal(deps, run, step, node, String(step.input ?? ''), now);
    return;
  }
  let text: string;
  try {
    text = renderWorkflowTemplate(node.text, {
      ...(await runData(deps.db, run)),
      step: { input: step.input },
    });
  } catch {
    await fail('expression_error');
    return;
  }
  if (!text.trim()) return void (await fail('empty_message'));
  if (node.channel === 'app') {
    const posted = await deps.db.transaction(async (tx) => {
      const [channel] = await tx
        .select({ id: schema.channels.id })
        .from(schema.channels)
        .where(
          and(
            eq(schema.channels.id, node.to),
            eq(schema.channels.orgId, run.orgId),
            isNull(schema.channels.deletedAt),
          ),
        );
      if (!channel) return 'missing' as const;
      const messageId = newId();
      const output = { channel: 'app', to: node.to, messageId };
      const [claimed] = await tx
        .update(schema.workflowRunSteps)
        .set({ status: 'waiting', startedAt: now, waitUntil: now, output })
        .where(
          and(
            eq(schema.workflowRunSteps.id, step.id),
            eq(schema.workflowRunSteps.status, 'pending'),
          ),
        )
        .returning();
      if (!claimed) return null;
      await tx.insert(schema.messages).values({
        id: messageId,
        orgId: run.orgId,
        channelId: node.to,
        authorKind: 'system',
        body: text,
        hop: 0,
      });
      return output;
    });
    if (posted === 'missing') return void (await fail('channel_not_found'));
    if (!posted) return;
    await deps.events.publish({
      type: 'message.created',
      orgId: run.orgId,
      channelId: node.to,
      messageId: posted.messageId,
    });
    await completeStep(
      deps,
      step.id,
      ['waiting'],
      { status: 'succeeded', output: posted },
      now,
    );
    return;
  }
  if (!deps.messaging) return void (await fail('channel_unavailable'));
  // O texto fica guardado na entrada do passo reservado para a retomada reenviar o mesmo.
  const [claimed] = await deps.db
    .update(schema.workflowRunSteps)
    .set({ status: 'waiting', startedAt: now, waitUntil: now, input: text })
    .where(
      and(
        eq(schema.workflowRunSteps.id, step.id),
        eq(schema.workflowRunSteps.status, 'pending'),
      ),
    )
    .returning();
  if (!claimed) return;
  await sendExternal(deps, run, claimed, node, text, now);
}

async function sendExternal(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  node: WorkflowMessageNode,
  text: string,
  now: Date,
) {
  const fail = (errorCode: string) =>
    completeStep(
      deps,
      step.id,
      ['waiting'],
      { status: 'failed', errorCode },
      now,
    );
  if (!deps.messaging) return void (await fail('channel_unavailable'));
  let result: Awaited<ReturnType<NonNullable<Deps['messaging']>['send']>>;
  try {
    result = await deps.messaging.send({
      orgId: run.orgId,
      channel: 'whatsapp',
      to: node.to,
      text,
      dedupeKey: step.id,
    });
  } catch (error) {
    console.error('workflow message send failed', { stepId: step.id, error });
    return void (await fail('send_failed'));
  }
  if (result.status === 'blocked')
    return void (await fail('conversation_not_enabled'));
  await completeStep(
    deps,
    step.id,
    ['waiting'],
    {
      status: 'succeeded',
      output: {
        channel: 'whatsapp',
        to: node.to,
        externalId: result.externalId,
      },
    },
    now,
  );
}

const clipText = (text: string, max = 160) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Passo em ensaio (GUI-53, R4): grava a escrita uma vez e segue com a saída simulada. */
async function rehearseStep(
  deps: Deps,
  run: RunRow,
  step: StepRow,
  write: {
    tool: string;
    summary: string;
    input: unknown;
    output: unknown;
    branch?: string;
  },
  now: Date,
) {
  if (step.status === 'pending') {
    const claimed = await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.workflowRunSteps)
        .set({ status: 'waiting', startedAt: now, waitUntil: now })
        .where(
          and(
            eq(schema.workflowRunSteps.id, step.id),
            eq(schema.workflowRunSteps.status, 'pending'),
          ),
        )
        .returning({ id: schema.workflowRunSteps.id });
      if (!row) return false;
      await recordRehearsalWrite(tx, {
        orgId: run.orgId,
        source: 'workflow_node',
        tool: write.tool,
        summary: write.summary,
        input: write.input,
        workflowRunId: await rootWorkflowRunId(tx, run.id),
      });
      return true;
    });
    if (!claimed) return;
  }
  await completeStep(
    deps,
    step.id,
    ['waiting'],
    {
      status: 'succeeded',
      output: write.output,
      ...(write.branch ? { branch: write.branch } : {}),
    },
    now,
  );
}
