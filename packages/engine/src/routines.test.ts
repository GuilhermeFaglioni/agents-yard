import { describe, expect, it } from 'bun:test';
import { nextCronOccurrence, presetCron } from './routines';

describe('routines schedules', () => {
  it('A1: converts presets into explicit five-field cron expressions', () => {
    expect(presetCron({ kind: 'daily', hour: 9, minute: 5 })).toBe('5 9 * * *');
    expect(presetCron({ kind: 'weekdays', hour: 9, minute: 0 })).toBe('0 9 * * 1-5');
    expect(presetCron({ kind: 'weekly', dayOfWeek: 1, hour: 9, minute: 0 })).toBe('0 9 * * 1');
  });

  it('A1: keeps the selected wall-clock time across daylight saving changes', () => {
    expect(
      nextCronOccurrence('0 9 * * *', 'America/New_York', new Date('2024-03-09T15:00:00.000Z')),
    ).toEqual(new Date('2024-03-10T13:00:00.000Z'));
    expect(
      nextCronOccurrence('0 9 * * *', 'America/New_York', new Date('2024-11-02T15:00:00.000Z')),
    ).toEqual(new Date('2024-11-03T14:00:00.000Z'));
  });

  it('returns the earliest matching hour and minute regardless of cron token order', () => {
    expect(
      nextCronOccurrence('30,0 14,9 * * *', 'UTC', new Date('2024-01-01T00:00:00.000Z')),
    ).toEqual(new Date('2024-01-01T09:00:00.000Z'));
  });

  it('returns the first UTC instance of a repeated wall-clock time', () => {
    expect(
      nextCronOccurrence('0 2 * * *', 'Europe/Berlin', new Date('2024-10-26T23:30:00.000Z')),
    ).toEqual(new Date('2024-10-27T00:00:00.000Z'));
    expect(
      nextCronOccurrence('15 2 * * *', 'Europe/Berlin', new Date('2024-10-27T00:20:00.000Z')),
    ).toEqual(new Date('2024-10-27T01:15:00.000Z'));
    expect(
      nextCronOccurrence('15,30 2 * * *', 'Europe/Berlin', new Date('2024-10-27T00:20:00.000Z')),
    ).toEqual(new Date('2024-10-27T00:30:00.000Z'));
  });

  it('A1: rejects invalid cron expressions and unknown IANA zones', () => {
    expect(() => nextCronOccurrence('0 9 * *', 'UTC', new Date())).toThrow();
    expect(() => nextCronOccurrence('0 9 * * *', 'Mars/Olympus', new Date())).toThrow();
  });

  it('rejects empty cron components and malformed ranges or steps', () => {
    for (const expression of ['1,,2 9 * * *', '1/2/3 9 * * *', '/5 9 * * *', '-5 9 * * *']) {
      expect(() => nextCronOccurrence(expression, 'UTC', new Date('2024-01-01T00:00:00Z'))).toThrow();
    }
  });

  it('rejects non-decimal numeric cron tokens', () => {
    for (const expression of [
      '1,-5 * * * *',
      '1,/5 * * * *',
      '0x5 * * * *',
      '+5 * * * *',
      '1e1 * * * *',
      '*/0x2 * * * *',
      '0 1-0x5 * * *',
    ]) {
      expect(() => nextCronOccurrence(expression, 'UTC', new Date('2024-01-01T00:00:00Z'))).toThrow();
    }
  });
});

import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from './test-utils';

describe('routine dispatch and deadlines', () => {
  it('rejects cron expressions on non-cron schedules', async () => {
    const f = await createEngineFixture();
    try {
      await expect(f.engine.createRoutine({
        name: 'Event routine', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId,
        scheduleKind: 'app_event', cronExpression: 'not a cron', taskTitle: 'Do it', taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: f.yardieId },
      })).rejects.toMatchObject({ code: 'ValidationError' });
    } finally { await f.close(); }
  });

  it('validates cron changes on paused routines without persisting invalid values', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-01-01T08:00:00.000Z');
      const routine = await f.engine.createRoutine({
        name: 'Paused cron', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId,
        scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: f.yardieId },
      }, now);
      await f.engine.pauseRoutine(f.orgId, routine.id);

      await expect(f.engine.updateRoutine(f.orgId, routine.id, { cronExpression: 'not a cron' }))
        .rejects.toMatchObject({ code: 'ValidationError' });
      const [persisted] = await f.db.select().from(schema.routines).where(eq(schema.routines.id, routine.id));
      expect(persisted?.cronExpression).toBe('0 9 * * *');
      expect(persisted?.nextRunAt).toBeNull();
    } finally { await f.close(); }
  });

  it('A2/A4: catches up only the latest missed occurrence and creates a normal task with routine origin', async () => {
    const f = await createEngineFixture();
    try {
      await f.db.update(schema.organizations).set({ timezone: 'America/New_York' }).where(eq(schema.organizations.id, f.orgId));
      const routine = await f.engine.createRoutine({
        name: 'Daily summary', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId,
        scheduleKind: 'cron', cronExpression: '0 9 * * *', destinationChannelId: f.channelId,
        taskTitle: 'Summarize', taskCriteria: ['Post the summary'], assignee: { kind: 'agent', id: f.yardieId },
      }, new Date('2024-03-01T12:00:00.000Z'));
      if (!routine) throw new Error('routine should have been created');
      const result = await f.engine.tickRoutine(routine.id, new Date('2024-03-04T15:00:00.000Z'));
      expect(result?.status).toBe('created');
      const runs = await f.db.select().from(schema.routineRuns).where(eq(schema.routineRuns.routineId, routine.id));
      expect(runs).toHaveLength(1);
      expect(runs[0]?.scheduledFor).toEqual(new Date('2024-03-04T14:00:00.000Z'));
      const [task] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, result!.taskId!));
      expect(task).toMatchObject({ originKind: 'routine', originId: routine.id, title: 'Summarize', status: 'in_progress' });
      expect(f.queue.jobs).toHaveLength(1);
      expect(await f.engine.tickRoutine(routine.id, new Date('2024-03-04T15:00:00.000Z'))).toBeNull();
    } finally { await f.close(); }
  });

  it('catches up a frequent schedule after a long outage without replaying every missed minute', async () => {
    const f = await createEngineFixture();
    try {
      const start = new Date('2024-01-01T00:00:00.000Z');
      const now = new Date('2024-03-01T00:00:00.000Z');
      const routine = await f.engine.createRoutine({
        name: 'Frequent schedule', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId,
        scheduleKind: 'cron', cronExpression: '* * * * *', taskTitle: 'Do it', taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: f.yardieId },
      }, start);

      const began = performance.now();
      const result = await f.engine.tickRoutine(routine.id, now);
      const elapsed = performance.now() - began;

      expect(result?.status).toBe('created');
      expect(result?.scheduledFor).toEqual(new Date('2024-03-01T00:00:00.000Z'));
      const [persisted] = await f.db.select().from(schema.routines).where(eq(schema.routines.id, routine.id));
      expect(persisted?.nextRunAt).toEqual(new Date('2024-03-01T00:01:00.000Z'));
      expect(elapsed).toBeLessThan(2_000);
    } finally { await f.close(); }
  });

  it('dispatches a manual run using the row read under the lock', async () => {
    const f = await createEngineFixture();
    try {
      const routine = await f.engine.createRoutine({
        name: 'Locked row', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId,
        scheduleKind: 'app_event', taskTitle: 'Before lock', taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: f.yardieId },
      });
      const transaction = f.db.transaction.bind(f.db);
      let changed = false;
      f.db.transaction = (async (callback: Parameters<typeof f.db.transaction>[0], ...args: unknown[]) => {
        if (!changed) {
          changed = true;
          await f.db.update(schema.routines).set({ taskTitle: 'After lock read' }).where(eq(schema.routines.id, routine.id));
        }
        return (transaction as (...values: unknown[]) => Promise<unknown>)(callback, ...args);
      }) as typeof f.db.transaction;

      const result = await f.engine.runRoutineNow(f.orgId, routine.id);
      const [task] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, result!.taskId!));
      expect(task?.title).toBe('After lock read');
    } finally { await f.close(); }
  });

  it('A3: pause prevents dispatch and resume calculates the next future run', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-01-01T08:00:00.000Z');
      const routine = await f.engine.createRoutine({ name: 'Routine', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId } }, now);
      if (!routine) throw new Error('routine should have been created');
      await f.engine.pauseRoutine(f.orgId, routine.id);
      expect(await f.engine.tickRoutine(routine.id, new Date('2024-01-01T10:00:00.000Z'))).toBeNull();
      const resumed = await f.engine.resumeRoutine(f.orgId, routine.id, now);
      expect(resumed?.enabled).toBe(true);
      expect(resumed?.nextRunAt).toEqual(new Date('2024-01-01T09:00:00.000Z'));
    } finally { await f.close(); }
  });

  it('A5: reminders and overdue escalation are idempotent and overdue tasks are marked', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-04-01T12:00:00.000Z');
      const task = await f.engine.createTask({ orgId: f.orgId, author: { kind: 'member', memberId: f.memberId }, title: 'Due soon', criteria: ['Done'], assignee: { kind: 'member', id: f.memberId }, dueAt: new Date(now.getTime() + 30 * 60_000) });
      expect(await f.engine.processTaskDeadlines(now)).toMatchObject({ reminders: 1, escalated: 0 });
      expect(await f.engine.processTaskDeadlines(now)).toMatchObject({ reminders: 0, escalated: 0 });
      expect(await f.engine.processTaskDeadlines(new Date(now.getTime() + 31 * 60_000))).toMatchObject({ escalated: 1 });
      expect(await f.engine.processTaskDeadlines(new Date(now.getTime() + 32 * 60_000))).toMatchObject({ escalated: 0 });
      const [persisted] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, task.id));
      expect(persisted?.remindedAt).not.toBeNull();
      expect(persisted?.overdueAt).not.toBeNull();
      const events = await f.db.select().from(schema.taskEvents).where(eq(schema.taskEvents.taskId, task.id));
      expect(events.filter((event) => event.kind === 'reminded')).toHaveLength(1);
      expect(events.filter((event) => event.kind === 'overdue')).toHaveLength(1);
    } finally { await f.close(); }
  });

  it('uses a per-task reminder offset and clears deadline markers when the offset changes', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-04-01T12:00:00.000Z');
      const task = await f.engine.createTask({ orgId: f.orgId, author: { kind: 'member', memberId: f.memberId }, title: 'Custom reminder', criteria: ['Done'], assignee: { kind: 'member', id: f.memberId }, dueAt: new Date(now.getTime() + 30 * 60_000), reminderOffsetMinutes: 15 });
      expect(await f.engine.processTaskDeadlines(now)).toMatchObject({ reminders: 0 });
      expect(await f.engine.processTaskDeadlines(new Date(now.getTime() + 15 * 60_000))).toMatchObject({ reminders: 1 });
      await f.engine.editTask({ orgId: f.orgId, taskId: task.id, memberId: f.memberId, patch: { reminderOffsetMinutes: 5 } });
      const [updated] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, task.id));
      expect(updated).toMatchObject({ reminderOffsetMinutes: 5, remindedAt: null, overdueAt: null });
    } finally { await f.close(); }
  });

  it('escalates routine tasks to their creating member and ignores closed tasks', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-04-01T12:00:00.000Z');
      const routine = await f.engine.createRoutine({ name: 'Routine', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'app_event', taskTitle: 'Due task', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId } }, now);
      const task = await f.engine.createTask({ orgId: f.orgId, author: { kind: 'agent', agentId: f.yardieId }, title: 'Due task', criteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId }, dueAt: new Date(now.getTime() - 1), originKind: 'routine', originId: routine.id });
      const closed = await f.engine.createTask({ orgId: f.orgId, author: { kind: 'member', memberId: f.memberId }, title: 'Closed', criteria: ['Done'], assignee: { kind: 'member', id: f.memberId }, dueAt: new Date(now.getTime() + 10 * 60_000) });
      await f.db.update(schema.tasks).set({ status: 'done' }).where(eq(schema.tasks.id, closed.id));
      const events = f.events as unknown[];
      expect(await f.engine.processTaskDeadlines(now)).toMatchObject({ reminders: 0, escalated: 1 });
      expect(events).toContainEqual(expect.objectContaining({ type: 'notification', memberId: f.memberId, kind: 'task_overdue', taskId: task.id }));
      const [closedRow] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, closed.id));
      expect(closedRow?.remindedAt).toBeNull();
      const reminderEvents = await f.db.select().from(schema.taskEvents).where(eq(schema.taskEvents.taskId, task.id));
      expect(reminderEvents.filter((event) => event.kind === 'reminded')).toHaveLength(0);
    } finally { await f.close(); }
  });

  it('resets the daily budget at midnight in America/Sao_Paulo', async () => {
    const f = await createEngineFixture();
    try {
      await f.db.update(schema.organizations).set({ timezone: 'America/Sao_Paulo' }).where(eq(schema.organizations.id, f.orgId));
      const routine = await f.engine.createRoutine({ name: 'Boundary', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId }, dailyLimit: 1 }, new Date('2024-01-01T12:00:00.000Z'));
      const first = await f.engine.runRoutineNow(f.orgId, routine.id, new Date('2024-01-02T02:50:00.000Z'));
      const second = await f.engine.runRoutineNow(f.orgId, routine.id, new Date('2024-01-02T03:10:00.000Z'));
      expect(first).toMatchObject({ status: 'created' });
      expect(second).toMatchObject({ status: 'created' });
    } finally { await f.close(); }
  });

  it('soft deleting a routine preserves origin on its existing tasks', async () => {
    const f = await createEngineFixture();
    try {
      const routine = await f.engine.createRoutine({ name: 'Keep origin', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'app_event', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId } });
      const task = await f.engine.createTask({ orgId: f.orgId, author: { kind: 'agent', agentId: f.yardieId }, title: 'Do it', criteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId }, originKind: 'routine', originId: routine.id });
      await f.engine.deleteRoutine(f.orgId, routine.id);
      const [persisted] = await f.db.select().from(schema.tasks).where(eq(schema.tasks.id, task.id));
      expect(persisted).toMatchObject({ originKind: 'routine', originId: routine.id });
    } finally { await f.close(); }
  });
});

describe('routine limits and retries', () => {
  it('A3: run now observes the daily limit and records a skipped run', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-05-01T08:00:00.000Z');
      const routine = await f.engine.createRoutine({ name: 'Limited', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId }, dailyLimit: 1 }, now);
      if (!routine) throw new Error('routine should have been created');
      const first = await f.engine.runRoutineNow(f.orgId, routine.id, now);
      const second = await f.engine.runRoutineNow(f.orgId, routine.id, new Date(now.getTime() + 1000));
      expect(first).toMatchObject({ status: 'created' });
      expect(second).toMatchObject({ status: 'skipped', errorCode: 'daily_limit' });
    } finally { await f.close(); }
  });

  it('A2: a failed transient dispatch retries the same routine run without duplicating its task', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-06-01T08:00:00.000Z');
      const routine = await f.engine.createRoutine({ name: 'Retry', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId } }, now);
      if (!routine) throw new Error('routine should have been created');
      const enqueue = f.queue.enqueue.bind(f.queue);
      let fail = true;
      f.queue.enqueue = async (tx, job) => { if (fail) { fail = false; throw new Error('temporary queue failure'); } await enqueue(tx, job); };
      await expect(f.engine.tickRoutine(routine.id, new Date('2024-06-01T10:00:00.000Z'))).rejects.toThrow('temporary queue failure');
      await f.engine.maintenanceTick(new Date('2024-06-01T10:01:00.000Z'));
      const runs = await f.db.select().from(schema.routineRuns).where(eq(schema.routineRuns.routineId, routine.id));
      const tasks = await f.db.select().from(schema.tasks).where(eq(schema.tasks.routineRunId, runs[0]!.id));
      expect(runs).toHaveLength(1);
      expect(runs[0]?.status).toBe('created');
      expect(tasks).toHaveLength(1);
    } finally { await f.close(); }
  });

  it('manual runs do not collide with scheduled-run dedupe keys and skipped runs do not consume the limit', async () => {
    const f = await createEngineFixture();
    try {
      const now = new Date('2024-06-01T08:00:00.000Z');
      const routine = await f.engine.createRoutine({ name: 'Retry', owner: { kind: 'agent', id: f.yardieId }, createdByMemberId: f.memberId, scheduleKind: 'cron', cronExpression: '0 9 * * *', taskTitle: 'Do it', taskCriteria: ['Done'], assignee: { kind: 'agent', id: f.yardieId }, dailyLimit: 1 }, now);
      await f.engine.runRoutineNow(f.orgId, routine.id, now);
      await f.engine.runRoutineNow(f.orgId, routine.id, new Date(now.getTime() + 1000));
      const runs = await f.db.select().from(schema.routineRuns).where(eq(schema.routineRuns.routineId, routine.id));
      expect(runs.map((run) => run.triggerKind)).toEqual(['manual', 'manual']);
      expect(runs[1]?.status).toBe('skipped');
      expect(await f.engine.runRoutineNow(f.orgId, routine.id, new Date(now.getTime() + 2000))).not.toBeNull();
    } finally { await f.close(); }
  });

});
