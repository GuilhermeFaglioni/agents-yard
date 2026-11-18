import type { Db } from '@agents-yard/db';
import { newId, schema, type TaskBlocker } from '@agents-yard/db';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { nextRunHeartbeat } from './run-transition';
import { TeamError } from './team-error';
import type {
  EngineDeps,
  EngineEvent,
  TaskDTO,
  TaskEventDTO,
  TaskEventKind,
  TaskStatus,
} from './types';
import { EngineError } from './types';

type TaskPublishEvent = Extract<
  EngineEvent,
  { type: 'message.created' | 'run.updated' | 'task.updated' | 'task.event' }
>;
type TaskEventPublisher = {
  publish(event: TaskPublishEvent): void | Promise<void>;
};

export type TaskDraft = {
  title: string;
  description?: string;
  criteria: string[];
};

export type ValidatedTaskDraft = {
  title: string;
  description: string;
  criteria: string[];
};

export type TaskEdit = {
  title?: string;
  description?: string;
  criteria?: { id?: string; text: string }[];
};

type ValidatedTaskEdit = {
  title?: string;
  description?: string;
  criteria?: { id?: string; text: string }[];
};

/** Validate user-controlled task fields without assigning server-owned IDs. */
export function validateTaskDraft(input: TaskDraft): ValidatedTaskDraft {
  const title = input.title.trim();
  const description = input.description ?? '';
  if (title.length < 1 || title.length > 200)
    throw new EngineError('ValidationError', 'Title must be 1–200 characters');
  if (description.length > 20_000)
    throw new EngineError(
      'ValidationError',
      'Description must be at most 20000 characters',
    );
  if (!Array.isArray(input.criteria) || input.criteria.length < 1)
    throw new EngineError(
      'ValidationError',
      'At least one acceptance criterion is required',
    );
  if (input.criteria.length > 20)
    throw new EngineError(
      'ValidationError',
      'At most 20 acceptance criteria are allowed',
    );
  const criteria = input.criteria.map((criterion) => criterion.trim());
  if (
    criteria.some((criterion) => criterion.length < 1 || criterion.length > 500)
  )
    throw new EngineError(
      'ValidationError',
      'Each acceptance criterion must be 1–500 characters',
    );
  return { title, description, criteria };
}

export function validateTaskEdit(input: TaskEdit): ValidatedTaskEdit {
  if (!input || Object.keys(input).length === 0)
    throw new EngineError(
      'ValidationError',
      'At least one task field is required',
    );
  const edit: ValidatedTaskEdit = {};
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (title.length < 1 || title.length > 200)
      throw new EngineError(
        'ValidationError',
        'Title must be 1–200 characters',
      );
    edit.title = title;
  }
  if (input.description !== undefined) {
    if (input.description.length > 20_000)
      throw new EngineError(
        'ValidationError',
        'Description must be at most 20000 characters',
      );
    edit.description = input.description;
  }
  if (input.criteria !== undefined) {
    if (!Array.isArray(input.criteria) || input.criteria.length < 1)
      throw new EngineError(
        'ValidationError',
        'At least one acceptance criterion is required',
      );
    if (input.criteria.length > 20)
      throw new EngineError(
        'ValidationError',
        'At most 20 acceptance criteria are allowed',
      );
    const ids = input.criteria.flatMap((criterion) =>
      criterion.id === undefined ? [] : [criterion.id],
    );
    if (ids.some((id) => !id.trim()) || new Set(ids).size !== ids.length)
      throw new EngineError(
        'ValidationError',
        'Criterion IDs must be non-empty and unique',
      );
    const criteria = input.criteria.map((criterion) => ({
      ...(criterion.id !== undefined ? { id: criterion.id } : {}),
      text: criterion.text.trim(),
    }));
    if (
      criteria.some(
        (criterion) => criterion.text.length < 1 || criterion.text.length > 500,
      )
    )
      throw new EngineError(
        'ValidationError',
        'Each acceptance criterion must be 1–500 characters',
      );
    edit.criteria = criteria;
  }
  return edit;
}

type TaskActor =
  | { kind: 'member'; id: string }
  | { kind: 'agent'; id: string }
  | { kind: 'system' };

function actorColumns(actor: TaskActor) {
  return {
    actorMemberId: actor.kind === 'member' ? actor.id : null,
    actorAgentId: actor.kind === 'agent' ? actor.id : null,
  };
}

export async function insertTaskEvent(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  input: {
    taskId: string;
    orgId: string;
    kind: TaskEventKind;
    actor: TaskActor;
    data: unknown;
  },
) {
  const [last] = await tx
    .select({ seq: sql<number>`coalesce(max(${schema.taskEvents.seq}), 0)` })
    .from(schema.taskEvents)
    .where(eq(schema.taskEvents.taskId, input.taskId));
  const [event] = await tx
    .insert(schema.taskEvents)
    .values({
      id: newId(),
      taskId: input.taskId,
      orgId: input.orgId,
      seq: (last?.seq ?? 0) + 1,
      kind: input.kind,
      ...actorColumns(input.actor),
      data: input.data,
    })
    .returning({ id: schema.taskEvents.id });
  if (!event) throw new Error('Task event was not created');
  return event.id;
}

async function taskEventReferences(
  events: EngineDeps['events'],
  task: { id: string; orgId: string; channelId: string },
  eventIds: string[],
) {
  for (const eventId of eventIds)
    await events.publish({
      type: 'task.event',
      orgId: task.orgId,
      channelId: task.channelId,
      taskId: task.id,
      eventId,
    });
}

export async function publishTaskChanges(
  events: TaskEventPublisher,
  task: { id: string; orgId: string; channelId: string },
  eventIds: string[],
  {
    runIds = [],
    messageIds = [],
  }: { runIds?: string[]; messageIds?: string[] } = {},
) {
  await events.publish({
    type: 'task.updated',
    orgId: task.orgId,
    channelId: task.channelId,
    taskId: task.id,
  });
  await taskEventReferences(events, task, eventIds);
  for (const messageId of messageIds)
    await events.publish({
      type: 'message.created',
      orgId: task.orgId,
      channelId: task.channelId,
      messageId,
    });
  for (const runId of runIds)
    await events.publish({
      type: 'run.updated',
      orgId: task.orgId,
      channelId: task.channelId,
      runId,
    });
}

export async function remindOrBlockTaskRun(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  run: typeof schema.agentRuns.$inferSelect,
  clock: () => Date,
) {
  if (!run.taskId || (run.reason !== 'task' && run.reason !== 'verify'))
    return null;
  const [task] = await tx
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, run.taskId));
  const expectedStatus = run.reason === 'task' ? 'in_progress' : 'in_review';
  if (!task || task.status !== expectedStatus) return null;
  if (task.reminders < 1) {
    const [updated] = await tx
      .update(schema.tasks)
      .set({ reminders: task.reminders + 1, updatedAt: clock() })
      .where(
        and(
          eq(schema.tasks.id, task.id),
          eq(schema.tasks.status, expectedStatus),
          eq(schema.tasks.reminders, task.reminders),
        ),
      )
      .returning();
    if (!updated) return null;
    const eventId = await insertTaskEvent(tx, {
      taskId: task.id,
      orgId: task.orgId,
      kind: 'reminded',
      actor: { kind: 'system' },
      data: { runId: run.id, reason: run.reason },
    });
    return { task: updated, eventId, action: 'reminded' as const };
  }
  const code = run.reason === 'task' ? 'no_completion' : 'no_verdict';
  const reason =
    run.reason === 'task'
      ? 'O agente terminou sem concluir nem reportar impedimento.'
      : 'O verificador terminou sem aprovar nem reprovar.';
  const blocker: TaskBlocker = { by: 'system', code, reason, needs: '' };
  const [updated] = await tx
    .update(schema.tasks)
    .set({ status: 'blocked', blocker, updatedAt: clock() })
    .where(
      and(
        eq(schema.tasks.id, task.id),
        eq(schema.tasks.status, expectedStatus),
        eq(schema.tasks.reminders, task.reminders),
      ),
    )
    .returning();
  if (!updated) return null;
  const eventId = await insertTaskEvent(tx, {
    taskId: task.id,
    orgId: task.orgId,
    kind: 'blocked',
    actor: { kind: 'system' },
    data: blocker,
  });
  return { task: updated, eventId, action: 'blocked' as const };
}

export async function blockTaskForRunFailure(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  run: typeof schema.agentRuns.$inferSelect,
  errorCode: string,
  clock: () => Date,
) {
  if (!run.taskId || (run.reason !== 'task' && run.reason !== 'verify'))
    return null;
  const [task] = await tx
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, run.taskId));
  const expectedStatus = run.reason === 'task' ? 'in_progress' : 'in_review';
  if (!task || task.status !== expectedStatus) return null;
  const blocker: TaskBlocker = {
    by: 'system',
    code: 'run_failed',
    reason: errorCode,
    needs: '',
  };
  const [updated] = await tx
    .update(schema.tasks)
    .set({ status: 'blocked', blocker, updatedAt: clock() })
    .where(
      and(
        eq(schema.tasks.id, task.id),
        eq(schema.tasks.status, expectedStatus),
      ),
    )
    .returning();
  if (!updated) return null;
  const eventId = await insertTaskEvent(tx, {
    taskId: task.id,
    orgId: task.orgId,
    kind: 'blocked',
    actor: { kind: 'system' },
    data: blocker,
  });
  return { task: updated, eventId };
}

async function findTask(db: Db, orgId: string, taskId: string) {
  const [task] = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId)));
  if (!task) throw new TeamError(404, 'not_found', 'Task not found');
  return task;
}

export async function loadTask(
  db: Db,
  orgId: string,
  taskId: string,
): Promise<TaskDTO> {
  const task = await findTask(db, orgId, taskId);
  const [assignee, verifier, memberCreator, agentCreator] = await Promise.all([
    db
      .select({
        id: schema.agents.id,
        handle: schema.agents.handle,
        name: schema.agents.name,
      })
      .from(schema.agents)
      .where(eq(schema.agents.id, task.assigneeAgentId))
      .then((rows) => rows[0]),
    db
      .select({
        id: schema.agents.id,
        handle: schema.agents.handle,
        name: schema.agents.name,
      })
      .from(schema.agents)
      .where(eq(schema.agents.id, task.verifierAgentId))
      .then((rows) => rows[0]),
    task.createdByMemberId
      ? db
          .select({ id: schema.members.id, name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
          .where(eq(schema.members.id, task.createdByMemberId))
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
    task.createdByAgentId
      ? db
          .select({ id: schema.agents.id, name: schema.agents.name })
          .from(schema.agents)
          .where(eq(schema.agents.id, task.createdByAgentId))
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);
  if (!assignee || !verifier)
    throw new TeamError(404, 'not_found', 'Task agent not found');
  const createdBy = memberCreator
    ? {
        kind: 'member' as const,
        id: memberCreator.id,
        name: memberCreator.name,
      }
    : agentCreator
      ? { kind: 'agent' as const, id: agentCreator.id, name: agentCreator.name }
      : null;
  if (!createdBy)
    throw new TeamError(404, 'not_found', 'Task creator not found');
  return {
    id: task.id,
    channelId: task.channelId,
    title: task.title,
    description: task.description,
    criteria: task.criteria,
    status: task.status as TaskStatus,
    assignee,
    verifier,
    createdBy,
    sourceMessageId: task.sourceMessageId,
    parentTaskId: task.parentTaskId,
    rootTaskId: task.rootTaskId,
    blocker: task.blocker as TaskBlocker | null,
    attempts: task.attempts,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    completedAt: task.completedAt?.toISOString() ?? null,
  };
}

export async function loadTaskEvents(
  db: Db,
  orgId: string,
  taskId: string,
): Promise<TaskEventDTO[]> {
  await findTask(db, orgId, taskId);
  const rows = await db
    .select()
    .from(schema.taskEvents)
    .where(eq(schema.taskEvents.taskId, taskId))
    .orderBy(asc(schema.taskEvents.seq));
  return Promise.all(
    rows.map(async (row) => {
      let actor: TaskEventDTO['actor'];
      if (row.actorMemberId) {
        const [member] = await db
          .select({ id: schema.members.id, name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
          .where(eq(schema.members.id, row.actorMemberId));
        actor = member
          ? { kind: 'member', id: member.id, name: member.name }
          : { kind: 'system' };
      } else if (row.actorAgentId) {
        const [agent] = await db
          .select({ id: schema.agents.id, name: schema.agents.name })
          .from(schema.agents)
          .where(eq(schema.agents.id, row.actorAgentId));
        actor = agent
          ? { kind: 'agent', id: agent.id, name: agent.name }
          : { kind: 'system' };
      } else actor = { kind: 'system' };
      return {
        id: row.id,
        taskId: row.taskId,
        seq: row.seq,
        kind: row.kind as TaskEventKind,
        actor,
        data: row.data,
        createdAt: row.createdAt.toISOString(),
      };
    }),
  );
}

export async function loadTaskEvent(
  db: Db,
  orgId: string,
  taskId: string,
  eventId: string,
): Promise<TaskEventDTO> {
  const events = await loadTaskEvents(db, orgId, taskId);
  const event = events.find(({ id }) => id === eventId);
  if (!event) throw new TeamError(404, 'not_found', 'Task event not found');
  return event;
}

export async function listTasks(
  db: Db,
  input: {
    orgId: string;
    channelId?: string;
    memberId?: string;
    status?: TaskStatus;
    mineMemberId?: string;
  },
): Promise<TaskDTO[]> {
  const conditions = [eq(schema.tasks.orgId, input.orgId)];
  if (input.channelId)
    conditions.push(eq(schema.tasks.channelId, input.channelId));
  if (input.status) conditions.push(eq(schema.tasks.status, input.status));
  if (input.mineMemberId) {
    conditions.push(eq(schema.tasks.createdByMemberId, input.mineMemberId));
    conditions.push(inArray(schema.tasks.status, ['blocked', 'in_review']));
  }
  const rows = input.memberId
    ? await db
        .selectDistinct({
          id: schema.tasks.id,
          updatedAt: schema.tasks.updatedAt,
        })
        .from(schema.tasks)
        .innerJoin(
          schema.channelMembers,
          and(
            eq(schema.channelMembers.channelId, schema.tasks.channelId),
            eq(schema.channelMembers.memberId, input.memberId),
          ),
        )
        .where(and(...conditions))
        .orderBy(desc(schema.tasks.updatedAt), desc(schema.tasks.id))
    : await db
        .select({
          id: schema.tasks.id,
          updatedAt: schema.tasks.updatedAt,
        })
        .from(schema.tasks)
        .where(and(...conditions))
        .orderBy(desc(schema.tasks.updatedAt), desc(schema.tasks.id));
  return Promise.all(rows.map(({ id }) => loadTask(db, input.orgId, id)));
}

export async function createTask(
  deps: {
    db: Db;
    queue: EngineDeps['queue'];
    events: TaskEventPublisher;
  },
  input: {
    orgId: string;
    channelId: string;
    author:
      | { kind: 'member'; memberId: string }
      | { kind: 'agent'; agentId: string };
    title: string;
    description?: string;
    criteria: string[];
    assigneeAgentId: string;
    verifierAgentId?: string;
    sourceMessageId?: string;
    parentTaskId?: string;
  },
): Promise<TaskDTO> {
  const draft = validateTaskDraft(input);
  const actor: TaskActor =
    input.author.kind === 'member'
      ? { kind: 'member', id: input.author.memberId }
      : { kind: 'agent', id: input.author.agentId };
  const result = await deps.db.transaction(async (tx) => {
    const authorMembership = await tx
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.orgId, input.orgId),
          eq(schema.channelMembers.channelId, input.channelId),
          input.author.kind === 'member'
            ? eq(schema.channelMembers.memberId, input.author.memberId)
            : eq(schema.channelMembers.agentId, input.author.agentId),
        ),
      );
    if (!authorMembership.length)
      throw new TeamError(
        403,
        'not_channel_member',
        'Author is not a channel member',
      );

    const channelAgents = await tx
      .select({ id: schema.agents.id, role: schema.agents.role })
      .from(schema.agents)
      .innerJoin(
        schema.channelMembers,
        eq(schema.channelMembers.agentId, schema.agents.id),
      )
      .where(
        and(
          eq(schema.agents.orgId, input.orgId),
          eq(schema.channelMembers.orgId, input.orgId),
          eq(schema.channelMembers.channelId, input.channelId),
          isNull(schema.agents.deletedAt),
        ),
      );
    const channelAgentIds = new Set(channelAgents.map(({ id }) => id));
    if (!channelAgentIds.has(input.assigneeAgentId))
      throw new TeamError(
        400,
        'agent_not_in_channel',
        'Assignee is not an active member of this channel',
      );

    let verifierAgentId = input.verifierAgentId;
    if (!verifierAgentId) {
      const [bot] = await tx
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .innerJoin(
          schema.channelMembers,
          eq(schema.channelMembers.agentId, schema.agents.id),
        )
        .where(
          and(
            eq(schema.agents.orgId, input.orgId),
            eq(schema.agents.role, 'workspace_bot'),
            isNull(schema.agents.deletedAt),
            eq(schema.channelMembers.orgId, input.orgId),
            eq(schema.channelMembers.channelId, input.channelId),
          ),
        );
      verifierAgentId = bot?.id;
    }
    if (!verifierAgentId || !channelAgentIds.has(verifierAgentId))
      throw new TeamError(
        400,
        'agent_not_in_channel',
        'Verifier is not an active member of this channel',
      );

    if (input.sourceMessageId) {
      const [source] = await tx
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.id, input.sourceMessageId),
            eq(schema.messages.orgId, input.orgId),
            eq(schema.messages.channelId, input.channelId),
          ),
        );
      if (!source)
        throw new EngineError(
          'ValidationError',
          'Source message is not in this channel',
        );
    }

    let parentTask: typeof schema.tasks.$inferSelect | undefined;
    let rootTaskId: string | null = null;
    if (input.parentTaskId) {
      const [parentCandidate] = await tx
        .select()
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.id, input.parentTaskId),
            eq(schema.tasks.orgId, input.orgId),
            eq(schema.tasks.channelId, input.channelId),
          ),
        );
      if (!parentCandidate)
        throw new TeamError(404, 'not_found', 'Parent task not found');
      rootTaskId = parentCandidate.rootTaskId ?? parentCandidate.id;
      const lockIds = [...new Set([rootTaskId, parentCandidate.id])].sort();
      const lockedTasks = await tx
        .select()
        .from(schema.tasks)
        .where(inArray(schema.tasks.id, lockIds))
        .orderBy(asc(schema.tasks.id))
        .for('update');
      parentTask = lockedTasks.find(({ id }) => id === parentCandidate.id);
      if (!parentTask || !lockedTasks.some(({ id }) => id === rootTaskId))
        throw new TeamError(404, 'not_found', 'Parent task not found');
      if (
        !['open', 'in_progress', 'in_review', 'blocked'].includes(
          parentTask.status,
        )
      )
        throw new TeamError(409, 'task_closed', 'Parent task is closed');
      let depth = 0;
      let ancestor = parentTask;
      while (ancestor.parentTaskId) {
        depth++;
        const [nextAncestor] = await tx
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.id, ancestor.parentTaskId));
        if (!nextAncestor)
          throw new TeamError(
            409,
            'task_parent',
            'Parent task chain is invalid',
          );
        ancestor = nextAncestor;
      }
      if (depth + 1 > 3)
        throw new EngineError(
          'ValidationError',
          'Task nesting limit is 3 levels',
        );
      const openTasks = await tx
        .select({ id: schema.tasks.id })
        .from(schema.tasks)
        .where(
          and(
            or(
              eq(schema.tasks.id, rootTaskId),
              eq(schema.tasks.rootTaskId, rootTaskId),
            ),
            inArray(schema.tasks.status, [
              'open',
              'in_progress',
              'in_review',
              'blocked',
            ]),
          ),
        );
      if (openTasks.length >= 10)
        throw new EngineError(
          'ValidationError',
          'A task root can have at most 10 open tasks',
        );
    }

    const taskId = newId();
    const eventIds: string[] = [];
    const [task] = await tx
      .insert(schema.tasks)
      .values({
        id: taskId,
        orgId: input.orgId,
        channelId: input.channelId,
        title: draft.title,
        description: draft.description,
        criteria: draft.criteria.map((text) => ({ id: newId(), text })),
        assigneeAgentId: input.assigneeAgentId,
        verifierAgentId,
        createdByMemberId:
          input.author.kind === 'member' ? input.author.memberId : null,
        createdByAgentId:
          input.author.kind === 'agent' ? input.author.agentId : null,
        sourceMessageId: input.sourceMessageId ?? null,
        parentTaskId: parentTask?.id ?? null,
        rootTaskId: parentTask ? rootTaskId : null,
        status: 'open',
      })
      .returning();
    if (!task) throw new Error('Task was not created');
    const [lockedTask] = await tx
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .for('update');
    if (!lockedTask) throw new Error('Created task disappeared');
    eventIds.push(
      await insertTaskEvent(tx, {
        taskId,
        orgId: input.orgId,
        kind: 'created',
        actor,
        data: { title: draft.title },
      }),
    );
    const anchorId = newId();
    await tx.insert(schema.messages).values({
      id: anchorId,
      orgId: input.orgId,
      channelId: input.channelId,
      authorKind: 'system',
      body: `Tarefa: ${draft.title}`,
      hop: 0,
      taskId,
    });
    const runId = newId();
    await tx.insert(schema.agentRuns).values({
      id: runId,
      orgId: input.orgId,
      agentId: input.assigneeAgentId,
      channelId: input.channelId,
      triggerMessageId: anchorId,
      status: 'queued',
      turnSeq: 1,
      hop: 0,
      reason: 'task',
      taskId,
      transcript: { version: 1, turns: [] },
    });
    const [started] = await tx
      .update(schema.tasks)
      .set({ status: 'in_progress', updatedAt: new Date() })
      .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.status, 'open')))
      .returning({ id: schema.tasks.id });
    if (!started)
      throw new TeamError(409, 'task_closed', 'Task could not be started');
    await deps.queue.enqueue(tx, {
      name: 'agent_run.execute',
      payload: { runId },
      jobKey: `run:${runId}:1`,
      priority: 0,
    });
    eventIds.push(
      await insertTaskEvent(tx, {
        taskId,
        orgId: input.orgId,
        kind: 'started',
        actor: { kind: 'system' },
        data: { runId },
      }),
    );
    return { taskId, runId, anchorId, eventIds };
  });

  const task = await loadTask(deps.db, input.orgId, result.taskId);
  await publishTaskChanges(
    deps.events,
    { id: task.id, orgId: input.orgId, channelId: task.channelId },
    result.eventIds,
    { runIds: [result.runId], messageIds: [result.anchorId] },
  );
  return task;
}

export async function completeTask(
  deps: {
    db: Db;
    events: TaskEventPublisher;
    clock?: () => Date;
  },
  input: {
    orgId: string;
    runId: string;
    agentId: string;
    turnSeq: number;
    summary: string;
    evidence: { criterionId: string; text: string }[];
  },
) {
  const summary = input.summary.trim();
  if (!summary || summary.length > 4_000)
    throw new EngineError(
      'ValidationError',
      'Summary must be 1–4000 characters',
    );
  if (!Array.isArray(input.evidence) || input.evidence.length > 20)
    throw new EngineError('ValidationError', 'Invalid evidence');
  for (const evidence of input.evidence)
    if (
      !evidence ||
      typeof evidence.criterionId !== 'string' ||
      !evidence.criterionId.trim() ||
      typeof evidence.text !== 'string' ||
      !evidence.text.trim() ||
      evidence.text.length > 4_000
    )
      throw new EngineError('ValidationError', 'Invalid evidence');

  const clock = deps.clock ?? (() => new Date());
  const result = await deps.db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ taskId: schema.agentRuns.taskId })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, input.runId),
          eq(schema.agentRuns.orgId, input.orgId),
          eq(schema.agentRuns.agentId, input.agentId),
        ),
      );
    if (!candidate?.taskId)
      throw new TeamError(409, 'task_context', 'Run is not linked to a task');
    const [task] = await tx
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.id, candidate.taskId),
          eq(schema.tasks.orgId, input.orgId),
        ),
      )
      .for('update');
    if (!task) throw new TeamError(404, 'not_found', 'Task not found');
    const [run] = await tx
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, input.runId))
      .for('update');
    if (
      run?.status !== 'running' ||
      run.turnSeq !== input.turnSeq ||
      run.reason !== 'task' ||
      run.taskId !== task.id ||
      task.assigneeAgentId !== input.agentId
    )
      throw new TeamError(
        409,
        'task_context',
        'complete_task is only available to the active task assignee',
      );
    if (task.status !== 'in_progress')
      throw new TeamError(409, 'task_closed', 'Task is not in progress');

    const criterionIds = task.criteria.map(({ id }) => id);
    const evidenceIds = input.evidence.map(({ criterionId }) => criterionId);
    if (
      new Set(evidenceIds).size !== evidenceIds.length ||
      evidenceIds.some((id) => !criterionIds.includes(id))
    )
      throw new EngineError(
        'ValidationError',
        'Evidence contains a duplicate or unknown criterion',
      );
    const missing = criterionIds.filter((id) => !evidenceIds.includes(id));
    if (missing.length)
      throw new EngineError(
        'ValidationError',
        `Critérios sem evidência: ${missing.join(', ')}`,
      );

    const [updated] = await tx
      .update(schema.tasks)
      .set({ status: 'in_review', updatedAt: clock() })
      .where(
        and(
          eq(schema.tasks.id, task.id),
          eq(schema.tasks.status, 'in_progress'),
        ),
      )
      .returning();
    if (!updated)
      throw new TeamError(409, 'task_closed', 'Task is not in progress');
    const eventId = await insertTaskEvent(tx, {
      taskId: task.id,
      orgId: task.orgId,
      kind: 'submitted',
      actor: { kind: 'agent', id: input.agentId },
      data: { summary, evidence: input.evidence },
    });
    return { task, eventId };
  });
  await publishTaskChanges(
    deps.events,
    {
      id: result.task.id,
      orgId: result.task.orgId,
      channelId: result.task.channelId,
    },
    [result.eventId],
  );
}

type TaskRunInput = {
  orgId: string;
  runId: string;
  agentId: string;
  turnSeq: number;
};

async function lockTaskRun(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  input: TaskRunInput,
  reason: 'task' | 'verify',
) {
  const [candidate] = await tx
    .select({ taskId: schema.agentRuns.taskId })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.id, input.runId),
        eq(schema.agentRuns.orgId, input.orgId),
        eq(schema.agentRuns.agentId, input.agentId),
      ),
    );
  if (!candidate?.taskId)
    throw new TeamError(409, 'task_context', 'Run is not linked to a task');
  const [task] = await tx
    .select()
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.id, candidate.taskId),
        eq(schema.tasks.orgId, input.orgId),
      ),
    )
    .for('update');
  if (!task) throw new TeamError(404, 'not_found', 'Task not found');
  const [run] = await tx
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, input.runId))
    .for('update');
  if (
    run?.status !== 'running' ||
    run.turnSeq !== input.turnSeq ||
    run.reason !== reason ||
    run.taskId !== task.id ||
    (reason === 'task' && task.assigneeAgentId !== input.agentId) ||
    (reason === 'verify' && task.verifierAgentId !== input.agentId)
  )
    throw new TeamError(
      409,
      'task_context',
      `Tool is only available to the active ${reason} agent`,
    );
  return { task, run };
}

export async function reportTaskBlocker(
  deps: { db: Db; events: TaskEventPublisher; clock?: () => Date },
  input: TaskRunInput & { reason: string; needs: string },
) {
  const reason = input.reason.trim();
  const needs = input.needs.trim();
  if (!reason || reason.length > 4_000 || !needs || needs.length > 4_000)
    throw new EngineError(
      'ValidationError',
      'Reason and needs must each be 1–4000 characters',
    );
  const clock = deps.clock ?? (() => new Date());
  const result = await deps.db.transaction(async (tx) => {
    const { task } = await lockTaskRun(tx, input, 'task');
    if (task.status !== 'in_progress')
      throw new TeamError(409, 'task_closed', 'Task is not in progress');
    const blocker = { reason, needs, by: 'agent' as const };
    const [updated] = await tx
      .update(schema.tasks)
      .set({ status: 'blocked', blocker, updatedAt: clock() })
      .where(
        and(
          eq(schema.tasks.id, task.id),
          eq(schema.tasks.status, 'in_progress'),
        ),
      )
      .returning();
    if (!updated)
      throw new TeamError(409, 'task_closed', 'Task is not in progress');
    const eventId = await insertTaskEvent(tx, {
      taskId: task.id,
      orgId: task.orgId,
      kind: 'blocked',
      actor: { kind: 'agent', id: input.agentId },
      data: blocker,
    });
    return { task, eventId };
  });
  await publishTaskChanges(
    deps.events,
    {
      id: result.task.id,
      orgId: result.task.orgId,
      channelId: result.task.channelId,
    },
    [result.eventId],
  );
}

export async function approveTask(
  deps: { db: Db; events: TaskEventPublisher; clock?: () => Date },
  input: TaskRunInput & { note?: string },
) {
  const note = input.note?.trim() ?? '';
  if (note.length > 4_000)
    throw new EngineError(
      'ValidationError',
      'Note must be at most 4000 characters',
    );
  const clock = deps.clock ?? (() => new Date());
  const result = await deps.db.transaction(async (tx) => {
    const { task } = await lockTaskRun(tx, input, 'verify');
    if (task.status !== 'in_review')
      throw new TeamError(409, 'task_closed', 'Task is not in review');
    const [updated] = await tx
      .update(schema.tasks)
      .set({ status: 'done', completedAt: clock(), updatedAt: clock() })
      .where(
        and(eq(schema.tasks.id, task.id), eq(schema.tasks.status, 'in_review')),
      )
      .returning();
    if (!updated)
      throw new TeamError(409, 'task_closed', 'Task is not in review');
    const eventId = await insertTaskEvent(tx, {
      taskId: task.id,
      orgId: task.orgId,
      kind: 'approved',
      actor: { kind: 'agent', id: input.agentId },
      data: note ? { note } : {},
    });
    return { task, eventId };
  });
  await publishTaskChanges(
    deps.events,
    {
      id: result.task.id,
      orgId: result.task.orgId,
      channelId: result.task.channelId,
    },
    [result.eventId],
  );
}

export async function rejectTask(
  deps: {
    db: Db;
    queue: EngineDeps['queue'];
    events: TaskEventPublisher;
    clock?: () => Date;
  },
  input: TaskRunInput & { reason: string; failed: string[] },
) {
  const reason = input.reason.trim();
  if (!reason || reason.length > 4_000)
    throw new EngineError(
      'ValidationError',
      'Reason must be 1–4000 characters',
    );
  if (
    !Array.isArray(input.failed) ||
    input.failed.length < 1 ||
    input.failed.length > 20 ||
    input.failed.some((id) => typeof id !== 'string' || !id.trim()) ||
    new Set(input.failed).size !== input.failed.length
  )
    throw new EngineError(
      'ValidationError',
      'At least one failed criterion is required',
    );
  const clock = deps.clock ?? (() => new Date());
  const result = await deps.db.transaction(async (tx) => {
    const { task } = await lockTaskRun(tx, input, 'verify');
    if (task.status !== 'in_review')
      throw new TeamError(409, 'task_closed', 'Task is not in review');
    const criterionIds = task.criteria.map(({ id }) => id);
    if (input.failed.some((id) => !criterionIds.includes(id)))
      throw new EngineError(
        'ValidationError',
        'Failed contains an unknown criterion',
      );
    const attempts = task.attempts + 1;
    const blocked = attempts >= 3;
    const blocker = blocked
      ? {
          reason,
          needs: '',
          by: 'system' as const,
          code: 'too_many_rejections',
        }
      : null;
    const [updated] = await tx
      .update(schema.tasks)
      .set({
        status: blocked ? 'blocked' : 'in_progress',
        attempts,
        reminders: 0,
        blocker,
        updatedAt: clock(),
      })
      .where(
        and(eq(schema.tasks.id, task.id), eq(schema.tasks.status, 'in_review')),
      )
      .returning();
    if (!updated)
      throw new TeamError(409, 'task_closed', 'Task is not in review');
    const eventIds = [
      await insertTaskEvent(tx, {
        taskId: task.id,
        orgId: task.orgId,
        kind: 'rejected',
        actor: { kind: 'agent', id: input.agentId },
        data: { reason, failed: input.failed },
      }),
    ];
    if (blocked) {
      eventIds.push(
        await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: task.orgId,
          kind: 'blocked',
          actor: { kind: 'system' },
          data: blocker,
        }),
      );
    }
    return { task, eventIds, blocked };
  });
  await publishTaskChanges(
    deps.events,
    {
      id: result.task.id,
      orgId: result.task.orgId,
      channelId: result.task.channelId,
    },
    result.eventIds,
  );
  return { blocked: result.blocked };
}

const activeRunStatuses = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'waiting_agents',
] as const;

async function enqueueTaskRun(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  deps: Pick<EngineDeps, 'queue'>,
  task: typeof schema.tasks.$inferSelect,
) {
  const [latestRun] = await tx
    .select({ brainSessionId: schema.agentRuns.brainSessionId })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.taskId, task.id),
        eq(schema.agentRuns.agentId, task.assigneeAgentId),
        eq(schema.agentRuns.reason, 'task'),
      ),
    )
    .orderBy(desc(schema.agentRuns.createdAt), desc(schema.agentRuns.id))
    .limit(1)
    .for('update');
  const [anchor] = await tx
    .select({ id: schema.messages.id })
    .from(schema.messages)
    .where(eq(schema.messages.taskId, task.id))
    .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
    .limit(1)
    .for('update');
  if (!anchor) throw new TeamError(404, 'not_found', 'Task anchor not found');
  const runId = newId();
  await tx.insert(schema.agentRuns).values({
    id: runId,
    orgId: task.orgId,
    agentId: task.assigneeAgentId,
    channelId: task.channelId,
    triggerMessageId: anchor.id,
    status: 'queued',
    turnSeq: 1,
    hop: 0,
    reason: 'task',
    taskId: task.id,
    brainSessionId: latestRun?.brainSessionId ?? null,
    transcript: { version: 1, turns: [] },
  });
  await deps.queue.enqueue(tx, {
    name: 'agent_run.execute',
    payload: { runId },
    jobKey: `run:${runId}:1`,
    priority: 0,
  });
  return runId;
}

export async function resumeRejectedTaskRun(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  deps: Pick<EngineDeps, 'queue'>,
  task: typeof schema.tasks.$inferSelect,
  verifyRunId: string,
) {
  if (task.status !== 'in_progress') return null;
  const [rejectionAction] = await tx
    .select({ id: schema.agentRunSteps.id })
    .from(schema.agentRunSteps)
    .where(
      and(
        eq(schema.agentRunSteps.runId, verifyRunId),
        eq(schema.agentRunSteps.kind, 'task'),
        sql`${schema.agentRunSteps.data}->>'action' = 'reject_task'`,
      ),
    )
    .limit(1);
  if (!rejectionAction) return null;
  const runId = await enqueueTaskRun(tx, deps, task);
  const eventId = await insertTaskEvent(tx, {
    taskId: task.id,
    orgId: task.orgId,
    kind: 'started',
    actor: { kind: 'system' },
    data: { runId, reason: 'rejected' },
  });
  return { task, runId, eventId };
}

export async function editTask(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events' | 'clock'>,
  input: {
    orgId: string;
    taskId: string;
    memberId: string;
    patch: TaskEdit;
  },
): Promise<TaskDTO> {
  const patch = validateTaskEdit(input.patch);
  const clock = deps.clock ?? (() => new Date());
  const result = await deps.db.transaction(async (tx) => {
    const [task] = await tx
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.id, input.taskId),
          eq(schema.tasks.orgId, input.orgId),
        ),
      )
      .for('update');
    if (!task) throw new TeamError(404, 'not_found', 'Task not found');
    if (task.status === 'done' || task.status === 'canceled')
      throw new TeamError(409, 'task_closed', 'Task is closed');
    const [member] = await tx
      .select({ role: schema.members.role })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.id, input.memberId),
          eq(schema.members.orgId, input.orgId),
        ),
      );
    if (
      !member ||
      (task.createdByMemberId !== input.memberId && member.role !== 'owner')
    )
      throw new TeamError(
        403,
        'forbidden',
        'Only the task creator or an organization owner can edit it',
      );
    const activeRuns = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.taskId, task.id),
          inArray(schema.agentRuns.status, [...activeRunStatuses]),
        ),
      )
      .orderBy(asc(schema.agentRuns.id))
      .for('update');
    if (activeRuns.length)
      throw new TeamError(
        409,
        'task_active',
        'Task cannot be edited while an execution is active',
      );
    const criteria = patch.criteria?.map(({ id, text }) => {
      if (id && !task.criteria.some((criterion) => criterion.id === id))
        throw new EngineError(
          'ValidationError',
          'Criterion ID does not belong to this task',
        );
      return { id: id ?? newId(), text };
    });
    const before = {
      title: task.title,
      description: task.description,
      criteria: task.criteria,
    };
    const blocked = task.status === 'blocked';
    const [updated] = await tx
      .update(schema.tasks)
      .set({
        title: patch.title ?? task.title,
        description: patch.description ?? task.description,
        criteria: criteria ?? task.criteria,
        updatedAt: clock(),
        ...(blocked
          ? {
              status: 'in_progress',
              blocker: null,
              reminders: 0,
              attempts: 0,
            }
          : {}),
      })
      .where(
        and(eq(schema.tasks.id, task.id), eq(schema.tasks.status, task.status)),
      )
      .returning();
    if (!updated)
      throw new TeamError(409, 'task_closed', 'Task could not be edited');
    const after = {
      title: updated.title,
      description: updated.description,
      criteria: updated.criteria,
    };
    const eventIds = [
      await insertTaskEvent(tx, {
        taskId: task.id,
        orgId: input.orgId,
        kind: 'edited',
        actor: { kind: 'member', id: input.memberId },
        data: { before, after },
      }),
    ];
    let runId: string | null = null;
    if (blocked) {
      eventIds.push(
        await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: input.orgId,
          kind: 'unblocked',
          actor: { kind: 'member', id: input.memberId },
          data: { reason: 'edited' },
        }),
      );
      runId = await enqueueTaskRun(tx, deps, updated);
      eventIds.push(
        await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: input.orgId,
          kind: 'started',
          actor: { kind: 'system' },
          data: { runId, reason: 'edited' },
        }),
      );
    }
    return { task: updated, eventIds, runId };
  });
  const updated = await loadTask(deps.db, input.orgId, input.taskId);
  await publishTaskChanges(
    deps.events,
    { id: updated.id, orgId: input.orgId, channelId: updated.channelId },
    result.eventIds,
    { runIds: result.runId ? [result.runId] : [] },
  );
  return updated;
}

export async function commentOnTask(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  input: {
    orgId: string;
    taskId: string;
    memberId: string;
    body: string;
  },
): Promise<TaskDTO> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > 4_000)
    throw new EngineError(
      'ValidationError',
      'Comment must be 1–4000 characters',
    );
  const result = await deps.db.transaction(async (tx) => {
    const [task] = await tx
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.id, input.taskId),
          eq(schema.tasks.orgId, input.orgId),
        ),
      )
      .for('update');
    if (!task) throw new TeamError(404, 'not_found', 'Task not found');
    if (task.status === 'done' || task.status === 'canceled')
      throw new TeamError(409, 'task_closed', 'Task is closed');
    const [membership] = await tx
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.orgId, input.orgId),
          eq(schema.channelMembers.channelId, task.channelId),
          eq(schema.channelMembers.memberId, input.memberId),
        ),
      );
    if (!membership)
      throw new TeamError(
        403,
        'not_channel_member',
        'Member is not in this channel',
      );

    const activeRuns = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.taskId, task.id),
          inArray(schema.agentRuns.status, [...activeRunStatuses]),
        ),
      )
      .orderBy(asc(schema.agentRuns.id))
      .for('update');
    if (task.status === 'blocked' && activeRuns.length)
      throw new TeamError(
        409,
        'task_active',
        'Blocked task already has an active run',
      );

    const eventIds = [
      await insertTaskEvent(tx, {
        taskId: task.id,
        orgId: input.orgId,
        kind: 'commented',
        actor: { kind: 'member', id: input.memberId },
        data: { body },
      }),
    ];
    const runIds: string[] = [];
    if (task.status === 'blocked') {
      const [updated] = await tx
        .update(schema.tasks)
        .set({
          status: 'in_progress',
          blocker: null,
          reminders: 0,
          updatedAt: new Date(),
        })
        .where(
          and(eq(schema.tasks.id, task.id), eq(schema.tasks.status, 'blocked')),
        )
        .returning();
      if (!updated)
        throw new TeamError(409, 'task_closed', 'Task could not be reopened');
      eventIds.push(
        await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: input.orgId,
          kind: 'unblocked',
          actor: { kind: 'member', id: input.memberId },
          data: { body },
        }),
      );
      const runId = await enqueueTaskRun(tx, deps, updated);
      runIds.push(runId);
      eventIds.push(
        await insertTaskEvent(tx, {
          taskId: task.id,
          orgId: input.orgId,
          kind: 'started',
          actor: { kind: 'system' },
          data: { runId },
        }),
      );
    } else {
      const [updated] = await tx
        .update(schema.tasks)
        .set({ updatedAt: new Date() })
        .where(
          and(
            eq(schema.tasks.id, task.id),
            eq(schema.tasks.status, task.status),
          ),
        )
        .returning({ id: schema.tasks.id });
      if (!updated)
        throw new TeamError(409, 'task_closed', 'Task could not be commented');
    }
    return { task, eventIds, runIds };
  });
  const updated = await loadTask(deps.db, input.orgId, input.taskId);
  await publishTaskChanges(
    deps.events,
    { id: updated.id, orgId: input.orgId, channelId: updated.channelId },
    result.eventIds,
    { runIds: result.runIds },
  );
  return updated;
}

export async function cancelTask(
  deps: Pick<EngineDeps, 'db' | 'events' | 'gateway'>,
  input: { orgId: string; taskId: string; memberId: string },
): Promise<TaskDTO> {
  const transactionResult = await deps.db.transaction(async (tx) => {
    const [candidateRoot] = await tx
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.id, input.taskId),
          eq(schema.tasks.orgId, input.orgId),
        ),
      );
    if (!candidateRoot) throw new TeamError(404, 'not_found', 'Task not found');

    const allTasks = await tx
      .select({ id: schema.tasks.id, parentTaskId: schema.tasks.parentTaskId })
      .from(schema.tasks)
      .where(eq(schema.tasks.orgId, input.orgId));
    const descendants = new Set([candidateRoot.id]);
    let frontier = [candidateRoot.id];
    while (frontier.length) {
      const next = allTasks
        .filter(
          (candidate) =>
            candidate.parentTaskId && frontier.includes(candidate.parentTaskId),
        )
        .map((candidate) => candidate.id)
        .filter((id) => !descendants.has(id));
      for (const id of next) descendants.add(id);
      frontier = next;
    }
    const taskIds = [...descendants].sort();
    const lockedTasks = await tx
      .select()
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.orgId, input.orgId),
          inArray(schema.tasks.id, taskIds),
        ),
      )
      .orderBy(asc(schema.tasks.id))
      .for('update');
    const root = lockedTasks.find(({ id }) => id === candidateRoot.id);
    if (!root) throw new TeamError(404, 'not_found', 'Task not found');
    if (root.status === 'done' || root.status === 'canceled')
      throw new TeamError(409, 'task_closed', 'Task is closed');
    const [member] = await tx
      .select({ role: schema.members.role })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.id, input.memberId),
          eq(schema.members.orgId, input.orgId),
        ),
      );
    if (
      !member ||
      (root.createdByMemberId !== input.memberId && member.role !== 'owner')
    )
      throw new TeamError(
        403,
        'forbidden',
        'Only the task creator or an organization owner can cancel it',
      );
    const taskById = new Map(lockedTasks.map((task) => [task.id, task]));
    const activeRuns = await tx
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          inArray(schema.agentRuns.taskId, taskIds),
          inArray(schema.agentRuns.status, [...activeRunStatuses]),
        ),
      )
      .orderBy(asc(schema.agentRuns.id))
      .for('update');
    const runRefs: Array<{ orgId: string; channelId: string; runId: string }> =
      [];
    const closers: Array<() => Promise<void>> = [];
    for (const run of activeRuns) {
      const [canceled] = await tx
        .update(schema.agentRuns)
        .set({
          status: 'canceled',
          heartbeatAt: nextRunHeartbeat(() => new Date()),
          errorCode: 'canceled',
          errorMessage: 'Task canceled',
          finishedAt: new Date(),
        })
        .where(
          and(
            eq(schema.agentRuns.id, run.id),
            inArray(schema.agentRuns.status, [...activeRunStatuses]),
          ),
        )
        .returning({ id: schema.agentRuns.id });
      if (!canceled) continue;
      runRefs.push({
        orgId: run.orgId,
        channelId: run.channelId,
        runId: run.id,
      });
      if (deps.gateway) closers.push(await deps.gateway.closeRun(tx, run.id));
    }
    const eventIdsByTask: Array<{ task: typeof root; eventId: string }> = [];
    for (const taskId of taskIds) {
      const task = taskById.get(taskId);
      if (!task || task.status === 'done' || task.status === 'canceled')
        continue;
      const [canceled] = await tx
        .update(schema.tasks)
        .set({ status: 'canceled', updatedAt: new Date() })
        .where(
          and(
            eq(schema.tasks.id, task.id),
            eq(schema.tasks.status, task.status),
          ),
        )
        .returning({ id: schema.tasks.id });
      if (!canceled) continue;
      const eventId = await insertTaskEvent(tx, {
        taskId: task.id,
        orgId: input.orgId,
        kind: 'canceled',
        actor: { kind: 'member', id: input.memberId },
        data: {},
      });
      eventIdsByTask.push({ task, eventId });
    }
    return { eventIdsByTask, runRefs, closers };
  });

  for (const close of transactionResult.closers) await close();
  let resultTask: TaskDTO | undefined;
  for (const { task, eventId } of transactionResult.eventIdsByTask) {
    const dto = await loadTask(deps.db, task.orgId, task.id);
    if (task.id === input.taskId) resultTask = dto;
    await publishTaskChanges(
      deps.events,
      { id: task.id, orgId: task.orgId, channelId: task.channelId },
      [eventId],
    );
  }
  for (const { orgId, channelId, runId } of transactionResult.runRefs) {
    await deps.events.publish({
      type: 'run.updated',
      orgId,
      channelId,
      runId,
    });
  }
  if (!resultTask)
    resultTask = await loadTask(deps.db, input.orgId, input.taskId);
  return resultTask;
}
