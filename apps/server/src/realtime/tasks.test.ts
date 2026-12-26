import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import type { MessageDTO, TaskDTO, TaskEventDTO } from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createAuth } from '../auth';
import { createTestSession } from '../test-auth';
import { createBrowserRealtime } from './browser';
import { createMemoryEventBus } from './events';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

it('hydrates task references and sends them only to channel members', async () => {
  const db = await createTestDb();
  databases.push(db);
  const memberSession = await createTestSession(db);
  const orgSession = await createTestSession(db);
  const orgId = newId();
  const channelId = newId();
  const memberId = newId();
  const orgOnlyMemberId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: memberId, orgId, userId: memberSession.user.id, role: 'member' },
    { id: orgOnlyMemberId, orgId, userId: orgSession.user.id, role: 'member' },
  ]);
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'general' });
  await db.insert(schema.channelMembers).values({
    id: newId(),
    orgId,
    channelId,
    memberId,
  });
  const agentId = newId();
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Reviewer',
    handle: 'reviewer',
    instructions: '',
    brain: 'claude_code',
  });

  const taskId = newId();
  await db.insert(schema.tasks).values({
    id: taskId,
    orgId,
    originChannelId: channelId,
    title: 'Review README',
    description: '',
    criteria: [{ id: 'criterion-1', text: 'Install steps are current' }],
    assigneeKind: 'agent',
    assigneeAgentId: agentId,
    verifierAgentId: agentId,
    createdByMemberId: memberId,
    status: 'in_progress',
    followUp: 'live',
    followUpInterval: 15,
    channelDisplay: 'running',
  });
  const task: TaskDTO = {
    id: taskId,
    channelId,
    title: 'Review README',
    description: '',
    criteria: [{ id: 'criterion-1', text: 'Install steps are current' }],
    status: 'in_progress',
    followUp: 'live',
    followUpInterval: 15,
    channelDisplay: 'running',
    assignee: {
      kind: 'agent',
      id: 'agent-1',
      handle: 'reviewer',
      name: 'Reviewer',
      avatar: null,
    },
    verifier: { id: 'agent-2', handle: 'yardie', name: 'Yardie' },
    createdBy: { kind: 'member', id: memberId, name: 'Member' },
    sourceMessageId: null,
    origin: { channelId, channelName: 'general', messageId: null },
    parentTaskId: null,
    rootTaskId: null,
    blocker: null,
    attempts: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
    dueAt: null,
    overdueAt: null,
    reminderOffsetMinutes: 60,
    originKind: 'manual',
    subtasks: [],
    progress: { done: 0, total: 0 },
    hasBlockedChild: false,
  };
  const taskEvent: TaskEventDTO = {
    id: 'event-1',
    taskId,
    seq: 1,
    kind: 'created',
    actor: { kind: 'member', id: memberId, name: 'Member' },
    data: { title: task.title },
    createdAt: new Date().toISOString(),
  };
  const message: MessageDTO = {
    id: 'message-1',
    channelId: null,
    body: 'Task update',
    hop: 0,
    createdAt: new Date().toISOString(),
    clientId: null,
    rootMessageId: null,
    taskId,
    taskRef: null,
    sentByTask: null,
    author: { kind: 'system' },
    runId: null,
  };
  let hydratedTasks = 0;
  const eventBus = createMemoryEventBus();
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const realtime = createBrowserRealtime({
    db,
    auth,
    eventBus,
    engine: {
      async loadMessage() {
        return message;
      },
      async loadRun() {
        throw new Error('Unexpected run reference');
      },
      async loadTask() {
        hydratedTasks += 1;
        return task;
      },
      async loadTaskEvent() {
        return taskEvent;
      },
      async loadAgent() {
        return {
          id: agentId,
          ownerMemberId: null,
          handle: 'reviewer',
          name: 'Reviewer',
          description: '',
          instructions: '',
          tools: ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash'],
          model: null,
          modelProviderMode: 'default',
          modelProviderId: null,
          effort: null,
          defaultFollowUp: 'live',
          defaultFollowUpInterval: 15,
          role: 'agent',
          yolo: false,
          avatar: null,
          machineId: null,
          createdAt: new Date().toISOString(),
          teams: [],
          activity: {
            state: 'working',
            runId: 'private-run',
            taskId,
            detail: 'tool',
            tool: 'Bash',
          },
          openTasks: 1,
          mcpServerIds: [],
          cliToolIds: [],
        };
      },
    },
  });
  await realtime.ready;
  const memberFrames: string[] = [];
  const orgFrames: string[] = [];
  const memberSocket = {
    send: (frame: string) => memberFrames.push(frame),
    close() {},
  };
  const orgSocket = {
    send: (frame: string) => orgFrames.push(frame),
    close() {},
  };
  await realtime.open(
    memberSocket,
    new Request(`http://localhost/api/ws?orgId=${orgId}`, {
      headers: { cookie: memberSession.cookie },
    }),
  );
  await realtime.open(
    orgSocket,
    new Request(`http://localhost/api/ws?orgId=${orgId}`, {
      headers: { cookie: orgSession.cookie },
    }),
  );

  await eventBus.publish({ type: 'task.updated', orgId, channelId, taskId });
  await eventBus.publish({
    type: 'task.event',
    orgId,
    channelId,
    taskId,
    eventId: taskEvent.id,
  });
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: message.id,
    taskId,
  });

  expect(memberFrames.map((frame) => JSON.parse(frame))).toEqual([
    { type: 'task.updated', task },
    { type: 'task.event', taskId, event: taskEvent },
    { type: 'message.created', message },
  ]);
  expect(orgFrames).toEqual([]);
  expect(hydratedTasks).toBe(1);
  await eventBus.publish({ type: 'agent.activity', orgId, agentId });
  expect(JSON.parse(memberFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'agent.activity',
    activity: { taskId },
  });
  expect(JSON.parse(orgFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'agent.activity',
    activity: { state: 'working', runId: 'private-run' },
  });
  expect(JSON.parse(orgFrames.at(-1) ?? 'null').activity).not.toHaveProperty(
    'taskId',
  );
  // A8 (GUI-24): o detalhe segue para todos; a ferramenta só para quem vê a tarefa
  expect(JSON.parse(memberFrames.at(-1) ?? 'null').activity).toMatchObject({
    detail: 'tool',
    tool: 'Bash',
  });
  expect(JSON.parse(orgFrames.at(-1) ?? 'null').activity).toMatchObject({
    detail: 'tool',
  });
  expect(JSON.parse(orgFrames.at(-1) ?? 'null').activity).not.toHaveProperty(
    'tool',
  );
  realtime.close(memberSocket);
  realtime.close(orgSocket);
  await realtime.closeAll();
}, 20_000);

it('passo 9 03: realtime filters checkups and result_only while publishing task state signals', async () => {
  const db = await createTestDb();
  databases.push(db);
  const creator = await createTestSession(db);
  const peer = await createTestSession(db);
  const orgId = newId();
  const creatorMemberId = newId();
  const peerMemberId = newId();
  const agentId = newId();
  const taskId = newId();
  const runId = newId();
  const triggerMessageId = newId();
  const approvalId = newId();
  const questionId = newId();
  await db.insert(schema.organizations).values({
    id: orgId,
    name: 'Org',
    slug: orgId,
  });
  await db.insert(schema.members).values([
    {
      id: creatorMemberId,
      orgId,
      userId: creator.user.id,
      role: 'member',
    },
    { id: peerMemberId, orgId, userId: peer.user.id, role: 'member' },
  ]);
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Reviewer',
    handle: 'reviewer',
    instructions: '',
    brain: 'claude_code',
  });
  await db.insert(schema.tasks).values({
    id: taskId,
    orgId,
    title: 'Channel-less review',
    description: '',
    criteria: [{ id: 'criterion-1', text: 'Review is complete' }],
    assigneeKind: 'agent',
    assigneeAgentId: agentId,
    verifierAgentId: agentId,
    createdByMemberId: creatorMemberId,
    status: 'in_progress',
    followUp: 'checkups',
  });
  await db.insert(schema.messages).values({
    id: triggerMessageId,
    orgId,
    channelId: null,
    authorKind: 'system',
    body: 'Review the task',
    hop: 0,
    taskId,
  });
  await db.insert(schema.agentRuns).values({
    id: runId,
    orgId,
    agentId,
    channelId: null,
    triggerMessageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
    reason: 'task',
    taskId,
  });
  await db.insert(schema.approvals).values({
    id: approvalId,
    orgId,
    runId,
    agentId,
    channelId: null,
    toolName: 'Read',
    input: {},
    actionHash: 'hash',
    title: 'Read a file',
    detail: 'Review request',
  });
  await db.insert(schema.agentQuestions).values({
    id: questionId,
    orgId,
    runId,
    agentId,
    channelId: null,
    askedMemberId: creatorMemberId,
    question: 'Which version?',
  });
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const eventBus = createMemoryEventBus();
  let loadedMessage: MessageDTO & { metadata?: { checkup?: boolean } } = {
    id: newId(),
    channelId: null,
    body: 'Check-up: fabricated by agent',
    hop: 0,
    createdAt: new Date().toISOString(),
    clientId: null,
    rootMessageId: null,
    taskId,
    taskRef: null,
    sentByTask: null,
    author: {
      kind: 'agent',
      id: agentId,
      name: 'Reviewer',
      handle: 'reviewer',
      avatar: null,
    },
    runId,
  };
  const realtime = createBrowserRealtime({
    db,
    auth,
    eventBus,
    engine: {
      async loadMessage() {
        return loadedMessage;
      },
      async loadRun() {
        throw new Error('Unexpected run reference');
      },
    },
  });
  await realtime.ready;
  const creatorFrames: string[] = [];
  const peerFrames: string[] = [];
  const creatorSocket = {
    send: (frame: string) => creatorFrames.push(frame),
    close() {},
  };
  const peerSocket = {
    send: (frame: string) => peerFrames.push(frame),
    close() {},
  };
  const url = `http://localhost/api/ws?orgId=${orgId}`;
  await realtime.open(
    creatorSocket,
    new Request(url, { headers: { cookie: creator.cookie } }),
  );
  await realtime.open(
    peerSocket,
    new Request(url, { headers: { cookie: peer.cookie } }),
  );

  await realtime.publishDelta({
    type: 'run.delta',
    orgId,
    channelId: null,
    taskId,
    runId,
    text: 'streaming output',
  });
  await realtime.publishStep({
    type: 'run.step',
    step: {
      runId,
      channelId: null,
      taskId,
      seq: 1,
      kind: 'tool_result',
      toolUseId: 'tool-1',
      name: null,
      agent: null,
      task: null,
      summary: 'Review complete',
      ok: true,
      createdAt: new Date().toISOString(),
    },
  });
  await eventBus.publish({
    type: 'approval.updated',
    orgId,
    channelId: null,
    taskId,
    approvalId,
  });
  await eventBus.publish({
    type: 'question.updated',
    orgId,
    channelId: null,
    taskId,
    questionId,
  });

  for (const frames of [creatorFrames, peerFrames]) {
    const events = frames.map(
      (frame) =>
        JSON.parse(frame) as {
          type: string;
          taskId?: string;
          text?: string;
          step?: { taskId: string };
          approval?: { taskId: string };
          question?: { taskId: string };
        },
    );
    expect(events.map(({ type }) => type)).toEqual([
      'task.runs.updated',
      'approval.updated',
      'question.updated',
    ]);
    expect(events[0]).toMatchObject({ rootTaskId: taskId, taskId, runId });
    expect(events[1]).toMatchObject({ taskId, approval: { taskId } });
    expect(events[2]).toMatchObject({ taskId, question: { taskId } });
  }
  const priorFrameCount = creatorFrames.length;
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(creatorFrames).toHaveLength(priorFrameCount);
  loadedMessage = {
    ...loadedMessage,
    id: newId(),
    body: 'Check-up: persisted summary',
    author: { kind: 'system' },
    metadata: { checkup: true },
  };
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(JSON.parse(creatorFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'message.created',
    message: { metadata: { checkup: true } },
  });
  // âncora "Tarefa: …" (mensagem do sistema sem metadata.checkup): chega ao vivo em check-ups e só resultado
  const anchor = (id: string): typeof loadedMessage => ({
    ...loadedMessage,
    id,
    body: 'Tarefa: Channel-less review',
    author: { kind: 'system' },
    metadata: {},
  });
  loadedMessage = anchor(newId());
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(JSON.parse(creatorFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'message.created',
    message: { body: 'Tarefa: Channel-less review' },
  });
  await db
    .update(schema.tasks)
    .set({ followUp: 'result_only' })
    .where(eq(schema.tasks.id, taskId));
  loadedMessage = anchor(newId());
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(JSON.parse(creatorFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'message.created',
    message: { id: loadedMessage.id },
  });
  loadedMessage = {
    ...loadedMessage,
    id: newId(),
    body: 'Check-up: hidden in result_only',
    metadata: { checkup: true },
  };
  const beforeHiddenCheckup = creatorFrames.length;
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(creatorFrames).toHaveLength(beforeHiddenCheckup);
  const afterCheckup = creatorFrames.length;
  loadedMessage = {
    ...loadedMessage,
    id: newId(),
    body: 'Intermediate output',
    author: {
      kind: 'agent',
      id: agentId,
      name: 'Reviewer',
      handle: 'reviewer',
      avatar: null,
    },
  };
  await eventBus.publish({
    type: 'message.created',
    orgId,
    channelId: null,
    messageId: loadedMessage.id,
    taskId,
  });
  expect(creatorFrames).toHaveLength(afterCheckup);
  await realtime.publishStep({
    type: 'run.step',
    step: {
      runId,
      channelId: null,
      taskId,
      seq: 2,
      kind: 'tool_result',
      toolUseId: 'tool-2',
      name: null,
      agent: null,
      task: null,
      summary: 'State changed',
      ok: true,
      createdAt: new Date().toISOString(),
    },
  });
  expect(JSON.parse(creatorFrames.at(-1) ?? 'null')).toMatchObject({
    type: 'task.runs.updated',
    taskId,
    runId,
  });
  realtime.close(creatorSocket);
  realtime.close(peerSocket);
  await realtime.closeAll();
}, 20_000);

it('updates task activity by rootTaskId and sends completion notifications to the human creator', async () => {
  const db = await createTestDb();
  databases.push(db);
  const creator = await createTestSession(db);
  const peer = await createTestSession(db);
  const orgId = newId();
  const channelId = newId();
  const creatorMemberId = newId();
  const peerMemberId = newId();
  const agentId = newId();
  const rootTaskId = newId();
  const childTaskId = newId();
  const messageId = newId();
  const runId = newId();
  await db.insert(schema.organizations).values({
    id: orgId,
    name: 'Org',
    slug: orgId,
  });
  await db.insert(schema.members).values([
    { id: creatorMemberId, orgId, userId: creator.user.id, role: 'member' },
    { id: peerMemberId, orgId, userId: peer.user.id, role: 'member' },
  ]);
  await db.insert(schema.channels).values({
    id: channelId,
    orgId,
    name: 'general',
  });
  await db.insert(schema.channelMembers).values([
    { id: newId(), orgId, channelId, memberId: creatorMemberId },
    { id: newId(), orgId, channelId, memberId: peerMemberId },
  ]);
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Reviewer',
    handle: 'reviewer',
    instructions: '',
    brain: 'claude_code',
  });
  await db.insert(schema.tasks).values([
    {
      id: rootTaskId,
      orgId,
      originChannelId: channelId,
      title: 'Root task',
      description: '',
      criteria: [{ id: 'root-criterion', text: 'Root is complete' }],
      assigneeKind: 'agent',
      assigneeAgentId: agentId,
      createdByMemberId: creatorMemberId,
      status: 'in_progress',
    },
    {
      id: childTaskId,
      orgId,
      originChannelId: channelId,
      title: 'Child task',
      description: '',
      criteria: [{ id: 'child-criterion', text: 'Child is complete' }],
      assigneeKind: 'agent',
      assigneeAgentId: agentId,
      createdByMemberId: creatorMemberId,
      parentTaskId: rootTaskId,
      rootTaskId,
      status: 'in_progress',
    },
  ]);
  await db.insert(schema.messages).values({
    id: messageId,
    orgId,
    channelId,
    authorKind: 'system',
    body: 'Child task',
    hop: 0,
    taskId: childTaskId,
  });
  await db.insert(schema.agentRuns).values({
    id: runId,
    orgId,
    agentId,
    channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 0,
    reason: 'task',
    taskId: childTaskId,
    transcript: { version: 1, turns: [] },
  });
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const eventBus = createMemoryEventBus();
  const realtime = createBrowserRealtime({
    db,
    auth,
    eventBus,
    engine: {
      async loadMessage() {
        throw new Error('Unexpected message reference');
      },
      async loadRun() {
        throw new Error('Unexpected run reference');
      },
    },
  });
  await realtime.ready;
  const creatorFrames: string[] = [];
  const peerFrames: string[] = [];
  const creatorSocket = {
    send: (frame: string) => creatorFrames.push(frame),
    close() {},
  };
  const peerSocket = {
    send: (frame: string) => peerFrames.push(frame),
    close() {},
  };
  const url = `http://localhost/api/ws?orgId=${orgId}`;
  await realtime.open(
    creatorSocket,
    new Request(url, { headers: { cookie: creator.cookie } }),
  );
  await realtime.open(
    peerSocket,
    new Request(url, { headers: { cookie: peer.cookie } }),
  );

  await realtime.publishStep({
    type: 'run.step',
    step: {
      runId,
      channelId,
      taskId: childTaskId,
      seq: 1,
      kind: 'tool_result',
      toolUseId: 'tool-1',
      name: null,
      agent: null,
      task: null,
      summary: 'Child step changed',
      ok: true,
      createdAt: new Date().toISOString(),
    },
  });
  await eventBus.publish({
    type: 'notification',
    orgId,
    memberId: creatorMemberId,
    kind: 'task_done',
    channelId,
    taskId: rootTaskId,
    title: 'Root task',
  });

  const creatorEvents = creatorFrames.map((frame) => JSON.parse(frame));
  const peerEvents = peerFrames.map((frame) => JSON.parse(frame));
  expect(creatorEvents[0]).toEqual({
    type: 'task.runs.updated',
    rootTaskId,
    taskId: childTaskId,
    runId,
  });
  expect(peerEvents[0]).toEqual(creatorEvents[0]);
  expect(creatorEvents.map(({ type }) => type)).toEqual([
    'task.runs.updated',
    'notification',
  ]);
  expect(peerEvents.map(({ type }) => type)).toEqual(['task.runs.updated']);
  expect(creatorEvents[1]).toEqual({
    type: 'notification',
    kind: 'task_done',
    channelId,
    taskId: rootTaskId,
    title: 'Root task',
  });
  realtime.close(creatorSocket);
  realtime.close(peerSocket);
  await realtime.closeAll();
}, 20_000);

it('passo 9 fix-web: forwards agent.rule.updated (ids only) to every browser of the org', async () => {
  const db = await createTestDb();
  databases.push(db);
  const session = await createTestSession(db);
  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values({
    id: newId(),
    orgId,
    userId: session.user.id,
    role: 'member',
  });
  const eventBus = createMemoryEventBus();
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const realtime = createBrowserRealtime({
    db,
    auth,
    eventBus,
    engine: {} as never,
  });
  await realtime.ready;
  const frames: string[] = [];
  const socket = { send: (frame: string) => frames.push(frame), close() {} };
  await realtime.open(
    socket,
    new Request(`http://localhost/api/ws?orgId=${orgId}`, {
      headers: { cookie: session.cookie },
    }),
  );
  await eventBus.publish({
    type: 'agent.rule.updated',
    orgId,
    agentId: 'agent-1',
    ruleId: 'rule-1',
  });
  expect(frames.map((f) => JSON.parse(f))).toEqual([
    { type: 'agent.rule.updated', agentId: 'agent-1', ruleId: 'rule-1' },
  ]);
  realtime.close(socket);
  await realtime.closeAll();
}, 20_000);

it('GUI-29 A4: forwards agent.goal.updated (ids only) to every browser of the org', async () => {
  const db = await createTestDb();
  databases.push(db);
  const session = await createTestSession(db);
  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values({
    id: newId(),
    orgId,
    userId: session.user.id,
    role: 'member',
  });
  const eventBus = createMemoryEventBus();
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const realtime = createBrowserRealtime({
    db,
    auth,
    eventBus,
    engine: {} as never,
  });
  await realtime.ready;
  const frames: string[] = [];
  const socket = { send: (frame: string) => frames.push(frame), close() {} };
  await realtime.open(
    socket,
    new Request(`http://localhost/api/ws?orgId=${orgId}`, {
      headers: { cookie: session.cookie },
    }),
  );
  await eventBus.publish({
    type: 'agent.goal.updated',
    orgId,
    agentId: 'agent-1',
    goalId: 'goal-1',
  });
  expect(frames.map((f) => JSON.parse(f))).toEqual([
    { type: 'agent.goal.updated', agentId: 'agent-1', goalId: 'goal-1' },
  ]);
  realtime.close(socket);
  await realtime.closeAll();
}, 20_000);
