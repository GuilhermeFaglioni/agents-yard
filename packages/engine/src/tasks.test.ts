import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { validateTaskDraft } from './tasks';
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
