import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { createHashEmbedder } from '@agents-yard/providers';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { syncSemanticIndex } from './semantic';
import { createTask, insertTaskEvent } from './tasks';
import type { EngineDeps } from './types';
import { EngineError } from './types';
import { processWorkflowTimers } from './workflows';

type CronField = { values: Set<number>; wildcard: boolean };
const NO_CRON_OCCURRENCE = 'Cron has no occurrence in the next 8 years';
function parseField(
  source: string,
  min: number,
  max: number,
  sunday = false,
): CronField {
  if (!source || source.startsWith('/') || source.startsWith('-'))
    throw new Error('Invalid cron field');
  const values = new Set<number>();
  const wildcard = source.startsWith('*');
  for (const part of source.split(',')) {
    if (!part || part.split('/').length > 2)
      throw new Error('Invalid cron component');
    const [rawRangeStep, stepText] = part.split('/');
    const rangeStep = rawRangeStep ?? '';
    if (stepText !== undefined && !/^\d+$/.test(stepText))
      throw new Error('Invalid cron step');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1)
      throw new Error('Invalid cron step');
    let start: number;
    let end: number;
    if (rangeStep === '*') {
      start = min;
      end = max;
    } else if (rangeStep.includes('-')) {
      const pieces = rangeStep.split('-');
      if (pieces.length !== 2 || pieces.some((piece) => !/^\d+$/.test(piece)))
        throw new Error('Invalid cron range');
      [start, end] = pieces.map(Number) as [number, number];
    } else {
      if (!/^\d+$/.test(rangeStep)) throw new Error('Invalid cron field');
      start = Number(rangeStep);
      end = stepText === undefined ? start : max;
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    )
      throw new Error('Invalid cron field');
    for (let value = start; value <= end; value += step)
      values.add(sunday && value === 7 ? 0 : value);
  }
  if (!values.size) throw new Error('Empty cron field');
  return { values, wildcard };
}

function parseCron(expression: string) {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5)
    throw new Error('Cron expression must have five fields');
  return [
    parseField(fields[0]!, 0, 59),
    parseField(fields[1]!, 0, 23),
    parseField(fields[2]!, 1, 31),
    parseField(fields[3]!, 1, 12),
    parseField(fields[4]!, 0, 7, true),
  ] as const;
}

export type RoutinePreset =
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  | { kind: 'weekly'; dayOfWeek: number; hour: number; minute: number };

export type RoutineEventFilter = {
  events?: string[];
  teamId?: string;
  agentId?: string;
  assigneeId?: string;
  channelId?: string;
  keyword?: string;
};

export function presetCron(preset: RoutinePreset): string {
  if (
    !Number.isInteger(preset.hour) ||
    preset.hour < 0 ||
    preset.hour > 23 ||
    !Number.isInteger(preset.minute) ||
    preset.minute < 0 ||
    preset.minute > 59
  )
    throw new EngineError('ValidationError', 'Invalid schedule time');
  if (preset.kind === 'daily') return `${preset.minute} ${preset.hour} * * *`;
  if (preset.kind === 'weekdays')
    return `${preset.minute} ${preset.hour} * * 1-5`;
  if (
    !Number.isInteger(preset.dayOfWeek) ||
    preset.dayOfWeek < 0 ||
    preset.dayOfWeek > 6
  )
    throw new EngineError('ValidationError', 'Invalid weekday');
  return `${preset.minute} ${preset.hour} * * ${preset.dayOfWeek}`;
}

/** Finds the next matching minute in the supplied IANA zone; repeated wall-clock times use the first UTC occurrence. */
export function nextCronOccurrence(
  expression: string,
  timezone: string,
  after: Date,
): Date {
  let parsed: ReturnType<typeof parseCron>;
  try {
    parsed = parseCron(expression);
  } catch {
    throw new EngineError('ValidationError', 'Invalid cron expression');
  }
  const [minute, hour, day, month, weekday] = parsed;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    formatter.format(after);
  } catch {
    throw new EngineError('ValidationError', 'Unknown IANA timezone');
  }
  const fields = (date: Date) => {
    const parts = formatter.formatToParts(date);
    const get = (type: string) =>
      Number(parts.find((part) => part.type === type)?.value);
    return {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour: get('hour'),
      minute: get('minute'),
    };
  };
  const start = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const firstLocal = fields(new Date(start));
  const offsetAt = (timestamp: number) => {
    const local = fields(new Date(timestamp));
    return (
      Date.UTC(
        local.year,
        local.month - 1,
        local.day,
        local.hour,
        local.minute,
      ) - timestamp
    );
  };
  const offsetsForWallTime = (wallUtc: number) => {
    const offsets = new Set<number>();
    for (let hours = -36; hours <= 36; hours += 6)
      offsets.add(offsetAt(wallUtc + hours * 60 * 60_000));
    return offsets;
  };
  const hours = [...hour.values].sort((a, b) => a - b);
  const minutes = [...minute.values].sort((a, b) => a - b);
  let calendar = new Date(
    Date.UTC(firstLocal.year, firstLocal.month - 1, firstLocal.day),
  );
  for (
    let dayOffset = 0;
    dayOffset <= 366 * 8;
    dayOffset++, calendar = new Date(calendar.getTime() + 86_400_000)
  ) {
    const y = calendar.getUTCFullYear(),
      m = calendar.getUTCMonth() + 1,
      d = calendar.getUTCDate();
    const jsWeekday = calendar.getUTCDay();
    const dayMatches = day.values.has(d),
      weekdayMatches = weekday.values.has(jsWeekday);
    const calendarMatches =
      day.wildcard || weekday.wildcard
        ? dayMatches && weekdayMatches
        : dayMatches || weekdayMatches;
    if (!month.values.has(m) || !calendarMatches) continue;
    for (const h of hours)
      for (const min of minutes) {
        const wallUtc = Date.UTC(y, m - 1, d, h, min);
        const matchesWallTime = (instant: Date) => {
          const actual = fields(instant);
          return (
            actual.year === y &&
            actual.month === m &&
            actual.day === d &&
            actual.hour === h &&
            actual.minute === min
          );
        };
        const candidates = [...offsetsForWallTime(wallUtc)]
          .map((utcOffset) => new Date(wallUtc - utcOffset))
          .filter(matchesWallTime);
        const earliest = candidates.sort(
          (a, b) => a.getTime() - b.getTime(),
        )[0];
        if (earliest && earliest.getTime() >= start) return earliest;
      }
  }
  throw new EngineError('ValidationError', NO_CRON_OCCURRENCE);
}

/** Finds the latest matching occurrence in [first, now] using a bounded search. */
function lastCronOccurrence(
  expression: string,
  timezone: string,
  first: Date,
  now: Date,
): Date {
  let low = first.getTime() - 60_000;
  let high = now.getTime();
  while (high - low > 1) {
    const midpoint = Math.floor((low + high) / 2);
    let next: Date;
    try {
      next = nextCronOccurrence(expression, timezone, new Date(midpoint));
    } catch (error) {
      if (
        error instanceof EngineError &&
        error.message === NO_CRON_OCCURRENCE
      ) {
        high = midpoint;
        continue;
      }
      throw error;
    }
    if (next.getTime() <= now.getTime()) low = midpoint;
    else high = midpoint;
  }
  return nextCronOccurrence(expression, timezone, new Date(low));
}

export type RoutineCreate = {
  id?: string;
  secretCiphertext?: string;
  name: string;
  owner: { kind: 'agent'; id: string } | { kind: 'team'; id: string };
  createdByMemberId: string;
  scheduleKind: 'cron' | 'webhook' | 'app_event';
  cronExpression?: string | null;
  destinationChannelId?: string | null;
  taskTitle: string;
  taskDescription?: string;
  taskCriteria: string[];
  assignee: { kind: 'agent' | 'team'; id: string };
  followUp?: 'live' | 'checkups' | 'result_only';
  followUpInterval?: 5 | 15 | 30 | 60;
  channelDisplay?: 'running' | 'done' | 'message' | 'hidden';
  dailyLimit?: number;
  eventFilter?: RoutineEventFilter;
};

type RoutineDispatchContext = {
  originKind?: 'routine' | 'webhook' | 'app_event';
  originId?: string;
  eventDepth?: number;
  eventContext?: string;
};

type RoutinePublishEvent = Parameters<EngineDeps['events']['publish']>[0];

async function publishAfterCommit(
  events: EngineDeps['events'],
  event: RoutinePublishEvent,
) {
  try {
    await events.publish(event);
  } catch (error) {
    console.error('routine post-commit publish failed', {
      eventType: event.type,
      error,
    });
  }
}

export type WebhookDispatchPayload = {
  deliveryId: string;
  routineId: string;
  runId: string;
  payloadSha256: string;
  eventContext: string;
};

async function dispatchRoutineRun(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  routine: typeof schema.routines.$inferSelect,
  run: typeof schema.routineRuns.$inferSelect,
  now: Date,
  context: RoutineDispatchContext = {},
) {
  const [existingTask] = await deps.db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.routineRunId, run.id));
  let taskId = existingTask?.id;
  try {
    taskId ??= (
      await createTask(
        { db: deps.db, queue: deps.queue, events: deps.events },
        {
          orgId: routine.orgId,
          ...(routine.destinationChannelId
            ? { originChannelId: routine.destinationChannelId }
            : {}),
          author:
            routine.ownerKind === 'agent' && routine.ownerAgentId
              ? { kind: 'agent', agentId: routine.ownerAgentId }
              : { kind: 'member', memberId: routine.createdByMemberId },
          title: routine.taskTitle,
          description: routine.taskDescription,
          criteria: routine.taskCriteria,
          assignee: {
            kind: routine.assigneeKind as 'agent' | 'team',
            id: routine.assigneeAgentId ?? routine.assigneeTeamId!,
          },
          originKind: context.originKind ?? 'routine',
          originId: context.originId ?? routine.id,
          routineRunId: run.id,
          eventDepth: context.eventDepth ?? run.eventDepth,
          ...(context.eventContext !== undefined
            ? { eventContext: context.eventContext }
            : {}),
          followUp: routine.followUp as 'live' | 'checkups' | 'result_only',
          followUpInterval: routine.followUpInterval as 5 | 15 | 30 | 60,
          channelDisplay: routine.channelDisplay as
            | 'running'
            | 'done'
            | 'message'
            | 'hidden',
        },
      )
    ).id;
  } catch (error) {
    const [committedTask] = await deps.db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(eq(schema.tasks.routineRunId, run.id));
    if (!committedTask) {
      const attempts = run.attempts + 1;
      const permanent =
        error instanceof EngineError &&
        ['ValidationError', 'NotFound', 'Forbidden'].includes(error.code);
      await deps.db
        .update(schema.routineRuns)
        .set({
          status: 'failed',
          attempts,
          errorCode: permanent
            ? `permanent:${error.code}`
            : error instanceof Error
              ? error.name
              : 'unknown',
          finishedAt: now,
        })
        .where(eq(schema.routineRuns.id, run.id));
      await publishAfterCommit(deps.events, {
        type: 'routine.run',
        orgId: routine.orgId,
        routineId: routine.id,
        runId: run.id,
        taskId: null,
        status: 'failed',
      });
      throw error;
    }
    taskId = committedTask.id;
  }
  await deps.db
    .update(schema.routineRuns)
    .set({
      status: 'created',
      taskId: taskId!,
      errorCode: null,
      finishedAt: now,
    })
    .where(eq(schema.routineRuns.id, run.id));
  await publishAfterCommit(deps.events, {
    type: 'routine.run',
    orgId: routine.orgId,
    routineId: routine.id,
    runId: run.id,
    taskId: taskId!,
    status: 'created',
  });
  return { ...run, status: 'created', taskId: taskId! };
}

export async function dispatchWebhookDelivery(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  payload: WebhookDispatchPayload,
  now = new Date(),
) {
  const [delivery] = await deps.db
    .select()
    .from(schema.webhookDeliveries)
    .where(
      and(
        eq(schema.webhookDeliveries.id, payload.deliveryId),
        eq(schema.webhookDeliveries.routineId, payload.routineId),
      ),
    );
  const [routine] = await deps.db
    .select()
    .from(schema.routines)
    .where(
      and(
        eq(schema.routines.id, payload.routineId),
        eq(schema.routines.orgId, delivery?.orgId ?? ''),
      ),
    );
  const [run] = await deps.db
    .select()
    .from(schema.routineRuns)
    .where(
      and(
        eq(schema.routineRuns.id, payload.runId),
        eq(schema.routineRuns.routineId, payload.routineId),
      ),
    );
  if (!delivery || !routine || !run)
    throw new EngineError(
      'NotFound',
      'Webhook delivery is no longer available',
    );
  if (run.status === 'skipped') return;

  const existingTask = run.taskId
    ? (
        await deps.db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.id, run.taskId))
      )[0]
    : (
        await deps.db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.routineRunId, run.id))
      )[0];
  if (
    !existingTask &&
    (!routine.enabled ||
      routine.deletedAt ||
      routine.scheduleKind !== 'webhook')
  ) {
    await deps.db.transaction(async (tx) => {
      await tx
        .update(schema.routineRuns)
        .set({
          status: 'failed',
          errorCode: 'permanent:routine_unavailable',
          finishedAt: now,
        })
        .where(eq(schema.routineRuns.id, run.id));
      await tx
        .update(schema.webhookDeliveries)
        .set({
          status: 'rejected',
          httpStatus: 410,
          errorCode: 'routine_unavailable',
        })
        .where(eq(schema.webhookDeliveries.id, delivery.id));
    });
    return;
  }
  let taskId = existingTask?.id;
  if (!taskId && run.attempts >= 10) {
    await deps.db
      .update(schema.webhookDeliveries)
      .set({ status: 'failed', httpStatus: 500, errorCode: 'dispatch_failed' })
      .where(eq(schema.webhookDeliveries.id, delivery.id));
    return;
  }
  if (!taskId) {
    try {
      taskId = (
        await createTask(
          { db: deps.db, queue: deps.queue, events: deps.events },
          {
            orgId: routine.orgId,
            ...(routine.destinationChannelId
              ? { originChannelId: routine.destinationChannelId }
              : {}),
            author:
              routine.ownerKind === 'agent' && routine.ownerAgentId
                ? { kind: 'agent', agentId: routine.ownerAgentId }
                : { kind: 'member', memberId: routine.createdByMemberId },
            title: routine.taskTitle,
            description: routine.taskDescription,
            criteria: routine.taskCriteria,
            assignee: {
              kind: routine.assigneeKind as 'agent' | 'team',
              id: routine.assigneeAgentId ?? routine.assigneeTeamId!,
            },
            followUp: routine.followUp as 'live' | 'checkups' | 'result_only',
            followUpInterval: routine.followUpInterval as 5 | 15 | 30 | 60,
            channelDisplay: routine.channelDisplay as
              | 'running'
              | 'done'
              | 'message'
              | 'hidden',
            originKind: 'webhook',
            originId: delivery.id,
            routineRunId: run.id,
            eventDepth: run.eventDepth,
            eventContext: payload.eventContext,
          },
        )
      ).id;
    } catch (error) {
      const [committedTask] = await deps.db
        .select({ id: schema.tasks.id })
        .from(schema.tasks)
        .where(eq(schema.tasks.routineRunId, run.id));
      if (committedTask) {
        taskId = committedTask.id;
      } else {
        const attempts = run.attempts + 1;
        const permanent =
          error instanceof EngineError &&
          ['ValidationError', 'NotFound', 'Forbidden'].includes(error.code);
        const terminal = permanent || attempts >= 10;
        await deps.db
          .update(schema.routineRuns)
          .set({
            status: 'failed',
            attempts,
            errorCode: permanent
              ? `permanent:${error.code}`
              : error instanceof Error
                ? error.name
                : 'unknown',
            finishedAt: now,
          })
          .where(eq(schema.routineRuns.id, run.id));
        if (terminal) {
          await deps.db
            .update(schema.webhookDeliveries)
            .set({
              status: 'failed',
              httpStatus: 500,
              errorCode: 'dispatch_failed',
            })
            .where(eq(schema.webhookDeliveries.id, delivery.id));
          return;
        }
        throw error;
      }
    }
  }
  await deps.db
    .update(schema.routineRuns)
    .set({
      status: 'created',
      taskId: taskId!,
      errorCode: null,
      finishedAt: now,
    })
    .where(eq(schema.routineRuns.id, run.id));
  await deps.db
    .update(schema.webhookDeliveries)
    .set({
      status: 'created',
      httpStatus: 202,
      taskId: taskId!,
      errorCode: null,
    })
    .where(eq(schema.webhookDeliveries.id, delivery.id));
  await publishAfterCommit(deps.events, {
    type: 'routine.run',
    orgId: routine.orgId,
    routineId: routine.id,
    runId: run.id,
    taskId: taskId!,
    status: 'created',
  });
}

const eventFilterFieldSupport: Record<string, ReadonlySet<string>> = {
  keyword: new Set(['message.created', 'whatsapp.message.received']),
  channelId: new Set([
    'task.created',
    'task.completed',
    'task.blocked',
    'task.overdue',
    'message.created',
  ]),
  assigneeId: new Set([
    'task.created',
    'task.completed',
    'task.blocked',
    'task.overdue',
    'member.added_to_team',
    'agent.added_to_team',
  ]),
};
/** Rejects filters that can never match for the routine's trigger kind / selected events. */
function assertEventFilterMatchable(
  scheduleKind: string,
  filter: RoutineEventFilter | undefined,
) {
  if (!filter) return;
  const keys = Object.entries(filter)
    .filter(
      ([, value]) =>
        value !== undefined && !(Array.isArray(value) && value.length === 0),
    )
    .map(([key]) => key);
  if (scheduleKind === 'cron' && keys.length > 0)
    throw new EngineError(
      'ValidationError',
      'Cron routines do not accept an event filter',
    );
  if (scheduleKind === 'webhook') {
    const unsupported = keys.filter((key) => key !== 'events');
    if (unsupported.length)
      throw new EngineError(
        'ValidationError',
        `Webhook routines only filter by events (unsupported: ${unsupported.join(', ')})`,
      );
    return;
  }
  if (scheduleKind !== 'app_event') return;
  const selected = filter.events?.length
    ? filter.events
    : [...appEventKinds].filter((kind) => !explicitOnlyEventKinds.has(kind));
  for (const [field, supported] of Object.entries(eventFilterFieldSupport)) {
    if (!keys.includes(field)) continue;
    const canMatch = selected.some(
      (kind) =>
        supported.has(kind) ||
        (kind === 'member.added_to_team' &&
          supported.has('agent.added_to_team')),
    );
    if (!canMatch)
      throw new EngineError(
        'ValidationError',
        `Event filter "${field}" can never match the selected events`,
      );
  }
}

export async function createRoutine(
  db: Db,
  input: RoutineCreate,
  now = new Date(),
) {
  const name = input.name.trim();
  if (!name || name.length > 120)
    throw new EngineError(
      'ValidationError',
      'Routine name must be 1–120 characters',
    );
  if (
    !input.taskCriteria.length ||
    input.taskCriteria.length > 20 ||
    input.taskCriteria.some((item) => !item.trim() || item.length > 500)
  )
    throw new EngineError('ValidationError', 'Invalid task criteria');
  if (
    input.eventFilter?.events?.length &&
    (input.eventFilter.events.length > 50 ||
      input.eventFilter.events.some(
        (event) =>
          !event.trim() ||
          event.length > 100 ||
          (input.scheduleKind === 'app_event' && !appEventKinds.has(event)),
      ))
  )
    throw new EngineError('ValidationError', 'Invalid event filter');
  assertEventFilterMatchable(input.scheduleKind, input.eventFilter);
  if (
    input.eventFilter?.keyword !== undefined &&
    (input.eventFilter.keyword.trim().length === 0 ||
      input.eventFilter.keyword.length > 200)
  )
    throw new EngineError('ValidationError', 'Invalid event keyword filter');
  if (
    !input.taskTitle.trim() ||
    input.taskTitle.trim().length > 200 ||
    (input.taskDescription?.length ?? 0) > 20_000
  )
    throw new EngineError('ValidationError', 'Invalid routine task template');
  if (
    input.dailyLimit !== undefined &&
    (!Number.isInteger(input.dailyLimit) ||
      input.dailyLimit < 1 ||
      input.dailyLimit > 1000)
  )
    throw new EngineError('ValidationError', 'Daily limit must be 1–1000');
  if (
    input.followUpInterval !== undefined &&
    ![5, 15, 30, 60].includes(input.followUpInterval)
  )
    throw new EngineError('ValidationError', 'Invalid follow-up interval');
  if (
    input.channelDisplay !== undefined &&
    !['running', 'done', 'message', 'hidden'].includes(input.channelDisplay)
  )
    throw new EngineError('ValidationError', 'Invalid channel display');
  if (
    input.followUp !== undefined &&
    !['live', 'checkups', 'result_only'].includes(input.followUp)
  )
    throw new EngineError('ValidationError', 'Invalid follow-up mode');
  const [creator] = await db
    .select({
      orgId: schema.members.orgId,
      role: schema.members.role,
      timezone: schema.organizations.timezone,
    })
    .from(schema.members)
    .innerJoin(
      schema.organizations,
      eq(schema.organizations.id, schema.members.orgId),
    )
    .where(eq(schema.members.id, input.createdByMemberId));
  if (!creator)
    throw new EngineError(
      'Forbidden',
      'Routine creator is not an organization member',
    );
  if (creator.role !== 'owner')
    throw new EngineError(
      'Forbidden',
      'Only organization owners can manage routines',
    );
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: creator.timezone }).format(
      now,
    );
  } catch {
    throw new EngineError('ValidationError', 'Unknown IANA timezone');
  }
  const ownerExists =
    input.owner.kind === 'agent'
      ? await db
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, input.owner.id),
              eq(schema.agents.orgId, creator.orgId),
              isNull(schema.agents.deletedAt),
            ),
          )
      : await db
          .select({ id: schema.teams.id })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.id, input.owner.id),
              eq(schema.teams.orgId, creator.orgId),
              isNull(schema.teams.deletedAt),
            ),
          );
  if (!ownerExists.length)
    throw new EngineError(
      'ValidationError',
      'Routine owner must be active in the organization',
    );
  const assigneeExists =
    input.assignee.kind === 'agent'
      ? await db
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, input.assignee.id),
              eq(schema.agents.orgId, creator.orgId),
              isNull(schema.agents.deletedAt),
            ),
          )
      : await db
          .select({ id: schema.teams.id })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.id, input.assignee.id),
              eq(schema.teams.orgId, creator.orgId),
              isNull(schema.teams.deletedAt),
            ),
          );
  if (!assigneeExists.length)
    throw new EngineError(
      'ValidationError',
      'Routine assignee must be active in the organization',
    );
  if (input.destinationChannelId) {
    const channel = await db
      .select({ id: schema.channels.id })
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.id, input.destinationChannelId),
          eq(schema.channels.orgId, creator.orgId),
        ),
      );
    if (!channel.length)
      throw new EngineError(
        'ValidationError',
        'Routine destination must be in the organization',
      );
  }
  if (input.scheduleKind !== 'cron' && input.cronExpression != null)
    throw new EngineError(
      'ValidationError',
      'Only cron schedules accept a cron expression',
    );
  const cron = input.scheduleKind === 'cron' ? input.cronExpression : null;
  const nextRunAt = cron
    ? nextCronOccurrence(cron, creator.timezone, now)
    : null;
  if (input.scheduleKind === 'cron' && !cron)
    throw new EngineError(
      'ValidationError',
      'Cron schedule requires an expression',
    );
  const [routine] = await db
    .insert(schema.routines)
    .values({
      id: input.id ?? newId(),
      orgId: creator.orgId,
      name,
      ownerKind: input.owner.kind,
      ownerAgentId: input.owner.kind === 'agent' ? input.owner.id : null,
      ownerTeamId: input.owner.kind === 'team' ? input.owner.id : null,
      createdByMemberId: input.createdByMemberId,
      timezone: creator.timezone,
      scheduleKind: input.scheduleKind,
      cronExpression: cron ?? null,
      destinationChannelId: input.destinationChannelId ?? null,
      taskTitle: input.taskTitle,
      taskDescription: input.taskDescription ?? '',
      taskCriteria: input.taskCriteria.map((item) => item.trim()),
      eventFilter: input.eventFilter ?? {},
      assigneeKind: input.assignee.kind,
      assigneeAgentId:
        input.assignee.kind === 'agent' ? input.assignee.id : null,
      assigneeTeamId: input.assignee.kind === 'team' ? input.assignee.id : null,
      followUp: input.followUp ?? 'live',
      followUpInterval: input.followUpInterval ?? 15,
      channelDisplay: input.channelDisplay ?? 'hidden',
      dailyLimit: input.dailyLimit ?? 24,
      ...(input.secretCiphertext
        ? { secretCiphertext: input.secretCiphertext }
        : {}),
      nextRunAt,
    })
    .returning();
  if (!routine) throw new Error('Routine was not created');
  return routine;
}

/** Processes the most recent missed occurrence and advances directly to a future run. */
export async function tickRoutine(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  routineId: string,
  now = new Date(),
) {
  const run = await deps.db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(schema.routines)
      .where(eq(schema.routines.id, routineId))
      .for('update');
    if (
      !locked ||
      !locked.enabled ||
      locked.deletedAt ||
      locked.scheduleKind !== 'cron' ||
      !locked.cronExpression ||
      !locked.nextRunAt ||
      locked.nextRunAt > now
    )
      return null;
    const scheduledFor = lastCronOccurrence(
      locked.cronExpression,
      locked.timezone,
      locked.nextRunAt,
      now,
    );
    const nextRunAt = nextCronOccurrence(
      locked.cronExpression,
      locked.timezone,
      now,
    );
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: locked.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(scheduledFor);
    const get = (type: string) =>
      parts.find((part) => part.type === type)?.value;
    const dayKey = `${get('year')}-${get('month')}-${get('day')}`;
    // Compare local dates in SQL to make the daily budget atomic under a row lock.
    const dayRuns = await tx.execute(
      sql`select id from routine_runs where routine_id = ${routineId} and status <> 'skipped' and (scheduled_for at time zone ${locked.timezone})::date = ${dayKey}::date`,
    );
    const existingCount = (dayRuns as { rows?: unknown[] }).rows?.length ?? 0;
    const runId = newId();
    const isOverLimit = existingCount >= locked.dailyLimit;
    const [created] = await tx
      .insert(schema.routineRuns)
      .values({
        id: runId,
        orgId: locked.orgId,
        routineId,
        scheduledFor,
        status: isOverLimit ? 'skipped' : 'queued',
        errorCode: isOverLimit ? 'daily_limit' : null,
        triggerKind: 'schedule',
      })
      .onConflictDoNothing()
      .returning();
    await tx
      .update(schema.routines)
      .set({ lastScheduledAt: scheduledFor, nextRunAt, updatedAt: now })
      .where(eq(schema.routines.id, routineId));
    if (!created) return null;
    return { run: created, routine: locked };
  });
  if (!run) return run;
  if (run.run.status === 'skipped') {
    await publishAfterCommit(deps.events, {
      type: 'routine.run',
      orgId: run.routine.orgId,
      routineId: run.routine.id,
      runId: run.run.id,
      taskId: null,
      status: 'skipped',
    });
    return run.run;
  }
  return dispatchRoutineRun(deps, run.routine, run.run, now);
}

export async function processTaskDeadlines(
  deps: Pick<EngineDeps, 'db' | 'events' | 'clock'>,
  now = new Date(),
) {
  const clock = deps.clock ?? (() => now);
  const dueSoon = await deps.db
    .select()
    .from(schema.tasks)
    .where(
      and(
        isNull(schema.tasks.remindedAt),
        isNull(schema.tasks.overdueAt),
        sql`${schema.tasks.status} in ('open', 'in_progress', 'blocked', 'in_review')`,
        sql`${schema.tasks.dueAt} > ${now}`,
        sql`${schema.tasks.dueAt} - (${schema.tasks.reminderOffsetMinutes} * interval '1 minute') <= ${now}`,
      ),
    );
  let reminders = 0;
  for (const candidate of dueSoon) {
    const dueAt = candidate.dueAt;
    if (!dueAt) continue;
    const eventId = await deps.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.tasks)
        .set({ remindedAt: clock(), updatedAt: clock() })
        .where(
          and(
            eq(schema.tasks.id, candidate.id),
            isNull(schema.tasks.remindedAt),
            isNull(schema.tasks.overdueAt),
            eq(schema.tasks.dueAt, dueAt),
            eq(
              schema.tasks.reminderOffsetMinutes,
              candidate.reminderOffsetMinutes,
            ),
            sql`${schema.tasks.dueAt} > ${now}`,
            sql`${schema.tasks.status} in ('open', 'in_progress', 'blocked', 'in_review')`,
          ),
        )
        .returning();
      if (!updated) return null;
      return insertTaskEvent(tx, {
        taskId: updated.id,
        orgId: updated.orgId,
        kind: 'reminded',
        actor: { kind: 'system' },
        data: { dueAt: updated.dueAt?.toISOString() },
      });
    });
    if (!eventId) continue;
    reminders++;
    await publishAfterCommit(deps.events, {
      type: 'task.updated',
      orgId: candidate.orgId,
      channelId: candidate.originChannelId,
      taskId: candidate.id,
    });
    await publishAfterCommit(deps.events, {
      type: 'task.event',
      orgId: candidate.orgId,
      channelId: candidate.originChannelId,
      taskId: candidate.id,
      eventId,
    });
    if (candidate.assigneeKind === 'member' && candidate.assigneeMemberId)
      await publishAfterCommit(deps.events, {
        type: 'notification',
        orgId: candidate.orgId,
        memberId: candidate.assigneeMemberId,
        kind: 'task_due',
        channelId: candidate.originChannelId,
        taskId: candidate.id,
        title: candidate.title,
      });
  }
  const overdue = await deps.db
    .select()
    .from(schema.tasks)
    .where(
      and(
        isNull(schema.tasks.overdueAt),
        sql`${schema.tasks.dueAt} <= ${now}`,
        sql`${schema.tasks.status} in ('open', 'in_progress', 'blocked', 'in_review')`,
      ),
    );
  let escalated = 0;
  for (const candidate of overdue) {
    const outcome = await deps.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.tasks)
        .set({ overdueAt: clock(), updatedAt: clock() })
        .where(
          and(
            eq(schema.tasks.id, candidate.id),
            isNull(schema.tasks.overdueAt),
            sql`${schema.tasks.dueAt} <= ${now}`,
            sql`${schema.tasks.status} in ('open', 'in_progress', 'blocked', 'in_review')`,
          ),
        )
        .returning();
      if (!updated) return null;
      const eventId = await insertTaskEvent(tx, {
        taskId: updated.id,
        orgId: updated.orgId,
        kind: 'overdue',
        actor: { kind: 'system' },
        data: { dueAt: updated.dueAt?.toISOString() },
      });
      let notifyMemberId = updated.createdByMemberId;
      if (
        !notifyMemberId &&
        updated.originKind === 'routine' &&
        updated.originId
      ) {
        const [routine] = await tx
          .select({ createdByMemberId: schema.routines.createdByMemberId })
          .from(schema.routines)
          .where(
            and(
              eq(schema.routines.id, updated.originId),
              eq(schema.routines.orgId, updated.orgId),
            ),
          );
        notifyMemberId = routine?.createdByMemberId ?? null;
      }
      return { eventId, updated, notifyMemberId };
    });
    if (!outcome) continue;
    escalated++;
    await publishAfterCommit(deps.events, {
      type: 'task.overdue',
      orgId: candidate.orgId,
      channelId: candidate.originChannelId,
      taskId: candidate.id,
    });
    await publishAfterCommit(deps.events, {
      type: 'task.updated',
      orgId: candidate.orgId,
      channelId: candidate.originChannelId,
      taskId: candidate.id,
    });
    await publishAfterCommit(deps.events, {
      type: 'task.event',
      orgId: candidate.orgId,
      channelId: candidate.originChannelId,
      taskId: candidate.id,
      eventId: outcome.eventId,
    });
    if (outcome.notifyMemberId)
      await publishAfterCommit(deps.events, {
        type: 'notification',
        orgId: candidate.orgId,
        memberId: outcome.notifyMemberId,
        kind: 'task_overdue',
        channelId: candidate.originChannelId,
        taskId: candidate.id,
        title: candidate.title,
      });
    else if (candidate.originChannelId)
      await publishAfterCommit(deps.events, {
        type: 'notification',
        orgId: candidate.orgId,
        memberId: null,
        kind: 'task_overdue',
        channelId: candidate.originChannelId,
        taskId: candidate.id,
        title: candidate.title,
      });
  }
  return { reminders, escalated };
}

const appEventKinds = new Set([
  'task.created',
  'task.completed',
  'task.blocked',
  'task.overdue',
  'message.created',
  'member.added_to_team',
  'agent.added_to_team',
  'whatsapp.message.received',
]);
/** Eventos do número pessoal (WhatsApp): só casam com rotina que os lista de forma explícita. */
const explicitOnlyEventKinds = new Set(['whatsapp.message.received']);
function eventMatchesRoutine(
  routine: typeof schema.routines.$inferSelect,
  event: typeof schema.routineEventOutbox.$inferSelect,
  agentTeamIds: ReadonlySet<string> = new Set(),
) {
  if (!appEventKinds.has(event.eventType)) return false;
  const data = event.eventData;
  const filter = routine.eventFilter ?? {};
  if (
    explicitOnlyEventKinds.has(event.eventType) &&
    !filter.events?.includes(event.eventType)
  )
    return false;
  if (
    filter.events?.length &&
    !filter.events.some(
      (kind) =>
        kind === event.eventType ||
        (kind === 'member.added_to_team' &&
          event.eventType === 'agent.added_to_team'),
    )
  )
    return false;
  if (
    filter.teamId &&
    filter.teamId !== (data.assigneeTeamId ?? data.teamId) &&
    !agentTeamIds.has(filter.teamId)
  )
    return false;
  if (
    filter.agentId &&
    filter.agentId !==
      (data.assigneeAgentId ?? data.agentId ?? data.authorAgentId)
  )
    return false;
  const assigneeId =
    data.assigneeAgentId ??
    data.assigneeTeamId ??
    data.assigneeMemberId ??
    data.agentId ??
    data.memberId;
  if (filter.assigneeId && filter.assigneeId !== assigneeId) return false;
  if (filter.channelId && filter.channelId !== data.channelId) return false;
  if (filter.keyword) {
    const body = typeof data.body === 'string' ? data.body : '';
    if (!body.toLowerCase().includes(filter.keyword.toLowerCase()))
      return false;
  }
  if (
    event.eventType === 'message.created' &&
    routine.ownerAgentId &&
    data.authorAgentId === routine.ownerAgentId
  )
    return false;
  return true;
}

async function reserveAppEventRun(
  db: Db,
  routineId: string,
  event: typeof schema.routineEventOutbox.$inferSelect,
  now: Date,
  agentTeamIds: ReadonlySet<string> = new Set(),
) {
  return db.transaction(async (tx) => {
    const [routine] = await tx
      .select()
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, event.orgId),
          eq(schema.routines.enabled, true),
          eq(schema.routines.scheduleKind, 'app_event'),
          isNull(schema.routines.deletedAt),
        ),
      )
      .for('update');
    if (!routine || !eventMatchesRoutine(routine, event, agentTeamIds))
      return null;
    const [existingRun] = await tx
      .select()
      .from(schema.routineRuns)
      .where(
        and(
          eq(schema.routineRuns.routineId, routine.id),
          eq(schema.routineRuns.sourceEventId, event.id),
        ),
      );
    if (existingRun) return { routine, run: existingRun, created: false };
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: routine.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(event.occurredAt);
    const dayRuns = await tx.execute(
      sql`select id from routine_runs where routine_id = ${routine.id} and status <> 'skipped' and (scheduled_for at time zone ${routine.timezone})::date = ${dayKey}::date`,
    );
    const isOverLimit =
      ((dayRuns as { rows?: unknown[] }).rows?.length ?? 0) >=
      routine.dailyLimit;
    const [run] = await tx
      .insert(schema.routineRuns)
      .values({
        id: newId(),
        orgId: routine.orgId,
        routineId: routine.id,
        scheduledFor: event.occurredAt,
        status: isOverLimit ? 'skipped' : 'queued',
        ...(isOverLimit ? { errorCode: 'daily_limit' } : {}),
        triggerKind: 'app_event',
        eventDepth: event.eventDepth + 1,
        sourceEventId: event.id,
      })
      .onConflictDoNothing()
      .returning();
    if (run) return { routine, run, created: true };
    const [conflict] = await tx
      .select()
      .from(schema.routineRuns)
      .where(
        and(
          eq(schema.routineRuns.routineId, routine.id),
          eq(schema.routineRuns.sourceEventId, event.id),
        ),
      );
    return conflict ? { routine, run: conflict, created: false } : null;
  });
}

/** Dispatches persisted domain events; the outbox row remains until all matching routines finish. */
export async function processRoutineEventOutbox(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  now = new Date(),
) {
  const events = await deps.db
    .select()
    .from(schema.routineEventOutbox)
    .where(
      and(
        isNull(schema.routineEventOutbox.processedAt),
        or(
          isNull(schema.routineEventOutbox.nextAttemptAt),
          lte(schema.routineEventOutbox.nextAttemptAt, now),
        ),
      ),
    )
    .orderBy(
      asc(schema.routineEventOutbox.occurredAt),
      asc(schema.routineEventOutbox.id),
    )
    .limit(100);
  const messageIds = [
    ...new Set(
      events.flatMap((event) =>
        event.eventType === 'message.created' &&
        typeof event.eventData.messageId === 'string'
          ? [event.eventData.messageId]
          : [],
      ),
    ),
  ];
  const messageRows = messageIds.length
    ? await deps.db
        .select({
          id: schema.messages.id,
          channelId: schema.messages.channelId,
          body: schema.messages.body,
          authorKind: schema.messages.authorKind,
          authorAgentId: schema.messages.authorAgentId,
          authorMemberId: schema.messages.authorMemberId,
          taskId: schema.messages.taskId,
          sentByTaskId: schema.messages.sentByTaskId,
        })
        .from(schema.messages)
        .where(inArray(schema.messages.id, messageIds))
    : [];
  const messagesById = new Map(
    messageRows.map((message) => [message.id, message]),
  );
  const dispatchEvents = events.map((event) => {
    if (
      event.eventType !== 'message.created' ||
      typeof event.eventData.messageId !== 'string'
    )
      return event;
    const message = messagesById.get(event.eventData.messageId);
    if (!message) return event;
    return {
      ...event,
      eventData: {
        messageId: message.id,
        channelId: message.channelId,
        body: message.body,
        authorKind: message.authorKind,
        authorAgentId: message.authorAgentId,
        authorMemberId: message.authorMemberId,
        taskId: message.taskId ?? message.sentByTaskId,
      },
    };
  });
  const eligibleEvents = dispatchEvents.filter(
    (event) => event.eventDepth < 3 && appEventKinds.has(event.eventType),
  );
  const orgIds = [...new Set(eligibleEvents.map(({ orgId }) => orgId))];
  const candidates = orgIds.length
    ? await deps.db
        .select()
        .from(schema.routines)
        .where(
          and(
            inArray(schema.routines.orgId, orgIds),
            eq(schema.routines.enabled, true),
            eq(schema.routines.scheduleKind, 'app_event'),
            isNull(schema.routines.deletedAt),
          ),
        )
    : [];
  const candidatesByOrg = new Map<string, typeof candidates>();
  for (const routine of candidates)
    candidatesByOrg.set(routine.orgId, [
      ...(candidatesByOrg.get(routine.orgId) ?? []),
      routine,
    ]);
  const eventAgentIds = [
    ...new Set(
      eligibleEvents.flatMap(({ eventData }) =>
        typeof eventData.assigneeAgentId === 'string'
          ? [eventData.assigneeAgentId]
          : [],
      ),
    ),
  ];
  const eventTeamRows = eventAgentIds.length
    ? await deps.db
        .select({
          agentId: schema.teamMembers.agentId,
          teamId: schema.teamMembers.teamId,
        })
        .from(schema.teamMembers)
        .where(inArray(schema.teamMembers.agentId, eventAgentIds))
    : [];
  const agentTeams = new Map<string, Set<string>>();
  for (const row of eventTeamRows)
    agentTeams.set(
      row.agentId,
      (agentTeams.get(row.agentId) ?? new Set()).add(row.teamId),
    );
  const eventChannelIds = [
    ...new Set(
      eligibleEvents.flatMap(({ eventType, eventData }) =>
        eventType === 'message.created' &&
        typeof eventData.channelId === 'string'
          ? [eventData.channelId]
          : [],
      ),
    ),
  ];
  const channelRows = eventChannelIds.length
    ? await deps.db
        .select({
          id: schema.channels.id,
          orgId: schema.channels.orgId,
          kind: schema.channels.kind,
        })
        .from(schema.channels)
        .where(inArray(schema.channels.id, eventChannelIds))
    : [];
  const channelsById = new Map(channelRows.map((row) => [row.id, row]));
  const channelAgentRows = eventChannelIds.length
    ? await deps.db
        .select({
          channelId: schema.channelMembers.channelId,
          agentId: schema.channelMembers.agentId,
        })
        .from(schema.channelMembers)
        .where(
          and(
            inArray(schema.channelMembers.channelId, eventChannelIds),
            isNotNull(schema.channelMembers.agentId),
          ),
        )
    : [];
  const channelAgents = new Set(
    channelAgentRows.map(
      ({ channelId, agentId }) => `${channelId}\0${agentId}`,
    ),
  );
  const ownerTeamIds = [
    ...new Set(
      candidates.flatMap(({ ownerTeamId }) =>
        ownerTeamId ? [ownerTeamId] : [],
      ),
    ),
  ];
  const ownerTeamRows = ownerTeamIds.length
    ? await deps.db
        .select({
          teamId: schema.teamMembers.teamId,
          agentId: schema.teamMembers.agentId,
        })
        .from(schema.teamMembers)
        .where(inArray(schema.teamMembers.teamId, ownerTeamIds))
    : [];
  const ownerTeamAgents = new Map<string, Set<string>>();
  for (const row of ownerTeamRows)
    ownerTeamAgents.set(
      row.teamId,
      (ownerTeamAgents.get(row.teamId) ?? new Set()).add(row.agentId),
    );
  const ownerCanSeeMessage = (
    routine: typeof schema.routines.$inferSelect,
    event: typeof schema.routineEventOutbox.$inferSelect,
  ) => {
    if (event.eventType !== 'message.created') return true;
    const channelId =
      typeof event.eventData.channelId === 'string'
        ? event.eventData.channelId
        : '';
    const channel = channelsById.get(channelId);
    if (!channel || channel.orgId !== routine.orgId || channel.kind === 'dm')
      return false;
    if (routine.ownerAgentId)
      return channelAgents.has(`${channelId}\0${routine.ownerAgentId}`);
    const teamAgents = routine.ownerTeamId
      ? ownerTeamAgents.get(routine.ownerTeamId)
      : undefined;
    return (
      !!teamAgents &&
      [...teamAgents].some((agentId) =>
        channelAgents.has(`${channelId}\0${agentId}`),
      )
    );
  };
  // Uma rotina nunca dispara pelas tarefas que ela mesma criou (evita laço revisor → revisor).
  const eventTaskIds = [
    ...new Set(
      eligibleEvents.flatMap(({ eventData }) =>
        typeof eventData.taskId === 'string' ? [eventData.taskId] : [],
      ),
    ),
  ];
  const taskRoutineRows = eventTaskIds.length
    ? await deps.db
        .select({
          taskId: schema.tasks.id,
          routineId: schema.routineRuns.routineId,
        })
        .from(schema.tasks)
        .innerJoin(
          schema.routineRuns,
          eq(schema.routineRuns.id, schema.tasks.routineRunId),
        )
        .where(inArray(schema.tasks.id, eventTaskIds))
    : [];
  const taskRoutine = new Map(
    taskRoutineRows.map(({ taskId, routineId }) => [taskId, routineId]),
  );
  let processed = 0;
  for (const event of dispatchEvents) {
    let retryAt: Date | null = null;
    try {
      if (event.eventDepth < 3 && appEventKinds.has(event.eventType)) {
        for (const candidate of candidatesByOrg.get(event.orgId) ?? []) {
          const data = event.eventData;
          const assigneeAgentId =
            typeof data.assigneeAgentId === 'string'
              ? data.assigneeAgentId
              : '';
          if (
            !eventMatchesRoutine(
              candidate,
              event,
              agentTeams.get(assigneeAgentId),
            ) ||
            !ownerCanSeeMessage(candidate, event)
          )
            continue;
          if (
            typeof data.taskId === 'string' &&
            taskRoutine.get(data.taskId) === candidate.id
          )
            continue;
          const reserved = await reserveAppEventRun(
            deps.db,
            candidate.id,
            event,
            now,
            agentTeams.get(assigneeAgentId),
          );
          if (!reserved) continue;
          const { routine, run } = reserved;
          if (run.status === 'created') continue;
          if (run.status === 'skipped') {
            await publishAfterCommit(deps.events, {
              type: 'routine.run',
              orgId: routine.orgId,
              routineId: routine.id,
              runId: run.id,
              taskId: null,
              status: 'skipped',
            });
            continue;
          }
          if (
            run.status === 'failed' &&
            (run.attempts >= 5 || run.errorCode?.startsWith('permanent:'))
          )
            continue;
          if (run.status === 'failed' && run.finishedAt) {
            const delay = Math.min(
              60 * 60_000,
              60_000 * 2 ** Math.max(0, run.attempts - 1),
            );
            if (run.finishedAt.getTime() + delay > now.getTime()) {
              retryAt = new Date(run.finishedAt.getTime() + delay);
              throw new Error('app_event_retry_delayed');
            }
          }
          const context = JSON.stringify({
            type: event.eventType,
            occurredAt: event.occurredAt.toISOString(),
            ...event.eventData,
          });
          await dispatchRoutineRun(deps, routine, run, now, {
            originKind: 'app_event',
            originId: event.id,
            eventDepth: event.eventDepth + 1,
            eventContext: context,
          });
        }
      }
      await deps.db
        .update(schema.routineEventOutbox)
        .set({ processedAt: now, errorCode: null, nextAttemptAt: null })
        .where(eq(schema.routineEventOutbox.id, event.id));
      processed++;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'app_event_retry_delayed'
      ) {
        await deps.db
          .update(schema.routineEventOutbox)
          .set({ nextAttemptAt: retryAt })
          .where(eq(schema.routineEventOutbox.id, event.id));
        continue;
      }
      const attempts = event.attempts + 1;
      const terminal = attempts >= 10;
      await deps.db
        .update(schema.routineEventOutbox)
        .set({
          attempts,
          nextAttemptAt: terminal
            ? null
            : new Date(
                now.getTime() +
                  Math.min(
                    60 * 60_000,
                    60_000 * 2 ** Math.max(0, attempts - 1),
                  ),
              ),
          errorCode: terminal
            ? 'permanent:attempt_limit'
            : error instanceof Error
              ? error.name
              : 'unknown',
          ...(terminal ? { processedAt: now } : {}),
        })
        .where(eq(schema.routineEventOutbox.id, event.id));
    }
  }
  return { processed };
}

export async function maintenanceTick(deps: EngineDeps, now = new Date()) {
  const expiredRateLimitCutoff = new Date(now.getTime() - 24 * 60 * 60_000);
  await deps.db
    .delete(schema.webhookRateLimits)
    .where(
      lt(schema.webhookRateLimits.windowStartedAt, expiredRateLimitCutoff),
    );
  const outboxRetentionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  await deps.db
    .delete(schema.routineEventOutbox)
    .where(
      and(
        isNotNull(schema.routineEventOutbox.processedAt),
        lt(schema.routineEventOutbox.processedAt, outboxRetentionCutoff),
      ),
    );
  const next = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + 60_000);
  await deps.db.transaction((tx) =>
    deps.queue.enqueue(tx, {
      name: 'maintenance.tick',
      payload: {},
      jobKey: `maintenance:${next.toISOString()}`,
      priority: 2,
      runAt: next,
    }),
  );
  try {
    await syncSemanticIndex(deps.db, deps.embedder ?? createHashEmbedder(), {
      batch: 500,
    });
  } catch (error) {
    console.error('maintenance semantic index sync failed', { error });
  }
  const due = await deps.db
    .select({ id: schema.routines.id })
    .from(schema.routines)
    .where(
      and(
        eq(schema.routines.enabled, true),
        isNull(schema.routines.deletedAt),
        eq(schema.routines.scheduleKind, 'cron'),
        sql`${schema.routines.nextRunAt} <= ${now}`,
      ),
    );
  for (const { id } of due) {
    try {
      await tickRoutine(deps, id, now);
    } catch (error) {
      console.error('maintenance routine tick failed', {
        routineId: id,
        error,
      });
    }
  }
  const pendingRuns = await deps.db
    .select()
    .from(schema.routineRuns)
    .where(
      sql`${schema.routineRuns.status} in ('queued', 'failed') and ${schema.routineRuns.triggerKind} in ('schedule', 'manual')`,
    );
  for (const run of pendingRuns) {
    try {
      const [routine] = await deps.db
        .select()
        .from(schema.routines)
        .where(
          and(
            eq(schema.routines.id, run.routineId),
            eq(schema.routines.orgId, run.orgId),
          ),
        );
      if (!routine || routine.deletedAt || !routine.enabled) {
        if (!routine || routine.deletedAt)
          await deps.db
            .update(schema.routineRuns)
            .set({
              status: 'failed',
              errorCode: 'permanent:missing_routine',
              finishedAt: now,
            })
            .where(eq(schema.routineRuns.id, run.id));
        continue;
      }
      if (run.status === 'failed') {
        if (run.attempts >= 5 || run.errorCode?.startsWith('permanent:'))
          continue;
        const delay = Math.min(
          60 * 60_000,
          60_000 * 2 ** Math.max(0, run.attempts - 1),
        );
        if (run.finishedAt && run.finishedAt.getTime() + delay > now.getTime())
          continue;
      }
      await dispatchRoutineRun(deps, routine, run, now);
    } catch (error) {
      console.error('maintenance routine run failed', {
        runId: run.id,
        routineId: run.routineId,
        error,
      });
    }
  }
  await processRoutineEventOutbox(deps, now);
  try {
    await processWorkflowTimers(deps, now);
  } catch (error) {
    console.error('maintenance workflow timers failed', { error });
  }
  try {
    return await processTaskDeadlines(deps, now);
  } catch (error) {
    console.error('maintenance task deadlines failed', { error });
    throw error;
  }
}

export async function pauseRoutine(db: Db, orgId: string, routineId: string) {
  const [row] = await db
    .update(schema.routines)
    .set({ enabled: false, nextRunAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(schema.routines.id, routineId),
        eq(schema.routines.orgId, orgId),
        isNull(schema.routines.deletedAt),
      ),
    )
    .returning();
  if (!row) throw new EngineError('NotFound', 'Routine not found');
  return row;
}
export async function listRoutines(db: Db, orgId: string) {
  return db
    .select()
    .from(schema.routines)
    .where(
      and(eq(schema.routines.orgId, orgId), isNull(schema.routines.deletedAt)),
    )
    .orderBy(schema.routines.createdAt);
}
export async function updateRoutine(
  db: Db,
  orgId: string,
  routineId: string,
  patch: Partial<
    Pick<
      RoutineCreate,
      | 'name'
      | 'cronExpression'
      | 'destinationChannelId'
      | 'taskTitle'
      | 'taskDescription'
      | 'taskCriteria'
      | 'assignee'
      | 'followUp'
      | 'followUpInterval'
      | 'channelDisplay'
      | 'dailyLimit'
      | 'eventFilter'
    >
  >,
  now = new Date(),
) {
  if (!Object.keys(patch).length)
    throw new EngineError(
      'ValidationError',
      'At least one routine field is required',
    );
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      )
      .for('update');
    if (!current) throw new EngineError('NotFound', 'Routine not found');
    const name = patch.name?.trim();
    if (name !== undefined && (!name || name.length > 120))
      throw new EngineError(
        'ValidationError',
        'Routine name must be 1–120 characters',
      );
    const taskTitle = patch.taskTitle?.trim();
    if (taskTitle !== undefined && (!taskTitle || taskTitle.length > 200))
      throw new EngineError(
        'ValidationError',
        'Task title must be 1–200 characters',
      );
    if (
      patch.taskCriteria &&
      (!patch.taskCriteria.length ||
        patch.taskCriteria.length > 20 ||
        patch.taskCriteria.some((value) => !value.trim() || value.length > 500))
    )
      throw new EngineError('ValidationError', 'Invalid task criteria');
    if (
      patch.dailyLimit !== undefined &&
      (!Number.isInteger(patch.dailyLimit) ||
        patch.dailyLimit < 1 ||
        patch.dailyLimit > 1000)
    )
      throw new EngineError('ValidationError', 'Daily limit must be 1–1000');
    if (
      patch.eventFilter?.events &&
      (patch.eventFilter.events.length > 50 ||
        patch.eventFilter.events.some(
          (event) =>
            !event.trim() ||
            event.length > 100 ||
            (current.scheduleKind === 'app_event' && !appEventKinds.has(event)),
        ))
    )
      throw new EngineError('ValidationError', 'Invalid event filter');
    assertEventFilterMatchable(current.scheduleKind, patch.eventFilter);
    if (
      patch.eventFilter?.keyword !== undefined &&
      (!patch.eventFilter.keyword.trim() ||
        patch.eventFilter.keyword.length > 200)
    )
      throw new EngineError('ValidationError', 'Invalid event keyword filter');
    const cronExpression =
      patch.cronExpression === undefined
        ? current.cronExpression
        : patch.cronExpression;
    if (current.scheduleKind !== 'cron' && patch.cronExpression !== undefined)
      throw new EngineError(
        'ValidationError',
        'Only cron schedules accept a cron expression',
      );
    if (current.scheduleKind === 'cron' && !cronExpression)
      throw new EngineError(
        'ValidationError',
        'Cron schedule requires an expression',
      );
    const calculatedNextRunAt =
      current.scheduleKind === 'cron' && cronExpression
        ? nextCronOccurrence(cronExpression, current.timezone, now)
        : null;
    const nextRunAt = current.enabled ? calculatedNextRunAt : null;
    const assignee = patch.assignee;
    if (
      patch.taskDescription !== undefined &&
      patch.taskDescription.length > 20_000
    )
      throw new EngineError('ValidationError', 'Task description is too long');
    if (
      patch.followUpInterval !== undefined &&
      ![5, 15, 30, 60].includes(patch.followUpInterval)
    )
      throw new EngineError('ValidationError', 'Invalid follow-up interval');
    if (
      patch.followUp !== undefined &&
      !['live', 'checkups', 'result_only'].includes(patch.followUp)
    )
      throw new EngineError('ValidationError', 'Invalid follow-up mode');
    if (
      patch.channelDisplay !== undefined &&
      !['running', 'done', 'message', 'hidden'].includes(patch.channelDisplay)
    )
      throw new EngineError('ValidationError', 'Invalid channel display');
    if (assignee) {
      const rows =
        assignee.kind === 'agent'
          ? await tx
              .select({ id: schema.agents.id })
              .from(schema.agents)
              .where(
                and(
                  eq(schema.agents.id, assignee.id),
                  eq(schema.agents.orgId, orgId),
                  isNull(schema.agents.deletedAt),
                ),
              )
          : await tx
              .select({ id: schema.teams.id })
              .from(schema.teams)
              .where(
                and(
                  eq(schema.teams.id, assignee.id),
                  eq(schema.teams.orgId, orgId),
                  isNull(schema.teams.deletedAt),
                ),
              );
      if (!rows.length)
        throw new EngineError(
          'ValidationError',
          'Routine assignee must be active in the organization',
        );
    }
    if (patch.destinationChannelId) {
      const rows = await tx
        .select({ id: schema.channels.id })
        .from(schema.channels)
        .where(
          and(
            eq(schema.channels.id, patch.destinationChannelId),
            eq(schema.channels.orgId, orgId),
          ),
        );
      if (!rows.length)
        throw new EngineError(
          'ValidationError',
          'Routine destination must be in the organization',
        );
    }
    const [updated] = await tx
      .update(schema.routines)
      .set({
        ...(name !== undefined ? { name } : {}),
        ...(patch.cronExpression !== undefined ? { cronExpression } : {}),
        ...(patch.destinationChannelId !== undefined
          ? { destinationChannelId: patch.destinationChannelId }
          : {}),
        ...(taskTitle !== undefined ? { taskTitle } : {}),
        ...(patch.taskDescription !== undefined
          ? { taskDescription: patch.taskDescription }
          : {}),
        ...(patch.taskCriteria
          ? { taskCriteria: patch.taskCriteria.map((value) => value.trim()) }
          : {}),
        ...(assignee
          ? {
              assigneeKind: assignee.kind,
              assigneeAgentId: assignee.kind === 'agent' ? assignee.id : null,
              assigneeTeamId: assignee.kind === 'team' ? assignee.id : null,
            }
          : {}),
        ...(patch.followUp ? { followUp: patch.followUp } : {}),
        ...(patch.followUpInterval
          ? { followUpInterval: patch.followUpInterval }
          : {}),
        ...(patch.channelDisplay
          ? { channelDisplay: patch.channelDisplay }
          : {}),
        ...(patch.dailyLimit !== undefined
          ? { dailyLimit: patch.dailyLimit }
          : {}),
        ...(patch.cronExpression !== undefined &&
        current.scheduleKind === 'cron'
          ? { nextRunAt }
          : {}),
        updatedAt: now,
        ...(patch.eventFilter !== undefined
          ? { eventFilter: patch.eventFilter }
          : {}),
      })
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      )
      .returning();
    if (!updated) throw new EngineError('NotFound', 'Routine not found');
    return updated;
  });
}
export async function runRoutineNow(
  deps: Pick<EngineDeps, 'db' | 'queue' | 'events'>,
  orgId: string,
  routineId: string,
  now = new Date(),
) {
  const [routine] = await deps.db
    .select()
    .from(schema.routines)
    .where(
      and(
        eq(schema.routines.id, routineId),
        eq(schema.routines.orgId, orgId),
        isNull(schema.routines.deletedAt),
      ),
    );
  if (!routine) throw new EngineError('NotFound', 'Routine not found');
  if (!routine.enabled)
    throw new EngineError('ValidationError', 'Paused routines cannot run');
  const run = await deps.db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      )
      .for('update');
    if (!locked || locked.deletedAt)
      throw new EngineError('NotFound', 'Routine not found');
    if (!locked.enabled)
      throw new EngineError('ValidationError', 'Paused routines cannot run');
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: locked.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const existing = await tx.execute(
      sql`select id from routine_runs where routine_id = ${routineId} and status <> 'skipped' and (scheduled_for at time zone ${locked.timezone})::date = ${dayKey}::date`,
    );
    const count = (existing as { rows?: unknown[] }).rows?.length ?? 0;
    const [created] = await tx
      .insert(schema.routineRuns)
      .values({
        id: newId(),
        orgId,
        routineId,
        scheduledFor: now,
        status: count >= locked.dailyLimit ? 'skipped' : 'queued',
        ...(count >= locked.dailyLimit ? { errorCode: 'daily_limit' } : {}),
        triggerKind: 'manual',
      })
      .onConflictDoNothing()
      .returning();
    if (created) return { run: created, routine: locked, shouldDispatch: true };
    const [existingRun] = await tx
      .select()
      .from(schema.routineRuns)
      .where(
        and(
          eq(schema.routineRuns.routineId, routineId),
          eq(schema.routineRuns.scheduledFor, now),
          eq(schema.routineRuns.triggerKind, 'manual'),
        ),
      );
    if (existingRun)
      return { run: existingRun, routine: locked, shouldDispatch: false };
    throw new EngineError('Conflict', 'A manual routine run already exists');
  });
  if (!run.shouldDispatch) return run.run;
  if (run.run.status === 'skipped') {
    await publishAfterCommit(deps.events, {
      type: 'routine.run',
      orgId: run.routine.orgId,
      routineId: run.routine.id,
      runId: run.run.id,
      taskId: null,
      status: 'skipped',
    });
    return run.run;
  }
  return dispatchRoutineRun(deps, run.routine, run.run, now);
}
export async function resumeRoutine(
  db: Db,
  orgId: string,
  routineId: string,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      )
      .for('update');
    if (!row) throw new EngineError('NotFound', 'Routine not found');
    if (row.enabled) return row;
    const nextRunAt =
      row.scheduleKind === 'cron' && row.cronExpression
        ? nextCronOccurrence(row.cronExpression, row.timezone, now)
        : null;
    const [updated] = await tx
      .update(schema.routines)
      .set({ enabled: true, nextRunAt, updatedAt: now })
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      )
      .returning();
    if (!updated) throw new EngineError('NotFound', 'Routine not found');
    return updated;
  });
}
export async function deleteRoutine(db: Db, orgId: string, routineId: string) {
  const [row] = await db
    .update(schema.routines)
    .set({
      enabled: false,
      nextRunAt: null,
      deletedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.routines.id, routineId),
        eq(schema.routines.orgId, orgId),
        isNull(schema.routines.deletedAt),
      ),
    )
    .returning();
  if (!row) throw new EngineError('NotFound', 'Routine not found');
  return row;
}
