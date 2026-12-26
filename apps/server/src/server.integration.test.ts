import { afterEach, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { createApp } from './app';
import { createAuth } from './auth';
import { createMachineHub } from './machines/hub';
import { createRunnerBrain } from './machines/runner-brain';
import { createBrowserRealtime } from './realtime/browser';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createServer } from './server';
import { createTestSession } from './test-auth';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

it('A10: the in-memory runner requests permission, receives approval, resumes and completes', async () => {
  const db = await createTestDb();
  databases.push(db);
  const session = await createTestSession(db);
  const orgId = newId();
  const channelId = newId();
  const memberId = newId();
  const machineId = newId();
  const agentId = newId();
  const token = 'integration-runner-token';
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: 'org' });
  await db
    .insert(schema.members)
    .values({ id: memberId, orgId, userId: session.user.id, role: 'owner' });
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'general' });
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, memberId });
  await db.insert(schema.machines).values({
    id: machineId,
    orgId,
    name: 'local',
    tokenHash: createHash('sha256').update(token).digest('hex'),
  });
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Yardie',
    handle: 'yardie',
    instructions: 'help',
    brain: 'claude_code',
    machineId,
  });
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, agentId });

  const eventBus = createMemoryEventBus();
  const queue = new MemoryJobQueue();
  const gateway = createToolGateway({
    db,
    queue,
    events: {
      publish: async (event) => {
        if (event.type === 'approval.updated')
          await eventBus.publish({
            type: event.type,
            orgId: event.orgId,
            channelId: event.channelId,
            taskId: event.taskId,
            approvalId: event.approval.id,
          });
        else if (event.type === 'question.updated')
          await eventBus.publish({
            type: event.type,
            orgId: event.orgId,
            channelId: event.channelId,
            taskId: event.taskId,
            questionId: event.question.id,
          });
        else if (event.type !== 'run.step') await eventBus.publish(event);
      },
    },
  });
  const hub = createMachineHub({
    db,
    mcpCall: async (call, turn) => {
      if (!turn.turnCtx)
        return {
          type: 'mcp.result',
          id: call.id,
          ok: false,
          error: { code: 'forbidden', message: 'No turn context' },
        };
      const result =
        call.kind === 'permission'
          ? await gateway.permission(turn.turnCtx, {
              tool: call.name ?? '',
              input: call.input,
              workdir: call.workdir,
              home: call.home,
            })
          : call.kind === 'list'
            ? { tools: await gateway.listTools(turn.turnCtx) }
            : await gateway.call(turn.turnCtx, {
                name: call.name ?? '',
                input: call.input,
              });
      return { type: 'mcp.result', id: call.id, ok: true, result };
    },
  });
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  let realtime!: ReturnType<typeof createBrowserRealtime>;
  const engine = createEngine({
    db,
    queue,
    gateway,
    brainFor: (agent) => createRunnerBrain(hub, agent.machineId),
    events: createEngineEvents(
      eventBus,
      (event) => realtime.publishDelta(event),
      (event) => realtime.publishStep(event),
    ),
  });
  realtime = createBrowserRealtime({ db, auth, engine, eventBus });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    trustedOrigins: ['http://localhost:3000'],
  });
  const server = createServer({ app, hub, realtime, production: false });
  const upgraded: Array<{ kind: string; request: Request }> = [];
  const bunServer = {
    upgrade(request: Request, { data }: { data: { kind: string } }) {
      upgraded.push({ kind: data.kind, request });
      return true;
    },
  };
  const runnerRequest = new Request('http://localhost/api/runner');
  await server.fetch(runnerRequest, bunServer);
  const runnerFrames: Record<string, unknown>[] = [];
  const runnerSocket = {
    data: { kind: 'runner' as const },
    send(frame: string) {
      const parsed = JSON.parse(frame) as Record<string, unknown>;
      runnerFrames.push(parsed);
      if (parsed.type === 'mcp.result') {
        const result = parsed.result as { behavior?: string } | undefined;
        const requestId = String(parsed.id).replace(/^permission-/, '');
        void (async () => {
          if (result?.behavior === 'allow')
            await server.websocket.message(
              runnerSocket,
              JSON.stringify({
                type: 'event',
                id: requestId,
                event: { type: 'text_delta', text: 'Pushed ' },
              }),
            );
          await server.websocket.message(
            runnerSocket,
            JSON.stringify({
              type: 'result',
              id: requestId,
              ok: true,
              text: result?.behavior === 'allow' ? 'Pushed' : '',
              sessionId: 'session-1',
            }),
          );
        })();
      }
      if (parsed.type === 'request') {
        const id = parsed.id as string;
        const turn = parsed.turn as { toolToken: string };
        void (async () => {
          await server.websocket.message(
            runnerSocket,
            JSON.stringify({
              type: 'event',
              id,
              event: {
                type: 'tool_call',
                toolUseId: `toolu-${id}`,
                name: 'Bash',
                input: {
                  command: 'git push origin x',
                  dangerouslyDisableSandbox: true,
                },
                origin: 'cli',
              },
            }),
          );
          await server.websocket.message(
            runnerSocket,
            JSON.stringify({
              type: 'mcp.call',
              id: `permission-${id}`,
              turnId: id,
              toolToken: turn.toolToken,
              kind: 'permission',
              name: 'Bash',
              input: {
                command: 'git push origin x',
                dangerouslyDisableSandbox: true,
              },
              workdir: '/tmp/yardie',
              home: '/tmp/home',
            }),
          );
        })();
      }
    },
    close() {},
  };
  await server.websocket.open(runnerSocket);
  await server.websocket.message(
    runnerSocket,
    JSON.stringify({
      type: 'hello',
      token,
      protocolVersion: 12,
      os: 'test',
      arch: 'test',
      runnerVersion: 'test',
      executors: { claude: { available: true, version: 'test' } },
      capabilities: {
        browser: { installed: false },
        desktop: {
          platform: 'linux',
          supported: false,
          accessibility: 'unknown',
          screenRecording: 'unknown',
        },
      },
    }),
  );
  expect(runnerFrames[0]).toEqual({
    type: 'welcome',
    protocolVersion: 12,
    machineId,
  });

  const browserRequest = new Request(`http://localhost/api/ws?orgId=${orgId}`, {
    headers: { cookie: session.cookie },
  });
  await server.fetch(browserRequest, bunServer);
  const browserFrames: Record<string, unknown>[] = [];
  const browserSocket = {
    data: { kind: 'browser', request: browserRequest },
    send(data: string) {
      browserFrames.push(JSON.parse(data) as Record<string, unknown>);
    },
    close() {},
  };
  await server.websocket.open(browserSocket as never);

  const response = await server.fetch(
    new Request(
      `http://localhost/api/orgs/${orgId}/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers: {
          cookie: session.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ body: '@yardie oi' }),
      },
    ),
    bunServer,
  );
  expect(response?.status).toBe(201);
  const job = queue.jobs[0];
  expect(job).toBeDefined();
  await engine.executeRun(job?.payload.runId ?? '');
  const runId = job?.payload.runId ?? '';
  expect(await engine.loadRun(runId)).toMatchObject({
    status: 'waiting_approval',
  });
  expect(browserFrames).toContainEqual(
    expect.objectContaining({
      type: 'approval.updated',
      approval: expect.objectContaining({ status: 'pending' }),
    }),
  );
  expect(browserFrames).toContainEqual(
    expect.objectContaining({
      type: 'run.step',
      step: expect.objectContaining({ kind: 'tool_call' }),
    }),
  );
  const [approval] = await db.select().from(schema.approvals);
  if (!approval) throw new Error('Expected pending approval');
  const decision = await app.request(
    `/api/orgs/${orgId}/approvals/${approval.id}/decision`,
    {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ decision: 'approve' }),
    },
  );
  expect(decision.status).toBe(200);
  const resumeJob = queue.jobs.at(-1);
  expect(resumeJob).toBeDefined();
  await engine.executeRun(resumeJob?.payload.runId ?? '');
  expect(await engine.loadRun(runId)).toMatchObject({
    status: 'done',
  });
  expect(browserFrames.map((frame) => frame.type)).toContain('run.updated');
  expect(browserFrames.map((frame) => frame.type)).toContain('run.delta');
  expect(
    browserFrames.some(
      (frame) =>
        frame.type === 'message.created' &&
        (frame.message as { body?: string }).body === 'Pushed',
    ),
  ).toBe(true);
  await server.websocket.close(runnerSocket);
  await realtime.closeAll();
});
