import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createBrowserRealtime } from './realtime/browser';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

async function fixture() {
  const db = await createTestDb();
  databases.push(db);
  const options = {
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  };
  const auth = createAuth(options);
  const eventBus = createMemoryEventBus();
  let deltaHandler: (
    event: import('@agents-yard/engine').EngineEvent & { type: 'run.delta' },
  ) => void | Promise<void> = () => {};
  const queue = new MemoryJobQueue();
  const engine = createEngine({
    db,
    queue,
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, (event) => deltaHandler(event)),
  });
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
            approvalId: event.approval.id,
          });
        else if (event.type === 'question.updated')
          await eventBus.publish({
            type: event.type,
            orgId: event.orgId,
            channelId: event.channelId,
            questionId: event.question.id,
          });
        else await eventBus.publish(event);
      },
    },
  });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    trustedOrigins: ['http://localhost:3000'],
  });
  return {
    db,
    auth,
    app,
    engine,
    eventBus,
    setDeltaHandler: (handler: typeof deltaHandler) => {
      deltaHandler = handler;
    },
  };
}

async function addMemberChannel(
  db: Awaited<ReturnType<typeof createTestDb>>,
  userId: string,
  { agent = false } = {},
) {
  const orgId = newId();
  const channelId = newId();
  const memberId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Test Org', slug: `org-${orgId}` });
  await db
    .insert(schema.members)
    .values({ id: memberId, orgId, userId, role: 'owner' });
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'general' });
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, memberId });
  if (agent) {
    const agentId = newId();
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: 'help',
      brain: 'claude_code',
    });
    await db
      .insert(schema.channelMembers)
      .values({ id: newId(), orgId, channelId, agentId });
  }
  return { orgId, channelId, memberId };
}

describe('server API', () => {
  it('A1: health is public and API routes require a Better Auth session', async () => {
    const { app } = await fixture();
    expect((await app.request('/api/health')).status).toBe(200);
    const response = await app.request('/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: 'unauthorized', message: 'Authentication required' },
    });
    const signup = await app.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Blocked',
        email: 'blocked@example.com',
        password: 'a-long-enough-password',
      }),
    });
    expect(signup.status).toBe(400);
  });

  it('A2: organization and channel membership have distinct authorization results', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const orgId = newId();
    const otherOrgId = newId();
    const channelId = newId();
    const otherChannelId = newId();
    const memberId = newId();
    await db.insert(schema.organizations).values([
      { id: orgId, name: 'Org', slug: `org-${orgId}` },
      { id: otherOrgId, name: 'Other', slug: `org-${otherOrgId}` },
    ]);
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: session.user.id, role: 'member' });
    await db.insert(schema.channels).values([
      { id: channelId, orgId, name: 'private' },
      { id: otherChannelId, orgId: otherOrgId, name: 'elsewhere' },
    ]);
    const headers = { cookie: session.cookie };
    expect(
      (await app.request(`/api/orgs/${otherOrgId}/channels`, { headers }))
        .status,
    ).toBe(403);
    expect(
      (
        await app.request(
          `/api/orgs/${orgId}/channels/${otherChannelId}/messages`,
          { headers },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
          headers,
        })
      ).status,
    ).toBe(403);
  });

  it('does not reveal another organization channels to a non-member', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const orgId = newId();
    const channelId = newId();
    await db.insert(schema.organizations).values({
      id: orgId,
      name: 'Private Org',
      slug: `private-${orgId}`,
    });
    await db.insert(schema.channels).values({
      id: channelId,
      orgId,
      name: 'private',
    });
    const headers = { cookie: session.cookie };
    const existing = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      { headers },
    );
    const missing = await app.request(
      `/api/orgs/${orgId}/channels/${newId()}/messages`,
      { headers },
    );
    expect(existing.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(await existing.json()).toMatchObject({
      error: { code: 'not_member' },
    });
    expect(await missing.json()).toMatchObject({
      error: { code: 'not_member' },
    });
  });

  it('A3: posting a mention creates a queued run and clientId replay is idempotent', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const path = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    const headers = {
      cookie: session.cookie,
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    };
    const first = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'oi @yardie', clientId: 'browser-1' }),
    });
    expect(first.status).toBe(201);
    const payload = (await first.json()) as {
      message: { id: string; body: string };
      runs: { status: string }[];
    };
    expect(payload.message.body).toBe('oi @yardie');
    expect(payload.runs).toHaveLength(1);
    expect(payload.runs[0]?.status).toBe('queued');
    const replay = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'oi @yardie', clientId: 'browser-1' }),
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as typeof payload).message.id).toBe(
      payload.message.id,
    );
  });

  it('A4: invalid message bodies and query limits return stable client errors', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id);
    const path = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    const headers = {
      cookie: session.cookie,
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    };
    const empty = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: '   ' }),
    });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({
      error: { code: 'invalid_body' },
    });
    const overLimit = await app.request(`${path}?limit=500`, { headers });
    expect(overLimit.status).toBe(400);
    expect(await overLimit.json()).toMatchObject({
      error: { code: 'invalid_query' },
    });
    const emptyBefore = await app.request(`${path}?before=`, { headers });
    expect(emptyBefore.status).toBe(400);
    expect(await emptyBefore.json()).toMatchObject({
      error: { code: 'invalid_query' },
    });
  });

  it('A5: message pages are chronological and include active runs from that page', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const path = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    const headers = {
      cookie: session.cookie,
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    };
    const firstResponse = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'hello @yardie', clientId: 'page-1' }),
    });
    const first = (await firstResponse.json()) as { message: { id: string } };
    await new Promise((resolve) => setTimeout(resolve, 5));
    const secondResponse = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'later', clientId: 'page-2' }),
    });
    const second = (await secondResponse.json()) as { message: { id: string } };
    const pageResponse = await app.request(`${path}?limit=2`, { headers });
    const page = (await pageResponse.json()) as {
      messages: { id: string }[];
      runs: { id: string; triggerMessageId: string; status: string }[];
    };
    expect(page.messages.map((message) => message.id)).toEqual([
      first.message.id,
      second.message.id,
    ]);
    expect(page.runs).toHaveLength(1);
    expect(page.runs[0]?.triggerMessageId).toBe(first.message.id);
    expect(page.runs[0]?.status).toBe('queued');
    const runId = page.runs[0]?.id;
    if (!runId) throw new Error('Expected an active run in the page');
    await db
      .update(schema.agentRuns)
      .set({
        status: 'failed',
        createdAt: new Date(Date.now() - 2 * 86_400_000),
        finishedAt: new Date(Date.now() - 2 * 86_400_000),
      })
      .where(eq(schema.agentRuns.id, runId));
    const failedPage = (await (
      await app.request(`${path}?limit=2`, { headers })
    ).json()) as typeof page;
    expect(failedPage.runs).toMatchObject([{ id: runId, status: 'failed' }]);
    for (const status of ['done', 'canceled'] as const) {
      await db
        .update(schema.agentRuns)
        .set({ status })
        .where(eq(schema.agentRuns.id, runId));
      const terminal = (await (
        await app.request(`${path}?limit=2`, { headers })
      ).json()) as typeof page;
      expect(terminal.runs).toMatchObject([{ id: runId, status }]);
    }
    await db
      .update(schema.agentRuns)
      .set({
        status: 'failed',
        finishedAt: new Date(),
      })
      .where(eq(schema.agentRuns.id, runId));
    const recentFailure = (await (
      await app.request(`${path}?limit=2`, { headers })
    ).json()) as typeof page;
    expect(recentFailure.runs.map(({ status }) => status)).toEqual(['failed']);
    const beforeResponse = await app.request(
      `${path}?before=${second.message.id}&limit=1`,
      { headers },
    );
    expect(
      ((await beforeResponse.json()) as typeof page).messages.map(
        (message) => message.id,
      ),
    ).toEqual([first.message.id]);
    expect(
      (await app.request(`${path}?before=missing`, { headers })).status,
    ).toBe(400);
  });

  it('A9: returns waiting runs with tool cards and enforces approval and question decisions', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: '@yardie push this' }),
      },
    );
    const post = (await response.json()) as { message: { id: string } };
    const [run] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.triggerMessageId, post.message.id));
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!run || !agent) throw new Error('Expected seeded run and agent');
    await db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, run.id));
    const approvalId = newId();
    await db.insert(schema.approvals).values({
      id: approvalId,
      orgId,
      runId: run.id,
      agentId: agent.id,
      channelId,
      toolName: 'Bash',
      input: { command: 'git push origin x' },
      actionHash: 'hash',
      title: 'Bash: git push origin x',
      detail: 'push',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId,
      runId: run.id,
      seq: 1,
      kind: 'tool_call',
      data: {
        toolUseId: 'toolu-1',
        name: 'Bash',
        input: { command: 'git push origin x' },
      },
    });
    await db.insert(schema.agentRunSteps).values(
      Array.from({ length: 54 }, (_, index) => ({
        id: newId(),
        orgId,
        runId: run.id,
        seq: index + 2,
        kind: 'tool_result' as const,
        data: {
          toolUseId: `toolu-${index + 2}`,
          ok: true,
          output: `result ${index + 2}`,
        },
      })),
    );
    const page = (await (
      await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
        headers: { cookie: session.cookie },
      })
    ).json()) as {
      runs: { status: string }[];
      steps: { toolUseId: string; summary: string }[];
      approvals: { id: string }[];
      questions: unknown[];
    };
    expect(page.runs[0]?.status).toBe('waiting_approval');
    expect(page.steps[0]).toMatchObject({
      toolUseId: 'toolu-1',
      summary: 'Bash: git push origin x',
    });
    expect(page.steps).toHaveLength(50);
    expect(page.steps.map(({ toolUseId }) => toolUseId)).toEqual(
      Array.from({ length: 50 }, (_, index) => `toolu-${index + 1}`),
    );
    expect(page.approvals.map((a) => a.id)).toContain(approvalId);
    expect(page.questions).toEqual([]);
    const decisionPath = `/api/orgs/${orgId}/approvals/${approvalId}/decision`;
    expect(
      (
        await app.request(decisionPath, {
          method: 'POST',
          headers,
          body: JSON.stringify({ decision: 'approve' }),
        })
      ).status,
    ).toBe(200);
    const repeated = await app.request(decisionPath, {
      method: 'POST',
      headers,
      body: JSON.stringify({ decision: 'deny' }),
    });
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toMatchObject({
      error: { code: 'already_decided' },
    });
    expect(memberId).toBeTruthy();
    // Execução concluída: o cartão já decidido continua no GET (recarga não some com ele).
    await db
      .update(schema.agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, run.id));
    const reloaded = (await (
      await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
        headers: { cookie: session.cookie },
      })
    ).json()) as {
      approvals: { id: string; status: string }[];
      runs: { id: string; status: string }[];
      steps: { runId: string; seq: number; summary: string }[];
    };
    expect(reloaded.approvals).toMatchObject([
      { id: approvalId, status: 'approved' },
    ]);
    expect(reloaded.runs).toContainEqual(
      expect.objectContaining({ id: run.id, status: 'done' }),
    );
    expect(reloaded.steps).toHaveLength(50);
    expect(reloaded.steps).toContainEqual(
      expect.objectContaining({
        runId: run.id,
        seq: 1,
        summary: 'Bash: git push origin x',
      }),
    );
  });

  it('serves the authenticated profile and only channel members', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const hiddenChannel = newId();
    await db
      .insert(schema.channels)
      .values({ id: hiddenChannel, orgId, name: 'hidden' });
    const headers = { cookie: session.cookie };
    const me = await app.request('/api/me', { headers });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      user: { id: session.user.id },
      orgs: [{ id: orgId }],
    });
    const channels = await app.request(`/api/orgs/${orgId}/channels`, {
      headers,
    });
    expect(await channels.json()).toEqual({
      channels: [{ id: channelId, name: 'general' }],
    });
    const members = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      { headers },
    );
    expect(await members.json()).toMatchObject({
      members: [{ id: memberId }],
      agents: [{ handle: 'yardie' }],
    });
  });

  it('requires a trusted Origin and JSON content type for message mutations', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id);
    const path = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    const body = JSON.stringify({ body: 'hello' });
    const cookie = session.cookie;
    const missingOrigin = await app.request(path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body,
    });
    expect(missingOrigin.status).toBe(403);
    expect(await missingOrigin.json()).toMatchObject({
      error: { code: 'forbidden_origin' },
    });
    const badOrigin = await app.request(path, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body,
    });
    expect(badOrigin.status).toBe(403);
    const badContentType = await app.request(path, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'text/plain',
      },
      body,
    });
    expect(badContentType.status).toBe(415);
    const valid = await app.request(path, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body,
    });
    expect(valid.status).toBe(201);
  });

  it('A10: browser sockets receive hydrated, channel-filtered events and full-sized messages', async () => {
    const { db, auth, engine, eventBus, setDeltaHandler } = await fixture();
    const session = await createTestSession(db);
    const outsider = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: outsider.user.id, role: 'member' });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    await realtime.ready;
    setDeltaHandler((event) => realtime.publishDelta(event));
    const received: string[] = [];
    const denied: string[] = [];
    const memberSocket = {
      send: (value: string) => received.push(value),
      close: () => {},
    };
    const outsiderSocket = {
      send: (value: string) => denied.push(value),
      close: () => {},
    };
    const url = `http://localhost/api/ws?orgId=${orgId}`;
    await realtime.open(
      memberSocket,
      new Request(url, { headers: { cookie: session.cookie } }),
    );
    await realtime.open(
      outsiderSocket,
      new Request(url, { headers: { cookie: outsider.cookie } }),
    );
    const body = `${'x'.repeat(19_992)} @yardie`;
    expect(body).toHaveLength(20_000);
    const posted = await engine.postMessage({
      orgId,
      channelId,
      author: { kind: 'member', memberId },
      body,
    });
    const runId = posted.runs[0]?.id;
    if (!runId) throw new Error('Expected an agent run');
    await realtime.publishDelta({
      type: 'run.delta',
      orgId,
      channelId,
      runId,
      text: 'partial',
    });
    const events = received.map(
      (value) =>
        JSON.parse(value) as {
          type: string;
          message?: { body: string };
          run?: { status: string };
          text?: string;
        },
    );
    expect(events.map((event) => event.type)).toEqual([
      'message.created',
      'run.updated',
      'run.delta',
    ]);
    expect(events[0]?.message?.body).toHaveLength(20_000);
    expect(events[1]?.run?.status).toBe('queued');
    expect(events[2]?.text).toBe('partial');
    expect(denied).toHaveLength(0);
    realtime.close(memberSocket);
    realtime.close(outsiderSocket);
    await realtime.closeAll();
  });

  it('serializes browser events per channel and hydrates once for active sockets', async () => {
    const { db, auth, eventBus } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
    );
    const message = {
      id: newId(),
      channelId,
      body: 'hello',
      hop: 0,
      createdAt: new Date().toISOString(),
      clientId: null,
      rootMessageId: null,
      author: { kind: 'member' as const, id: memberId, name: 'Test User' },
      runId: null,
    };
    const run = {
      id: newId(),
      agentId: newId(),
      channelId,
      triggerMessageId: message.id,
      status: 'running' as const,
      errorCode: null,
      reason: 'mention' as const,
      updatedAt: new Date().toISOString(),
    };
    let messageLoads = 0;
    const realtime = createBrowserRealtime({
      db,
      auth,
      eventBus,
      engine: {
        async loadMessage() {
          messageLoads += 1;
          await new Promise((resolve) => setTimeout(resolve, 30));
          return message;
        },
        async loadRun() {
          return run;
        },
      },
    });
    await realtime.ready;
    const received: string[] = [];
    const brokenSocket = {
      send() {
        throw new Error('socket is closed');
      },
      close() {},
    };
    const workingSocket = {
      send(value: string) {
        received.push(value);
      },
      close() {},
    };
    const request = new Request(`http://localhost/api/ws?orgId=${orgId}`, {
      headers: { cookie: session.cookie },
    });
    await realtime.open(brokenSocket, request);
    await realtime.open(workingSocket, request);
    await Promise.all([
      eventBus.publish({
        type: 'message.created',
        orgId,
        channelId,
        messageId: message.id,
      }),
      eventBus.publish({
        type: 'run.updated',
        orgId,
        channelId,
        runId: run.id,
      }),
    ]);
    expect(messageLoads).toBe(1);
    expect(received.map((value) => JSON.parse(value).type)).toEqual([
      'message.created',
      'run.updated',
    ]);
    await db
      .delete(schema.channelMembers)
      .where(eq(schema.channelMembers.memberId, memberId));
    await eventBus.publish({
      type: 'run.updated',
      orgId,
      channelId,
      runId: run.id,
    });
    expect(received).toHaveLength(2);
    const closes: number[] = [];
    workingSocket.close = (code?: number) => {
      if (code) closes.push(code);
    };
    await realtime.closeAll();
    expect(closes).toEqual([1001]);
  });

  it('does not register a browser socket closed while authentication is pending', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id);
    let completeAuth!: () => void;
    const authGate = new Promise<void>((resolve) => {
      completeAuth = resolve;
    });
    const delayedAuth = {
      api: {
        async getSession(input: Parameters<typeof auth.api.getSession>[0]) {
          await authGate;
          return auth.api.getSession(input);
        },
      },
    } as typeof auth;
    const realtime = createBrowserRealtime({
      db,
      auth: delayedAuth,
      engine,
      eventBus,
    });
    await realtime.ready;
    const received: string[] = [];
    const socket = {
      send(value: string) {
        received.push(value);
      },
      close() {},
    };
    const opening = realtime.open(
      socket,
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: session.cookie },
      }),
    );
    realtime.close(socket);
    completeAuth();
    await opening;
    await eventBus.publish({
      type: 'message.created',
      orgId,
      channelId,
      messageId: newId(),
    });
    expect(received).toHaveLength(0);
    await realtime.closeAll();
  });

  it('closes browser websocket attempts without a session or organization membership', async () => {
    const { db, auth, engine } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id);
    const outsider = await createTestSession(db);
    const realtime = createBrowserRealtime({ db, auth, engine });
    await realtime.ready;
    const closed: number[] = [];
    const socket = () => ({
      send() {},
      close(code?: number) {
        if (code !== undefined) closed.push(code);
      },
    });
    await realtime.open(
      socket(),
      new Request(`http://localhost/api/ws?orgId=${orgId}`),
    );
    await realtime.open(
      socket(),
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: outsider.cookie },
      }),
    );
    expect(closed).toEqual([1008, 1008]);
    await realtime.closeAll();
  });

  it('rate limits repeated failed sign-in attempts when enabled', async () => {
    const db = await createTestDb();
    databases.push(db);
    const auth = createAuth({
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      trustedOrigins: ['http://localhost:3000'],
      rateLimit: true,
    });
    let rateLimited = false;
    for (let attempt = 0; attempt < 15 && !rateLimited; attempt += 1) {
      const response = await auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({
            email: 'missing@example.com',
            password: 'wrong-password',
          }),
        }),
      );
      rateLimited = response.status === 429;
    }
    expect(rateLimited).toBe(true);
  });
});
