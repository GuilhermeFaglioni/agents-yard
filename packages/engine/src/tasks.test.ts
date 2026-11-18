import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { and, eq, inArray } from 'drizzle-orm';
import { blockTaskForRunFailure, rejectTask, validateTaskDraft } from './tasks';
import { createEngineFixture } from './test-utils';

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

it('rejects a task with no acceptance criteria', () => {
  expect(() =>
    validateTaskDraft({ title: 'Review README', criteria: [] }),
  ).toThrow('At least one acceptance criterion is required');
});

it('creates and starts a task with its anchor, task run and queued job', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  await fixture.db
    .update(schema.agents)
    .set({ role: 'workspace_bot' })
    .where(eq(schema.agents.id, fixture.yardieId));
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: '  Review README  ',
    criteria: ['README explains installation'],
    assigneeAgentId: fixture.yardieId,
  });

  expect(task).toMatchObject({
    title: 'Review README',
    description: '',
    status: 'in_progress',
    verifier: { id: fixture.yardieId },
    createdBy: { kind: 'member', id: fixture.memberId },
  });
  const anchorRef = fixture.events.find(
    (event): event is { type: 'message.created'; messageId: string } =>
      !!event &&
      typeof event === 'object' &&
      'type' in event &&
      event.type === 'message.created',
  );
  if (!anchorRef) throw new Error('Task anchor event was not published');
  const anchor = await fixture.engine.loadMessage(anchorRef.messageId);
  expect(anchor).toMatchObject({
    author: { kind: 'system' },
    body: 'Tarefa: Review README',
    taskId: task.id,
  });
  const runId = fixture.queue.jobs[0]?.payload.runId;
  if (!runId) throw new Error('Task run was not enqueued');
  const run = await fixture.engine.loadRun(runId);
  expect(run).toMatchObject({
    agentId: fixture.yardieId,
    reason: 'task',
    taskId: task.id,
    triggerMessageId: anchor.id,
    status: 'queued',
  });
  expect(fixture.queue.jobs[0]).toMatchObject({
    payload: { runId },
    jobKey: `run:${runId}:1`,
    priority: 0,
  });
  expect(fixture.events).toEqual([
    expect.objectContaining({ type: 'task.updated', taskId: task.id }),
    expect.objectContaining({ type: 'task.event', taskId: task.id }),
    expect.objectContaining({ type: 'task.event', taskId: task.id }),
    expect.objectContaining({ type: 'message.created', messageId: anchor.id }),
    expect.objectContaining({ type: 'run.updated', runId }),
  ]);
  expect(
    (await fixture.engine.loadTaskEvents(fixture.orgId, task.id)).map(
      (event) => event.kind,
    ),
  ).toEqual(['created', 'started']);
});

it('does not start the assignee run until the verify run finishes rejecting', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  await fixture.db
    .update(schema.agents)
    .set({ role: 'workspace_bot' })
    .where(eq(schema.agents.id, fixture.yardieId));
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Review change',
    criteria: ['The change is correct'],
    assigneeAgentId: fixture.yardieId,
  });
  const taskRunId = fixture.queue.jobs[0]?.payload.runId;
  if (!taskRunId) throw new Error('Task run was not queued');
  const [anchor] = await fixture.db
    .select({ id: schema.messages.id })
    .from(schema.messages)
    .where(eq(schema.messages.taskId, task.id));
  if (!anchor) throw new Error('Task anchor was not created');
  const verifyRunId = newId();
  await fixture.db
    .update(schema.agentRuns)
    .set({ status: 'done', finishedAt: new Date() })
    .where(eq(schema.agentRuns.id, taskRunId));
  await fixture.db
    .update(schema.tasks)
    .set({ status: 'in_review' })
    .where(eq(schema.tasks.id, task.id));
  await fixture.db.insert(schema.agentRuns).values({
    id: verifyRunId,
    orgId: fixture.orgId,
    agentId: fixture.yardieId,
    channelId: fixture.channelId,
    triggerMessageId: anchor.id,
    status: 'running',
    turnSeq: 1,
    hop: 0,
    reason: 'verify',
    taskId: task.id,
    transcript: { version: 1, turns: [] },
  });

  await rejectTask(
    { db: fixture.db, queue: fixture.queue, events: { publish: () => {} } },
    {
      orgId: fixture.orgId,
      runId: verifyRunId,
      agentId: fixture.yardieId,
      turnSeq: 1,
      reason: 'A correction is needed',
      failed: [task.criteria[0]?.id ?? ''],
    },
  );

  const activeRuns = await fixture.db
    .select({ id: schema.agentRuns.id, reason: schema.agentRuns.reason })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.taskId, task.id),
        inArray(schema.agentRuns.status, [
          'queued',
          'running',
          'waiting_approval',
          'waiting_input',
          'waiting_agents',
        ]),
      ),
    );
  expect(activeRuns).toEqual([{ id: verifyRunId, reason: 'verify' }]);
});

it('blocks failed task runs only when reason matches the task status', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Run failure pairing',
    criteria: ['Status matches reason'],
    assigneeAgentId: fixture.yardieId,
    verifierAgentId: fixture.yardieId,
  });
  const runId = fixture.queue.jobs[0]?.payload.runId;
  if (!runId) throw new Error('Task run was not queued');
  const [run] = await fixture.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, runId));
  if (!run) throw new Error('Task run was not created');
  await fixture.db
    .update(schema.tasks)
    .set({ status: 'in_review' })
    .where(eq(schema.tasks.id, task.id));
  expect(
    await fixture.db.transaction((tx) =>
      blockTaskForRunFailure(tx, run, 'stale', () => new Date()),
    ),
  ).toBeNull();
  expect((await fixture.engine.loadTask(fixture.orgId, task.id)).status).toBe(
    'in_review',
  );

  await fixture.db
    .update(schema.tasks)
    .set({ status: 'in_progress' })
    .where(eq(schema.tasks.id, task.id));
  expect(
    await fixture.db.transaction((tx) =>
      blockTaskForRunFailure(
        tx,
        { ...run, reason: 'verify' },
        'stale',
        () => new Date(),
      ),
    ),
  ).toBeNull();
  expect((await fixture.engine.loadTask(fixture.orgId, task.id)).status).toBe(
    'in_progress',
  );
});

it('a comment unblocks a task and queues a new run with the previous session', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  await fixture.db
    .update(schema.agents)
    .set({ role: 'workspace_bot' })
    .where(eq(schema.agents.id, fixture.yardieId));
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Fix setup',
    criteria: ['Setup works'],
    assigneeAgentId: fixture.yardieId,
  });
  const firstRunId = fixture.queue.jobs[0]?.payload.runId;
  if (!firstRunId) throw new Error('Initial task run was not queued');
  await fixture.db
    .update(schema.agentRuns)
    .set({
      status: 'done',
      brainSessionId: 'resume-session',
      finishedAt: new Date(),
    })
    .where(eq(schema.agentRuns.id, firstRunId));
  await fixture.db
    .update(schema.tasks)
    .set({
      status: 'blocked',
      blocker: { reason: 'Missing details', needs: 'Owner input', by: 'agent' },
      reminders: 1,
    })
    .where(eq(schema.tasks.id, task.id));

  const reopened = await fixture.engine.commentOnTask({
    orgId: fixture.orgId,
    taskId: task.id,
    memberId: fixture.memberId,
    body: '  Use the current setup guide.  ',
  });

  expect(reopened).toMatchObject({ status: 'in_progress', blocker: null });
  expect(fixture.queue.jobs).toHaveLength(2);
  const resumedRunId = fixture.queue.jobs[1]?.payload.runId;
  if (!resumedRunId) throw new Error('Task was not resumed');
  const [resumedRun] = await fixture.db
    .select({
      brainSessionId: schema.agentRuns.brainSessionId,
      reason: schema.agentRuns.reason,
    })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, resumedRunId));
  expect(resumedRun).toEqual({
    brainSessionId: 'resume-session',
    reason: 'task',
  });
  expect(
    (await fixture.engine.loadTaskEvents(fixture.orgId, task.id)).map(
      (event) => event.kind,
    ),
  ).toEqual(['created', 'started', 'commented', 'unblocked', 'started']);
  expect(fixture.queue.jobs[1]).toMatchObject({
    jobKey: `run:${resumedRunId}:1`,
    priority: 0,
  });
});

it('a comment on a running task records an event without creating another run', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  await fixture.db
    .update(schema.agents)
    .set({ role: 'workspace_bot' })
    .where(eq(schema.agents.id, fixture.yardieId));
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Check build',
    criteria: ['Build passes'],
    assigneeAgentId: fixture.yardieId,
  });

  const commented = await fixture.engine.commentOnTask({
    orgId: fixture.orgId,
    taskId: task.id,
    memberId: fixture.memberId,
    body: 'Please check macOS too.',
  });

  expect(commented.status).toBe('in_progress');
  expect(fixture.queue.jobs).toHaveLength(1);
  expect(
    (await fixture.engine.loadTaskEvents(fixture.orgId, task.id)).map(
      (event) => event.kind,
    ),
  ).toEqual(['created', 'started', 'commented']);
});

it('validates task edits and rejects active or closed tasks', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Editable task',
    criteria: ['Existing criterion'],
    assigneeAgentId: fixture.yardieId,
    verifierAgentId: fixture.yardieId,
  });

  await expect(
    fixture.engine.editTask({
      orgId: fixture.orgId,
      taskId: task.id,
      memberId: fixture.outsiderMemberId,
      patch: { title: 'Unauthorized edit' },
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    fixture.engine.editTask({
      orgId: fixture.orgId,
      taskId: task.id,
      memberId: fixture.memberId,
      patch: { title: '   ' },
    }),
  ).rejects.toMatchObject({ code: 'ValidationError' });
  await expect(
    fixture.engine.editTask({
      orgId: fixture.orgId,
      taskId: task.id,
      memberId: fixture.memberId,
      patch: { title: 'Updated title' },
    }),
  ).rejects.toMatchObject({ code: 'task_active' });

  await fixture.db
    .update(schema.agentRuns)
    .set({ status: 'done', finishedAt: new Date() })
    .where(eq(schema.agentRuns.taskId, task.id));
  const inactiveEdit = await fixture.engine.editTask({
    orgId: fixture.orgId,
    taskId: task.id,
    memberId: fixture.memberId,
    patch: { title: 'Updated without an active run' },
  });
  expect(inactiveEdit).toMatchObject({
    title: 'Updated without an active run',
    status: 'in_progress',
  });
  expect(fixture.queue.jobs).toHaveLength(1);
  await fixture.db
    .update(schema.tasks)
    .set({ status: 'done' })
    .where(eq(schema.tasks.id, task.id));
  await expect(
    fixture.engine.editTask({
      orgId: fixture.orgId,
      taskId: task.id,
      memberId: fixture.memberId,
      patch: { title: 'Updated title' },
    }),
  ).rejects.toMatchObject({ code: 'task_closed' });
});

it('edits a blocked task with stable criterion IDs and reopens it with an edit prompt', async () => {
  const prompts: string[] = [];
  const fixture = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text: 'Working on the updated task.',
        sessionId: null,
      };
    },
  }));
  fixtures.push(fixture);
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Blocked task',
    criteria: ['Old criterion'],
    assigneeAgentId: fixture.yardieId,
    verifierAgentId: fixture.yardieId,
  });
  const existingCriterionId = task.criteria[0]?.id;
  if (!existingCriterionId) throw new Error('Criterion ID is missing');
  const firstRunId = fixture.queue.jobs[0]?.payload.runId;
  if (!firstRunId) throw new Error('Initial task run was not queued');
  await fixture.db
    .update(schema.agentRuns)
    .set({
      status: 'done',
      brainSessionId: 'previous-task-session',
      finishedAt: new Date(),
    })
    .where(eq(schema.agentRuns.id, firstRunId));
  await fixture.db
    .update(schema.tasks)
    .set({
      status: 'blocked',
      blocker: {
        by: 'system',
        code: 'no_completion',
        reason: 'Needs edits',
        needs: '',
      },
      attempts: 2,
      reminders: 1,
    })
    .where(eq(schema.tasks.id, task.id));

  const updated = await fixture.engine.editTask({
    orgId: fixture.orgId,
    taskId: task.id,
    memberId: fixture.memberId,
    patch: {
      title: 'Clarified task',
      description: 'Updated description',
      criteria: [
        { id: existingCriterionId, text: 'Clarified existing criterion' },
        { text: 'New criterion' },
      ],
    },
  });

  expect(updated).toMatchObject({
    title: 'Clarified task',
    description: 'Updated description',
    status: 'in_progress',
    blocker: null,
    criteria: [
      { id: existingCriterionId, text: 'Clarified existing criterion' },
      { text: 'New criterion' },
    ],
  });
  const [resetCounters] = await fixture.db
    .select({
      attempts: schema.tasks.attempts,
      reminders: schema.tasks.reminders,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, task.id));
  expect(resetCounters).toEqual({ attempts: 0, reminders: 0 });
  expect(updated.criteria[1]?.id).toBeTruthy();
  expect(updated.criteria[1]?.id).not.toBe(existingCriterionId);
  expect(fixture.queue.jobs).toHaveLength(2);
  const resumedRunId = fixture.queue.jobs[1]?.payload.runId;
  if (!resumedRunId) throw new Error('Edited task run was not queued');
  const [resumedRun] = await fixture.db
    .select({
      reason: schema.agentRuns.reason,
      brainSessionId: schema.agentRuns.brainSessionId,
    })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, resumedRunId));
  expect(resumedRun).toEqual({
    reason: 'task',
    brainSessionId: 'previous-task-session',
  });
  const events = await fixture.engine.loadTaskEvents(fixture.orgId, task.id);
  expect(events.map(({ kind }) => kind)).toEqual([
    'created',
    'started',
    'edited',
    'unblocked',
    'started',
  ]);
  expect(events[2]?.data).toMatchObject({
    before: {
      title: 'Blocked task',
      criteria: task.criteria,
    },
    after: {
      title: 'Clarified task',
      criteria: updated.criteria,
    },
  });

  await fixture.engine.executeRun(resumedRunId);
  expect(prompts[0]).toContain(
    `A tarefa foi editada por Member. Novos critérios: [${existingCriterionId}] Clarified existing criterion, [${updated.criteria[1]?.id}] New criterion`,
  );
});

it('cancels the task tree, its active runs, and rejects a non-creator non-owner', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  await fixture.db
    .update(schema.agents)
    .set({ role: 'workspace_bot' })
    .where(eq(schema.agents.id, fixture.yardieId));
  const parent = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Parent task',
    criteria: ['Parent criterion'],
    assigneeAgentId: fixture.yardieId,
  });
  await expect(
    fixture.engine.cancelTask({
      orgId: fixture.orgId,
      taskId: parent.id,
      memberId: fixture.outsiderMemberId,
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });

  const childId = newId();
  const childMessageId = newId();
  const childRunId = newId();
  await fixture.db.insert(schema.tasks).values({
    id: childId,
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    title: 'Child task',
    criteria: [{ id: 'child-criterion', text: 'Child criterion' }],
    assigneeAgentId: fixture.yardieId,
    verifierAgentId: fixture.yardieId,
    createdByMemberId: fixture.memberId,
    parentTaskId: parent.id,
    rootTaskId: parent.id,
    status: 'in_progress',
  });
  await fixture.db.insert(schema.messages).values({
    id: childMessageId,
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    authorKind: 'system',
    body: 'Tarefa: Child task',
    hop: 0,
    taskId: childId,
  });
  await fixture.db.insert(schema.agentRuns).values({
    id: childRunId,
    orgId: fixture.orgId,
    agentId: fixture.yardieId,
    channelId: fixture.channelId,
    triggerMessageId: childMessageId,
    status: 'running',
    hop: 0,
    reason: 'task',
    taskId: childId,
    transcript: { version: 1, turns: [] },
  });

  const canceled = await fixture.engine.cancelTask({
    orgId: fixture.orgId,
    taskId: parent.id,
    memberId: fixture.memberId,
  });

  expect(canceled.status).toBe('canceled');
  expect((await fixture.engine.loadTask(fixture.orgId, childId)).status).toBe(
    'canceled',
  );
  expect((await fixture.engine.loadRun(childRunId)).status).toBe('canceled');
  const parentRunId = fixture.queue.jobs[0]?.payload.runId;
  if (!parentRunId) throw new Error('Parent task run was not queued');
  expect((await fixture.engine.loadRun(parentRunId)).status).toBe('canceled');
  expect(
    (await fixture.engine.loadTaskEvents(fixture.orgId, childId)).map(
      (event) => event.kind,
    ),
  ).toEqual(['canceled']);
});

it('allows a non-owner task creator to cancel their task', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const userId = newId();
  const memberId = newId();
  await fixture.db.insert(schema.user).values({
    id: userId,
    name: 'Channel Member',
    email: `${userId}@test`,
  });
  await fixture.db.insert(schema.members).values({
    id: memberId,
    orgId: fixture.orgId,
    userId,
    role: 'member',
  });
  await fixture.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    memberId,
  });
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    author: { kind: 'member', memberId },
    title: 'Member task',
    criteria: ['One criterion'],
    assigneeAgentId: fixture.yardieId,
    verifierAgentId: fixture.yardieId,
  });

  const canceled = await fixture.engine.cancelTask({
    orgId: fixture.orgId,
    taskId: task.id,
    memberId,
  });
  expect(canceled.status).toBe('canceled');
});
