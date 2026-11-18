import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import type { MessageDTO, TaskDTO, TaskEventDTO } from '@agents-yard/engine';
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
  });
  const task: TaskDTO = {
    id: taskId,
    channelId,
    title: 'Review README',
    description: '',
    criteria: [{ id: 'criterion-1', text: 'Install steps are current' }],
    status: 'in_progress',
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
  realtime.close(memberSocket);
  realtime.close(orgSocket);
  await realtime.closeAll();
}, 20_000);
