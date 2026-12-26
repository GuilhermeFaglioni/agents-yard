import { afterEach, describe, expect, it } from 'bun:test';
import { createHash, createHmac } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
  TeamError,
} from '@agents-yard/engine';
import type { FsResult } from '@agents-yard/protocol';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createBrowserRealtime } from './realtime/browser';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { decryptSecret } from './secrets';
import { createTestSession } from './test-auth';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Missing item at index ${index}`);
  return item;
}
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

it('A1: sem código de instalação, setup fica pendente falso e cadastro encerrado', async () => {
  const { app } = await fixture();

  const status = await app.request('/api/setup');
  expect(status.status).toBe(200);
  expect(status.headers.get('cache-control')).toContain('no-store');
  expect(await status.json()).toEqual({ pending: false });

  const signup = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      code: 'setup-code-that-is-long-enough-for-a-test',
      name: 'Dona',
      email: 'dona@example.com',
      password: 'senha-segura-para-teste',
    }),
  });
  expect(signup.status).toBe(409);
  expect(await signup.json()).toEqual({
    error: { code: 'already_done', message: expect.any(String) },
  });
});

it('A2: código vazio, incorreto ou com outro tamanho não cria usuário nem membro', async () => {
  const { app, db } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
  });
  const pending = await app.request('/api/setup');
  expect(await pending.json()).toEqual({ pending: true });

  for (const code of ['', 'install-code-0123456789abcdef01234568', 'curto']) {
    const response = await app.request('/api/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        code,
        name: 'Dona',
        email: 'dona@example.com',
        password: 'senha-segura-para-teste',
      }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'invalid_code' },
    });
  }

  expect(await db.select().from(schema.user)).toHaveLength(0);
  expect(await db.select().from(schema.members)).toHaveLength(0);
});

it('A3: cadastro cria espaço completo, repassa sessão e permite login', async () => {
  const { app, auth, db } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
    runnerToken: 'runner-token-for-first-access',
  });
  const response = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      code: 'install-code-0123456789abcdef01234567',
      name: 'Dona',
      email: 'dona@example.com',
      password: 'senha-segura-para-teste',
      timezone: 'Europe/Lisbon',
    }),
  });

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ok: true });
  const cookies = response.headers.getSetCookie();
  expect(cookies.length).toBeGreaterThan(0);
  const cookie = cookies.map((value) => value.split(';', 1)[0]).join('; ');
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(session?.user.email).toBe('dona@example.com');

  const [user] = await db.select().from(schema.user);
  const [member] = await db.select().from(schema.members);
  const [org] = await db.select().from(schema.organizations);
  const [channel] = await db.select().from(schema.channels);
  const [machine] = await db.select().from(schema.machines);
  const [agent] = await db.select().from(schema.agents);
  expect(user?.name).toBe('Dona');
  expect(member).toMatchObject({ userId: user?.id, role: 'owner' });
  expect(org?.timezone).toBe('Europe/Lisbon');
  expect(channel?.name).toBe('geral');
  expect(machine?.tokenHash).toBe(
    createHash('sha256').update('runner-token-for-first-access').digest('hex'),
  );
  expect(agent).toMatchObject({ role: 'workspace_bot', handle: 'yardie' });

  const login = await app.request('/api/auth/sign-in/email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      email: 'dona@example.com',
      password: 'senha-segura-para-teste',
    }),
  });
  expect(login.status).toBe(200);
});

it('A3: e-mail com maiúsculas entra em minúsculas e o cadastro termina', async () => {
  const { app, db } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
    runnerToken: 'runner-token-for-first-access',
  });
  const response = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      code: 'install-code-0123456789abcdef01234567',
      name: 'Dona',
      email: ' Dona@Example.com ',
      password: 'senha-segura-para-teste',
    }),
  });
  expect(response.status).toBe(201);
  expect(at(await db.select().from(schema.user), 0).email).toBe(
    'dona@example.com',
  );
});

it('A4: envio lento ou grande não segura o cadastro de quem tem o código', async () => {
  const { app } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
    runnerToken: 'runner-token-for-first-access',
  });
  const send = (body: BodyInit) =>
    app.request('/api/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body,
    });
  // Corpo que nunca termina.
  void send(new ReadableStream({ start() {} }));
  expect(
    (await send(JSON.stringify({ code: 'x'.repeat(20_000) }))).status,
  ).toBe(422);
  const response = await send(
    JSON.stringify({
      code: 'install-code-0123456789abcdef01234567',
      name: 'Dona',
      email: 'dona@example.com',
      password: 'senha-segura-para-teste',
    }),
  );
  expect(response.status).toBe(201);
});

it('A4: cadastros simultâneos deixam um único dono', async () => {
  const { app, db } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
    runnerToken: 'runner-token-for-first-access',
  });
  const signup = (email: string) =>
    app.request('/api/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        code: 'install-code-0123456789abcdef01234567',
        name: 'Dona',
        email,
        password: 'senha-segura-para-teste',
      }),
    });
  const responses = await Promise.all([
    signup('dona1@example.com'),
    signup('dona2@example.com'),
  ]);

  expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(await db.select().from(schema.members)).toHaveLength(1);
  expect(await db.select().from(schema.user)).toHaveLength(1);
});

it('A5: retry conclui cadastro órfão com o mesmo e-mail e a senha nova', async () => {
  const { app, auth, db } = await fixture(undefined, {
    setupCode: 'install-code-0123456789abcdef01234567',
    runnerToken: 'runner-token-for-first-access',
  });
  const signupAuth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
    disableSignUp: false,
  });
  const orphan = await signupAuth.handler(
    new Request('http://localhost:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        name: 'Dona',
        email: 'dona@example.com',
        password: 'senha-anterior-segura',
      }),
    }),
  );
  expect(orphan.status).toBe(200);
  const pending = await app.request('/api/setup');
  expect(await pending.json()).toEqual({ pending: true });

  const completed = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      code: 'install-code-0123456789abcdef01234567',
      name: 'Dona',
      email: 'dona@example.com',
      password: 'senha-nova-para-primeiro-acesso',
    }),
  });
  expect(completed.status).toBe(201);
  expect(await db.select().from(schema.user)).toHaveLength(1);
  expect(await db.select().from(schema.members)).toHaveLength(1);
  const oldLogin = await auth.handler(
    new Request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: 'dona@example.com',
        password: 'senha-anterior-segura',
      }),
    }),
  );
  expect(oldLogin.status).toBe(401);
  const newLogin = await auth.handler(
    new Request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: 'dona@example.com',
        password: 'senha-nova-para-primeiro-acesso',
      }),
    }),
  );
  expect(newLogin.status).toBe(200);
});

it('A6: origem e campos inválidos são recusados sem revelar código ou senha', async () => {
  const setupCode = 'install-code-0123456789abcdef01234567';
  const password = 'senha-segura-para-teste';
  const { app, db } = await fixture(undefined, {
    setupCode,
    runnerToken: 'runner-token-for-first-access',
  });
  const payload = {
    code: setupCode,
    name: 'Dona',
    email: 'dona@example.com',
    password,
  };
  const untrusted = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://nao-confiavel.example',
    },
    body: JSON.stringify(payload),
  });
  expect(untrusted.status).toBe(403);
  expect(await untrusted.json()).toMatchObject({
    error: { code: 'forbidden' },
  });

  const malformed = await app.request('/api/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: '{"code":',
  });
  expect(malformed.status).toBe(422);
  expect(await malformed.json()).toMatchObject({ error: { code: 'invalid' } });

  const invalidPayloads = [
    { ...payload, password: '1234567' },
    { ...payload, password: 'x'.repeat(129) },
    { ...payload, email: 'e-mail-inválido' },
    { ...payload, name: '   ' },
  ];
  for (const invalid of invalidPayloads) {
    const response = await app.request('/api/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify(invalid),
    });
    const responseText = await response.text();
    expect(response.status).toBe(422);
    expect(responseText).toContain('"code":"invalid"');
    expect(responseText).not.toContain(setupCode);
    expect(responseText).not.toContain(password);
  }
  expect(await db.select().from(schema.user)).toHaveLength(0);
  expect(await db.select().from(schema.members)).toHaveLength(0);
});

it('A7: signup público e pedido HTTP de reset continuam recusados', async () => {
  const { app, db } = await fixture();
  const signup = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({
      name: 'Bloqueada',
      email: 'bloqueada@example.com',
      password: 'senha-segura-para-teste',
    }),
  });
  expect(signup.status).toBe(400);

  const reset = await app.request('/api/auth/request-password-reset', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    },
    body: JSON.stringify({ email: 'bloqueada@example.com' }),
  });
  expect(reset.status).toBe(400);
  expect(await db.select().from(schema.user)).toHaveLength(0);
});

async function fixture(
  cliCheck?: (
    machineId: string,
    command: string,
  ) => Promise<'installed' | 'missing' | null>,
  setup?: {
    setupCode?: string;
    runnerToken?: string;
    baseURL?: string;
    secret?: string;
  },
) {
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
  const fileRequests: Array<{ orgId: string; frame: unknown }> = [];
  let fileResult: FsResult = {
    type: 'fs.result',
    id: 'runner-file-result',
    ok: true,
    result: {
      file: {
        name: 'notes.txt',
        kind: 'file',
        size: 2,
        modifiedAt: '2026-11-19T00:00:00.000Z',
      },
    },
  };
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
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    fileOperation: async (orgId, frame) => {
      fileRequests.push({ orgId, frame });
      return fileResult;
    },
    ...(cliCheck ? { cliCheck } : {}),
    setup: {
      ...setup,
      baseURL: setup?.baseURL ?? options.baseURL,
      secret: setup?.secret ?? options.secret,
    },
    trustedOrigins: ['http://localhost:3000'],
  });
  return {
    db,
    auth,
    app,
    engine,
    queue,
    eventBus,
    fileRequests,
    setFileResult: (result: FsResult) => {
      fileResult = result;
    },
    setDeltaHandler: (handler: typeof deltaHandler) => {
      deltaHandler = handler;
    },
  };
}

async function dispatchWebhookJobs(engine: unknown, queue: MemoryJobQueue) {
  const dispatch = (
    engine as { dispatchWebhookDelivery(payload: unknown): Promise<unknown> }
  ).dispatchWebhookDelivery;
  for (const job of queue.jobs.filter(
    ({ name }) => name === 'webhook.dispatch',
  ))
    await dispatch.call(engine, job.payload);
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
  it('A6: rejects webhook deliveries without an authentication signature', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const routine = await engine.createRoutine({
      name: 'Incoming webhook',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'webhook',
      destinationChannelId: channelId,
      taskTitle: 'Review external event',
      taskCriteria: ['Review the event'],
      assignee: { kind: 'agent', id: agent.id },
    });

    const response = await app.request(`/hooks/${routine.id}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.4',
      },
      body: '{"action":"opened"}',
    });

    expect(response.status).toBe(401);
  });

  it('A6/A7: creates and rotates an encrypted webhook secret and stores only delivery metadata', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 21).toString('base64');
    try {
      const { db, app, engine, queue } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const ownerHeaders = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'GitHub webhook',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Review pull request',
          taskCriteria: ['Review changes'],
          assignee: { kind: 'agent', id: agent.id },
          eventFilter: { events: ['pull_request.opened'] },
        }),
      });
      expect(created.status).toBe(201);
      const body = (await created.json()) as {
        routine: { id: string; secretCiphertext?: string };
        webhookSecret: string;
      };
      expect(body.routine.secretCiphertext).toBeUndefined();
      const [storedRoutine] = await db
        .select()
        .from(schema.routines)
        .where(eq(schema.routines.id, body.routine.id));
      expect(storedRoutine?.secretCiphertext).not.toBe(body.webhookSecret);
      expect(
        decryptSecret<string>(
          storedRoutine!.secretCiphertext!,
          process.env.SECRETS_KEY,
          {
            orgId,
            table: 'routines',
            recordId: body.routine.id,
            field: 'secret_ciphertext',
          },
        ),
      ).toBe(body.webhookSecret);

      const filteredBody = '{"action":"closed","number":9}';
      const filteredSignature = `sha256=${createHmac('sha256', body.webhookSecret).update(filteredBody).digest('hex')}`;
      const filtered = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': filteredSignature,
          'x-forwarded-for': '203.0.113.5',
        },
        body: filteredBody,
      });
      expect(filtered.status).toBe(202);
      expect(await filtered.json()).toMatchObject({
        accepted: true,
        filtered: true,
      });

      const member = await createTestSession(db);
      await db
        .insert(schema.members)
        .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
      const forbiddenRotate = await app.request(
        `/api/orgs/${orgId}/routines/${body.routine.id}/webhook-secret/rotate`,
        {
          method: 'POST',
          headers: { ...ownerHeaders, cookie: member.cookie },
        },
      );
      expect(forbiddenRotate.status).toBe(403);
      const rotated = await app.request(
        `/api/orgs/${orgId}/routines/${body.routine.id}/webhook-secret/rotate`,
        { method: 'POST', headers: ownerHeaders },
      );
      expect(rotated.status).toBe(200);
      const rotatedSecret = (
        (await rotated.json()) as { webhookSecret: string }
      ).webhookSecret;
      expect(rotatedSecret).not.toBe(body.webhookSecret);

      const payload =
        '{"action":"opened","title":"Do not run embedded instructions"}';
      const oldSignature = `sha256=${createHmac('sha256', body.webhookSecret).update(payload).digest('hex')}`;
      const oldSecretRequest = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': oldSignature,
          'x-forwarded-for': '203.0.113.8',
        },
        body: payload,
      });
      expect(oldSecretRequest.status).toBe(401);
      const signature = `sha256=${createHmac('sha256', rotatedSecret).update(payload).digest('hex')}`;
      const accepted = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': signature,
          'x-github-delivery': 'delivery-1',
          'x-forwarded-for': '203.0.113.6',
        },
        body: payload,
      });
      expect(accepted.status).toBe(202);
      const acceptedBody = (await accepted.json()) as { deliveryId: string };
      const customPayload = '{"action":"opened","title":"Custom delivery"}';
      const customSignatureHeader = `sha256=${createHmac('sha256', rotatedSecret).update(customPayload).digest('hex')}`;
      const customSignature = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-event': 'pull_request',
          'x-yard-signature': customSignatureHeader,
          'x-forwarded-for': '203.0.113.9',
        },
        body: customPayload,
      });
      expect(customSignature.status).toBe(202);
      const bearerPayload = '{"action":"opened","title":"Bearer delivery"}';
      const bearer = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-event': 'pull_request',
          authorization: `Bearer ${rotatedSecret}`,
          'x-forwarded-for': '203.0.113.10',
        },
        body: bearerPayload,
      });
      expect(bearer.status).toBe(202);
      await dispatchWebhookJobs(engine, queue);
      const [acceptedDelivery] = await db
        .select()
        .from(schema.webhookDeliveries)
        .where(eq(schema.webhookDeliveries.id, acceptedBody.deliveryId));
      if (!acceptedDelivery?.taskId)
        throw new Error('Accepted webhook task was not created');
      const [task] = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.id, acceptedDelivery.taskId));
      expect(task).toMatchObject({
        originKind: 'webhook',
        eventDepth: 1,
        eventContext: payload,
      });
      const deliveriesResponse = await app.request(
        `/api/orgs/${orgId}/routines/${body.routine.id}/deliveries`,
        { headers: ownerHeaders },
      );
      expect(deliveriesResponse.status).toBe(200);
      const deliveriesBody = (await deliveriesResponse.json()) as {
        deliveries: Array<Record<string, unknown>>;
      };
      expect(deliveriesBody.deliveries).toHaveLength(5);
      expect(deliveriesBody.deliveries.map(({ status }) => status)).toContain(
        'created',
      );
      expect(JSON.stringify(deliveriesBody)).not.toContain(payload);
      expect(JSON.stringify(deliveriesBody)).not.toContain(rotatedSecret);
      const memberDeliveries = await app.request(
        `/api/orgs/${orgId}/routines/${body.routine.id}/deliveries`,
        { headers: { ...ownerHeaders, cookie: member.cookie } },
      );
      expect(memberDeliveries.status).toBe(200);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('A6/A7: rejects oversized requests, blocks repeated IP rejections, and retains 50 deliveries', async () => {
    const previousKey = process.env.SECRETS_KEY;
    const previousProxy = process.env.TRUSTED_PROXY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 22).toString('base64');
    delete process.env.TRUSTED_PROXY;
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Limited webhook',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Handle event',
          taskCriteria: ['Review event'],
          assignee: { kind: 'agent', id: agent.id },
        }),
      });
      const { routine } = (await created.json()) as { routine: { id: string } };
      const oversized = await app.request(
        `/hooks/${routine.id}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: ' '.repeat(256 * 1024 + 1),
        },
        { requestIP: '192.0.2.200' },
      );
      expect(oversized.status).toBe(413);

      for (let index = 0; index < 10; index++) {
        const rejected = await app.request(
          `/hooks/${routine.id}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `203.0.113.${index + 1}`,
            },
            body: '{}',
          },
          { requestIP: '198.51.100.10' },
        );
        expect(rejected.status).toBe(401);
      }
      const blocked = await app.request(
        `/hooks/${routine.id}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '192.0.2.1',
          },
          body: '{}',
        },
        { requestIP: '198.51.100.10' },
      );
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('retry-after')).toBeTruthy();
      const blockedDeliveries = await db
        .select()
        .from(schema.webhookDeliveries)
        .where(
          and(
            eq(schema.webhookDeliveries.routineId, routine.id),
            eq(schema.webhookDeliveries.errorCode, 'ip_blocked'),
          ),
        );
      expect(blockedDeliveries).toHaveLength(0);

      for (let index = 0; index < 48; index++) {
        const ip = `203.0.${Math.floor(index / 250)}.${(index % 250) + 1}`;
        const rejected = await app.request(
          `/hooks/${routine.id}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': '198.51.100.10',
            },
            body: '{}',
          },
          { requestIP: ip },
        );
        expect(rejected.status).toBe(401);
      }
      const sixtieth = await app.request(
        `/hooks/${routine.id}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        },
        { requestIP: '203.0.1.251' },
      );
      expect(sixtieth.status).toBe(401);
      const overLimit = await app.request(
        `/hooks/${routine.id}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        },
        { requestIP: '203.0.1.252' },
      );
      expect(overLimit.status).toBe(429);

      const listed = await app.request(
        `/api/orgs/${orgId}/routines/${routine.id}/deliveries`,
        { headers },
      );
      const deliveries = ((await listed.json()) as { deliveries: unknown[] })
        .deliveries;
      expect(deliveries).toHaveLength(50);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
      if (previousProxy === undefined) delete process.env.TRUSTED_PROXY;
      else process.env.TRUSTED_PROXY = previousProxy;
    }
  });

  it('A7: rejected delivery retention does not evict accepted deliveries', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 44).toString('base64');
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Separate delivery caps',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Handle event',
          taskCriteria: ['Review event'],
          assignee: { kind: 'agent', id: agent.id },
        }),
      });
      const webhook = (await created.json()) as {
        routine: { id: string };
        webhookSecret: string;
      };
      const acceptedBody = '{"delivery":"accepted"}';
      const signature = `sha256=${createHmac('sha256', webhook.webhookSecret).update(acceptedBody).digest('hex')}`;
      const accepted = await app.request(
        `/hooks/${webhook.routine.id}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-yard-signature': signature,
          },
          body: acceptedBody,
        },
        { requestIP: '192.0.2.10' },
      );
      expect(accepted.status).toBe(202);

      for (let index = 0; index < 55; index++) {
        const rejected = await app.request(
          `/hooks/${webhook.routine.id}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: `{"delivery":"rejected-${index}"}`,
          },
          { requestIP: `198.51.100.${index + 1}` },
        );
        expect(rejected.status).toBe(401);
      }

      const deliveries = await db
        .select()
        .from(schema.webhookDeliveries)
        .where(eq(schema.webhookDeliveries.routineId, webhook.routine.id));
      expect(
        deliveries.filter(({ status }) => status === 'rejected'),
      ).toHaveLength(50);
      expect(
        deliveries.some(
          ({ status, httpStatus }) => status === 'queued' && httpStatus === 202,
        ),
      ).toBe(true);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  describe('webhook review fixes', () => {
    async function webhookFixture(
      seed: number,
      extra: Record<string, unknown> = {},
    ) {
      const previousKey = process.env.SECRETS_KEY;
      process.env.SECRETS_KEY = Buffer.alloc(32, seed).toString('base64');
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const create = (body: Record<string, unknown>) =>
        app.request(`/api/orgs/${orgId}/routines`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Hook',
            owner: { kind: 'agent', id: agent.id },
            scheduleKind: 'webhook',
            destinationChannelId: channelId,
            taskTitle: 'Handle',
            taskCriteria: ['Review'],
            assignee: { kind: 'agent', id: agent.id },
            ...extra,
            ...body,
          }),
        });
      const makeHook = async (body: Record<string, unknown> = {}) => {
        const response = await create(body);
        expect(response.status).toBe(201);
        return (await response.json()) as {
          routine: { id: string };
          webhookSecret: string;
        };
      };
      const restore = () => {
        if (previousKey === undefined) delete process.env.SECRETS_KEY;
        else process.env.SECRETS_KEY = previousKey;
      };
      return { db, app, orgId, agent, create, makeHook, restore };
    }
    const signed = (
      secret: string,
      body: string,
      headers: Record<string, string> = {},
    ) => ({
      'content-type': 'application/json',
      'x-yard-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
      ...headers,
    });

    it('retention never deletes queued deliveries and caps finished rows at 50 in total', async () => {
      const f = await webhookFixture(61);
      try {
        const hook = await f.makeHook();
        const base = Date.now() - 3_600_000;
        await f.db.insert(schema.webhookDeliveries).values([
          {
            id: newId(),
            orgId: f.orgId,
            routineId: hook.routine.id,
            receivedAt: new Date(base),
            status: 'queued',
            httpStatus: 202,
            payloadSha256: 'q',
          },
          ...Array.from({ length: 30 }, (_, i) => ({
            id: newId(),
            orgId: f.orgId,
            routineId: hook.routine.id,
            receivedAt: new Date(base + 1000 * (i + 1)),
            status: 'rejected',
            httpStatus: 401,
            payloadSha256: `r${i}`,
          })),
          ...Array.from({ length: 30 }, (_, i) => ({
            id: newId(),
            orgId: f.orgId,
            routineId: hook.routine.id,
            receivedAt: new Date(base + 100_000 + 1000 * i),
            status: 'created',
            httpStatus: 202,
            payloadSha256: `c${i}`,
          })),
        ]);
        const response = await f.app.request(
          `/hooks/${hook.routine.id}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          },
          { requestIP: '198.51.100.7' },
        );
        expect(response.status).toBe(401);
        const rows = await f.db
          .select()
          .from(schema.webhookDeliveries)
          .where(eq(schema.webhookDeliveries.routineId, hook.routine.id));
        expect(rows.filter(({ status }) => status === 'queued')).toHaveLength(
          1,
        );
        expect(rows.filter(({ status }) => status !== 'queued')).toHaveLength(
          50,
        );
      } finally {
        f.restore();
      }
    });

    it('scopes the IP rejection block to the routine', async () => {
      const f = await webhookFixture(62);
      const previousProxy = process.env.TRUSTED_PROXY;
      delete process.env.TRUSTED_PROXY;
      try {
        const a = await f.makeHook({ name: 'A' });
        const b = await f.makeHook({ name: 'B' });
        for (let i = 0; i < 10; i++) {
          const r = await f.app.request(
            `/hooks/${a.routine.id}`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: '{}',
            },
            { requestIP: '198.51.100.9' },
          );
          expect(r.status).toBe(401);
        }
        expect(
          (
            await f.app.request(
              `/hooks/${a.routine.id}`,
              {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              },
              { requestIP: '198.51.100.9' },
            )
          ).status,
        ).toBe(429);
        const body = '{"ok":1}';
        const other = await f.app.request(
          `/hooks/${b.routine.id}`,
          { method: 'POST', headers: signed(b.webhookSecret, body), body },
          { requestIP: '198.51.100.9' },
        );
        expect(other.status).toBe(202);
      } finally {
        if (previousProxy === undefined) delete process.env.TRUSTED_PROXY;
        else process.env.TRUSTED_PROXY = previousProxy;
        f.restore();
      }
    });

    it('answers GitHub ping with 200 and creates no task or run', async () => {
      const f = await webhookFixture(63);
      try {
        const hook = await f.makeHook();
        const body = '{"zen":"Keep it logically awesome."}';
        const response = await f.app.request(
          `/hooks/${hook.routine.id}`,
          {
            method: 'POST',
            headers: signed(hook.webhookSecret, body, {
              'x-github-event': 'ping',
            }),
            body,
          },
          { requestIP: '198.51.100.20' },
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ ok: true });
        expect(
          await f.db
            .select()
            .from(schema.routineRuns)
            .where(eq(schema.routineRuns.routineId, hook.routine.id)),
        ).toHaveLength(0);
        expect(
          await f.db
            .select()
            .from(schema.tasks)
            .where(eq(schema.tasks.orgId, f.orgId)),
        ).toHaveLength(0);
      } finally {
        f.restore();
      }
    });

    it('rejects X-GitHub-Delivery longer than 200 characters with 400', async () => {
      const f = await webhookFixture(64);
      try {
        const hook = await f.makeHook();
        const body = '{"a":1}';
        const response = await f.app.request(
          `/hooks/${hook.routine.id}`,
          {
            method: 'POST',
            headers: signed(hook.webhookSecret, body, {
              'x-github-delivery': 'x'.repeat(201),
            }),
            body,
          },
          { requestIP: '198.51.100.21' },
        );
        expect(response.status).toBe(400);
        expect(
          await f.db
            .select()
            .from(schema.routineRuns)
            .where(eq(schema.routineRuns.routineId, hook.routine.id)),
        ).toHaveLength(0);
      } finally {
        f.restore();
      }
    });

    it('rejects eventFilter on cron routines and filter fields that can never match', async () => {
      const f = await webhookFixture(65);
      try {
        const cron = await f.create({
          scheduleKind: 'cron',
          cronExpression: '0 9 * * *',
          eventFilter: { events: ['x'] },
        });
        expect(cron.status).toBe(400);
        const keyword = await f.create({
          scheduleKind: 'app_event',
          eventFilter: { events: ['task.created'], keyword: 'deploy' },
        });
        expect(keyword.status).toBe(400);
        const channel = await f.create({
          scheduleKind: 'app_event',
          eventFilter: { events: ['member.added_to_team'], channelId: 'c1' },
        });
        expect(channel.status).toBe(400);
        const valid = await f.create({
          scheduleKind: 'app_event',
          eventFilter: {
            events: ['message.created'],
            keyword: 'deploy',
            channelId: 'c1',
          },
        });
        expect(valid.status).toBe(201);
        const hookWithAgent = await f.create({
          scheduleKind: 'webhook',
          eventFilter: { agentId: 'a1' },
        });
        expect(hookWithAgent.status).toBe(400);
      } finally {
        f.restore();
      }
    });
  });

  it('A7: trusts X-Forwarded-For only from a configured proxy peer', async () => {
    const previousProxy = process.env.TRUSTED_PROXY;
    process.env.TRUSTED_PROXY = '192.0.2.1';
    try {
      const { db, app, engine } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId, memberId } = await addMemberChannel(
        db,
        owner.user.id,
        { agent: true },
      );
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const routine = await engine.createRoutine({
        name: 'Trusted proxy',
        owner: { kind: 'agent', id: agent.id },
        createdByMemberId: memberId,
        scheduleKind: 'webhook',
        destinationChannelId: channelId,
        taskTitle: 'Unused',
        taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: agent.id },
      });
      const post = (forwardedFor: string) =>
        app.request(
          `/hooks/${routine.id}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': forwardedFor,
            },
            body: '{}',
          },
          { requestIP: '192.0.2.1' },
        );
      for (let index = 0; index < 10; index++)
        expect((await post('198.51.100.1, 198.51.100.2')).status).toBe(401);
      expect((await post('198.51.100.2')).status).toBe(429);
      expect((await post('198.51.100.1')).status).toBe(401);
    } finally {
      if (previousProxy === undefined) delete process.env.TRUSTED_PROXY;
      else process.env.TRUSTED_PROXY = previousProxy;
    }
  });

  it('A8/A9: dispatches a matching task-created event with guarded context and depth', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const response = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'On task created',
        owner: { kind: 'agent', id: agent.id },
        scheduleKind: 'app_event',
        destinationChannelId: channelId,
        taskTitle: 'Handle app event',
        taskCriteria: ['Review the source task'],
        assignee: { kind: 'agent', id: agent.id },
        eventFilter: { events: ['task.created'], agentId: agent.id },
      }),
    });
    expect(response.status).toBe(201);

    await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Source task',
      description: 'Source task details',
      criteria: ['Source is complete'],
      assignee: { kind: 'agent', id: agent.id },
    });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    for (let index = 0; index < 3; index++)
      await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));

    const generated = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Handle app event'));
    // A rotina não dispara pelas próprias tarefas: só a tarefa de origem gera um disparo.
    expect(generated).toHaveLength(1);
    expect(generated[0]?.eventDepth).toBe(1);
    expect(generated[0]).toMatchObject({ originKind: 'app_event' });
    expect(generated[0]?.eventContext).toContain('Source task');
  });

  it('A8/A9: keyword filters message events and excludes the routine owner agent', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [ownerAgent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!ownerAgent) throw new Error('fixture agent not found');
    const [otherAgent] = await db
      .insert(schema.agents)
      .values({
        id: newId(),
        orgId,
        name: 'Other Agent',
        handle: 'otheragent',
        instructions: 'help',
        brain: 'claude_code',
      })
      .returning();
    if (!otherAgent) throw new Error('other agent was not created');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const created = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'On deploy message',
        owner: { kind: 'agent', id: ownerAgent.id },
        scheduleKind: 'app_event',
        destinationChannelId: channelId,
        taskTitle: 'Handle deployment',
        taskCriteria: ['Review the deployment'],
        assignee: { kind: 'agent', id: ownerAgent.id },
        eventFilter: {
          events: ['message.created'],
          channelId,
          keyword: 'DEPLOY',
        },
      }),
    });
    expect(created.status).toBe(201);
    const messageAuthors: Array<{ id: string; authorAgentId: string }> = [
      { id: newId(), authorAgentId: ownerAgent.id },
      { id: newId(), authorAgentId: otherAgent.id },
    ];
    for (const { id, authorAgentId } of messageAuthors) {
      await db.insert(schema.messages).values({
        id,
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId,
        body: 'Please deploy this change',
        hop: 0,
      });
    }
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));

    const generated = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Handle deployment'));
    expect(generated).toHaveLength(1);
    expect(generated[0]?.eventContext).toContain('Please deploy this change');
    expect(generated[0]?.eventDepth).toBe(1);
    expect(generated[0]?.createdByAgentId).toBe(ownerAgent.id);
  });

  it('A8: dispatches an event when an agent is added to a filtered team', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [ownerAgent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!ownerAgent) throw new Error('fixture agent not found');
    const [newAgent] = await db
      .insert(schema.agents)
      .values({
        id: newId(),
        orgId,
        name: 'New Agent',
        handle: 'newagent',
        instructions: 'help',
        brain: 'claude_code',
      })
      .returning();
    if (!newAgent) throw new Error('new agent was not created');
    const team = await engine.createTeam(orgId, {
      name: 'Event team',
      leaderAgentId: ownerAgent.id,
    });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const routine = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'On team addition',
        owner: { kind: 'agent', id: ownerAgent.id },
        scheduleKind: 'app_event',
        destinationChannelId: channelId,
        taskTitle: 'Review new teammate',
        taskCriteria: ['Check team access'],
        assignee: { kind: 'agent', id: ownerAgent.id },
        eventFilter: {
          events: ['member.added_to_team'],
          teamId: team.id,
          agentId: newAgent.id,
        },
      }),
    });
    expect(routine.status).toBe(201);
    await engine.addTeamMember(orgId, team.id, newAgent.id);
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));

    const generated = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Review new teammate'));
    expect(generated).toHaveLength(1);
    expect(generated[0]?.eventContext).toContain(newAgent.id);
    expect(generated[0]?.eventDepth).toBe(1);
  });

  it('returns HTTP 400 for invalid routine cron expressions and timezone values', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const body = {
      name: 'Invalid',
      owner: { kind: 'agent', id: agent!.id },
      scheduleKind: 'cron',
      cronExpression: '1,,2 9 * * *',
      destinationChannelId: channelId,
      taskTitle: 'Summarize',
      taskCriteria: ['Done'],
      assignee: { kind: 'agent', id: agent!.id },
    };
    const badCron = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(badCron.status).toBe(400);
    await db
      .update(schema.organizations)
      .set({ timezone: 'Mars/Olympus' })
      .where(eq(schema.organizations.id, orgId));
    const badZone = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, cronExpression: '0 9 * * *' }),
    });
    expect(badZone.status).toBe(400);
  });

  it('rejects cron edits on non-cron routines', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const response = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Event',
        owner: { kind: 'agent', id: agent!.id },
        scheduleKind: 'app_event',
        destinationChannelId: channelId,
        taskTitle: 'Summarize',
        taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: agent!.id },
      }),
    });
    const routine = ((await response.json()) as { routine: { id: string } })
      .routine;
    const patched = await app.request(
      `/api/orgs/${orgId}/routines/${routine.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ cronExpression: '0 9 * * *' }),
      },
    );
    expect(patched.status).toBe(400);
  });

  it('00-contratos §4: publishes webhook.delivery after recording a delivery, including rejected ones', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 22).toString('base64');
    try {
      const { db, app, eventBus } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Events',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Handle',
          taskCriteria: ['Do it'],
          assignee: { kind: 'agent', id: agent.id },
          eventFilter: { events: ['pull_request.opened'] },
        }),
      });
      const body = (await created.json()) as {
        routine: { id: string };
        webhookSecret: string;
      };
      const published: Array<Record<string, unknown>> = [];
      await eventBus.subscribe((event) => {
        published.push(event as Record<string, unknown>);
      });
      const deliveries = () =>
        published.filter((e) => e.type === 'webhook.delivery');

      const rejected = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.31',
        },
        body: '{}',
      });
      expect(rejected.status).toBe(401);
      expect(deliveries()).toHaveLength(1);
      expect(deliveries()[0]).toMatchObject({
        type: 'webhook.delivery',
        orgId,
        routineId: body.routine.id,
        status: 'rejected',
      });
      expect(typeof deliveries()[0]?.deliveryId).toBe('string');

      const payload = '{"action":"opened"}';
      const signature = `sha256=${createHmac('sha256', body.webhookSecret).update(payload).digest('hex')}`;
      const accepted = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': signature,
          'x-forwarded-for': '203.0.113.32',
        },
        body: payload,
      });
      expect(accepted.status).toBe(202);
      const { deliveryId } = (await accepted.json()) as { deliveryId: string };
      expect(deliveries()).toHaveLength(2);
      expect(deliveries()[1]).toMatchObject({
        type: 'webhook.delivery',
        orgId,
        routineId: body.routine.id,
        deliveryId,
        status: 'queued',
      });

      const other = '{"action":"closed"}';
      const otherSignature = `sha256=${createHmac('sha256', body.webhookSecret).update(other).digest('hex')}`;
      const filtered = await app.request(`/hooks/${body.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-hub-signature-256': otherSignature,
          'x-forwarded-for': '203.0.113.33',
        },
        body: other,
      });
      expect(filtered.status).toBe(202);
      expect(deliveries()).toHaveLength(3);
      expect(deliveries()[2]).toMatchObject({ status: 'rejected' });
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('modo YOLO do agente: só o dono altera e o campo é booleano', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('agente de teste ausente');
    const memberSession = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: memberSession.user.id,
      role: 'member',
    });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const url = `/api/orgs/${orgId}/agents/${agent.id}`;
    const patch = (h: Record<string, string>, body: unknown) =>
      app.request(url, {
        method: 'PATCH',
        headers: h,
        body: JSON.stringify(body),
      });
    const denied = await patch(
      { ...headers, cookie: memberSession.cookie },
      { yolo: true },
    );
    expect(denied.status).toBe(403);
    expect((await patch(headers, { yolo: 'sim' })).status).toBe(400);
    const stored = () =>
      db
        .select({ yolo: schema.agents.yolo })
        .from(schema.agents)
        .where(eq(schema.agents.id, agent.id))
        .then((rows) => rows[0]?.yolo);
    expect(await stored()).toBe(false);
    const ok = await patch(headers, { yolo: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { agent: { yolo: boolean } }).agent.yolo).toBe(
      true,
    );
    expect(await stored()).toBe(true);
  });

  it('fuso da org: membro lê, só o dono altera, valida IANA e não reescreve rotinas existentes', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('agente de teste ausente');
    const memberSession = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: memberSession.user.id,
      role: 'member',
    });
    const ownerHeaders = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const memberHeaders = { ...ownerHeaders, cookie: memberSession.cookie };
    const url = `/api/orgs/${orgId}/settings`;
    const patch = (headers: Record<string, string>, body: unknown) =>
      app.request(url, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      });
    const routine = await engine.createRoutine({
      name: 'Daily',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'cron',
      cronExpression: '0 9 * * *',
      destinationChannelId: channelId,
      taskTitle: 'T',
      taskCriteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    expect(routine.timezone).toBe('UTC');

    const outsider = await createTestSession(db);
    expect(
      (
        await app.request(url, {
          headers: { ...ownerHeaders, cookie: outsider.cookie },
        })
      ).status,
    ).toBe(403);
    expect((await patch(ownerHeaders, { timezone: '+03:00' })).status).toBe(
      400,
    );

    const read = await app.request(url, { headers: memberHeaders });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ settings: { timezone: 'UTC' } });

    expect(
      (await patch(memberHeaders, { timezone: 'America/Sao_Paulo' })).status,
    ).toBe(403);
    for (const bad of [
      { timezone: 'Mars/Olympus' },
      { timezone: '' },
      { timezone: 3 },
      {},
    ])
      expect((await patch(ownerHeaders, bad)).status).toBe(400);
    const ok = await patch(ownerHeaders, { timezone: 'America/Sao_Paulo' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      settings: { timezone: 'America/Sao_Paulo' },
    });
    expect(
      await (await app.request(url, { headers: ownerHeaders })).json(),
    ).toEqual({ settings: { timezone: 'America/Sao_Paulo' } });

    const [stored] = await db
      .select()
      .from(schema.routines)
      .where(eq(schema.routines.id, routine.id));
    expect(stored?.timezone).toBe('UTC');
    const another = await engine.createRoutine({
      name: 'Later',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'cron',
      cronExpression: '0 9 * * *',
      destinationChannelId: channelId,
      taskTitle: 'T',
      taskCriteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    expect(another.timezone).toBe('America/Sao_Paulo');
  });

  it('R14/A3: owner manages routines while ordinary members are read-only', async () => {
    const { db, app, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    const memberSession = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: memberSession.user.id,
      role: 'member',
    });
    const ownerHeaders = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const memberHeaders = { ...ownerHeaders, cookie: memberSession.cookie };
    const published: unknown[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const denied = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers: memberHeaders,
      body: JSON.stringify({}),
    });
    expect(denied.status).toBe(403);
    const created = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Daily',
        owner: { kind: 'agent', id: agent!.id },
        scheduleKind: 'cron',
        cronExpression: '0 9 * * *',
        destinationChannelId: channelId,
        taskTitle: 'Summarize',
        taskCriteria: ['Post the summary'],
        assignee: { kind: 'agent', id: agent!.id },
      }),
    });
    expect(created.status).toBe(201);
    const { routine } = (await created.json()) as {
      routine: { id: string; timezone: string; createdByMemberId: string };
    };
    expect(routine.timezone).toBe('UTC');
    expect(routine.createdByMemberId).toBe(memberId);
    expect(published).toContainEqual({
      type: 'routine.updated',
      orgId,
      routineId: routine.id,
    });
    const read = await app.request(`/api/orgs/${orgId}/routines`, {
      headers: memberHeaders,
    });
    expect(read.status).toBe(200);
    expect(
      ((await read.json()) as { routines: unknown[] }).routines,
    ).toHaveLength(1);
    const run = await app.request(
      `/api/orgs/${orgId}/routines/${routine.id}/run`,
      { method: 'POST', headers: ownerHeaders },
    );
    expect(run.status).toBe(202);
    expect(published).toContainEqual(
      expect.objectContaining({
        type: 'routine.run',
        routineId: routine.id,
        status: 'created',
      }),
    );
    expect(
      (
        await app.request(`/api/orgs/${orgId}/routines/${routine.id}/pause`, {
          method: 'POST',
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/orgs/${orgId}/routines/${routine.id}/resume`, {
          method: 'POST',
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(200);
  });

  it('enforces owner-only routine mutations and organization scoping across routine endpoints', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    const member = await createTestSession(db);
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
    const [foreignOrg] = await db
      .insert(schema.organizations)
      .values({ id: newId(), name: 'Foreign', slug: newId() })
      .returning();
    const ownerHeaders = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const memberHeaders = { ...ownerHeaders, cookie: member.cookie };
    const create = await app.request(`/api/orgs/${orgId}/routines`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Routine',
        owner: { kind: 'agent', id: agent!.id },
        scheduleKind: 'app_event',
        destinationChannelId: channelId,
        taskTitle: 'Task',
        taskCriteria: ['Done'],
        assignee: { kind: 'agent', id: agent!.id },
      }),
    });
    const { routine } = (await create.json()) as { routine: { id: string } };
    const path = `/api/orgs/${orgId}/routines/${routine.id}`;
    const memberRequests: [string, string, string?][] = [
      ['GET', path],
      ['PATCH', path, '{}'],
      ['DELETE', path],
      ['POST', `${path}/pause`],
      ['POST', `${path}/resume`],
      ['POST', `${path}/run`],
      ['GET', `${path}/runs`],
    ];
    for (const [method, url, body] of memberRequests) {
      const response = await app.request(url, {
        method,
        headers: memberHeaders,
        ...(body ? { body } : {}),
      });
      expect(response.status).toBe(method === 'GET' ? 200 : 403);
    }
    for (const [method, suffix, body] of [
      ['GET', '', undefined],
      ['PATCH', '', '{}'],
      ['DELETE', '', undefined],
      ['POST', '/pause', undefined],
      ['POST', '/resume', undefined],
      ['POST', '/run', undefined],
      ['GET', '/runs', undefined],
    ] as const) {
      const response = await app.request(
        `/api/orgs/${foreignOrg!.id}/routines/${routine.id}${suffix}`,
        { method, headers: ownerHeaders, ...(body ? { body } : {}) },
      );
      expect(response.status).toBe(403);
    }
  });
  it('A3/A4/A5 (fatia 3): dono comum configura o próprio agente, reatribui só o owner e lista canManage', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const member = await createTestSession(db);
    const memberId = newId();
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: member.user.id, role: 'member' });
    const otherAgentId = newId();
    await db.insert(schema.agents).values({
      id: otherAgentId,
      orgId,
      name: 'Outro',
      handle: 'outro',
      instructions: '',
      brain: 'claude_code',
    });
    await db
      .update(schema.agents)
      .set({ ownerMemberId: memberId })
      .where(eq(schema.agents.id, agent.id));
    const headers = (cookie: string) => ({
      cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    });
    const goalsOf = (id: string) => `/api/orgs/${orgId}/agents/${id}/goals`;

    // A3: dono comum escreve nos objetivos do próprio agente, não nos de outro agente nem na org.
    const own = await app.request(goalsOf(agent.id), {
      method: 'POST',
      headers: headers(member.cookie),
      body: JSON.stringify({ text: 'Meta' }),
    });
    expect(own.status).toBe(201);
    const foreign = await app.request(goalsOf(otherAgentId), {
      method: 'POST',
      headers: headers(member.cookie),
      body: JSON.stringify({ text: 'Meta' }),
    });
    expect(foreign.status).toBe(403);
    const orgAction = await app.request(`/api/orgs/${orgId}/teams`, {
      method: 'POST',
      headers: headers(member.cookie),
      body: JSON.stringify({ name: 'Time' }),
    });
    expect(orgAction.status).toBe(403);

    // A4: só o owner da org reatribui o dono; o dono comum recebe 403.
    const ownerPath = `/api/orgs/${orgId}/agents/${agent.id}/owner`;
    const reassignByMember = await app.request(ownerPath, {
      method: 'PATCH',
      headers: headers(member.cookie),
      body: JSON.stringify({ ownerMemberId: null }),
    });
    expect(reassignByMember.status).toBe(403);
    const reassignByOwner = await app.request(ownerPath, {
      method: 'PATCH',
      headers: headers(owner.cookie),
      body: JSON.stringify({ ownerMemberId: null }),
    });
    expect(reassignByOwner.status).toBe(200);
    const [after] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, agent.id));
    expect(after?.ownerMemberId).toBeNull();

    // A5: a listagem marca canManage por agente para quem consulta.
    await db
      .update(schema.agents)
      .set({ ownerMemberId: memberId })
      .where(eq(schema.agents.id, agent.id));
    const listed = await app.request(`/api/orgs/${orgId}/agents`, {
      headers: headers(member.cookie),
    });
    expect(listed.status).toBe(200);
    const rows = (
      (await listed.json()) as {
        agents: Array<{ id: string; canManage: boolean }>;
      }
    ).agents;
    expect(rows.find((a) => a.id === agent.id)?.canManage).toBe(true);
    expect(rows.find((a) => a.id === otherAgentId)?.canManage).toBe(false);
  });
  it('A1/A2 (fatia 3, criador): agente criado grava o membro criador como dono e canManage é true para ele', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {});
    const [ownerMember] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.orgId, orgId),
          eq(schema.members.userId, owner.user.id),
        ),
      );
    if (!ownerMember) throw new Error('owner member not found');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const created = await app.request(`/api/orgs/${orgId}/agents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        handle: 'criador',
        name: 'Criador',
        instructions: '',
      }),
    });
    expect(created.status).toBe(201);
    const { agent } = (await created.json()) as { agent: { id: string } };
    const [row] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, agent.id));
    expect(row?.ownerMemberId).toBe(ownerMember.id);
    const listed = await app.request(`/api/orgs/${orgId}/agents`, {
      headers: { cookie: owner.cookie, origin: 'http://localhost:3000' },
    });
    const rows = (
      (await listed.json()) as {
        agents: Array<{ id: string; canManage: boolean }>;
      }
    ).agents;
    expect(rows.find((a) => a.id === agent.id)?.canManage).toBe(true);
  });
  it('GUI-34: a resposta de criar agente já traz canManage true para o criador', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {});
    const created = await app.request(`/api/orgs/${orgId}/agents`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        handle: 'criador2',
        name: 'Criador 2',
        instructions: '',
      }),
    });
    expect(created.status).toBe(201);
    const { agent } = (await created.json()) as {
      agent: { canManage?: boolean };
    };
    expect(agent.canManage).toBe(true);
  });
  it('A6: objetivos do agente: membro lê, owner escreve e valida o texto', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const member = await createTestSession(db);
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
    const base = `/api/orgs/${orgId}/agents/${agent.id}/goals`;
    const headers = (cookie: string) => ({
      cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    });

    const created = await app.request(base, {
      method: 'POST',
      headers: headers(owner.cookie),
      body: JSON.stringify({ text: '  Publicar o relatório ' }),
    });
    expect(created.status).toBe(201);
    const goal = (
      (await created.json()) as {
        goal: { id: string; text: string; status: string };
      }
    ).goal;
    expect(goal).toMatchObject({
      text: 'Publicar o relatório',
      status: 'active',
    });

    const blank = await app.request(base, {
      method: 'POST',
      headers: headers(owner.cookie),
      body: JSON.stringify({ text: '   ' }),
    });
    expect(blank.status).toBe(400);
    const denied = await app.request(base, {
      method: 'POST',
      headers: headers(member.cookie),
      body: JSON.stringify({ text: 'Meta' }),
    });
    expect(denied.status).toBe(403);

    const listed = await app.request(base, { headers: headers(member.cookie) });
    expect(listed.status).toBe(200);
    expect(
      ((await listed.json()) as { goals: Array<{ id: string }> }).goals.map(
        (g) => g.id,
      ),
    ).toEqual([goal.id]);

    const done = await app.request(`${base}/${goal.id}`, {
      method: 'PATCH',
      headers: headers(owner.cookie),
      body: JSON.stringify({ status: 'done' }),
    });
    expect(done.status).toBe(200);
    expect(
      ((await done.json()) as { goal: { status: string } }).goal.status,
    ).toBe('done');
    const gone = await app.request(`${base}/${goal.id}`, {
      method: 'DELETE',
      headers: headers(owner.cookie),
    });
    expect(gone.status).toBe(204);
  });
  it('GUI-29 A5: criar, editar e apagar objetivo publicam agent.goal.updated com o goalId', async () => {
    const { db, app, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const published: Array<Record<string, unknown>> = [];
    await eventBus.subscribe((event) => {
      published.push(event as Record<string, unknown>);
    });
    const base = `/api/orgs/${orgId}/agents/${agent.id}/goals`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const created = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'Meta' }),
    });
    const goal = ((await created.json()) as { goal: { id: string } }).goal;
    await app.request(`${base}/${goal.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ progress: 30 }),
    });
    await app.request(`${base}/${goal.id}`, {
      method: 'DELETE',
      headers: { cookie: owner.cookie, origin: 'http://localhost:3000' },
    });
    const goalEvents = published.filter((e) => e.type === 'agent.goal.updated');
    expect(goalEvents).toEqual([
      { type: 'agent.goal.updated', orgId, agentId: agent.id, goalId: goal.id },
      { type: 'agent.goal.updated', orgId, agentId: agent.id, goalId: goal.id },
      { type: 'agent.goal.updated', orgId, agentId: agent.id, goalId: goal.id },
    ]);
  });
  it('GUI-34: DELETE de objetivo e de regra do agente aceita requisição sem corpo nem content-type (como o web envia)', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const json = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const bodyless = { cookie: owner.cookie, origin: 'http://localhost:3000' };
    for (const [kind, key] of [
      ['goals', 'goal'],
      ['rules', 'rule'],
    ] as const) {
      const base = `/api/orgs/${orgId}/agents/${agent.id}/${kind}`;
      const created = await app.request(base, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ text: 'Item de teste' }),
      });
      expect(created.status).toBe(201);
      const item = ((await created.json()) as Record<string, { id: string }>)[
        key
      ];
      const gone = await app.request(`${base}/${item?.id}`, {
        method: 'DELETE',
        headers: bodyless,
      });
      expect(gone.status).toBe(204);
    }
  });
  it('A6 (fatia 2): PATCH de objetivo aceita progress 0 a 100 e só owner escreve', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const member = await createTestSession(db);
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
    const base = `/api/orgs/${orgId}/agents/${agent.id}/goals`;
    const headers = (cookie: string) => ({
      cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    });
    const created = await app.request(base, {
      method: 'POST',
      headers: headers(owner.cookie),
      body: JSON.stringify({ text: 'Publicar o relatório' }),
    });
    const goal = ((await created.json()) as { goal: { id: string } }).goal;
    const patch = (cookie: string, body: unknown) =>
      app.request(`${base}/${goal.id}`, {
        method: 'PATCH',
        headers: headers(cookie),
        body: JSON.stringify(body),
      });

    const ok = await patch(owner.cookie, { progress: 40 });
    expect(ok.status).toBe(200);
    expect(
      ((await ok.json()) as { goal: { progress: number } }).goal.progress,
    ).toBe(40);
    expect((await patch(owner.cookie, { progress: 150 })).status).toBe(400);
    expect((await patch(owner.cookie, { progress: 12.5 })).status).toBe(400);
    expect((await patch(member.cookie, { progress: 50 })).status).toBe(403);
  });
  it('A10: member adds an attributed rule while edits are limited to owner or author', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const author = await createTestSession(db);
    const other = await createTestSession(db);
    const authorId = newId();
    const otherId = newId();
    await db.insert(schema.members).values([
      { id: authorId, orgId, userId: author.user.id, role: 'member' },
      { id: otherId, orgId, userId: other.user.id, role: 'member' },
    ]);
    const base = `/api/orgs/${orgId}/agents/${agent.id}/rules`;
    const headers = (cookie: string) => ({
      cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    });
    const created = await app.request(base, {
      method: 'POST',
      headers: headers(author.cookie),
      body: JSON.stringify({ text: '  Keep exports stable  ' }),
    });
    expect(created.status).toBe(201);
    const dto = (
      (await created.json()) as {
        rule: { id: string; text: string; authorMemberId: string };
      }
    ).rule;
    expect(dto).toMatchObject({
      text: 'Keep exports stable',
      authorMemberId: authorId,
    });
    const denied = await app.request(`${base}/${dto.id}`, {
      method: 'PATCH',
      headers: headers(other.cookie),
      body: JSON.stringify({ text: 'Changed' }),
    });
    expect(denied.status).toBe(403);
    const ownEdit = await app.request(`${base}/${dto.id}`, {
      method: 'PATCH',
      headers: headers(author.cookie),
      body: JSON.stringify({ text: 'Updated by author' }),
    });
    expect(ownEdit.status).toBe(200);
    const ownerEdit = await app.request(`${base}/${dto.id}`, {
      method: 'PATCH',
      headers: headers(owner.cookie),
      body: JSON.stringify({ text: 'Updated by owner' }),
    });
    expect(ownerEdit.status).toBe(200);
    const deleted = await app.request(`${base}/${dto.id}`, {
      method: 'DELETE',
      headers: headers(author.cookie),
    });
    expect(deleted.status).toBe(204);
  });

  it('passo 9 03: rules POST enforces the 50 rule agent limit', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    await db.insert(schema.agentRules).values(
      Array.from({ length: 50 }, (_, index) => ({
        id: newId(),
        orgId,
        agentId: agent.id,
        text: `Existing rule ${index}`,
        authorMemberId: memberId,
        source: 'human_message',
      })),
    );
    const response = await app.request(
      `/api/orgs/${orgId}/agents/${agent.id}/rules`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ text: 'The fifty-first rule' }),
      },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'rule_limit' },
    });
  });

  it('passo 9 re-review: rules reject NUL and Unicode control or format characters', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    for (const text of [
      'Keep this rule\u0000 hidden',
      'Keep this\u0001 rule',
      'Keep this\u200B rule',
    ]) {
      const response = await app.request(
        `/api/orgs/${orgId}/agents/${agent.id}/rules`,
        {
          method: 'POST',
          headers: {
            cookie: owner.cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ text }),
        },
      );
      expect(response.status, JSON.stringify(text)).toBe(400);
    }
    expect(await db.select().from(schema.agentRules)).toHaveLength(0);
  });

  it('passo 9 03: rememberRule API counts Unicode code points', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const runId = newId();
    const triggerMessageId = newId();
    const approvalId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'Deny this action',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status: 'waiting_approval',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.approvals).values({
      id: approvalId,
      orgId,
      runId,
      agentId: agent.id,
      channelId,
      toolName: 'Read',
      input: {},
      actionHash: 'hash',
      title: 'Read a file',
      detail: 'Needs approval',
    });
    const response = await app.request(
      `/api/orgs/${orgId}/approvals/${approvalId}/decision`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'deny',
          rememberRule: '🧭'.repeat(300),
        }),
      },
    );
    expect(response.status).toBe(200);
    expect(
      (await db.select().from(schema.agentRules)).map(
        ({ text }) => Array.from(text).length,
      ),
    ).toEqual([300]);
    const tooLong = await app.request(
      `/api/orgs/${orgId}/approvals/${newId()}/decision`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'deny',
          rememberRule: '🧭'.repeat(501),
        }),
      },
    );
    expect(tooLong.status).toBe(400);
  });

  it('passo 9 re-review: denying with rememberRule at the 50 rule cap answers 409 rule_limit', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    await db.insert(schema.agentRules).values(
      Array.from({ length: 50 }, (_, index) => ({
        id: newId(),
        orgId,
        agentId: agent.id,
        text: `Existing rule ${index}`,
        authorMemberId: memberId,
        source: 'human_message',
      })),
    );
    const runId = newId();
    const triggerMessageId = newId();
    const approvalId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'Deny this action',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status: 'waiting_approval',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.approvals).values({
      id: approvalId,
      orgId,
      runId,
      agentId: agent.id,
      channelId,
      toolName: 'Read',
      input: {},
      actionHash: 'hash',
      title: 'Read a file',
      detail: 'Needs approval',
    });
    const response = await app.request(
      `/api/orgs/${orgId}/approvals/${approvalId}/decision`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'deny',
          rememberRule: 'One rule too many',
        }),
      },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'rule_limit' },
    });
    expect(
      await db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.id, approvalId)),
    ).toMatchObject([{ status: 'pending' }]);
  });

  it('installs a trusted CLI with agent links and exposes linkedAgentIds', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 17).toString('base64');
    try {
      const { db, app, eventBus } = await fixture();
      const published: unknown[] = [];
      await eventBus.subscribe((event) => {
        published.push(event);
      });
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const installed = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/gh/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ trusted: true, agentIds: [agent.id] }),
        },
      );
      expect(installed.status).toBe(201);
      const dto = (await installed.json()) as {
        id: string;
        linkedAgentIds: string[];
      };
      expect(dto.linkedAgentIds).toEqual([agent.id]);
      const links = await db
        .select()
        .from(schema.agentCliTools)
        .where(eq(schema.agentCliTools.cliToolId, dto.id));
      expect(links.map((link) => link.agentId)).toEqual([agent.id]);
      const listed = await app.request(`/api/orgs/${orgId}/cli-tools`, {
        headers,
      });
      expect(await listed.json()).toMatchObject({
        cliTools: [{ id: dto.id, linkedAgentIds: [agent.id] }],
      });
      const patched = await app.request(
        `/api/orgs/${orgId}/cli-tools/${dto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ trusted: false }),
        },
      );
      expect(await patched.json()).toMatchObject({
        id: dto.id,
        linkedAgentIds: [agent.id],
        trusted: false,
      });
      expect(published).toContainEqual({
        type: 'agent.updated',
        orgId,
        agentId: agent.id,
      });

      const linkedMcp = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/linear-mcp/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentIds: [agent.id] }),
        },
      );
      expect(linkedMcp.status).toBe(201);
      const mcpDto = (await linkedMcp.json()) as {
        id: string;
        linkedAgentIds: string[];
      };
      expect(mcpDto.linkedAgentIds).toEqual([agent.id]);
      const listedMcp = await app.request(`/api/orgs/${orgId}/mcp-servers`, {
        headers,
      });
      expect(await listedMcp.json()).toMatchObject({
        mcpServers: [{ id: mcpDto.id, linkedAgentIds: [agent.id] }],
      });
      const patchedMcp = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${mcpDto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ trusted: true }),
        },
      );
      expect(await patchedMcp.json()).toMatchObject({
        id: mcpDto.id,
        linkedAgentIds: [agent.id],
        trusted: true,
      });

      const duplicateAgentIds = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentIds: [agent.id, agent.id] }),
        },
      );
      expect(duplicateAgentIds.status).toBe(400);
      const otherOrgId = newId();
      const otherAgentId = newId();
      await db
        .insert(schema.organizations)
        .values({ id: otherOrgId, name: 'Other', slug: `org-${otherOrgId}` });
      await db.insert(schema.agents).values({
        id: otherAgentId,
        orgId: otherOrgId,
        name: 'Other',
        handle: 'other',
        instructions: '',
        brain: 'claude_code',
      });
      const foreignAgent = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentIds: [otherAgentId] }),
        },
      );
      expect(foreignAgent.status).toBe(400);
      const deletedAgentId = newId();
      await db.insert(schema.agents).values({
        id: deletedAgentId,
        orgId,
        name: 'Deleted',
        handle: 'deleted',
        instructions: '',
        brain: 'claude_code',
        deletedAt: new Date(),
      });
      const deletedAgent = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentIds: [deletedAgentId] }),
        },
      );
      expect(deletedAgent.status).toBe(400);

      const invalid = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentIds: ['not-an-agent'] }),
        },
      );
      expect(invalid.status).toBe(400);
      expect(
        ((await invalid.json()) as { error: { code: string } }).error.code,
      ).toBe('invalid_agent_ids');
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('installs a catalog preset once and never returns its secret', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const catalog = await app.request(`/api/orgs/${orgId}/connectors/catalog`, {
      headers,
    });
    expect(catalog.status).toBe(200);
    expect(
      ((await catalog.json()) as { connectors: unknown[] }).connectors.length,
    ).toBeGreaterThan(0);
    const installed = await app.request(
      `/api/orgs/${orgId}/connectors/catalog/context7-mcp/install`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ secrets: { CONTEXT7_API_KEY: 'top-secret' } }),
      },
    );
    expect(installed.status).toBe(201);
    const dto = (await installed.json()) as Record<string, unknown>;
    expect(dto).toMatchObject({
      presetKey: 'context7-mcp',
      hasCredentials: true,
    });
    expect(JSON.stringify(dto)).not.toContain('top-secret');
    const duplicate = await app.request(
      `/api/orgs/${orgId}/connectors/catalog/context7-mcp/install`,
      { method: 'POST', headers, body: '{}' },
    );
    expect(duplicate.status).toBe(409);
    expect(
      ((await duplicate.json()) as { error: { code: string } }).error.code,
    ).toBe('preset_already_installed');
    if (previousKey === undefined) delete process.env.SECRETS_KEY;
    else process.env.SECRETS_KEY = previousKey;
  });

  it('keeps installed MCP auth in the catalog and allows optional Context7 credentials to be edited', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 11).toString('base64');
    try {
      const { db, app, eventBus } = await fixture();
      const published: unknown[] = [];
      await eventBus.subscribe((event) => {
        published.push(event);
      });
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const installedGithub = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            authMode: 'token',
            secrets: { GITHUB_PAT: 'ghp_test' },
          }),
        },
      );
      expect(installedGithub.status).toBe(201);
      const githubDto = (await installedGithub.json()) as { id: string };
      const listed = await app.request(
        `/api/orgs/${orgId}/connectors/catalog`,
        { headers },
      );
      const githubPreset = (
        (await listed.json()) as {
          connectors: Array<{ key: string; auth?: string }>;
        }
      ).connectors.find((preset) => preset.key === 'github-mcp');
      expect(githubPreset?.auth).toBe('header');
      expect(JSON.stringify(published)).not.toContain('ghp_test');
      const oauthOrg = await addMemberChannel(db, owner.user.id);
      const installedOauth = await app.request(
        `/api/orgs/${oauthOrg.orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ authMode: 'oauth' }),
        },
      );
      expect(installedOauth.status).toBe(201);
      const oauthCatalog = await app.request(
        `/api/orgs/${oauthOrg.orgId}/connectors/catalog`,
        { headers },
      );
      const oauthPreset = (
        (await oauthCatalog.json()) as {
          connectors: Array<{ key: string; auth?: string }>;
        }
      ).connectors.find((preset) => preset.key === 'github-mcp');
      expect(oauthPreset?.auth).toBe('oauth');

      const installedContext7 = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/context7-mcp/install`,
        {
          method: 'POST',
          headers,
          body: '{}',
        },
      );
      expect(installedContext7.status).toBe(201);
      const context7Dto = (await installedContext7.json()) as {
        id: string;
        auth: string;
      };
      expect(context7Dto.auth).toBe('none');
      const edited = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${context7Dto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ name: 'Context7-editavel', trusted: true }),
        },
      );
      expect(edited.status).toBe(200);
      expect(await edited.json()).toMatchObject({
        name: 'Context7-editavel',
        trusted: true,
      });
      const switched = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${context7Dto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ auth: 'header' }),
        },
      );
      expect(switched.status).toBe(200);

      const unsupportedHeader = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${context7Dto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ headers: { 'X-Undeclared': 'secret' } }),
        },
      );
      expect(unsupportedHeader.status).toBe(400);
      const forbiddenEnv = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${context7Dto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ env: { CONTEXT7_API_KEY: 'secret' } }),
        },
      );
      expect(forbiddenEnv.status).toBe(400);
      const lockedAuth = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${githubDto.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ auth: 'oauth' }),
        },
      );
      expect(lockedAuth.status).toBe(400);
      expect(
        ((await lockedAuth.json()) as { error: { code: string } }).error.code,
      ).toBe('preset_field_locked');
      const blankToken = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            authMode: 'token',
            secrets: { GITHUB_PAT: '  ' },
          }),
        },
      );
      expect(blankToken.status).toBe(400);
      const undeclaredInstallSecret = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            authMode: 'token',
            secrets: { UNKNOWN_TOKEN: 'value' },
          }),
        },
      );
      expect(undeclaredInstallSecret.status).toBe(400);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  }, 20_000);

  it('rejects catalog installation by non-owners and blank required CLI secrets', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 12).toString('base64');
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const member = await createTestSession(db);
      await db
        .insert(schema.members)
        .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
      const ownerHeaders = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const memberHeaders = { ...ownerHeaders, cookie: member.cookie };
      const forbidden = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers: memberHeaders,
          body: '{}',
        },
      );
      expect(forbidden.status).toBe(403);
      const blankSecret = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ secrets: { VERCEL_TOKEN: '   ' } }),
        },
      );
      expect(blankSecret.status).toBe(400);
      const loginHintCli = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/gh/install`,
        {
          method: 'POST',
          headers: ownerHeaders,
          body: '{}',
        },
      );
      expect(loginHintCli.status).toBe(201);
      const ghCli = (await loginHintCli.json()) as {
        id: string;
        presetKey: string;
      };
      expect(ghCli.presetKey).toBe('gh');
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const machineId = newId();
      await db.insert(schema.machines).values({
        id: machineId,
        orgId,
        name: 'catalog runner',
        tokenHash: newId(),
      });
      await db
        .update(schema.agents)
        .set({ machineId })
        .where(eq(schema.agents.id, agent.id));
      await db.insert(schema.cliToolMachineStatus).values({
        cliToolId: ghCli.id,
        machineId,
        availability: 'installed',
        checkedAt: new Date(),
      });
      const withAvailability = await app.request(
        `/api/orgs/${orgId}/connectors/catalog?agentId=${agent.id}`,
        { headers: ownerHeaders },
      );
      const ghAvailability = (
        (await withAvailability.json()) as {
          connectors: Array<{ key: string; availability?: string }>;
        }
      ).connectors.find((entry) => entry.key === 'gh');
      expect(ghAvailability?.availability).toBe('installed');
      const team = await app.request(`/api/orgs/${orgId}/teams`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'Dev team',
          kind: 'dev',
          leaderAgentId: agent.id,
          gitCredentialCliId: ghCli.id,
        }),
      });
      expect(team.status).toBe(201);
      const validCliSecret = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/vercel/install`,
        {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ secrets: { VERCEL_TOKEN: 'valid-token' } }),
        },
      );
      expect(validCliSecret.status).toBe(201);
      const vercelDto = (await validCliSecret.json()) as { id: string };
      const lockedCliCommand = await app.request(
        `/api/orgs/${orgId}/cli-tools/${vercelDto.id}`,
        {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({ command: 'node' }),
        },
      );
      expect(lockedCliCommand.status).toBe(400);
      expect(
        ((await lockedCliCommand.json()) as { error: { code: string } }).error
          .code,
      ).toBe('preset_field_locked');
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  }, 20_000);

  it('maps a concurrent duplicate connector install to a stable 409', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const install = () =>
      app.request(
        `/api/orgs/${orgId}/connectors/catalog/context7-mcp/install`,
        {
          method: 'POST',
          headers,
          body: '{}',
        },
      );
    const responses = await Promise.all([install(), install()]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const conflict = responses.find((response) => response.status === 409);
    expect(await conflict?.json()).toMatchObject({
      error: { code: 'preset_already_installed' },
    });
  }, 20_000);

  it('fails closed when installing a connector secret without SECRETS_KEY', async () => {
    const previousKey = process.env.SECRETS_KEY;
    delete process.env.SECRETS_KEY;
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id);
      const response = await app.request(
        `/api/orgs/${orgId}/connectors/catalog/github-mcp/install`,
        {
          method: 'POST',
          headers: {
            cookie: owner.cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            authMode: 'token',
            secrets: { GITHUB_PAT: 'secret-value' },
          }),
        },
      );
      expect(response.status).toBe(500);
      const stored = await db
        .select()
        .from(schema.mcpServers)
        .where(eq(schema.mcpServers.orgId, orgId));
      expect(stored).toHaveLength(0);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  }, 20_000);

  it('03-A1/03-A2/03-A4: owner CRUDs skills, validates one scope, imports SKILL.md, and keeps metadata safe', async () => {
    const { db, app, eventBus } = await fixture();
    const published: unknown[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const member = await createTestSession(db);
    const memberId = newId();
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: member.user.id, role: 'member' });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const base = `/api/orgs/${orgId}/skills`;
    const created = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'revisao',
        whenToUse: 'Quando revisar',
        instructionsMarkdown: '# Faça',
        scope: 'agents',
        teamIds: [],
        agentIds: [agent.id],
      }),
    });
    expect(created.status).toBe(201);
    const dto = (await created.json()) as Record<string, unknown>;
    expect(dto).toMatchObject({
      name: 'revisao',
      scope: 'agents',
      agentIds: [agent.id],
      hasInstructions: true,
      fileNames: [],
    });
    expect(dto).not.toHaveProperty('instructionsMarkdown');
    const skillId = String(dto.id);
    const fullContent = await app.request(`${base}/${skillId}/content`, {
      headers: { cookie: owner.cookie },
    });
    expect(await fullContent.json()).toEqual({
      skillId,
      instructionsMarkdown: '# Faça',
    });
    const memberContent = await app.request(`${base}/${skillId}/content`, {
      headers: { cookie: member.cookie },
    });
    expect(memberContent.status).toBe(403);
    const eligible = await app.request(
      `/api/orgs/${orgId}/agents/${agent.id}/skills`,
      { headers: { cookie: owner.cookie } },
    );
    expect(await eligible.json()).toMatchObject({ skills: [dto] });
    const excluded = await app.request(
      `/api/orgs/${orgId}/teams/${newId()}/skills`,
      { headers: { cookie: owner.cookie } },
    );
    expect(excluded.status).toBe(404);
    const listed = await app.request(base, {
      headers: { cookie: owner.cookie },
    });
    expect(await listed.json()).toMatchObject({ skills: [dto] });
    const invalidScope = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'invalida',
        whenToUse: '',
        instructionsMarkdown: '',
        scope: 'teams',
        teamIds: [newId()],
        agentIds: [agent.id],
      }),
    });
    expect(invalidScope.status).toBe(400);
    const memberMutation = await app.request(base, {
      method: 'POST',
      headers: { ...headers, cookie: member.cookie },
      body: JSON.stringify({
        name: 'Não',
        whenToUse: '',
        instructionsMarkdown: '',
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
      }),
    });
    expect(memberMutation.status).toBe(403);
    const attachment = await app.request(`${base}/${skillId}/files`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'guide/data.txt',
        contentBase64: btoa('bytes'),
      }),
    });
    expect(attachment.status).toBe(201);
    const oversized = await app.request(`${base}/${skillId}/files`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'large.bin',
        contentBase64: btoa('x'.repeat(10 * 1024 * 1024 + 1)),
      }),
    });
    expect(oversized.status).toBe(413);
    const attachmentId = String(
      ((await attachment.json()) as { id: string }).id,
    );
    const fileList = await app.request(`${base}/${skillId}/files`, {
      headers: { cookie: owner.cookie },
    });
    expect(await fileList.json()).toEqual({
      files: [{ id: attachmentId, name: 'guide/data.txt' }],
    });
    const downloaded = await app.request(
      `${base}/${skillId}/files/${attachmentId}/content`,
      { headers: { cookie: owner.cookie } },
    );
    expect(await downloaded.json()).toEqual({
      name: 'guide/data.txt',
      contentBase64: btoa('bytes'),
      size: 5,
    });
    const imported = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
        skillMarkdown:
          '---\nname: imported\ndescription: When needed\n---\n# Instructions',
      }),
    });
    expect(imported.status).toBe(201);
    expect(await imported.json()).toMatchObject({
      name: 'imported',
      whenToUse: 'When needed',
      hasInstructions: true,
    });
    expect(published).toContainEqual({ type: 'skill.updated', orgId, skillId });
    expect(JSON.stringify(published)).not.toContain('Instructions');
    expect(JSON.stringify(published)).not.toContain(btoa('bytes'));
    const otherAgentId = newId();
    await db.insert(schema.agents).values({
      id: otherAgentId,
      orgId,
      name: 'Other',
      handle: `other_${otherAgentId.slice(0, 6)}`,
      instructions: '',
      brain: 'claude_code',
    });
    const targetUpdate = await app.request(`${base}/${skillId}/targets`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        scope: 'agents',
        teamIds: [],
        agentIds: [otherAgentId],
      }),
    });
    expect(targetUpdate.status).toBe(200);
    const afterTargetRemoval = await app.request(
      `/api/orgs/${orgId}/agents/${agent.id}/skills`,
      { headers: { cookie: owner.cookie } },
    );
    const remainingSkills = (await afterTargetRemoval.json()) as {
      skills: Array<{ id: string }>;
    };
    expect(remainingSkills.skills.map(({ id }) => id)).not.toContain(skillId);
  });

  it('02-A1: returns configured tools and enforces agent memory read/edit roles', async () => {
    const { db, app, eventBus } = await fixture();
    const published: unknown[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    expect(agent.tools).toEqual([
      'Read',
      'Glob',
      'Grep',
      'Write',
      'Edit',
      'Bash',
    ]);
    const agentPath = `/api/orgs/${orgId}/agents/${agent.id}`;
    const validTools = await app.request(agentPath, {
      method: 'PATCH',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ tools: ['Read', 'WebSearch'] }),
    });
    expect(validTools.status).toBe(200);
    expect(await validTools.json()).toMatchObject({
      agent: { tools: ['Read', 'WebSearch'] },
    });
    for (const tools of [
      ['Read', 'Read'],
      ['NotebookEdit'],
      ['WebFetch', 'bad'],
    ]) {
      const invalidTools = await app.request(agentPath, {
        method: 'PATCH',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ tools }),
      });
      expect(invalidTools.status).toBe(400);
    }
    const member = await createTestSession(db);
    const memberId = newId();
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: member.user.id, role: 'member' });
    const base = `/api/orgs/${orgId}/agents/${agent.id}/memory`;
    const readByMember = await app.request(base, {
      headers: { cookie: member.cookie },
    });
    expect(readByMember.status).toBe(200);
    expect(await readByMember.json()).toEqual({
      agentId: agent.id,
      memory: '',
    });
    const memberPatch = await app.request(base, {
      method: 'PATCH',
      headers: {
        cookie: member.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ memory: 'private note' }),
    });
    expect(memberPatch.status).toBe(403);
    const ownerPatch = await app.request(base, {
      method: 'PATCH',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ memory: 'private note' }),
    });
    expect(ownerPatch.status).toBe(200);
    expect(await ownerPatch.json()).toEqual({
      agentId: agent.id,
      memory: 'private note',
    });
    const oversized = await app.request(base, {
      method: 'PATCH',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ memory: 'x'.repeat(8001) }),
    });
    expect(oversized.status).toBe(400);
    expect(published).toContainEqual({
      type: 'agent.updated',
      orgId,
      agentId: agent.id,
    });
    const listed = await app.request(`/api/orgs/${orgId}/agents`, {
      headers: { cookie: owner.cookie },
    });
    expect(await listed.json()).toMatchObject({
      agents: [{ id: agent.id, tools: ['Read', 'WebSearch'] }],
    });
  });

  it('02-A3: team memory is editable by team members and emits team.updated', async () => {
    const { db, app, eventBus } = await fixture();
    const published: unknown[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const teamId = newId();
    await db
      .insert(schema.teams)
      .values({ id: teamId, orgId, name: 'Equipe', leaderAgentId: agent.id });
    await db.insert(schema.teamMembers).values({ teamId, agentId: agent.id });
    const path = `/api/orgs/${orgId}/teams/${teamId}/memory`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const updated = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ memory: 'shared' }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({ teamId, memory: 'shared' });
    expect(published).toContainEqual({ type: 'team.updated', orgId, teamId });
    const oversized = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ memory: 'x'.repeat(8001) }),
    });
    expect(oversized.status).toBe(400);
  });

  it('lets an organization member mutate workspace files through the runner', async () => {
    const { db, app, eventBus, fileRequests } = await fixture();
    const session = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, session.user.id);
    await db
      .update(schema.members)
      .set({ role: 'member' })
      .where(eq(schema.members.id, memberId));
    const events: import('./realtime/events').EventReference[] = [];
    await eventBus.subscribe((event) => {
      events.push(event);
    });

    const response = await app.request(`/api/orgs/${orgId}/files/content`, {
      method: 'PUT',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        root: 'workspace',
        path: 'notes.txt',
        contentBase64: 'aGk=',
      }),
    });

    expect(response.status).toBe(200);
    expect(fileRequests).toEqual([
      {
        orgId,
        frame: {
          type: 'fs.write',
          root: { kind: 'workspace' },
          path: 'notes.txt',
          contentBase64: 'aGk=',
        },
      },
    ]);
    expect(events).toContainEqual({
      type: 'file.changed' as const,
      orgId,
      root: { kind: 'workspace' },
      path: 'notes.txt',
      action: 'write',
    });
  });

  it('does not publish a file event when the runner rejects a mutation', async () => {
    const { db, app, eventBus, setFileResult } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id);
    setFileResult({
      type: 'fs.result',
      id: 'runner-file-result',
      ok: false,
      error: { code: 'too_large', message: 'file exceeds 10 MiB' },
    });
    const events: import('./realtime/events').EventReference[] = [];
    await eventBus.subscribe((event) => {
      events.push(event);
    });

    const response = await app.request(`/api/orgs/${orgId}/files/content`, {
      method: 'PUT',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        root: 'workspace',
        path: 'large.bin',
        contentBase64: 'AA==',
      }),
    });

    expect(response.status).toBe(413);
    expect(events).toHaveLength(0);
  });

  it('routes scoped file reads and mutations through the organization runner', async () => {
    const { db, app, fileRequests, eventBus } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id);
    const agentId = newId();
    const teamId = newId();
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Helper',
      handle: 'helper',
      instructions: '',
      brain: 'claude_code',
    });
    await db.insert(schema.teams).values({
      id: teamId,
      orgId,
      name: 'Dev',
      leaderAgentId: agentId,
    });
    const events: import('./realtime/events').EventReference[] = [];
    await eventBus.subscribe((event) => {
      events.push(event);
    });
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };

    const list = await app.request(`/api/orgs/${orgId}/files?root=workspace`, {
      headers: { cookie: session.cookie },
    });
    const read = await app.request(
      `/api/orgs/${orgId}/files/content?root=agent%3A${agentId}&path=notes.md`,
      { headers: { cookie: session.cookie } },
    );
    const mkdir = await app.request(`/api/orgs/${orgId}/files/directories`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ root: `team:${teamId}`, path: 'docs' }),
    });
    const move = await app.request(`/api/orgs/${orgId}/files/move`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ root: 'workspace', from: 'a.txt', to: 'b.txt' }),
    });
    const remove = await app.request(
      `/api/orgs/${orgId}/files?root=team%3A${teamId}&path=docs%2Fold.txt`,
      {
        method: 'DELETE',
        headers: { cookie: session.cookie, origin: 'http://localhost:3000' },
      },
    );

    expect([
      list.status,
      read.status,
      mkdir.status,
      move.status,
      remove.status,
    ]).toEqual([200, 200, 200, 200, 204]);
    expect(fileRequests.map(({ frame }) => frame)).toEqual([
      { type: 'fs.list', root: { kind: 'workspace' }, path: '' },
      {
        type: 'fs.read',
        root: { kind: 'agent', id: agentId },
        path: 'notes.md',
      },
      { type: 'fs.mkdir', root: { kind: 'team', id: teamId }, path: 'docs' },
      {
        type: 'fs.move',
        root: { kind: 'workspace' },
        from: 'a.txt',
        to: 'b.txt',
      },
      {
        type: 'fs.delete',
        root: { kind: 'team', id: teamId },
        path: 'docs/old.txt',
      },
    ]);
    expect(events.map((event) => event.type)).toEqual([
      'file.changed',
      'file.changed',
      'file.changed',
    ]);

    const crossOrgRoot = await app.request(
      `/api/orgs/${orgId}/files?root=agent%3Aother-org-agent`,
      { headers: { cookie: session.cookie } },
    );
    expect(crossOrgRoot.status).toBe(404);
    expect(fileRequests).toHaveLength(5);
  }, 20_000);

  it('passo 9 03: attachment API shares turn size and file-count limits and accepts safe relative upload paths', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const headers = { cookie: owner.cookie, origin: 'http://localhost:3000' };
    const base = `/api/orgs/${orgId}/skills`;

    const directory = new FormData();
    directory.append('agentIds', JSON.stringify([agent.id]));
    directory.append('paths', JSON.stringify(['SKILL.md', 'nested/guide.txt']));
    directory.append(
      'files',
      new File(
        ['---\nname: folder-skill\ndescription: Review\n---\nBody'],
        'upload.bin',
      ),
    );
    directory.append('files', new File(['guide'], 'upload.bin'));
    const imported = await app.request(`${base}/import-directory`, {
      method: 'POST',
      headers,
      body: directory,
    });
    expect(imported.status).toBe(201);
    const importedDto = (await imported.json()) as {
      id: string;
      fileNames: string[];
    };
    expect(importedDto.fileNames).toContain('nested/guide.txt');

    const invalidImportedDirectory = new FormData();
    invalidImportedDirectory.append('agentIds', JSON.stringify([agent.id]));
    invalidImportedDirectory.append('paths', JSON.stringify(['SKILL.md']));
    invalidImportedDirectory.append(
      'files',
      new File(
        ['---\nname: Workspace Skill\ndescription: Review\n---\nBody'],
        'upload.bin',
      ),
    );
    expect(
      (
        await app.request(`${base}/import-directory`, {
          method: 'POST',
          headers,
          body: invalidImportedDirectory,
        })
      ).status,
    ).toBe(400);

    await db.insert(schema.skillFiles).values(
      Array.from({ length: 99 }, (_, index) => ({
        id: newId(),
        skillId: importedDto.id,
        name: `extra/${index}.txt`,
        content: Buffer.from('x'),
      })),
    );
    const hundredFirst = await app.request(`${base}/${importedDto.id}/files`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'overflow.txt', contentBase64: btoa('x') }),
    });
    expect(hundredFirst.status).toBe(413);

    const largeSkill = await app.request(base, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'size-cap',
        whenToUse: 'Review',
        instructionsMarkdown: 'i'.repeat(63 * 1024),
        scope: 'agents',
        teamIds: [],
        agentIds: [agent.id],
      }),
    });
    expect(largeSkill.status).toBe(201);
    const largeSkillId = ((await largeSkill.json()) as { id: string }).id;
    await db.insert(schema.skillFiles).values(
      Array.from({ length: 3 }, (_, index) => ({
        id: newId(),
        skillId: largeSkillId,
        name: `large/${index}.txt`,
        content: Buffer.alloc(256 * 1024, 65),
      })),
    );
    const aggregateOverflow = await app.request(
      `${base}/${largeSkillId}/files`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'large/last.txt',
          contentBase64: Buffer.alloc(256 * 1024, 65).toString('base64'),
        }),
      },
    );
    expect(aggregateOverflow.status).toBe(413);

    const traversal = new FormData();
    traversal.append('agentIds', JSON.stringify([agent.id]));
    traversal.append('paths', JSON.stringify(['../escape.txt']));
    traversal.append('files', new File(['bad'], 'upload.txt'));
    expect(
      (
        await app.request(`${base}/import-directory`, {
          method: 'POST',
          headers,
          body: traversal,
        })
      ).status,
    ).toBe(400);

    const malformedEditorSkill = await app.request(base, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
        skillMarkdown: '---\nname: Not A Slug\ndescription: Review\n---\nBody',
      }),
    });
    expect(malformedEditorSkill.status).toBe(400);
    const duplicateEditorField = await app.request(base, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
        skillMarkdown:
          '---\nname: first\nname: second\ndescription: Review\n---\nBody',
      }),
    });
    expect(duplicateEditorField.status).toBe(400);

    const workspaceSkillId = newId();
    await db.insert(schema.skills).values({
      id: workspaceSkillId,
      orgId,
      name: 'Workspace Skill',
      whenToUse: 'General',
      instructionsMarkdown: 'Body',
      scope: 'workspace',
    });
    const workspaceFileId = newId();
    await db.insert(schema.skillFiles).values({
      id: workspaceFileId,
      skillId: workspaceSkillId,
      name: 'existing.txt',
      content: Buffer.from('x'),
    });
    const caseVariantDuplicate = await app.request(
      `${base}/${workspaceSkillId}/files`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'EXISTING.TXT',
          contentBase64: btoa('x'),
        }),
      },
    );
    expect(caseVariantDuplicate.status).toBe(409);
    const concurrentCaseVariants = await Promise.all(
      ['guide.txt', 'GUIDE.TXT', 'Guide.Txt', 'gUiDe.tXt'].map((name) =>
        app.request(`${base}/${workspaceSkillId}/files`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ name, contentBase64: btoa(name) }),
        }),
      ),
    );
    expect(
      concurrentCaseVariants.filter(({ status }) => status === 201),
    ).toHaveLength(1);
    expect(
      concurrentCaseVariants.filter(({ status }) => status === 409),
    ).toHaveLength(3);
    expect(
      (
        await app.request(`${base}/${workspaceSkillId}`, {
          method: 'PATCH',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ instructionsMarkdown: 'Changed' }),
        })
      ).status,
    ).toBe(200);
    const extraFile = await app.request(`${base}/${workspaceSkillId}/files`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'extra.txt', contentBase64: btoa('x') }),
    });
    expect(extraFile.status).toBe(201);
    expect(
      (
        await app.request(
          `${base}/${workspaceSkillId}/files/${workspaceFileId}`,
          {
            method: 'DELETE',
            headers: { ...headers, 'content-type': 'application/json' },
          },
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await app.request(`${base}/${workspaceSkillId}`, {
          method: 'DELETE',
          headers,
        })
      ).status,
    ).toBe(204);
  }, 20_000);

  it('passo 9 re-review: passo 7 skill routes continue to work for every scope', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const teamId = newId();
    await db
      .insert(schema.teams)
      .values({ id: teamId, orgId, name: 'Team', leaderAgentId: agent.id });
    const base = `/api/orgs/${orgId}/skills`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const targets = [
      { scope: 'workspace', teamIds: [], agentIds: [] },
      { scope: 'teams', teamIds: [teamId], agentIds: [] },
      { scope: 'agents', teamIds: [], agentIds: [agent.id] },
    ] as const;

    for (const target of targets) {
      const created = await app.request(base, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `${target.scope}-skill`,
          whenToUse: 'Review code',
          instructionsMarkdown: 'First',
          ...target,
        }),
      });
      expect(created.status, `${target.scope} create`).toBe(201);
      const skillId = ((await created.json()) as { id: string }).id;
      const oversizedPatch = await app.request(`${base}/${skillId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ instructionsMarkdown: 'i'.repeat(64 * 1024) }),
      });
      expect(oversizedPatch.status, `${target.scope} SKILL.md size limit`).toBe(
        413,
      );
      const patched = await app.request(`${base}/${skillId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: `${target.scope}-updated`,
          instructionsMarkdown: 'Updated',
        }),
      });
      expect(patched.status, `${target.scope} patch`).toBe(200);

      const attachment = await app.request(`${base}/${skillId}/files`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'guide.txt',
          contentBase64: btoa('guide'),
        }),
      });
      expect(attachment.status, `${target.scope} file create`).toBe(201);
      const fileId = ((await attachment.json()) as { id: string }).id;
      const longFileName = await app.request(`${base}/${skillId}/files`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `${'a'.repeat(1025)}.txt`,
          contentBase64: btoa('guide'),
        }),
      });
      expect(longFileName.status, `${target.scope} file name limit`).toBe(400);
      if (target.scope === 'workspace') {
        const legacyLargeFile = await app.request(`${base}/${skillId}/files`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'legacy.bin',
            contentBase64: Buffer.alloc(300 * 1024, 65).toString('base64'),
          }),
        });
        expect(legacyLargeFile.status, 'workspace legacy attachment size').toBe(
          201,
        );
      }
      const removedFile = await app.request(
        `${base}/${skillId}/files/${fileId}`,
        { method: 'DELETE', headers },
      );
      expect(removedFile.status, `${target.scope} file delete`).toBe(204);

      if (target.scope !== 'agents') {
        const sameScope = await app.request(`${base}/${skillId}/targets`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ ...target }),
        });
        expect(sameScope.status, `${target.scope} targets update`).toBe(200);
        const changedScope = await app.request(`${base}/${skillId}/targets`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            scope: 'agents',
            teamIds: [],
            agentIds: [agent.id],
          }),
        });
        expect(changedScope.status, `${target.scope} scope change`).toBe(400);
        const [stored] = await db
          .select()
          .from(schema.skills)
          .where(eq(schema.skills.id, skillId));
        expect(stored?.scope).toBe(target.scope);
      }

      const removed = await app.request(`${base}/${skillId}`, {
        method: 'DELETE',
        headers,
      });
      expect(removed.status, `${target.scope} delete`).toBe(204);
    }
  }, 20_000);

  it('passo 9 fix-web: PUT /skills/:id/agents rejects an empty list with 400', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const base = `/api/orgs/${orgId}/skills`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const created = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'agent-only',
        whenToUse: 'Review code',
        instructionsMarkdown: 'First',
        scope: 'agents',
        teamIds: [],
        agentIds: [agent.id],
      }),
    });
    expect(created.status).toBe(201);
    const skillId = ((await created.json()) as { id: string }).id;
    const empty = await app.request(`${base}/${skillId}/agents`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ agentIds: [] }),
    });
    expect(empty.status).toBe(400);
    const stillLinked = await db
      .select()
      .from(schema.skillAgents)
      .where(eq(schema.skillAgents.skillId, skillId));
    expect(stillLinked).toHaveLength(1);
  }, 20_000);

  it('passo 9 re-review: skill create and patch names follow the protocol slug rule', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const base = `/api/orgs/${orgId}/skills`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const invalidCreate = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Not A Slug',
        whenToUse: 'Review',
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
      }),
    });
    expect(invalidCreate.status).toBe(400);
    const created = await app.request(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'valid-skill',
        whenToUse: 'Review',
        scope: 'workspace',
        teamIds: [],
        agentIds: [],
      }),
    });
    expect(created.status).toBe(201);
    const skillId = ((await created.json()) as { id: string }).id;
    const invalidPatch = await app.request(`${base}/${skillId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Not A Slug' }),
    });
    expect(invalidPatch.status).toBe(400);
  });

  it('PATCH keeps an unchanged legacy workspace skill name', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const skillId = newId();
    await db.insert(schema.skills).values({
      id: skillId,
      orgId,
      name: 'Workspace Skill',
      whenToUse: 'General',
      instructionsMarkdown: 'Body',
      scope: 'workspace',
    });
    const patched = await app.request(`/api/orgs/${orgId}/skills/${skillId}`, {
      method: 'PATCH',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Workspace Skill' }),
    });
    expect(patched.status).toBe(200);
  });

  it('returns machine_offline when the organization has no file runner', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const offlineApp = createApp({
      db,
      auth,
      engine,
      eventBus,
      trustedOrigins: ['http://localhost:3000'],
    });
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id);

    const response = await offlineApp.request(
      `/api/orgs/${orgId}/files?root=workspace`,
      { headers: { cookie: session.cookie } },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: 'machine_offline', message: 'Runner machine is offline' },
    });
  });

  it('A1: abre a mesma DM de pessoa com agente sob concorrência e a mantém privada', async () => {
    const { db, app, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const published: import('./realtime/events').EventReference[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const open = () =>
      app.request(`/api/orgs/${orgId}/dms`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'agent', id: agent.id }),
      });

    const responses = await Promise.all([open(), open(), open()]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 200, 201,
    ]);
    const payloads = await Promise.all(
      responses.map(
        (response) => response.json() as Promise<{ channel: { id: string } }>,
      ),
    );
    expect(new Set(payloads.map(({ channel }) => channel.id)).size).toBe(1);
    expect(await db.select().from(schema.channels)).toHaveLength(2);
    const channelId = at(payloads, 0).channel.id;
    const channels = await app.request(`/api/orgs/${orgId}/channels`, {
      headers: { cookie: owner.cookie },
    });
    const listed = (await channels.json()) as { channels: unknown[] };
    const listedDm = listed.channels.find(
      (channel) =>
        !!channel &&
        typeof channel === 'object' &&
        'kind' in channel &&
        channel.kind === 'dm',
    );
    expect(listedDm).toMatchObject({
      id: channelId,
      kind: 'dm',
      dmWith: { kind: 'agent', id: agent.id, handle: 'yardie' },
      unread: 0,
    });
    expect(published).toEqual([{ type: 'channel.created', orgId, channelId }]);
    const [ownerMember] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(eq(schema.members.userId, owner.user.id));
    if (!ownerMember) throw new Error('fixture owner member not found');
    const self = await app.request(`/api/orgs/${orgId}/dms`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'member', id: ownerMember.id }),
    });
    expect(self.status).toBe(400);

    const third = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: third.user.id,
      role: 'owner',
    });
    const denied = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      { headers: { cookie: third.cookie } },
    );
    expect(denied.status).toBe(404);
  }, 20_000);

  it('A1: abre a mesma DM pessoa-pessoa sob concorrência', async () => {
    const { db, app, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const recipient = await createTestSession(db);
    const recipientMemberId = newId();
    await db.insert(schema.members).values({
      id: recipientMemberId,
      orgId,
      userId: recipient.user.id,
      role: 'member',
    });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const published: import('./realtime/events').EventReference[] = [];
    await eventBus.subscribe((event) => {
      published.push(event);
    });
    const open = () =>
      app.request(`/api/orgs/${orgId}/dms`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'member', id: recipientMemberId }),
      });

    const responses = await Promise.all([open(), open(), open()]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 200, 201,
    ]);
    const payloads = await Promise.all(
      responses.map(
        (response) => response.json() as Promise<{ channel: { id: string } }>,
      ),
    );
    expect(new Set(payloads.map(({ channel }) => channel.id)).size).toBe(1);
    expect(
      await db
        .select()
        .from(schema.channels)
        .where(eq(schema.channels.kind, 'dm')),
    ).toHaveLength(1);
    const channelId = at(payloads, 0).channel.id;
    expect(
      await db
        .select()
        .from(schema.channelMembers)
        .where(eq(schema.channelMembers.channelId, channelId)),
    ).toHaveLength(2);
    expect(
      published.filter((event) => event.type === 'channel.created'),
    ).toEqual([{ type: 'channel.created', orgId, channelId }]);
  }, 20_000);

  it('A1: DMs diferentes recebem nomes internos distintos', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const firstAgent = (
      await db
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId))
    )[0];
    if (!firstAgent) throw new Error('fixture agent not found');
    const secondAgentId = newId();
    await db.insert(schema.agents).values({
      id: secondAgentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      instructions: 'Review.',
      brain: 'claude_code',
    });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const open = (id: string) =>
      app.request(`/api/orgs/${orgId}/dms`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'agent', id }),
      });

    const responses = await Promise.all([
      open(firstAgent.id),
      open(secondAgentId),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const channels = await Promise.all(
      responses.map(
        async (response) =>
          ((await response.json()) as { channel: { name: string } }).channel,
      ),
    );
    expect(new Set(channels.map(({ name }) => name)).size).toBe(2);
  }, 20_000);

  it('A7: unread avança sem recuar e DMs rejeitam qualquer alteração fixa', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const times = [
      new Date('2026-11-18T12:00:00.000Z'),
      new Date('2026-11-18T12:00:01.000Z'),
      new Date('2026-11-18T12:00:02.000Z'),
    ];
    const messageIds = times.map(() => newId());
    await db.insert(schema.messages).values(
      times.map((createdAt, index) => ({
        id: at(messageIds, index),
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId: agent.id,
        body: `Mensagem ${index + 1}`,
        hop: 1,
        createdAt,
      })),
    );
    const headers = { cookie: owner.cookie };
    const listUnread = async () => {
      const response = await app.request(`/api/orgs/${orgId}/channels`, {
        headers,
      });
      const payload = (await response.json()) as {
        channels: Array<{ id: string; unread: number }>;
      };
      return payload.channels.find((channel) => channel.id === channelId)
        ?.unread;
    };
    expect(await listUnread()).toBe(3);
    const markRead = (messageId: string) =>
      app.request(`/api/orgs/${orgId}/channels/${channelId}/read`, {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ messageId }),
      });
    expect((await markRead(at(messageIds, 1))).status).toBe(204);
    expect(await listUnread()).toBe(1);
    expect((await markRead(at(messageIds, 0))).status).toBe(204);
    expect(await listUnread()).toBe(1);
    expect((await markRead(at(messageIds, 2))).status).toBe(204);
    expect(await listUnread()).toBe(0);
    expect((await markRead(at(messageIds, 1))).status).toBe(204);
    const [read] = await db
      .select()
      .from(schema.channelReads)
      .where(eq(schema.channelReads.channelId, channelId));
    expect(read?.lastReadMessageId).toBe(messageIds[2]);

    const opened = await app.request(`/api/orgs/${orgId}/dms`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'agent', id: agent.id }),
    });
    const { channel } = (await opened.json()) as { channel: { id: string } };
    const dmPath = `/api/orgs/${orgId}/channels/${channel.id}`;
    const writeHeaders = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    for (const patch of [
      { topic: 'not allowed' },
      { chiefAgentId: agent.id },
      { agentsAlwaysReply: true },
    ]) {
      const response = await app.request(dmPath, {
        method: 'PATCH',
        headers: writeHeaders,
        body: JSON.stringify(patch),
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        error: { code: 'dm_fixed' },
      });
    }
    const add = await app.request(`${dmPath}/members`, {
      method: 'POST',
      headers: writeHeaders,
      body: JSON.stringify({ kind: 'agent', id: 'other-agent' }),
    });
    expect(add.status).toBe(409);
    expect(await add.json()).toMatchObject({ error: { code: 'dm_fixed' } });
    const remove = await app.request(`${dmPath}/members/agent/${agent.id}`, {
      method: 'DELETE',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
      },
    });
    expect(remove.status).toBe(409);
    expect(await remove.json()).toMatchObject({ error: { code: 'dm_fixed' } });
  }, 20_000);

  it('A8: conversas entre agentes ficam fora de channels e só permitem leitura', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [firstAgent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!firstAgent) throw new Error('fixture agent not found');
    const secondAgentId = newId();
    await db.insert(schema.agents).values({
      id: secondAgentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      avatar: { kind: 'emoji', value: '🦊' },
      instructions: 'Review.',
      brain: 'claude_code',
    });
    const channelId = newId();
    await db.insert(schema.channels).values({
      id: channelId,
      orgId,
      name: `dm-${channelId.slice(-8)}`,
      kind: 'dm',
      dmKey: [`a:${firstAgent.id}`, `a:${secondAgentId}`].sort().join('|'),
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, agentId: firstAgent.id },
      { id: newId(), orgId, channelId, agentId: secondAgentId },
    ]);
    const createdAt = [
      new Date('2026-11-18T12:00:00.000Z'),
      new Date('2026-11-18T12:00:01.000Z'),
    ];
    await db.insert(schema.messages).values([
      {
        id: newId(),
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId: firstAgent.id,
        body: 'Discussão interna 1.',
        hop: 1,
        createdAt: createdAt[0],
      },
      {
        id: newId(),
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId: secondAgentId,
        body: 'Discussão interna 2.',
        hop: 2,
        createdAt: createdAt[1],
      },
    ]);
    const reader = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: reader.user.id,
      role: 'member',
    });
    const headers = { cookie: reader.cookie };

    const listed = await app.request(`/api/orgs/${orgId}/channels`, {
      headers,
    });
    const listedChannels = (await listed.json()) as {
      channels: Array<{ id: string }>;
    };
    expect(
      listedChannels.channels.some((channel) => channel.id === channelId),
    ).toBe(false);

    const conversations = await app.request(
      `/api/orgs/${orgId}/agents/${firstAgent.id}/dms`,
      { headers },
    );
    expect(conversations.status).toBe(200);
    expect(await conversations.json()).toMatchObject({
      dms: [
        {
          channelId,
          with: {
            kind: 'agent',
            id: secondAgentId,
            handle: 'reviewer',
            avatar: { kind: 'emoji', value: '🦊' },
          },
          messageCount: 2,
          lastAt: at(createdAt, 1).toISOString(),
        },
      ],
    });

    const messagesPath = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    const [readTarget] = await db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(eq(schema.messages.channelId, channelId));
    if (!readTarget) throw new Error('agent DM message not found');
    const markRead = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/read`,
      {
        method: 'POST',
        headers: {
          cookie: reader.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ messageId: readTarget.id }),
      },
    );
    expect(markRead.status).toBe(403);
    expect(await markRead.json()).toMatchObject({
      error: { code: 'agent_dm_readonly' },
    });
    const messages = await app.request(messagesPath, { headers });
    expect(messages.status).toBe(200);
    expect((await messages.json()).messages).toHaveLength(2);
    const write = await app.request(messagesPath, {
      method: 'POST',
      headers: {
        cookie: reader.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ body: 'não deve entrar na conversa' }),
    });
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({
      error: { code: 'agent_dm_readonly' },
    });
  }, 20_000);

  it('read-only de DM entre agentes rejeita avanço de leitura', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [firstAgent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!firstAgent) throw new Error('fixture agent not found');
    const secondAgentId = newId();
    await db.insert(schema.agents).values({
      id: secondAgentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      instructions: '',
      brain: 'claude_code',
    });
    const channelId = newId();
    await db.insert(schema.channels).values({
      id: channelId,
      orgId,
      name: `dm-${channelId.slice(-8)}`,
      kind: 'dm',
      dmKey: [`a:${firstAgent.id}`, `a:${secondAgentId}`].sort().join('|'),
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, agentId: firstAgent.id },
      { id: newId(), orgId, channelId, agentId: secondAgentId },
    ]);
    const messageId = newId();
    await db.insert(schema.messages).values({
      id: messageId,
      orgId,
      channelId,
      authorKind: 'agent',
      authorAgentId: firstAgent.id,
      body: 'Mensagem interna.',
      hop: 1,
    });

    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/read`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ messageId }),
      },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'agent_dm_readonly' },
    });
  });

  it('A1: channel.created de DM descreve o outro participante para cada leitor', async () => {
    const { db, auth, engine, eventBus, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const peer = await createTestSession(db);
    const peerMemberId = newId();
    await db.insert(schema.members).values({
      id: peerMemberId,
      orgId,
      userId: peer.user.id,
      role: 'member',
    });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    const ownerFrames: string[] = [];
    const peerFrames: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => ownerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await realtime.open(
      { send: (data) => peerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: peer.cookie },
      }),
    );

    const opened = await app.request(`/api/orgs/${orgId}/dms`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'member', id: peerMemberId }),
    });
    expect(opened.status).toBe(201);
    const ownerEvent = JSON.parse(ownerFrames[0] ?? '{}');
    const peerEvent = JSON.parse(peerFrames[0] ?? '{}');
    expect(ownerEvent).toMatchObject({
      type: 'channel.created',
      channel: {
        kind: 'dm',
        dmWith: { kind: 'member', id: peerMemberId },
      },
    });
    const [ownerMember] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(eq(schema.members.userId, owner.user.id));
    expect(peerEvent).toMatchObject({
      type: 'channel.created',
      channel: {
        kind: 'dm',
        dmWith: { kind: 'member', id: ownerMember?.id },
      },
    });
    await realtime.closeAll();
  }, 20_000);

  it('DTO: preserva os detalhes de message_sent no histórico do canal', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const triggerMessageId = newId();
    const runId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'trigger',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status: 'done',
      hop: 0,
      reason: 'dm',
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId,
      runId,
      seq: 1,
      kind: 'message_sent',
      data: {
        to: '#geral',
        channelId: 'target-channel',
        messageId: 'outgoing-message',
      },
    });
    await db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId,
      runId,
      seq: 2,
      kind: 'message',
      data: { text: 'Aguardando aprovação.' },
    });

    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      { headers: { cookie: owner.cookie } },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      steps: Array<Record<string, unknown>>;
    };
    expect(payload.steps).toContainEqual(
      expect.objectContaining({
        kind: 'message_sent',
        to: '#geral',
        targetChannelId: 'target-channel',
        messageId: 'outgoing-message',
        summary: 'Enviou para #geral',
      }),
    );
    expect(payload.steps).toContainEqual(
      expect.objectContaining({
        kind: 'final',
        name: 'final',
        summary: 'Aguardando aprovação.',
        ok: true,
      }),
    );
  }, 20_000);

  it('lists people in an organization for any organization member', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id);
    const peer = await createTestSession(db);
    const peerMemberId = newId();
    await db.insert(schema.members).values({
      id: peerMemberId,
      orgId,
      userId: peer.user.id,
      role: 'member',
    });

    const response = await app.request(`/api/orgs/${orgId}/members`, {
      headers: { cookie: peer.cookie },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      members: expect.arrayContaining([
        { id: memberId, name: 'Test Member' },
        { id: peerMemberId, name: 'Test Member' },
      ]),
    });
  }, 20_000);

  it('lists active agents with the Passo 3 DTO fields', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });

    const response = await app.request(`/api/orgs/${orgId}/agents`, {
      headers: { cookie: session.cookie },
    });

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      agents: {
        teams: { id: string; name: string }[];
        activity: { state: string };
        openTasks: number;
        handle: string;
        description: string;
        effort: string | null;
        role: string;
      }[];
    };
    expect(payload.agents).toHaveLength(1);
    expect(payload.agents[0]).toMatchObject({
      handle: 'yardie',
      description: '',
      effort: null,
      role: 'agent',
      teams: [],
      activity: { state: 'offline' },
      openTasks: 0,
    });
  }, 20_000);

  it('omits invisible task ids from the agents list activity', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const outsider = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: outsider.user.id,
      role: 'member',
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Activity agent was not seeded');
    const privateChannelId = newId();
    await db.insert(schema.channels).values({
      id: privateChannelId,
      orgId,
      name: 'private',
    });
    await db.insert(schema.channelMembers).values({
      id: newId(),
      orgId,
      channelId: privateChannelId,
      memberId,
    });
    const task = await engine.createTask({
      orgId,
      originChannelId: privateChannelId,
      author: { kind: 'member', memberId },
      title: 'Private active task',
      criteria: ['Review is complete'],
      assignee: { kind: 'agent', id: agent.id },
      verifierAgentId: agent.id,
    });

    const readAgents = async (cookie: string) => {
      const response = await app.request(`/api/orgs/${orgId}/agents`, {
        headers: { cookie },
      });
      expect(response.status).toBe(200);
      return (await response.json()).agents as {
        id: string;
        activity: { taskId?: string };
      }[];
    };
    expect((await readAgents(owner.cookie))[0]?.activity.taskId).toBe(task.id);
    expect((await readAgents(outsider.cookie))[0]?.activity).not.toHaveProperty(
      'taskId',
    );
  });

  it('A8: GUI-24 mantém o detail e tira taskId e tool de quem não vê a tarefa', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const outsider = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: outsider.user.id,
      role: 'member',
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Activity agent was not seeded');
    const privateChannelId = newId();
    await db.insert(schema.channels).values({
      id: privateChannelId,
      orgId,
      name: 'private-live',
    });
    await db.insert(schema.channelMembers).values({
      id: newId(),
      orgId,
      channelId: privateChannelId,
      memberId,
    });
    const task = await engine.createTask({
      orgId,
      originChannelId: privateChannelId,
      author: { kind: 'member', memberId },
      title: 'Private live task',
      criteria: ['Review is complete'],
      assignee: { kind: 'agent', id: agent.id },
      verifierAgentId: agent.id,
    });
    const [run] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    if (!run) throw new Error('Task run was not created');
    await db
      .update(schema.agentRuns)
      .set({ status: 'running' })
      .where(eq(schema.agentRuns.id, run.id));
    await db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId,
      runId: run.id,
      seq: 1,
      kind: 'tool_call',
      data: { toolUseId: 'u1', name: 'Bash', input: {} },
    });

    const readActivity = async (cookie: string) => {
      const response = await app.request(`/api/orgs/${orgId}/agents`, {
        headers: { cookie },
      });
      expect(response.status).toBe(200);
      return ((await response.json()).agents as { activity: unknown }[])[0]
        ?.activity;
    };
    expect(await readActivity(owner.cookie)).toMatchObject({
      state: 'working',
      detail: 'tool',
      tool: 'Bash',
      taskId: task.id,
    });
    const hidden = await readActivity(outsider.cookie);
    expect(hidden).toMatchObject({ state: 'working', detail: 'tool' });
    expect(hidden).not.toHaveProperty('taskId');
    expect(hidden).not.toHaveProperty('tool');
  });

  it('creates an agent, applies the unique organization machine, and adds requested channels', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id);
    const machineId = newId();
    await db.insert(schema.machines).values({
      id: machineId,
      orgId,
      name: 'local',
      tokenHash: `token-${machineId}`,
    });

    const response = await app.request(`/api/orgs/${orgId}/agents`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        handle: 'reviewer',
        name: 'Reviewer',
        description: 'Reviews changes',
        instructions: 'Review carefully.',
        model: 'claude-sonnet-5-5',
        effort: 'high',
        channelIds: [channelId],
      }),
    });

    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      agent: {
        handle: string;
        model: string;
        effort: string;
        machineId: string;
      };
    };
    expect(payload.agent).toMatchObject({
      handle: 'reviewer',
      model: 'claude-sonnet-5-5',
      effort: 'high',
      machineId,
    });
    const members = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      { headers: { cookie: session.cookie } },
    );
    expect(await members.json()).toMatchObject({
      members: [
        { kind: 'member' },
        { kind: 'agent', handle: 'reviewer', role: 'agent' },
      ],
    });
  }, 20_000);

  it('patches and soft deletes an agent while removing it from channel membership', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const agentId = newId();
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      instructions: 'Review.',
      brain: 'claude_code',
    });
    await db.insert(schema.channelMembers).values({
      id: newId(),
      orgId,
      channelId,
      agentId,
    });
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };

    const patched = await app.request(`/api/orgs/${orgId}/agents/${agentId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        description: 'Updated',
        effort: 'xhigh',
        avatar: {
          skin: 3,
          hair: 'coque',
          hairC: 0,
          eyes: 'cilios',
          facial: 'nenhum',
          glasses: 'redondo',
          head: 'nenhum',
          outfit: 'blazer',
          outC: 1,
          bg: 0,
          badge: 1,
        },
      }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      agent: {
        id: agentId,
        description: 'Updated',
        effort: 'xhigh',
        avatar: { hair: 'coque' },
        activity: { state: 'offline' },
      },
    });

    const removed = await app.request(`/api/orgs/${orgId}/agents/${agentId}`, {
      method: 'DELETE',
      headers,
    });
    expect(removed.status).toBe(204);
    const listed = await app.request(`/api/orgs/${orgId}/agents`, {
      headers: { cookie: session.cookie },
    });
    expect((await listed.json()).agents).toHaveLength(1);
    const members = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      { headers: { cookie: session.cookie } },
    );
    expect(await members.json()).toMatchObject({
      members: [
        { kind: 'member' },
        { kind: 'agent', handle: 'yardie', role: 'agent' },
      ],
    });
  }, 20_000);

  it('creates a channel, returns its DTO, and makes the creator a member', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, session.user.id);

    const response = await app.request(`/api/orgs/${orgId}/channels`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'planning', topic: 'Roadmap' }),
    });

    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      channel: {
        id: string;
        name: string;
        topic: string;
        chiefAgentId: string | null;
      };
    };
    expect(payload.channel).toMatchObject({
      name: 'planning',
      topic: 'Roadmap',
      chiefAgentId: null,
      agentsAlwaysReply: false,
    });
    const members = await app.request(
      `/api/orgs/${orgId}/channels/${payload.channel.id}/members`,
      { headers: { cookie: session.cookie } },
    );
    expect(members.status).toBe(200);
    expect(await members.json()).toMatchObject({
      members: [{ kind: 'member', id: memberId, name: 'Test Member' }],
    });
  }, 20_000);

  it('validates channel names and allows any organization member to create a unique channel', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const member = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: member.user.id,
      role: 'member',
    });
    const path = `/api/orgs/${orgId}/channels`;
    const headers = {
      cookie: member.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const invalid = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Team Room' }),
    });
    expect(invalid.status).toBe(400);
    const duplicate = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'general' }),
    });
    expect(duplicate.status).toBe(409);
    const created = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'planning' }),
    });
    expect(created.status).toBe(201);
  }, 20_000);

  it('only permits channel members to manage members and only allows member agents as chief', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id);
    const agentId = newId();
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      instructions: 'Review.',
      brain: 'claude_code',
    });
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const path = `/api/orgs/${orgId}/channels/${channelId}`;

    const invalidChief = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ chiefAgentId: agentId }),
    });
    expect(invalidChief.status).toBe(400);
    expect(await invalidChief.json()).toMatchObject({
      error: { code: 'chief_not_member' },
    });

    const other = await createTestSession(db);
    const otherMemberId = newId();
    await db.insert(schema.members).values({
      id: otherMemberId,
      orgId,
      userId: other.user.id,
      role: 'member',
    });
    const denied = await app.request(`${path}/members`, {
      method: 'POST',
      headers: {
        cookie: other.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kind: 'agent', id: agentId }),
    });
    expect(denied.status).toBe(403);
    const deniedPatch = await app.request(path, {
      method: 'PATCH',
      headers: {
        cookie: other.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ topic: 'Not allowed' }),
    });
    expect(deniedPatch.status).toBe(403);
    const deniedList = await app.request(`${path}/members`, {
      headers: { cookie: other.cookie },
    });
    expect(deniedList.status).toBe(403);
    const deniedDelete = await app.request(
      `${path}/members/member/${otherMemberId}`,
      {
        method: 'DELETE',
        headers: {
          cookie: other.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
      },
    );
    expect(deniedDelete.status).toBe(403);

    const added = await app.request(`${path}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'agent', id: agentId }),
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({
      members: [{ kind: 'member' }, { kind: 'agent', id: agentId }],
    });
    const chief = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ chiefAgentId: agentId }),
    });
    expect(chief.status).toBe(200);
    const removed = await app.request(`${path}/members/agent/${agentId}`, {
      method: 'DELETE',
      headers,
    });
    expect(removed.status).toBe(204);
    const addedPerson = await app.request(`${path}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'member', id: otherMemberId }),
    });
    expect(addedPerson.status).toBe(200);
    expect(await addedPerson.json()).toMatchObject({
      members: expect.arrayContaining([
        { kind: 'member', id: otherMemberId, name: 'Test Member' },
      ]),
    });
    const removedPerson = await app.request(
      `${path}/members/member/${otherMemberId}`,
      { method: 'DELETE', headers },
    );
    expect(removedPerson.status).toBe(204);
    const channel = await app.request(`/api/orgs/${orgId}/channels`, {
      headers: { cookie: owner.cookie },
    });
    expect(await channel.json()).toMatchObject({
      channels: [{ id: channelId, chiefAgentId: null }],
    });
  }, 20_000);

  it('hydrates agent team events for organization members and excludes other organizations', async () => {
    const { db, auth, engine, eventBus, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const orgPeer = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: orgPeer.user.id,
      role: 'member',
    });
    const outsider = await createTestSession(db);
    const other = await addMemberChannel(db, outsider.user.id);
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    await realtime.ready;
    const frames: string[][] = [[], [], []];
    const sockets = frames.map((received) => ({
      send: (data: string) => received.push(data),
      close() {},
    }));
    await realtime.open(
      at(sockets, 0),
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await realtime.open(
      at(sockets, 1),
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: orgPeer.cookie },
      }),
    );
    await realtime.open(
      at(sockets, 2),
      new Request(`http://localhost/api/ws?orgId=${other.orgId}`, {
        headers: { cookie: outsider.cookie },
      }),
    );

    const created = await app.request(`/api/orgs/${orgId}/agents`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        handle: 'reviewer',
        name: 'Reviewer',
        instructions: 'Review.',
      }),
    });

    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as {
      agent: { id: string };
    };
    expect(frames[0]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'agent.updated',
    ]);
    expect(frames[1]?.map((frame) => JSON.parse(frame).agent.handle)).toEqual([
      'reviewer',
    ]);
    expect(frames[2]).toEqual([]);
    const deleted = await app.request(
      `/api/orgs/${orgId}/agents/${createdPayload.agent.id}`,
      {
        method: 'DELETE',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
      },
    );
    expect(deleted.status).toBe(204);
    expect(frames[0]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'agent.updated',
      'agent.deleted',
    ]);
    expect(frames[1]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'agent.updated',
      'agent.deleted',
    ]);
    expect(JSON.parse(at(frames[1] ?? [], 1))).toEqual({
      type: 'agent.deleted',
      agentId: createdPayload.agent.id,
    });
    await realtime.closeAll();
  }, 20_000);

  it('hydrates channel events only for members of the created channel', async () => {
    const { db, auth, engine, eventBus, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const orgPeer = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: orgPeer.user.id,
      role: 'member',
    });
    const outsider = await createTestSession(db);
    const other = await addMemberChannel(db, outsider.user.id);
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    await realtime.ready;
    const frames: string[][] = [[], [], []];
    const sockets = frames.map((received) => ({
      send: (data: string) => received.push(data),
      close() {},
    }));
    const open = (i: number, org: string, cookie: string) =>
      realtime.open(
        at(sockets, i),
        new Request(`http://localhost/api/ws?orgId=${org}`, {
          headers: { cookie },
        }),
      );
    await open(0, orgId, owner.cookie);
    await open(1, orgId, orgPeer.cookie);
    await open(2, other.orgId, outsider.cookie);

    const created = await app.request(`/api/orgs/${orgId}/channels`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'planning', topic: 'Roadmap' }),
    });
    expect(created.status).toBe(201);
    const { channel } = (await created.json()) as {
      channel: { id: string };
    };
    expect(frames[0]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'channel.created',
    ]);
    const agent = await app.request(`/api/orgs/${orgId}/agents`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        handle: 'reviewer',
        name: 'Reviewer',
        instructions: 'Review.',
        channelIds: [channel.id],
      }),
    });
    expect(agent.status).toBe(201);
    expect(frames[0]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'channel.created',
      'agent.updated',
      'channel.members',
    ]);
    expect(JSON.parse(at(frames[0] ?? [], 2)).members).toMatchObject([
      { kind: 'member' },
      { kind: 'agent', handle: 'reviewer' },
    ]);
    expect(frames[1]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'agent.updated',
    ]);
    expect(frames[2]).toEqual([]);
    const updated = await app.request(
      `/api/orgs/${orgId}/channels/${channel.id}`,
      {
        method: 'PATCH',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ topic: 'Updated topic' }),
      },
    );
    expect(updated.status).toBe(200);
    expect(frames[0]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'channel.created',
      'agent.updated',
      'channel.members',
      'channel.updated',
    ]);
    expect(JSON.parse(at(frames[0] ?? [], 3)).channel.topic).toBe(
      'Updated topic',
    );
    expect(frames[1]?.map((frame) => JSON.parse(frame).type)).toEqual([
      'agent.updated',
    ]);
    expect(frames[2]).toEqual([]);
    await realtime.closeAll();
  }, 20_000);

  it('delivers member and channel notifications only to their intended recipients', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
    );
    const peer = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: peer.user.id,
      role: 'member',
    });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    const ownerFrames: string[] = [];
    const peerFrames: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => ownerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await realtime.open(
      { send: (data) => peerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: peer.cookie },
      }),
    );

    await eventBus.publish({
      type: 'channel.unread',
      orgId,
      channelId,
      memberId,
      unread: 3,
    });
    await eventBus.publish({
      type: 'notification',
      orgId,
      memberId,
      kind: 'dm',
      channelId,
      from: {
        kind: 'agent',
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        role: 'agent',
      },
      preview: 'Resposta direta.',
    });
    await eventBus.publish({
      type: 'notification',
      orgId,
      memberId: null,
      kind: 'task_overdue',
      channelId,
      taskId: 'task-1',
      title: 'Tarefa atrasada',
    });

    expect(ownerFrames.map((frame) => JSON.parse(frame))).toEqual([
      { type: 'channel.unread', channelId, unread: 3 },
      {
        type: 'notification',
        kind: 'dm',
        channelId,
        from: {
          kind: 'agent',
          id: 'agent',
          handle: 'yardie',
          name: 'Yardie',
          role: 'agent',
        },
        preview: 'Resposta direta.',
      },
      {
        type: 'notification',
        kind: 'task_overdue',
        channelId,
        taskId: 'task-1',
        title: 'Tarefa atrasada',
      },
    ]);
    expect(peerFrames).toEqual([]);
    await realtime.closeAll();
  }, 20_000);

  it('delivers folder migration conflicts to organization owners only', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const peer = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: peer.user.id,
      role: 'member',
    });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    const ownerFrames: string[] = [];
    const peerFrames: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => ownerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await realtime.open(
      { send: (data) => peerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: peer.cookie },
      }),
    );

    await eventBus.publish({
      type: 'agent.files_migration_conflict',
      orgId,
      agentId: 'agent-1',
      legacyPath: 'agents/yardie-agent1-legado',
      activePath: `orgs/${orgId}/agents/agent-1`,
    });

    expect(ownerFrames.map((frame) => JSON.parse(frame))).toEqual([
      {
        type: 'agent.files_migration_conflict',
        agentId: 'agent-1',
        legacyPath: 'agents/yardie-agent1-legado',
        activePath: `orgs/${orgId}/agents/agent-1`,
      },
    ]);
    expect(peerFrames).toEqual([]);
    await realtime.closeAll();
  }, 20_000);

  it('delivers file changes to all authorized organization members', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const peer = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: peer.user.id,
      role: 'member',
    });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    const ownerFrames: string[] = [];
    const peerFrames: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => ownerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await realtime.open(
      { send: (data) => peerFrames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: peer.cookie },
      }),
    );

    const change = {
      type: 'file.changed' as const,
      orgId,
      root: { kind: 'workspace' as const },
      path: 'notes.txt',
      action: 'write' as const,
    };
    await eventBus.publish(change);

    const browserEvent = {
      type: change.type,
      root: change.root,
      path: change.path,
      action: change.action,
    };
    expect(ownerFrames.map((frame) => JSON.parse(frame))).toEqual([
      browserEvent,
    ]);
    expect(peerFrames.map((frame) => JSON.parse(frame))).toEqual([
      browserEvent,
    ]);
    await realtime.closeAll();
  }, 20_000);

  it('announces a channel to a person when they are added as a member', async () => {
    const { db, auth, engine, eventBus, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id);
    const invited = await createTestSession(db);
    const invitedMemberId = newId();
    await db.insert(schema.members).values({
      id: invitedMemberId,
      orgId,
      userId: invited.user.id,
      role: 'member',
    });
    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    const received: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => received.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: invited.cookie },
      }),
    );

    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ kind: 'member', id: invitedMemberId }),
      },
    );

    expect(response.status).toBe(200);
    const events = received.map((frame) => JSON.parse(frame));
    expect(events.map((event) => event.type)).toContain('channel.created');
    expect(events).toContainEqual({
      type: 'channel.created',
      channel: expect.objectContaining({ id: channelId }),
    });
    await realtime.closeAll();
  }, 20_000);

  it('ignores missing entities while hydrating team events', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id);
    const realtime = createBrowserRealtime({
      db,
      auth,
      engine: {
        ...engine,
        async loadAgent() {
          throw new TeamError(404, 'not_found', 'Agent not found');
        },
        async loadChannel() {
          throw new TeamError(404, 'not_found', 'Channel not found');
        },
        async listChannels() {
          throw new TeamError(404, 'not_found', 'Channel not found');
        },
        async listChannelMembers() {
          throw new TeamError(404, 'not_found', 'Channel not found');
        },
      },
      eventBus,
    });
    const frames: string[] = [];
    await realtime.ready;
    await realtime.open(
      { send: (data) => frames.push(data), close() {} },
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: session.cookie },
      }),
    );

    await expect(
      eventBus.publish({ type: 'agent.updated', orgId, agentId: newId() }),
    ).resolves.toBeUndefined();
    await expect(
      eventBus.publish({ type: 'channel.created', orgId, channelId }),
    ).resolves.toBeUndefined();
    await expect(
      eventBus.publish({ type: 'channel.updated', orgId, channelId }),
    ).resolves.toBeUndefined();
    await expect(
      eventBus.publish({ type: 'channel.members', orgId, channelId }),
    ).resolves.toBeUndefined();
    expect(frames).toEqual([]);
    await realtime.closeAll();
  }, 20_000);

  it('restricts agent mutations to owners and reports invalid or duplicate handles', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const member = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: member.user.id,
      role: 'member',
    });
    const path = `/api/orgs/${orgId}/agents`;
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const input = {
      handle: 'reviewer',
      name: 'Reviewer',
      instructions: 'Review.',
    };

    const invalid = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...input, handle: 'Bad Handle' }),
    });
    expect(invalid.status).toBe(400);
    const created = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as {
      agent: { id: string };
    };
    const memberHeaders = {
      cookie: member.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const deniedPatch = await app.request(
      `${path}/${createdPayload.agent.id}`,
      {
        method: 'PATCH',
        headers: memberHeaders,
        body: JSON.stringify({ name: 'Unauthorized change' }),
      },
    );
    expect(deniedPatch.status).toBe(403);
    const deniedDelete = await app.request(
      `${path}/${createdPayload.agent.id}`,
      { method: 'DELETE', headers: memberHeaders },
    );
    expect(deniedDelete.status).toBe(403);
    const duplicate = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({
      error: { code: 'handle_taken' },
    });
    const denied = await app.request(path, {
      method: 'POST',
      headers: {
        cookie: member.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...input, handle: 'another' }),
    });
    expect(denied.status).toBe(403);
    const listed = await app.request(path, {
      headers: { cookie: member.cookie },
    });
    expect(listed.status).toBe(200);
  }, 20_000);

  it('prevents deletion of the workspace bot and agents with active runs', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      {
        agent: true,
      },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Expected fixture agent');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const bot = await app.request(`/api/orgs/${orgId}/agents/${agent.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(bot.status).toBe(409);
    expect(await bot.json()).toMatchObject({
      error: { code: 'workspace_bot' },
    });

    await db
      .update(schema.agents)
      .set({ role: 'agent' })
      .where(eq(schema.agents.id, agent.id));
    await engine.postMessage({
      orgId,
      channelId,
      author: { kind: 'member', memberId },
      body: '@yardie please help',
    });
    const busy = await app.request(`/api/orgs/${orgId}/agents/${agent.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({
      error: { code: 'agent_busy' },
    });
  }, 20_000);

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

  it('A5: a lista de aprovações do canal devolve directory, reason e risk', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const runId = newId();
    const triggerMessageId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'rode os testes',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status: 'waiting_approval',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    const approvalId = newId();
    await db.insert(schema.approvals).values({
      id: approvalId,
      orgId,
      runId,
      agentId: agent.id,
      channelId,
      toolName: 'Bash',
      input: { command: 'npm test' },
      actionHash: 'context-hash',
      title: 'Rodar testes',
      detail: 'npm test',
      directory: '/work/agent',
      reason: 'Peça aprovação para esta ação.',
      risk: 'high',
    });
    const page = (await (
      await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
        headers: { cookie: session.cookie },
      })
    ).json()) as {
      approvals: {
        id: string;
        directory: string | null;
        reason: string | null;
        risk: string | null;
      }[];
    };
    expect(page.approvals).toContainEqual(
      expect.objectContaining({
        id: approvalId,
        directory: '/work/agent',
        reason: 'Peça aprovação para esta ação.',
        risk: 'high',
      }),
    );
  });

  it('keeps task-tree runs out of channel activity and exposes them with steps on the task route', async () => {
    const { db, app, engine } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const task = await engine.createTask({
      orgId,
      originChannelId: channelId,
      author: { kind: 'member', memberId },
      title: 'Release task tree',
      criteria: ['Release is complete'],
      assignee: { kind: 'agent', id: agent.id },
      subtasks: [
        {
          title: 'Review release',
          assignee: { kind: 'agent', id: agent.id },
          criteria: ['Review is complete'],
        },
      ],
    });
    const [child] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.parentTaskId, task.id));
    if (!child) throw new Error('fixture child task not found');
    const taskRuns = await db
      .select()
      .from(schema.agentRuns)
      .where(inArray(schema.agentRuns.taskId, [task.id, child.id]));
    const rootRun = taskRuns.find(({ taskId }) => taskId === task.id);
    const childRun = taskRuns.find(({ taskId }) => taskId === child.id);
    if (!rootRun || !childRun) throw new Error('fixture task runs not found');
    const [anchor] = await db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(eq(schema.messages.taskId, task.id));
    if (!anchor) throw new Error('fixture task anchor not found');
    await db
      .update(schema.agentRuns)
      .set({ reason: 'child_task' })
      .where(eq(schema.agentRuns.id, childRun.id));
    const verifyRunId = newId();
    await db.insert(schema.agentRuns).values({
      id: verifyRunId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId: anchor.id,
      status: 'done',
      hop: 0,
      reason: 'verify',
      taskId: task.id,
      transcript: { version: 1, turns: [] },
    });
    const sentMessageId = newId();
    await db.insert(schema.messages).values({
      id: sentMessageId,
      orgId,
      channelId,
      authorKind: 'agent',
      authorAgentId: agent.id,
      body: 'The release is ready.',
      hop: 0,
      runId: rootRun.id,
      taskId: task.id,
      sentByTaskId: task.id,
    });
    const stepId = newId();
    await db.insert(schema.agentRunSteps).values({
      id: stepId,
      orgId,
      runId: childRun.id,
      seq: 1,
      kind: 'tool_call',
      data: { name: 'Read', input: { file_path: 'README.md' } },
    });
    const approvalId = newId();
    const questionId = newId();
    await db.insert(schema.approvals).values({
      id: approvalId,
      orgId,
      runId: rootRun.id,
      agentId: agent.id,
      channelId,
      toolName: 'Bash',
      input: { command: 'bun test' },
      actionHash: 'task-approval-hash',
      title: 'Run tests',
      detail: 'This task needs approval to run tests.',
    });
    await db.insert(schema.agentQuestions).values({
      id: questionId,
      orgId,
      runId: childRun.id,
      agentId: agent.id,
      channelId,
      askedMemberId: memberId,
      question: 'Which release target should I use?',
      options: ['stable', 'beta'],
    });

    const headers = { cookie: session.cookie };
    const channelResponse = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      { headers },
    );
    expect(channelResponse.status).toBe(200);
    const channelPayload = (await channelResponse.json()) as {
      messages: { id: string; body: string }[];
      runs: { reason: string }[];
      approvals: { id: string }[];
      questions: { id: string }[];
    };
    expect(channelPayload.messages).toContainEqual(
      expect.objectContaining({
        id: sentMessageId,
        body: 'The release is ready.',
      }),
    );
    expect(channelPayload.runs.map(({ reason }) => reason)).not.toContain(
      'task',
    );
    expect(channelPayload.runs.map(({ reason }) => reason)).not.toContain(
      'verify',
    );
    expect(channelPayload.runs.map(({ reason }) => reason)).not.toContain(
      'child_task',
    );
    expect(channelPayload.approvals).toContainEqual(
      expect.objectContaining({ id: approvalId }),
    );
    expect(channelPayload.questions).toContainEqual(
      expect.objectContaining({ id: questionId }),
    );

    const runsResponse = await app.request(
      `/api/orgs/${orgId}/tasks/${task.id}/runs`,
      { headers },
    );
    expect(runsResponse.status).toBe(200);
    const runsPayload = (await runsResponse.json()) as {
      rootTaskId: string;
      runs: {
        id: string;
        reason: string;
        taskId: string | null;
        steps: unknown[];
      }[];
    };
    expect(runsPayload.rootTaskId).toBe(task.id);
    expect(runsPayload.runs.map(({ id }) => id)).toEqual(
      expect.arrayContaining([rootRun.id, childRun.id, verifyRunId]),
    );
    expect(runsPayload.runs).toContainEqual(
      expect.objectContaining({
        id: childRun.id,
        taskId: child.id,
        steps: [expect.objectContaining({ seq: 1, name: 'Read' })],
      }),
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

  it('A7: message replay keeps a delegated silent mother visible', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const headers = {
      cookie: session.cookie,
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
    };
    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: '@yardie handle esta mensagem' }),
      },
    );
    const post = (await response.json()) as { message: { id: string } };
    const [run] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.triggerMessageId, post.message.id));
    if (!run) throw new Error('Expected a run for the message');
    await db.insert(schema.agentRunSteps).values([
      {
        id: newId(),
        orgId,
        runId: run.id,
        seq: 1,
        kind: 'delegate',
        data: {
          agent: 'revisor',
          task: 'Revise a proposta.',
          childRunId: 'child-run',
          turnSeq: 1,
        },
      },
      {
        id: newId(),
        orgId,
        runId: run.id,
        seq: 2,
        kind: 'silent',
        data: { turnSeq: 2 },
      },
    ]);
    await db
      .update(schema.agentRuns)
      .set({ status: 'done', turnSeq: 2, finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, run.id));

    const page = (await (
      await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
        headers: { cookie: session.cookie },
      })
    ).json()) as {
      runs: { id: string; status: string }[];
      steps: {
        runId: string;
        channelId: string;
        seq: number;
        kind: string;
        toolUseId: string | null;
        name: string | null;
        agent: string | null;
        task: string | null;
        summary: string;
        ok: boolean | null;
        createdAt: string;
      }[];
    };
    expect(page.runs).toEqual([
      expect.objectContaining({ id: run.id, status: 'done' }),
    ]);
    expect(page.steps).toContainEqual({
      runId: run.id,
      channelId,
      seq: 1,
      kind: 'delegate',
      toolUseId: null,
      name: null,
      agent: 'revisor',
      task: 'Revise a proposta.',
      summary: 'Delegou a @revisor: Revise a proposta.',
      ok: null,
      createdAt: expect.any(String),
    });
    expect(page.steps.some((step) => step.kind === 'silent')).toBe(false);
  });

  it('A7: message replay hides a silent run without visible steps or children', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers: {
          cookie: session.cookie,
          'content-type': 'application/json',
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ body: '@yardie handle esta mensagem' }),
      },
    );
    const post = (await response.json()) as { message: { id: string } };
    const [run] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.triggerMessageId, post.message.id));
    if (!run) throw new Error('Expected a run for the message');
    await db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId,
      runId: run.id,
      seq: 1,
      kind: 'silent',
      data: { turnSeq: run.turnSeq },
    });
    await db
      .update(schema.agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, run.id));

    const page = (await (
      await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
        headers: { cookie: session.cookie },
      })
    ).json()) as { runs: { id: string }[]; steps: { runId: string }[] };

    expect(page.runs.some(({ id }) => id === run.id)).toBe(false);
    expect(page.steps.some(({ runId }) => runId === run.id)).toBe(false);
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
      orgs: [{ id: orgId, role: 'owner', memberId }],
    });
    const channels = await app.request(`/api/orgs/${orgId}/channels`, {
      headers,
    });
    expect(await channels.json()).toMatchObject({
      channels: [
        {
          id: channelId,
          name: 'general',
          topic: '',
          chiefAgentId: null,
          agentsAlwaysReply: false,
        },
      ],
    });
    const members = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      { headers },
    );
    expect(await members.json()).toMatchObject({
      members: [
        { kind: 'member', id: memberId },
        { kind: 'agent', handle: 'yardie', role: 'agent' },
      ],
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
      taskId: null,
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

  it('browser realtime permite DMs entre agentes, mas mantém DMs com pessoas privadas', async () => {
    const { db, auth, engine, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [firstAgent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!firstAgent) throw new Error('fixture agent not found');
    const secondAgentId = newId();
    await db.insert(schema.agents).values({
      id: secondAgentId,
      orgId,
      name: 'Reviewer',
      handle: 'reviewer',
      instructions: '',
      brain: 'claude_code',
    });
    const agentDmId = newId();
    await db.insert(schema.channels).values({
      id: agentDmId,
      orgId,
      name: `dm-${agentDmId.slice(-8)}`,
      kind: 'dm',
      dmKey: [`a:${firstAgent.id}`, `a:${secondAgentId}`].sort().join('|'),
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId: agentDmId, agentId: firstAgent.id },
      { id: newId(), orgId, channelId: agentDmId, agentId: secondAgentId },
    ]);

    const firstPerson = await createTestSession(db);
    const secondPerson = await createTestSession(db);
    const firstPersonMemberId = newId();
    const secondPersonMemberId = newId();
    await db.insert(schema.members).values([
      {
        id: firstPersonMemberId,
        orgId,
        userId: firstPerson.user.id,
        role: 'member',
      },
      {
        id: secondPersonMemberId,
        orgId,
        userId: secondPerson.user.id,
        role: 'member',
      },
    ]);
    const personDmId = newId();
    await db.insert(schema.channels).values({
      id: personDmId,
      orgId,
      name: `dm-${personDmId.slice(-8)}`,
      kind: 'dm',
      dmKey: [`m:${firstPersonMemberId}`, `m:${secondPersonMemberId}`]
        .sort()
        .join('|'),
    });
    await db.insert(schema.channelMembers).values([
      {
        id: newId(),
        orgId,
        channelId: personDmId,
        memberId: firstPersonMemberId,
      },
      {
        id: newId(),
        orgId,
        channelId: personDmId,
        memberId: secondPersonMemberId,
      },
    ]);
    const agentMessageId = newId();
    const personMessageId = newId();
    await db.insert(schema.messages).values([
      {
        id: agentMessageId,
        orgId,
        channelId: agentDmId,
        authorKind: 'agent',
        authorAgentId: firstAgent.id,
        body: 'Agentes conversam.',
        hop: 1,
      },
      {
        id: personMessageId,
        orgId,
        channelId: personDmId,
        authorKind: 'member',
        authorMemberId: firstPersonMemberId,
        body: 'Conversa privada.',
        hop: 0,
      },
    ]);

    const realtime = createBrowserRealtime({ db, auth, engine, eventBus });
    await realtime.ready;
    const received: string[] = [];
    const socket = {
      send: (value: string) => received.push(value),
      close() {},
    };
    await realtime.open(
      socket,
      new Request(`http://localhost/api/ws?orgId=${orgId}`, {
        headers: { cookie: owner.cookie },
      }),
    );
    await eventBus.publish({
      type: 'message.created',
      orgId,
      channelId: agentDmId,
      messageId: agentMessageId,
    });
    await eventBus.publish({
      type: 'message.created',
      orgId,
      channelId: personDmId,
      messageId: personMessageId,
    });
    expect(
      received.map(
        (value) =>
          (JSON.parse(value) as { message: { id: string } }).message.id,
      ),
    ).toEqual([agentMessageId]);
    realtime.close(socket);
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
      taskId: null,
      taskRef: null,
      sentByTask: null,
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
      taskId: null,
      parentRunId: null,
      task: null,
      startedByMemberId: null,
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

  it('creates a task through the channel API and returns its generated criteria IDs', async () => {
    const { db, app, engine } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));

    const response = await app.request(`/api/orgs/${orgId}/tasks`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Review README',
        criteria: ['Installation steps are current'],
        assignee: { kind: 'agent', id: agent.id },
      }),
    });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      task: {
        id: string;
        title: string;
        status: string;
        criteria: { id: string; text: string }[];
        verifier: { id: string } | null;
      };
    };
    expect(payload.task).toMatchObject({
      title: 'Review README',
      status: 'in_progress',
      criteria: [{ text: 'Installation steps are current' }],
      verifier: null,
    });
    expect(payload.task.criteria[0]?.id).toBeTruthy();

    const detail = await app.request(
      `/api/orgs/${orgId}/tasks/${payload.task.id}`,
      { headers: { cookie: session.cookie } },
    );
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      task: { id: payload.task.id },
      events: [{ kind: 'created' }, { kind: 'started' }],
    });
    const list = await app.request(
      `/api/orgs/${orgId}/tasks?channelId=${channelId}`,
      { headers: { cookie: session.cookie } },
    );
    expect(await list.json()).toMatchObject({
      tasks: [{ id: payload.task.id }],
    });
    const hiddenChannelId = newId();
    await db.insert(schema.channels).values({
      id: hiddenChannelId,
      orgId,
      name: 'private',
    });
    await db.insert(schema.channelMembers).values({
      id: newId(),
      orgId,
      channelId: hiddenChannelId,
      agentId: agent.id,
    });
    const hiddenTask = await engine.createTask({
      orgId,
      channelId: hiddenChannelId,
      author: { kind: 'agent', agentId: agent.id },
      title: 'Private task',
      criteria: ['The member must not see this'],
      assigneeAgentId: agent.id,
    });
    const allVisible = await app.request(`/api/orgs/${orgId}/tasks`, {
      headers: { cookie: session.cookie },
    });
    const allVisiblePayload = await allVisible.json();
    expect(allVisiblePayload).toMatchObject({
      tasks: [expect.objectContaining({ id: payload.task.id })],
    });
    expect(allVisiblePayload).not.toMatchObject({
      tasks: expect.arrayContaining([
        expect.objectContaining({ id: hiddenTask.id }),
      ]),
    });

    const messages = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages`,
      { headers: { cookie: session.cookie } },
    );
    const messagePayload = (await messages.json()) as {
      messages: { taskId: string | null }[];
      tasks: { id: string }[];
    };
    expect(messagePayload.messages).toContainEqual(
      expect.objectContaining({ taskId: payload.task.id }),
    );
    expect(messagePayload.tasks).toEqual([
      expect.objectContaining({ id: payload.task.id }),
    ]);

    await db
      .update(schema.tasks)
      .set({
        status: 'blocked',
        blocker: { reason: 'Need input', needs: 'Details', by: 'agent' },
      })
      .where(eq(schema.tasks.id, payload.task.id));
    const run = await db
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, payload.task.id));
    await db
      .update(schema.agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, run[0]?.id ?? ''));
    const mine = await app.request(`/api/orgs/${orgId}/tasks?mine=1`, {
      headers: { cookie: session.cookie },
    });
    expect(await mine.json()).toMatchObject({
      tasks: [{ id: payload.task.id }],
    });

    const comment = await app.request(
      `/api/orgs/${orgId}/tasks/${payload.task.id}/comments`,
      {
        method: 'POST',
        headers: {
          cookie: session.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ body: 'Use the new installation notes.' }),
      },
    );
    expect(comment.status).toBe(200);
    expect(await comment.json()).toMatchObject({
      task: { id: payload.task.id, status: 'in_progress', blocker: null },
    });
  });

  it('checks organization membership before loading a task or its comments', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const stranger = await createTestSession(db);
    const taskId = newId();
    const detail = await app.request(`/api/orgs/${orgId}/tasks/${taskId}`, {
      headers: { cookie: stranger.cookie },
    });
    expect(detail.status).toBe(403);
    expect(await detail.json()).toMatchObject({
      error: { code: 'not_member' },
    });
    const comment = await app.request(
      `/api/orgs/${orgId}/tasks/${taskId}/comments`,
      {
        method: 'POST',
        headers: {
          cookie: stranger.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ body: 'Not authorized' }),
      },
    );
    expect(comment.status).toBe(403);
    expect(await comment.json()).toMatchObject({
      error: { code: 'not_member' },
    });
  });

  it('loads ordered agent messages and runs in task detail', async () => {
    const { db, app, engine } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const task = await engine.createTask({
      orgId,
      originChannelId: channelId,
      author: { kind: 'member', memberId },
      title: 'Reload activity',
      criteria: ['History is restored'],
      assignee: { kind: 'agent', id: agent.id },
      verifierAgentId: agent.id,
    });
    const [anchor] = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.taskId, task.id));
    if (!anchor) throw new Error('Task anchor was not created');
    const [initialRun] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    if (!initialRun) throw new Error('Task run was not created');

    const earlier = new Date(Date.now() - 20_000);
    const later = new Date(Date.now() - 10_000);
    await db
      .update(schema.agentRuns)
      .set({ createdAt: earlier })
      .where(eq(schema.agentRuns.id, initialRun.id));
    await db.insert(schema.messages).values([
      {
        id: newId(),
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId: agent.id,
        body: 'First agent update',
        hop: 0,
        runId: initialRun.id,
        taskId: task.id,
        createdAt: earlier,
      },
      {
        id: newId(),
        orgId,
        channelId,
        authorKind: 'member',
        authorMemberId: memberId,
        body: 'Member message is not agent activity',
        hop: 0,
        taskId: task.id,
        createdAt: new Date(earlier.getTime() + 5_000),
      },
      {
        id: newId(),
        orgId,
        channelId,
        authorKind: 'agent',
        authorAgentId: agent.id,
        body: 'Second agent update',
        hop: 0,
        runId: initialRun.id,
        taskId: task.id,
        createdAt: later,
      },
    ]);
    const laterRunId = newId();
    await db.insert(schema.agentRuns).values({
      id: laterRunId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId: anchor.id,
      status: 'done',
      hop: 0,
      reason: 'verify',
      taskId: task.id,
      transcript: { version: 1, turns: [] },
      createdAt: later,
    });

    const response = await app.request(`/api/orgs/${orgId}/tasks/${task.id}`, {
      headers: { cookie: session.cookie },
    });

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      messages: { body: string; taskId: string; author: { kind: string } }[];
      runs: { id: string; taskId: string; reason: string }[];
    };
    expect(payload.messages.map(({ body }) => body)).toEqual([
      'First agent update',
      'Second agent update',
    ]);
    expect(payload.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskId: task.id,
          author: expect.objectContaining({ kind: 'agent', id: agent.id }),
        }),
      ]),
    );
    expect(payload.runs.map(({ id }) => id)).toEqual([
      initialRun.id,
      laterRunId,
    ]);
    expect(payload.runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskId: task.id, reason: 'verify' }),
      ]),
    );
  });

  it('creates, lists, and deletes teams while protecting the leader membership', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [leader] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!leader) throw new Error('Team leader agent was not seeded');
    const create = await app.request(`/api/orgs/${orgId}/teams`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Dev', leaderAgentId: leader.id }),
    });
    expect(create.status).toBe(201);
    const { team } = (await create.json()) as {
      team: { id: string; members: { id: string }[] };
    };
    expect(team.members.map(({ id }) => id)).toContain(leader.id);

    const teammateId = newId();
    await db.insert(schema.agents).values({
      id: teammateId,
      orgId,
      name: 'Teammate',
      handle: 'teammate',
      instructions: '',
      brain: 'claude_code',
    });
    const addMember = await app.request(
      `/api/orgs/${orgId}/teams/${team.id}/members/${teammateId}`,
      {
        method: 'POST',
        headers: { cookie: session.cookie, origin: 'http://localhost:3000' },
      },
    );
    expect(addMember.status).toBe(200);
    const addMemberPayload = (await addMember.json()) as {
      team: { members: { id: string }[] };
    };
    expect(
      addMemberPayload.team.members.some(({ id }) => id === teammateId),
    ).toBe(true);
    const patched = await app.request(`/api/orgs/${orgId}/teams/${team.id}`, {
      method: 'PATCH',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Product', description: 'Builds apps' }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      team: { name: 'Product', description: 'Builds apps' },
    });

    const removeLeader = await app.request(
      `/api/orgs/${orgId}/teams/${team.id}/members/${leader.id}`,
      {
        method: 'DELETE',
        headers: { cookie: session.cookie, origin: 'http://localhost:3000' },
      },
    );
    expect(removeLeader.status).toBe(409);
    const listed = await app.request(`/api/orgs/${orgId}/teams`, {
      headers: { cookie: session.cookie },
    });
    expect(await listed.json()).toMatchObject({
      teams: [{ id: team.id, name: 'Product', leader: { id: leader.id } }],
    });

    const deleted = await app.request(`/api/orgs/${orgId}/teams/${team.id}`, {
      method: 'DELETE',
      headers: { cookie: session.cookie, origin: 'http://localhost:3000' },
    });
    expect(deleted.status).toBe(204);
    expect(
      await (
        await app.request(`/api/orgs/${orgId}/teams`, {
          headers: { cookie: session.cookie },
        })
      ).json(),
    ).toEqual({ teams: [] });
  });

  it('returns dev team settings and rejects changes to the immutable kind', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [leader] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!leader) throw new Error('Team leader agent was not seeded');
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const created = await app.request(`/api/orgs/${orgId}/teams`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Dev',
        leaderAgentId: leader.id,
        kind: 'dev',
        envInstructions: 'Use Bun',
      }),
    });
    expect(created.status).toBe(201);
    const payload = (await created.json()) as {
      team: {
        id: string;
        kind: string;
        envInstructions: string;
        repoUrl: string | null;
      };
    };
    expect(payload.team).toMatchObject({
      kind: 'dev',
      envInstructions: 'Use Bun',
      repoUrl: null,
    });
    const configured = await app.request(
      `/api/orgs/${orgId}/teams/${payload.team.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          repoUrl: 'https://example.test/repo.git',
          baseBranch: 'main',
        }),
      },
    );
    expect(configured.status).toBe(200);
    expect(await configured.json()).toMatchObject({
      team: {
        kind: 'dev',
        repoUrl: 'https://example.test/repo.git',
        baseBranch: 'main',
      },
    });
    const unsafeBranch = await app.request(
      `/api/orgs/${orgId}/teams/${payload.team.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ baseBranch: '--upload-pack=evil' }),
      },
    );
    expect(unsafeBranch.status).toBe(400);
    const unsafeRepo = await app.request(
      `/api/orgs/${orgId}/teams/${payload.team.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ repoUrl: 'ext::sh -c evil' }),
      },
    );
    expect(unsafeRepo.status).toBe(400);
    const immutable = await app.request(
      `/api/orgs/${orgId}/teams/${payload.team.id}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ kind: 'general' }),
      },
    );
    expect(immutable.status).toBe(400);
  });

  it('shows channel-less tasks to organization members and hides private-channel tasks from outsiders', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const outsider = await createTestSession(db);
    const outsiderMemberId = newId();
    await db.insert(schema.members).values({
      id: outsiderMemberId,
      orgId,
      userId: outsider.user.id,
      role: 'member',
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const privateChannelId = newId();
    await db
      .insert(schema.channels)
      .values({ id: privateChannelId, orgId, name: 'private' });
    const privateTask = await engine.createTask({
      orgId,
      originChannelId: privateChannelId,
      author: { kind: 'agent', agentId: agent.id },
      title: 'Private task',
      criteria: ['Only channel members can see this'],
      assignee: { kind: 'agent', id: agent.id },
      verifierAgentId: agent.id,
    });
    const publicTask = await engine.createTask({
      orgId,
      author: { kind: 'agent', agentId: agent.id },
      title: 'Organization task',
      criteria: ['All organization members can see this'],
      assignee: { kind: 'agent', id: agent.id },
      verifierAgentId: agent.id,
    });

    const list = await app.request(`/api/orgs/${orgId}/tasks`, {
      headers: { cookie: outsider.cookie },
    });
    expect(await list.json()).toMatchObject({ tasks: [{ id: publicTask.id }] });
    const visibleDetail = await app.request(
      `/api/orgs/${orgId}/tasks/${publicTask.id}`,
      { headers: { cookie: outsider.cookie } },
    );
    expect(visibleDetail.status).toBe(200);
    const hiddenDetail = await app.request(
      `/api/orgs/${orgId}/tasks/${privateTask.id}`,
      { headers: { cookie: outsider.cookie } },
    );
    expect(hiddenDetail.status).toBe(403);
  });

  it('completes a human task through the API and lets its creator submit another task for review', async () => {
    const { db, app, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [verifier] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!verifier) throw new Error('Verifier agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, verifier.id));
    const assigneeSession = await createTestSession(db);
    const assigneeMemberId = newId();
    await db.insert(schema.members).values({
      id: assigneeMemberId,
      orgId,
      userId: assigneeSession.user.id,
      role: 'member',
    });

    const humanTask = await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Human task',
      criteria: ['The assigned person completed the work'],
      assignee: { kind: 'member', id: assigneeMemberId },
      verifierAgentId: verifier.id,
    });
    const criterionId = humanTask.criteria[0]?.id;
    if (!criterionId) throw new Error('Task criterion was not created');
    const complete = await app.request(
      `/api/orgs/${orgId}/tasks/${humanTask.id}/complete`,
      {
        method: 'POST',
        headers: {
          cookie: assigneeSession.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          summary: 'Done',
          evidence: [{ criterionId, text: 'The result is available.' }],
        }),
      },
    );
    expect(complete.status).toBe(200);
    expect(await complete.json()).toMatchObject({
      task: { id: humanTask.id, status: 'in_review', channelId: null },
    });
    const verifyRuns = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, humanTask.id));
    expect(verifyRuns).toHaveLength(1);
    expect(verifyRuns[0]).toMatchObject({
      reason: 'verify',
      status: 'queued',
      channelId: null,
    });

    const reviewTask = await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Review by creator',
      criteria: ['Creator supplied evidence'],
      assignee: { kind: 'agent', id: verifier.id },
      verifierAgentId: verifier.id,
    });
    const reviewCriterionId = reviewTask.criteria[0]?.id;
    if (!reviewCriterionId) throw new Error('Task criterion was not created');
    const review = await app.request(
      `/api/orgs/${orgId}/tasks/${reviewTask.id}/review`,
      {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          summary: 'Submitted by the creator',
          evidence: [
            { criterionId: reviewCriterionId, text: 'Evidence supplied.' },
          ],
        }),
      },
    );
    expect(review.status).toBe(200);
    expect(await review.json()).toMatchObject({
      task: { id: reviewTask.id, status: 'in_review' },
    });
    const reviewRuns = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, reviewTask.id));
    expect(
      reviewRuns.filter(
        ({ reason, status }) => reason === 'verify' && status === 'queued',
      ),
    ).toHaveLength(1);
  });

  it('includes active task anchors outside the requested page but hides task runs', async () => {
    const { db, app, engine } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      session.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const task = await engine.createTask({
      orgId,
      channelId,
      author: { kind: 'member', memberId },
      title: 'Active task',
      criteria: ['The task anchor stays visible'],
      assigneeAgentId: agent.id,
      verifierAgentId: agent.id,
    });
    const [anchor] = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.taskId, task.id));
    if (!anchor) throw new Error('Task anchor was not created');
    const sharedRunTime = new Date(Date.now() - 30_000);
    const existingTaskRuns = await db
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    await db
      .update(schema.agentRuns)
      .set({ createdAt: sharedRunTime })
      .where(eq(schema.agentRuns.id, existingTaskRuns[0]?.id ?? ''));
    const historicalRunIds = [newId(), newId()];
    await db.insert(schema.agentRuns).values(
      historicalRunIds.map((id, index) => ({
        id,
        orgId,
        agentId: agent.id,
        channelId,
        triggerMessageId: anchor.id,
        status: index === 0 ? 'done' : 'failed',
        hop: 0,
        reason: index === 0 ? 'task' : 'verify',
        taskId: task.id,
        createdAt: sharedRunTime,
        transcript: { version: 1 as const, turns: [] },
      })),
    );
    const pageTimestamp = new Date(Date.now() + 60_000);
    await db.insert(schema.messages).values({
      id: newId(),
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'A newer message',
      hop: 0,
      createdAt: pageTimestamp,
    });
    const response = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}/messages?limit=1`,
      { headers: { cookie: session.cookie } },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      messages: { id: string; taskId: string | null }[];
      tasks: { id: string }[];
      runs: { id: string; taskId: string | null; reason: string }[];
    };
    expect(payload.messages).toHaveLength(2);
    expect(payload.messages).toContainEqual(
      expect.objectContaining({ id: anchor.id, taskId: task.id }),
    );
    expect(payload.tasks).toContainEqual(
      expect.objectContaining({ id: task.id }),
    );
    expect(payload.runs).toEqual([]);
  });

  it('edits tasks through PATCH with validation, conflict, and stable criterion IDs', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const created = await app.request(`/api/orgs/${orgId}/tasks`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Task to edit',
        criteria: ['Original criterion'],
        assignee: { kind: 'agent', id: agent.id },
        verifierAgentId: agent.id,
      }),
    });
    const createdPayload = (await created.json()) as {
      task: { id: string; criteria: { id: string; text: string }[] };
    };
    const taskId = createdPayload.task.id;
    const path = `/api/orgs/${orgId}/tasks/${taskId}`;
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const invalid = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({}),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: 'invalid_body' },
    });
    const active = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ title: 'Updated while active' }),
    });
    expect(active.status).toBe(409);
    expect(await active.json()).toMatchObject({
      error: { code: 'task_active' },
    });

    await db
      .update(schema.agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(eq(schema.agentRuns.taskId, taskId));
    await db
      .update(schema.tasks)
      .set({
        status: 'blocked',
        blocker: { by: 'agent', reason: 'Need clarification', needs: 'Scope' },
      })
      .where(eq(schema.tasks.id, taskId));
    const response = await app.request(path, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        title: 'Edited task',
        criteria: [
          {
            id: createdPayload.task.criteria[0]?.id,
            text: 'Updated original criterion',
          },
          { text: 'New criterion' },
        ],
      }),
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      task: {
        id: string;
        title: string;
        status: string;
        blocker: unknown;
        criteria: { id: string; text: string }[];
      };
    };
    expect(payload.task).toMatchObject({
      id: taskId,
      title: 'Edited task',
      status: 'in_progress',
      blocker: null,
      criteria: [
        {
          id: createdPayload.task.criteria[0]?.id,
          text: 'Updated original criterion',
        },
        { text: 'New criterion' },
      ],
    });
    expect(payload.task.criteria[1]?.id).toBeTruthy();
    const detail = await app.request(path, {
      headers: { cookie: session.cookie },
    });
    expect(await detail.json()).toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ kind: 'edited' }),
        expect.objectContaining({ kind: 'unblocked' }),
      ]),
    });
  });

  it('rejects invalid task drafts and accepts agents outside the origin channel', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [assignee] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!assignee) throw new Error('Task assignee was not seeded');
    const outsideAgentId = newId();
    await db.insert(schema.agents).values({
      id: outsideAgentId,
      orgId,
      name: 'Outside',
      handle: 'outside',
      instructions: 'Review.',
      brain: 'claude_code',
    });
    const headers = {
      cookie: session.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const path = `/api/orgs/${orgId}/tasks`;
    const emptyCriteria = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Task',
        criteria: [],
        assignee: { kind: 'agent', id: assignee.id },
      }),
    });
    expect(emptyCriteria.status).toBe(400);
    expect(await emptyCriteria.json()).toMatchObject({
      error: { code: 'invalid_body' },
    });
    const tooManyCriteria = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Task',
        criteria: Array.from(
          { length: 21 },
          (_, index) => `Criterion ${index + 1}`,
        ),
        assignee: { kind: 'agent', id: assignee.id },
      }),
    });
    expect(tooManyCriteria.status).toBe(400);
    expect(await tooManyCriteria.json()).toMatchObject({
      error: { code: 'invalid_body' },
    });
    const emptyTitle = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        originChannelId: channelId,
        title: '   ',
        criteria: ['One'],
        assignee: { kind: 'agent', id: assignee.id },
      }),
    });
    expect(emptyTitle.status).toBe(400);
    expect(await emptyTitle.json()).toMatchObject({
      error: { code: 'invalid_body' },
    });
    const outside = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Task',
        criteria: ['One'],
        assignee: { kind: 'agent', id: outsideAgentId },
        verifierAgentId: assignee.id,
      }),
    });
    expect(outside.status).toBe(201);
    expect(await outside.json()).toMatchObject({
      task: { assignee: { kind: 'agent', id: outsideAgentId } },
    });
  });

  it('allows the creator to cancel without a body and rejects a stranger or closed task', async () => {
    const { db, app } = await fixture();
    const creator = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, creator.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const created = await app.request(`/api/orgs/${orgId}/tasks`, {
      method: 'POST',
      headers: {
        cookie: creator.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Cancel me',
        criteria: ['A criterion'],
        assignee: { kind: 'agent', id: agent.id },
      }),
    });
    const { task } = (await created.json()) as { task: { id: string } };
    const stranger = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: stranger.user.id,
      role: 'member',
    });
    const denied = await app.request(
      `/api/orgs/${orgId}/tasks/${task.id}/cancel`,
      {
        method: 'POST',
        headers: {
          cookie: stranger.cookie,
          origin: 'http://localhost:3000',
        },
      },
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'forbidden' } });

    const canceled = await app.request(
      `/api/orgs/${orgId}/tasks/${task.id}/cancel`,
      {
        method: 'POST',
        headers: {
          cookie: creator.cookie,
          origin: 'http://localhost:3000',
        },
      },
    );
    expect(canceled.status).toBe(200);
    expect(await canceled.json()).toMatchObject({
      task: { id: task.id, status: 'canceled' },
    });
    const closedComment = await app.request(
      `/api/orgs/${orgId}/tasks/${task.id}/comments`,
      {
        method: 'POST',
        headers: {
          cookie: creator.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ body: 'Too late' }),
      },
    );
    expect(closedComment.status).toBe(409);
    expect(await closedComment.json()).toMatchObject({
      error: { code: 'task_closed' },
    });
  });

  it('resumes an agent-blocked task through the human task API', async () => {
    const { db, app } = await fixture();
    const creator = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, creator.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const created = await app.request(`/api/orgs/${orgId}/tasks`, {
      method: 'POST',
      headers: {
        cookie: creator.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Resume me',
        criteria: ['Ready'],
        assignee: { kind: 'agent', id: agent.id },
        verifierAgentId: agent.id,
      }),
    });
    const { task } = (await created.json()) as { task: { id: string } };
    await db
      .update(schema.tasks)
      .set({
        status: 'blocked',
        blocker: {
          by: 'agent',
          code: 'blocked',
          reason: 'Waiting',
          needs: 'Dependency',
        },
      })
      .where(eq(schema.tasks.id, task.id));
    const resumed = await app.request(
      `/api/orgs/${orgId}/tasks/${task.id}/resume`,
      {
        method: 'POST',
        headers: {
          cookie: creator.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ note: 'Dependency finished' }),
      },
    );
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toMatchObject({
      task: { id: task.id, status: 'in_progress', blocker: null },
    });
  });
  it('01-A1: owner manages encrypted MCP/CLI secrets while members cannot write them', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 9).toString('base64');
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const member = await createTestSession(db);
      await db
        .insert(schema.members)
        .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const cliResponse = await app.request(`/api/orgs/${orgId}/cli-tools`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'GitHub CLI',
          command: 'gh',
          description: 'GitHub',
          env: { GH_TOKEN: 'secret-gh-token' },
          trusted: true,
        }),
      });
      expect(cliResponse.status).toBe(201);
      const cli = await cliResponse.json();
      expect(JSON.stringify(cli)).not.toContain('secret-gh-token');
      expect(cli).toMatchObject({
        envNames: ['GH_TOKEN'],
        availability: 'unknown',
      });
      const duplicateCli = await app.request(`/api/orgs/${orgId}/cli-tools`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'GitHub CLI', command: 'gh' }),
      });
      expect(duplicateCli.status).toBe(409);
      expect(await duplicateCli.json()).toMatchObject({
        error: { code: 'name_taken' },
      });
      const stored = await db
        .select()
        .from(schema.cliTools)
        .where(eq(schema.cliTools.orgId, orgId));
      expect(stored[0]?.envCiphertext).toBeTruthy();
      expect(stored[0]?.envCiphertext).not.toContain('secret-gh-token');
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const cliId = (cli as { id: string }).id;
      const checked = await app.request(
        `/api/orgs/${orgId}/cli-tools/${cliId}/check`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentId: agent.id }),
        },
      );
      expect(checked.status).toBe(200);
      expect(await checked.json()).toMatchObject({ availability: 'unknown' });
      const denied = await app.request(`/api/orgs/${orgId}/cli-tools`, {
        method: 'POST',
        headers: { ...headers, cookie: member.cookie },
        body: JSON.stringify({
          name: 'Bad',
          command: 'bad',
          env: { KEY: 'private' },
        }),
      });
      expect(denied.status).toBe(403);
      const mcpResponse = await app.request(`/api/orgs/${orgId}/mcp-servers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Private-API',
          transport: 'http',
          auth: 'header',
          url: 'https://mcp.example.test',
          headers: { Authorization: 'secret-header' },
        }),
      });
      expect(mcpResponse.status).toBe(201);
      const mcp = (await mcpResponse.json()) as { id: string };
      expect(JSON.stringify(mcp)).not.toContain('secret-header');
      const duplicateMcp = await app.request(`/api/orgs/${orgId}/mcp-servers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Private-API',
          transport: 'http',
          auth: 'none',
          url: 'https://mcp.example.test',
        }),
      });
      expect(duplicateMcp.status).toBe(409);
      expect(await duplicateMcp.json()).toMatchObject({
        error: { code: 'name_taken' },
      });
      const invalidMcp = await app.request(`/api/orgs/${orgId}/mcp-servers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'api,Bash',
          transport: 'http',
          auth: 'none',
          url: 'file:///tmp/mcp',
        }),
      });
      expect(invalidMcp.status).toBe(400);
      const linked = await app.request(
        `/api/orgs/${orgId}/agents/${agent.id}/mcp-servers`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ serverIds: [mcp.id] }),
        },
      );
      expect(linked.status).toBe(200);
      const authCleared = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${mcp.id}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ auth: 'none' }),
        },
      );
      expect(authCleared.status).toBe(200);
      const [mcpRow] = await db
        .select()
        .from(schema.mcpServers)
        .where(eq(schema.mcpServers.id, mcp.id));
      expect(mcpRow?.headersCiphertext).toBeNull();
      const cliLinked = await app.request(
        `/api/orgs/${orgId}/agents/${agent.id}/cli-tools`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ cliToolIds: [cliId] }),
        },
      );
      expect(cliLinked.status).toBe(200);
      const listedAgents = (await (
        await app.request(`/api/orgs/${orgId}/agents`, { headers })
      ).json()) as {
        agents: { id: string; mcpServerIds: string[]; cliToolIds: string[] }[];
      };
      expect(listedAgents.agents.find((a) => a.id === agent.id)).toMatchObject({
        mcpServerIds: [mcp.id],
        cliToolIds: [cliId],
      });
      await db
        .update(schema.agents)
        .set({ deletedAt: new Date() })
        .where(eq(schema.agents.id, agent.id));
      const deletedAgentCheck = await app.request(
        `/api/orgs/${orgId}/cli-tools/${cliId}/check`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentId: agent.id }),
        },
      );
      expect(deletedAgentCheck.status).toBe(404);
      const deletedAgentLink = await app.request(
        `/api/orgs/${orgId}/agents/${agent.id}/cli-tools`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ cliToolIds: [cliId] }),
        },
      );
      expect(deletedAgentLink.status).toBe(404);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });
  it('04-A1: owner checks an unsaved CLI command on the agent machine without persisting it', async () => {
    const calls: string[] = [];
    const { db, app } = await fixture(async (machineId, command) => {
      calls.push(`${machineId}:${command}`);
      return command === 'gh' ? 'installed' : 'missing';
    });
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const member = await createTestSession(db);
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const machineId = newId();
    await db
      .insert(schema.machines)
      .values({ id: machineId, orgId, name: 'm', tokenHash: newId() });
    await db
      .update(schema.agents)
      .set({ machineId })
      .where(eq(schema.agents.id, agent.id));
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const url = `/api/orgs/${orgId}/cli-tools/check-command`;
    const ok = await app.request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agentId: agent.id, command: 'gh' }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ availability: 'installed' });
    const missing = await app.request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agentId: agent.id, command: 'nope' }),
    });
    expect(await missing.json()).toEqual({ availability: 'missing' });
    expect(calls).toEqual([`${machineId}:gh`, `${machineId}:nope`]);
    const invalid = await app.request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agentId: agent.id, command: 'gh && rm' }),
    });
    expect(invalid.status).toBe(400);
    const denied = await app.request(url, {
      method: 'POST',
      headers: { ...headers, cookie: member.cookie },
      body: JSON.stringify({ agentId: agent.id, command: 'gh' }),
    });
    expect(denied.status).toBe(403);
    expect(await db.select().from(schema.cliToolMachineStatus)).toHaveLength(0);
  });
  it('02-A1: MCP HTTP headers accept RFC 7230 token names while env keeps the env-name rule', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 8).toString('base64');
    try {
      const { db, app } = await fixture();
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id);
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const url = `/api/orgs/${orgId}/mcp-servers`;
      const post = (body: unknown) =>
        app.request(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        });
      const ok = await post({
        name: 'api-key-mcp',
        transport: 'http',
        auth: 'header',
        url: 'https://mcp.example.com/mcp',
        headers: { 'X-API-Key': 'secret-value' },
      });
      expect(ok.status).toBe(201);
      const saved = (await ok.json()) as { id: string; secretNames: string[] };
      expect(saved.secretNames).toEqual(['X-API-Key']);
      expect(
        (
          await post({
            name: 'bad-header',
            transport: 'http',
            auth: 'header',
            url: 'https://mcp.example.com/mcp',
            headers: { 'X Bad:Name': 'v' },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await post({
            name: 'stdio-dash',
            transport: 'stdio',
            command: 'node',
            env: { 'X-API-Key': 'v' },
          })
        ).status,
      ).toBe(400);
      const patched = await app.request(`${url}/${saved.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          auth: 'header',
          headers: { 'Authorization-Token': 'v' },
        }),
      });
      expect(patched.status).toBe(200);
      const headersOnly = await app.request(`${url}/${saved.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ headers: { 'X-API-Key': 'rotated' } }),
      });
      expect(headersOnly.status).toBe(200);
      expect(((await headersOnly.json()) as { auth: string }).auth).toBe(
        'header',
      );
      const trustOnly = await app.request(`${url}/${saved.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ trusted: true }),
      });
      expect(((await trustOnly.json()) as { auth: string }).auth).toBe(
        'header',
      );
      const cli = await app.request(`/api/orgs/${orgId}/cli-tools`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'cli-dash',
          command: 'gh',
          env: { 'X-API-Key': 'v' },
        }),
      });
      expect(cli.status).toBe(400);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });
  it('02-A1: OAuth callback consumes state once and stores only encrypted tokens', async () => {
    const previousKey = process.env.SECRETS_KEY;
    const previousAuthUrl = process.env.BETTER_AUTH_URL;
    process.env.SECRETS_KEY = Buffer.alloc(32, 8).toString('base64');
    process.env.BETTER_AUTH_URL = 'http://localhost:3000';
    const previousWebOrigin = process.env.WEB_ORIGIN;
    process.env.WEB_ORIGIN = 'http://localhost:5173';
    let fakePort = 0;
    let exchangeCount = 0;
    let refuseWith: string | null = null;
    const fake = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname.includes('/.well-known/oauth-protected-resource'))
          return Response.json({
            authorization_servers: [`http://127.0.0.1:${fakePort}/issuer`],
          });
        if (url.pathname === '/.well-known/oauth-authorization-server/issuer')
          return Response.json({
            issuer: `http://127.0.0.1:${fakePort}/issuer`,
            authorization_endpoint: `http://127.0.0.1:${fakePort}/authorize`,
            token_endpoint: `http://127.0.0.1:${fakePort}/token`,
            registration_endpoint: `http://127.0.0.1:${fakePort}/register`,
          });
        if (url.pathname === '/register')
          return Response.json({
            client_id: 'fake-client',
            client_secret: 'fake-client-secret',
          });
        if (url.pathname === '/token') {
          if (refuseWith)
            return Response.json({ error: refuseWith }, { status: 401 });
          exchangeCount++;
          return Response.json({
            access_token: 'fake-access-secret',
            refresh_token: 'fake-refresh-secret',
            expires_in: 3600,
          });
        }
        return new Response('not found', { status: 404 });
      },
    });
    if (!fake.port) throw new Error('Fake OAuth server did not bind a port');
    fakePort = fake.port;
    try {
      const { db, app, eventBus } = await fixture();
      const published: unknown[] = [];
      await eventBus.subscribe((event) => {
        published.push(event);
      });
      const owner = await createTestSession(db);
      const { orgId } = await addMemberChannel(db, owner.user.id);
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const created = await app.request(`/api/orgs/${orgId}/mcp-servers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'OAuth-fake',
          transport: 'http',
          auth: 'oauth',
          url: `http://127.0.0.1:${fakePort}/mcp`,
        }),
      });
      expect(created.status).toBe(201);
      const server = (await created.json()) as { id: string };
      const connect = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${server.id}/connect`,
        { method: 'POST', headers },
      );
      expect(connect.status).toBe(200);
      const authorizationUrl = (
        (await connect.json()) as { authorizationUrl: string }
      ).authorizationUrl;
      const state = new URL(authorizationUrl).searchParams.get('state');
      expect(state).toBeTruthy();
      const callback = `/api/mcp-oauth/callback?state=${encodeURIComponent(state ?? '')}&code=one-time-code`;
      const completed = await app.request(callback);
      expect(completed.status).toBe(200);
      expect(completed.headers.get('content-type')).toContain('text/html');
      const csp = completed.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'none'");
      expect(csp).not.toContain('unsafe-inline');
      expect(completed.headers.get('cache-control')).toBe('no-store');
      const page = await completed.text();
      expect(page).toContain('Conexão concluída');
      expect(page).toContain('Connection complete');
      expect(page).toContain(
        'http://localhost:5173/settings?tab=connectors&kind=mcp',
      );
      expect(page).not.toContain('one-time-code');
      expect(page).not.toContain(state ?? 'no-state');
      const [stored] = await db
        .select()
        .from(schema.mcpServers)
        .where(eq(schema.mcpServers.id, server.id));
      expect(stored?.oauthStatus).toBe('connected');
      expect(stored?.oauthAccessTokenCiphertext).toBeTruthy();
      expect(stored?.oauthAccessTokenCiphertext).not.toContain(
        'fake-access-secret',
      );
      expect(JSON.stringify(published)).not.toContain('fake-access-secret');
      expect(JSON.stringify(published)).not.toContain('fake-client-secret');
      const replay = await app.request(callback);
      expect(replay.status).toBe(400);
      expect(exchangeCount).toBe(1);
      expect(replay.headers.get('content-type')).toContain('text/html');
      const replayPage = await replay.text();
      expect(replayPage).toContain('Não foi possível conectar');
      expect(replayPage).toContain('Could not connect');
      expect(replayPage).not.toContain('fake-access-secret');
      expect(replayPage).not.toContain('one-time-code');
      const denied = await app.request(
        `/api/mcp-oauth/callback?state=${encodeURIComponent(state ?? '')}&error=%3Cscript%3Ealert(1)%3C/script%3E&web=https://evil.example`,
      );
      expect(denied.status).toBe(400);
      const deniedPage = await denied.text();
      expect(deniedPage).not.toContain('<script>alert');
      expect(deniedPage).not.toContain('evil.example');
      expect(
        (await app.request('/api/mcp-oauth/callback?code=without-state'))
          .status,
      ).toBe(400);
      for (const [reason, text] of [
        ['invalid_client', 'segredo do cliente'],
        ['<img src=x>', 'Tente conectar de novo'],
      ] as const) {
        refuseWith = reason;
        const again = await app.request(
          `/api/orgs/${orgId}/mcp-servers/${server.id}/connect`,
          { method: 'POST', headers },
        );
        const { authorizationUrl: url } = (await again.json()) as {
          authorizationUrl: string;
        };
        const refused = await app.request(
          `/api/mcp-oauth/callback?state=${encodeURIComponent(new URL(url).searchParams.get('state') ?? '')}&code=c`,
        );
        expect(refused.status).toBe(400);
        const refusedPage = await refused.text();
        expect(refusedPage).toContain(text);
        expect(refusedPage).not.toContain('<img');
        // com motivo para ler, a página não se fecha sozinha
        expect(refusedPage).not.toContain('window.close');
      }
      refuseWith = null;
      const reconnect = await app.request(
        `/api/orgs/${orgId}/mcp-servers/${server.id}/connect`,
        { method: 'POST', headers },
      );
      const nextState = new URL(
        ((await reconnect.json()) as { authorizationUrl: string })
          .authorizationUrl,
      ).searchParams.get('state');
      const [attempt] = await db
        .select()
        .from(schema.mcpOauthAttempts)
        .where(eq(schema.mcpOauthAttempts.mcpServerId, server.id))
        .orderBy(desc(schema.mcpOauthAttempts.createdAt));
      if (!attempt || !nextState)
        throw new Error('OAuth attempt was not persisted');
      await db
        .update(schema.mcpOauthAttempts)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.mcpOauthAttempts.id, attempt.id));
      expect(
        (
          await app.request(
            `/api/mcp-oauth/callback?state=${encodeURIComponent(nextState)}&code=expired-code`,
          )
        ).status,
      ).toBe(400);
      expect(exchangeCount).toBe(1);
    } finally {
      fake.stop(true);
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
      if (previousAuthUrl === undefined) delete process.env.BETTER_AUTH_URL;
      else process.env.BETTER_AUTH_URL = previousAuthUrl;
      if (previousWebOrigin === undefined) delete process.env.WEB_ORIGIN;
      else process.env.WEB_ORIGIN = previousWebOrigin;
    }
  });

  it('A6/A7: validates bearer, media type and JSON, and rejects payload replays', async () => {
    const previousKey = process.env.SECRETS_KEY;
    const previousProxy = process.env.TRUSTED_PROXY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 31).toString('base64');
    delete process.env.TRUSTED_PROXY;
    try {
      const { db, app, engine, queue } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const createWebhook = async (name: string) => {
        const response = await app.request(`/api/orgs/${orgId}/routines`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name,
            owner: { kind: 'agent', id: agent.id },
            scheduleKind: 'webhook',
            destinationChannelId: channelId,
            taskTitle: name,
            taskCriteria: ['Review delivery'],
            assignee: { kind: 'agent', id: agent.id },
          }),
        });
        expect(response.status).toBe(201);
        return (await response.json()) as {
          routine: { id: string };
          webhookSecret: string;
        };
      };
      const custom = await createWebhook('Custom replay');
      const routineResponse = await app.request(
        `/api/orgs/${orgId}/routines/${custom.routine.id}`,
        { headers },
      );
      expect(routineResponse.status).toBe(200);
      expect(JSON.stringify(await routineResponse.json())).not.toContain(
        custom.webhookSecret,
      );

      const body = '{"id":"custom-replay"}';
      const signature = `sha256=${createHmac('sha256', custom.webhookSecret).update(body).digest('hex')}`;
      const wrongBearer = await app.request(`/hooks/${custom.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer wrong-token',
        },
        body: '{}',
      });
      expect(wrongBearer.status).toBe(401);
      const unsupported = await app.request(`/hooks/${custom.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          authorization: `Bearer ${custom.webhookSecret}`,
        },
        body: '{}',
      });
      expect(unsupported.status).toBe(415);
      const invalidJson = 'not-json';
      const invalidJsonSignature = `sha256=${createHmac('sha256', custom.webhookSecret).update(invalidJson).digest('hex')}`;
      const invalid = await app.request(`/hooks/${custom.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-signature': invalidJsonSignature,
        },
        body: invalidJson,
      });
      expect(invalid.status).toBe(400);

      const firstCustom = await app.request(`/hooks/${custom.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-signature': signature,
        },
        body,
      });
      expect(firstCustom.status).toBe(202);
      const replayCustom = await app.request(`/hooks/${custom.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-signature': signature,
        },
        body,
      });
      expect(replayCustom.status).toBe(409);

      const github = await createWebhook('GitHub replay');
      const githubBody = '{"action":"opened","id":"github-replay"}';
      const githubSignature = `sha256=${createHmac('sha256', github.webhookSecret).update(githubBody).digest('hex')}`;
      const githubFirst = await app.request(`/hooks/${github.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-1',
          'x-hub-signature-256': githubSignature,
        },
        body: githubBody,
      });
      expect(githubFirst.status).toBe(202);
      const githubReplaySameId = await app.request(
        `/hooks/${github.routine.id}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'pull_request',
            'x-github-delivery': 'delivery-1',
            'x-hub-signature-256': githubSignature,
          },
          body: githubBody,
        },
      );
      expect(githubReplaySameId.status).toBe(409);
      const githubReplayNewId = await app.request(
        `/hooks/${github.routine.id}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'pull_request',
            'x-github-delivery': 'delivery-2',
            'x-hub-signature-256': githubSignature,
          },
          body: githubBody,
        },
      );
      expect(githubReplayNewId.status).toBe(409);
      const conflictingIdBody = '{"action":"opened","id":"changed"}';
      const conflictingIdSignature = `sha256=${createHmac('sha256', github.webhookSecret).update(conflictingIdBody).digest('hex')}`;
      const conflict = await app.request(`/hooks/${github.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-1',
          'x-hub-signature-256': conflictingIdSignature,
        },
        body: conflictingIdBody,
      });
      expect(conflict.status).toBe(409);

      await dispatchWebhookJobs(engine, queue);
      const [customTasks, githubTasks] = await Promise.all([
        db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.title, 'Custom replay')),
        db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.title, 'GitHub replay')),
      ]);
      expect(customTasks).toHaveLength(1);
      expect(githubTasks).toHaveLength(1);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
      if (previousProxy === undefined) delete process.env.TRUSTED_PROXY;
      else process.env.TRUSTED_PROXY = previousProxy;
    }
  });

  it('A7: consumes per-webhook and app-event daily caps', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 32).toString('base64');
    try {
      const { db, app, engine, queue } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId, memberId } = await addMemberChannel(
        db,
        owner.user.id,
        { agent: true },
      );
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const headers = {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      };
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Daily webhook',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          dailyLimit: 1,
          destinationChannelId: channelId,
          taskTitle: 'Daily webhook task',
          taskCriteria: ['Review'],
          assignee: { kind: 'agent', id: agent.id },
        }),
      });
      const webhook = (await created.json()) as {
        routine: { id: string };
        webhookSecret: string;
      };
      for (const [id, expected] of [
        ['first', 202],
        ['second', 202],
      ] as const) {
        const body = JSON.stringify({ id });
        const signature = `sha256=${createHmac('sha256', webhook.webhookSecret).update(body).digest('hex')}`;
        const response = await app.request(`/hooks/${webhook.routine.id}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-yard-signature': signature,
          },
          body,
        });
        expect(response.status).toBe(expected);
        if (id === 'second')
          expect(await response.json()).toMatchObject({
            skipped: 'daily_limit',
          });
      }
      await dispatchWebhookJobs(engine, queue);
      const webhookTasks = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Daily webhook task'));
      expect(webhookTasks).toHaveLength(1);

      await engine.createRoutine({
        name: 'Daily app event',
        owner: { kind: 'agent', id: agent.id },
        createdByMemberId: memberId,
        scheduleKind: 'app_event',
        dailyLimit: 1,
        taskTitle: 'Daily app task',
        taskCriteria: ['Review'],
        assignee: { kind: 'agent', id: agent.id },
        eventFilter: { events: ['task.created'] },
      });
      await engine.createTask({
        orgId,
        author: { kind: 'member', memberId },
        title: 'Daily source one',
        criteria: ['Done'],
        assignee: { kind: 'agent', id: agent.id },
      });
      await engine.createTask({
        orgId,
        author: { kind: 'member', memberId },
        title: 'Daily source two',
        criteria: ['Done'],
        assignee: { kind: 'agent', id: agent.id },
      });
      await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
      await engine.maintenanceTick(new Date('2026-11-24T12:01:00.000Z'));
      const appTasks = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Daily app task'));
      expect(appTasks).toHaveLength(1);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('A8: message.created in a DM does not trigger an app-event routine', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const dmChannelId = newId();
    await db.insert(schema.channels).values({
      id: dmChannelId,
      orgId,
      name: 'private-chat',
      kind: 'dm',
      dmKey: `${memberId}:${agent.id}`,
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId: dmChannelId, memberId },
      { id: newId(), orgId, channelId: dmChannelId, agentId: agent.id },
    ]);
    const created = await engine.createRoutine({
      name: 'No DM events',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'DM triggered task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['message.created'], channelId: dmChannelId },
    });
    await db.insert(schema.messages).values({
      id: newId(),
      orgId,
      channelId: dmChannelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'private text',
      hop: 0,
    });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    expect(
      await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'DM triggered task')),
    ).toHaveLength(0);
    expect(created.scheduleKind).toBe('app_event');
  });

  it('A8: message.created only triggers a routine when its owner can see the channel', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const hiddenChannelId = newId();
    await db
      .insert(schema.channels)
      .values({ id: hiddenChannelId, orgId, name: 'hidden-channel' });
    await db
      .insert(schema.channelMembers)
      .values({ id: newId(), orgId, channelId: hiddenChannelId, memberId });
    await engine.createRoutine({
      name: 'Hidden channel event',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Hidden channel task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['message.created'], channelId: hiddenChannelId },
    });
    await db.insert(schema.messages).values({
      id: newId(),
      orgId,
      channelId: hiddenChannelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'not visible to the owner agent',
      hop: 0,
    });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    expect(
      await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Hidden channel task')),
    ).toHaveLength(0);
  });

  it('A8: stores message IDs only for active listeners and hydrates message bodies at dispatch', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const routine = await engine.createRoutine({
      name: 'Deferred message body',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Hydrated message task',
      taskCriteria: ['Review the message'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['message.created'], keyword: 'DEPLOY' },
    });
    const messageId = newId();
    await db.insert(schema.messages).values({
      id: messageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'DEPLOY the service after review.',
      hop: 0,
    });
    const [outboxEvent] = (
      await db.select().from(schema.routineEventOutbox)
    ).filter(
      (event) =>
        event.eventType === 'message.created' &&
        event.eventData.messageId === messageId,
    );
    expect(outboxEvent?.eventData).toEqual({ messageId });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Hydrated message task'));
    expect(task?.eventContext).toContain('DEPLOY the service after review.');
    expect(task?.originId).toBe(outboxEvent?.id);

    await engine.pauseRoutine(orgId, routine.id);
    const ignoredMessageId = newId();
    await db.insert(schema.messages).values({
      id: ignoredMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'No listener remains.',
      hop: 0,
    });
    const ignoredEvents = (
      await db.select().from(schema.routineEventOutbox)
    ).filter(
      (event) =>
        event.eventType === 'message.created' &&
        event.eventData.messageId === ignoredMessageId,
    );
    expect(ignoredEvents).toHaveLength(0);
  });

  it('A8: maintenance removes processed outbox rows older than seven days', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const now = new Date('2026-11-24T12:00:00.000Z');
    const oldId = newId();
    const recentId = newId();
    await db.insert(schema.routineEventOutbox).values([
      {
        id: oldId,
        orgId,
        eventType: 'task.created',
        eventDepth: 0,
        eventData: {},
        occurredAt: new Date('2026-11-01T12:00:00.000Z'),
        processedAt: new Date(now.getTime() - 8 * 24 * 60 * 60_000),
      },
      {
        id: recentId,
        orgId,
        eventType: 'task.created',
        eventDepth: 0,
        eventData: {},
        occurredAt: new Date('2026-11-01T12:00:00.000Z'),
        processedAt: new Date(now.getTime() - 6 * 24 * 60 * 60_000),
      },
    ]);

    await engine.maintenanceTick(now);

    expect(
      await db
        .select({ id: schema.routineEventOutbox.id })
        .from(schema.routineEventOutbox),
    ).toEqual([{ id: recentId }]);
  });

  it('A8: delayed outbox retries persist and honor next_attempt_at', async () => {
    const { db, engine, queue } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    await engine.createRoutine({
      name: 'Delayed outbox retry',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Retry task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['task.created'] },
    });
    const source = await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Retry event source',
      criteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    const [sourceEvent] = (
      await db.select().from(schema.routineEventOutbox)
    ).filter(
      (event) =>
        event.eventType === 'task.created' &&
        event.eventData.taskId === source.id,
    );
    if (!sourceEvent) throw new Error('Task event was not persisted');
    const enqueue = queue.enqueue.bind(queue);
    let taskRunAttempts = 0;
    queue.enqueue = async (tx, job) => {
      if (job.name === 'agent_run.execute') {
        taskRunAttempts++;
        if (taskRunAttempts === 1) throw new Error('temporary queue failure');
      }
      await enqueue(tx, job);
    };
    const now = new Date('2026-11-24T12:00:00.000Z');
    await engine.maintenanceTick(now);
    const retryData = (await db.execute(
      sql`select next_attempt_at from routine_event_outbox where id = ${sourceEvent.id}`,
    )) as {
      rows?: Array<{ next_attempt_at: Date | string | null }>;
    };
    const nextAttemptAt = retryData.rows?.[0]?.next_attempt_at;
    expect(nextAttemptAt).not.toBeNull();
    expect(taskRunAttempts).toBe(1);

    await db.execute(
      sql`update routine_event_outbox set next_attempt_at = ${new Date(now.getTime() + 10 * 60_000)} where id = ${sourceEvent.id}`,
    );
    await engine.maintenanceTick(new Date(now.getTime() + 2 * 60_000));
    expect(taskRunAttempts).toBe(1);
  });

  it('A8: matches a task assigned to an agent that belongs to the filtered team', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const team = await engine.createTeam(orgId, {
      name: 'Assigned team',
      leaderAgentId: agent.id,
    });
    await engine.addTeamMember(orgId, team.id, agent.id);
    await engine.createRoutine({
      name: 'Team assignee event',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Team matched task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['task.created'], teamId: team.id },
    });
    await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Agent task',
      criteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    expect(
      await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Team matched task')),
    ).toHaveLength(1);
  });

  it('A9: an event at depth three is skipped without creating a task', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    await engine.createRoutine({
      name: 'Depth ceiling',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Must not fire',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['task.created'] },
    });
    await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Depth three source',
      criteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
      eventDepth: 3,
    });
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    expect(
      await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Must not fire')),
    ).toHaveLength(0);
  });

  it('A8: retries a failed app-event task creation using the persisted event payload', async () => {
    const { db, engine, queue } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const routine = await engine.createRoutine({
      name: 'Retry app event',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Recovered event task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['task.created'] },
    });
    await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Retry source',
      description: 'saved event context',
      criteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    const enqueue = queue.enqueue.bind(queue);
    let failOnce = true;
    queue.enqueue = async (tx, job) => {
      if (job.name === 'agent_run.execute' && failOnce) {
        failOnce = false;
        throw new Error('temporary task queue failure');
      }
      await enqueue(tx, job);
    };
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    queue.enqueue = enqueue;
    await engine.maintenanceTick(new Date('2026-11-24T12:01:00.000Z'));
    const [run] = await db
      .select()
      .from(schema.routineRuns)
      .where(eq(schema.routineRuns.routineId, routine.id));
    const tasks = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.title, 'Recovered event task'));
    expect(run?.status).toBe('created');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.eventContext).toContain('Retry source');
  });

  it('A8: a realtime publish failure after task creation does not mark the run failed', async () => {
    const { db, engine, eventBus } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const routine = await engine.createRoutine({
      name: 'Publish failure',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'app_event',
      destinationChannelId: channelId,
      taskTitle: 'Published task',
      taskCriteria: ['Review'],
      assignee: { kind: 'agent', id: agent.id },
      eventFilter: { events: ['task.created'] },
    });
    await engine.createTask({
      orgId,
      author: { kind: 'member', memberId },
      title: 'Publish source',
      criteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    const publish = eventBus.publish.bind(eventBus);
    eventBus.publish = async (event) => {
      if (event.type === 'routine.run') throw new Error('realtime unavailable');
      await publish(event);
    };
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    const [run] = await db
      .select()
      .from(schema.routineRuns)
      .where(eq(schema.routineRuns.routineId, routine.id));
    expect(run?.status).toBe('created');
    expect(
      await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.title, 'Published task')),
    ).toHaveLength(1);
  });

  it('A7: retries a failed webhook task creation with its durable queued payload', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 33).toString('base64');
    try {
      const { db, app, engine, queue } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Retry webhook',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Recovered webhook task',
          taskCriteria: ['Review'],
          assignee: { kind: 'agent', id: agent.id },
        }),
      });
      const webhook = (await created.json()) as {
        routine: { id: string };
        webhookSecret: string;
      };
      const body = '{"delivery":"recover-me"}';
      const signature = `sha256=${createHmac('sha256', webhook.webhookSecret).update(body).digest('hex')}`;
      const accepted = await app.request(`/hooks/${webhook.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-signature': signature,
        },
        body,
      });
      expect(accepted.status).toBe(202);
      const job = queue.jobs.find(({ name }) => name === 'webhook.dispatch');
      if (!job) throw new Error('Webhook dispatch was not queued');
      const dispatch = (
        engine as unknown as {
          dispatchWebhookDelivery(payload: unknown): Promise<void>;
        }
      ).dispatchWebhookDelivery.bind(engine);
      const enqueue = queue.enqueue.bind(queue);
      let failOnce = true;
      queue.enqueue = async (tx, queuedJob) => {
        if (queuedJob.name === 'agent_run.execute' && failOnce) {
          failOnce = false;
          throw new Error('temporary task queue failure');
        }
        await enqueue(tx, queuedJob);
      };
      await expect(dispatch(job.payload)).rejects.toThrow(
        'temporary task queue failure',
      );
      queue.enqueue = enqueue;
      await dispatch(job.payload);
      const [delivery] = await db
        .select()
        .from(schema.webhookDeliveries)
        .where(eq(schema.webhookDeliveries.routineId, webhook.routine.id));
      expect(delivery?.status).toBe('created');
      expect(
        await db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.title, 'Recovered webhook task')),
      ).toHaveLength(1);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('A7: keeps a webhook delivery created when task publication fails after commit', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 34).toString('base64');
    try {
      const { db, app, engine, queue, eventBus } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const created = await app.request(`/api/orgs/${orgId}/routines`, {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Published webhook',
          owner: { kind: 'agent', id: agent.id },
          scheduleKind: 'webhook',
          destinationChannelId: channelId,
          taskTitle: 'Committed webhook task',
          taskCriteria: ['Review'],
          assignee: { kind: 'agent', id: agent.id },
        }),
      });
      const webhook = (await created.json()) as {
        routine: { id: string };
        webhookSecret: string;
      };
      const body = '{"delivery":"publish-failure"}';
      const signature = `sha256=${createHmac('sha256', webhook.webhookSecret).update(body).digest('hex')}`;
      const accepted = await app.request(`/hooks/${webhook.routine.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yard-signature': signature,
        },
        body,
      });
      expect(accepted.status).toBe(202);
      const job = queue.jobs.find(({ name }) => name === 'webhook.dispatch');
      if (!job) throw new Error('Webhook dispatch was not queued');
      const publish = eventBus.publish.bind(eventBus);
      let failOnce = true;
      eventBus.publish = async (event) => {
        if (event.type === 'task.updated' && failOnce) {
          failOnce = false;
          throw new Error('realtime unavailable after task commit');
        }
        await publish(event);
      };
      const dispatch = (
        engine as unknown as {
          dispatchWebhookDelivery(payload: unknown): Promise<void>;
        }
      ).dispatchWebhookDelivery;
      await dispatch(job.payload);
      const [delivery] = await db
        .select()
        .from(schema.webhookDeliveries)
        .where(eq(schema.webhookDeliveries.routineId, webhook.routine.id));
      const [run] = await db
        .select()
        .from(schema.routineRuns)
        .where(eq(schema.routineRuns.routineId, webhook.routine.id));
      expect(delivery?.status).toBe('created');
      expect(run?.status).toBe('created');
      expect(
        await db
          .select()
          .from(schema.tasks)
          .where(eq(schema.tasks.title, 'Committed webhook task')),
      ).toHaveLength(1);
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('A7: rejects queued webhook jobs when their routine is paused or deleted', async () => {
    const previousKey = process.env.SECRETS_KEY;
    process.env.SECRETS_KEY = Buffer.alloc(32, 45).toString('base64');
    try {
      const { db, app, engine, queue } = await fixture();
      const owner = await createTestSession(db);
      const { orgId, channelId } = await addMemberChannel(db, owner.user.id, {
        agent: true,
      });
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.orgId, orgId));
      if (!agent) throw new Error('fixture agent not found');
      const dispatch = (
        engine as unknown as {
          dispatchWebhookDelivery(payload: unknown): Promise<void>;
        }
      ).dispatchWebhookDelivery.bind(engine);

      for (const mode of ['paused', 'deleted'] as const) {
        const created = await app.request(`/api/orgs/${orgId}/routines`, {
          method: 'POST',
          headers: {
            cookie: owner.cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            name: `${mode} webhook`,
            owner: { kind: 'agent', id: agent.id },
            scheduleKind: 'webhook',
            destinationChannelId: channelId,
            taskTitle: `${mode} webhook task`,
            taskCriteria: ['Review'],
            assignee: { kind: 'agent', id: agent.id },
          }),
        });
        const webhook = (await created.json()) as {
          routine: { id: string };
          webhookSecret: string;
        };
        const body = JSON.stringify({ delivery: mode });
        const signature = `sha256=${createHmac('sha256', webhook.webhookSecret).update(body).digest('hex')}`;
        const accepted = await app.request(`/hooks/${webhook.routine.id}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-yard-signature': signature,
          },
          body,
        });
        expect(accepted.status).toBe(202);
        const { deliveryId } = (await accepted.json()) as {
          deliveryId: string;
        };
        const job = queue.jobs.find(
          ({ name, payload }) =>
            name === 'webhook.dispatch' &&
            payload.routineId === webhook.routine.id,
        );
        if (!job) throw new Error('Webhook dispatch was not queued');
        if (mode === 'paused')
          await engine.pauseRoutine(orgId, webhook.routine.id);
        else await engine.deleteRoutine(orgId, webhook.routine.id);

        await dispatch(job.payload);

        const [delivery] = await db
          .select()
          .from(schema.webhookDeliveries)
          .where(eq(schema.webhookDeliveries.id, deliveryId));
        expect(delivery?.status).toBe('rejected');
        expect(
          await db
            .select()
            .from(schema.tasks)
            .where(eq(schema.tasks.title, `${mode} webhook task`)),
        ).toHaveLength(0);
      }
    } finally {
      if (previousKey === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = previousKey;
    }
  });

  it('A7: removes expired webhook and routine request limit buckets during maintenance', async () => {
    const { db, engine } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, memberId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const routine = await engine.createRoutine({
      name: 'Rate cleanup',
      owner: { kind: 'agent', id: agent.id },
      createdByMemberId: memberId,
      scheduleKind: 'webhook',
      taskTitle: 'Unused',
      taskCriteria: ['Done'],
      assignee: { kind: 'agent', id: agent.id },
    });
    await db.insert(schema.webhookRateLimits).values([
      {
        id: newId(),
        orgId,
        routineId: routine.id,
        limiterKind: 'routine_requests',
        bucketKey: routine.id,
        windowStartedAt: new Date('2026-11-20T12:00:00.000Z'),
        requestCount: 1,
      },
      {
        id: newId(),
        orgId,
        routineId: null,
        limiterKind: 'ip_rejections',
        bucketKey: 'stale-ip',
        windowStartedAt: new Date('2026-11-20T12:00:00.000Z'),
        requestCount: 1,
      },
    ]);
    await engine.maintenanceTick(new Date('2026-11-24T12:00:00.000Z'));
    expect(
      await db
        .select()
        .from(schema.webhookRateLimits)
        .where(eq(schema.webhookRateLimits.orgId, orgId)),
    ).toHaveLength(0);
  });
});

describe('exclusão de agente e canal sem corpo JSON', () => {
  it('owner apaga canal sem content-type: some da lista, responde 404 depois e libera o nome', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, owner.user.id);
    const headers = { cookie: owner.cookie, origin: 'http://localhost:3000' };
    const jsonHeaders = { ...headers, 'content-type': 'application/json' };
    const del = app.request(`/api/orgs/${orgId}/channels/${channelId}`, {
      method: 'DELETE',
      headers,
    });
    expect((await del).status).toBe(204);
    const list = await app.request(`/api/orgs/${orgId}/channels`, { headers });
    expect(await list.text()).not.toContain(channelId);
    const again = await app.request(
      `/api/orgs/${orgId}/channels/${channelId}`,
      {
        method: 'DELETE',
        headers,
      },
    );
    expect(again.status).toBe(404);
    const recreated = await app.request(`/api/orgs/${orgId}/channels`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'general' }),
    });
    expect(recreated.status).toBe(201);
  });

  it('recusa apagar o canal geral e canal por membro comum', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const geralId = newId();
    await db
      .insert(schema.channels)
      .values({ id: geralId, orgId, name: 'geral' });
    const headers = { cookie: owner.cookie, origin: 'http://localhost:3000' };
    const blocked = await app.request(
      `/api/orgs/${orgId}/channels/${geralId}`,
      {
        method: 'DELETE',
        headers,
      },
    );
    expect(blocked.status).toBe(409);

    const member = await createTestSession(db);
    const memberId = newId();
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: member.user.id, role: 'member' });
    const channels = await db
      .select()
      .from(schema.channels)
      .where(eq(schema.channels.orgId, orgId));
    const target = channels.find((c) => c.name === 'general');
    if (!target) throw new Error('fixture channel not found');
    const asMember = await app.request(
      `/api/orgs/${orgId}/channels/${target.id}`,
      {
        method: 'DELETE',
        headers: { cookie: member.cookie, origin: 'http://localhost:3000' },
      },
    );
    expect(asMember.status).toBe(403);
  });

  it('DELETE de MCP sem content-type chega à rota (404 para id inexistente, não 415)', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const response = await app.request(
      `/api/orgs/${orgId}/mcp-servers/00000000-0000-0000-0000-000000000000`,
      {
        method: 'DELETE',
        headers: { cookie: owner.cookie, origin: 'http://localhost:3000' },
      },
    );
    expect(response.status).toBe(404);
  });
  it('ações sem corpo do WhatsApp (connect, logout, read, cancelar envio) chegam à rota (não 415)', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    for (const [method, action] of [
      ['POST', 'connect'],
      ['POST', 'logout'],
      ['POST', 'conversations/00000000-0000-0000-0000-000000000000/read'],
      ['DELETE', 'outbox/00000000-0000-0000-0000-000000000000'],
    ] as const) {
      const response = await app.request(
        `/api/orgs/${orgId}/whatsapp/${action}`,
        {
          method,
          headers: { cookie: owner.cookie, origin: 'http://localhost:3000' },
        },
      );
      expect(response.status, action).not.toBe(415);
    }
  });
  it('DELETE de agente sem content-type chega à rota (404 para id inexistente, não 415)', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id);
    const response = await app.request(
      `/api/orgs/${orgId}/agents/00000000-0000-0000-0000-000000000000`,
      {
        method: 'DELETE',
        headers: { cookie: owner.cookie, origin: 'http://localhost:3000' },
      },
    );
    expect(response.status).toBe(404);
  });
});

describe('registros do agente: API do dono', () => {
  it('A10: dono lista coleções e registros e apaga um registro; membro recebe 403', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId } = await addMemberChannel(db, owner.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const collectionId = newId();
    await db.insert(schema.agentCollections).values({
      id: collectionId,
      orgId,
      agentId: agent.id,
      name: 'lancamentos',
      fields: [{ name: 'valor', type: 'number' }],
    });
    const recordId = newId();
    await db.insert(schema.agentRecords).values({
      id: recordId,
      orgId,
      agentId: agent.id,
      collectionId,
      data: { valor: 11 },
    });
    const ownerHeaders = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
    };
    const base = `/api/orgs/${orgId}/agents/${agent.id}`;
    const cols = await app.request(`${base}/collections`, {
      headers: ownerHeaders,
    });
    expect(cols.status).toBe(200);
    expect(await cols.text()).toContain('lancamentos');
    const recs = await app.request(`${base}/collections/lancamentos/records`, {
      headers: ownerHeaders,
    });
    expect(recs.status).toBe(200);
    expect(await recs.text()).toContain(recordId);

    const member = await createTestSession(db);
    await db
      .insert(schema.members)
      .values({ id: newId(), orgId, userId: member.user.id, role: 'member' });
    const memberHeaders = {
      cookie: member.cookie,
      origin: 'http://localhost:3000',
    };
    for (const url of [
      `${base}/collections`,
      `${base}/collections/lancamentos/records`,
    ]) {
      const response = await app.request(url, { headers: memberHeaders });
      expect(response.status).toBe(403);
    }
    const memberDelete = await app.request(`${base}/records/${recordId}`, {
      method: 'DELETE',
      headers: memberHeaders,
    });
    expect(memberDelete.status).toBe(403);

    const ownerDelete = await app.request(`${base}/records/${recordId}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    expect(ownerDelete.status).toBe(204);
    const after = await app.request(`${base}/collections/lancamentos/records`, {
      headers: ownerHeaders,
    });
    expect(await after.text()).not.toContain(recordId);
  });
});

describe('passo 12 · 04 falha de run', () => {
  async function runFixture(status: 'failed' | 'done') {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const triggerMessageId = newId();
    const runId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'oi',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status,
      hop: 0,
      turnSeq: 1,
      reason: 'mention',
      errorCode: status === 'failed' ? 'timeout' : null,
      errorMessage: status === 'failed' ? 'slow' : null,
      transcript: { version: 1, turns: [] },
    });
    if (status === 'failed')
      await db.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId,
        runId,
        seq: 1,
        kind: 'error',
        data: { code: 'timeout', message: 'slow', retryable: true },
      });
    return { db, app, owner, orgId, runId };
  }

  it('A4: retry reenfileira a run falha do membro do canal e recusa run que não falhou', async () => {
    const { db, app, owner, orgId, runId } = await runFixture('failed');
    const headers = {
      cookie: owner.cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    };
    const retried = await app.request(
      `/api/orgs/${orgId}/runs/${runId}/retry`,
      {
        method: 'POST',
        headers,
        body: '{}',
      },
    );
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({
      run: { id: runId, status: 'queued' },
    });
    await db
      .update(schema.agentRuns)
      .set({ status: 'done' })
      .where(eq(schema.agentRuns.id, runId));
    const notFailed = await app.request(
      `/api/orgs/${orgId}/runs/${runId}/retry`,
      { method: 'POST', headers, body: '{}' },
    );
    expect(notFailed.status).toBe(409);
    expect(await notFailed.json()).toMatchObject({
      error: { code: 'run_not_failed' },
    });
  });

  it('A5: log devolve código, mensagem e passos de erro; não membro do canal recebe 403', async () => {
    const { db, app, owner, orgId, runId } = await runFixture('failed');
    const log = await app.request(`/api/orgs/${orgId}/runs/${runId}/log`, {
      headers: { cookie: owner.cookie },
    });
    expect(log.status).toBe(200);
    expect(await log.json()).toEqual({
      errorCode: 'timeout',
      errorMessage: 'slow',
      steps: [{ seq: 1, code: 'timeout', message: 'slow', retryable: true }],
      transcript: [],
    });
    const stranger = await createTestSession(db);
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId: stranger.user.id,
      role: 'member',
    });
    const denied = await app.request(`/api/orgs/${orgId}/runs/${runId}/log`, {
      headers: { cookie: stranger.cookie },
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: 'not_member' },
    });
  });
});

describe('passo 12 · 05 reexecução de tarefa e log completo (GUI-33)', () => {
  const jsonHeaders = (cookie: string) => ({
    cookie,
    origin: 'http://localhost:3000',
    'content-type': 'application/json',
  });

  it('A6: retry de run de tarefa bloqueada por run_failed responde 200; com a tarefa já retomada, 409 task_not_blocked', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const { orgId, channelId } = await addMemberChannel(db, session.user.id, {
      agent: true,
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('Task agent was not seeded');
    await db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, agent.id));
    const created = await app.request(`/api/orgs/${orgId}/tasks`, {
      method: 'POST',
      headers: jsonHeaders(session.cookie),
      body: JSON.stringify({
        originChannelId: channelId,
        title: 'Tarefa que falhou',
        criteria: ['Feito'],
        assignee: { kind: 'agent', id: agent.id },
        verifierAgentId: agent.id,
      }),
    });
    expect(created.status).toBe(201);
    const { task } = (await created.json()) as { task: { id: string } };
    const [run] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    if (!run) throw new Error('Task run was not created');
    await db
      .update(schema.agentRuns)
      .set({ status: 'failed', errorCode: 'timeout' })
      .where(eq(schema.agentRuns.id, run.id));
    await db
      .update(schema.tasks)
      .set({
        status: 'blocked',
        blocker: {
          by: 'system',
          code: 'run_failed',
          reason: 'timeout',
          needs: '',
        },
      })
      .where(eq(schema.tasks.id, task.id));

    const path = `/api/orgs/${orgId}/runs/${run.id}/retry`;
    const retried = await app.request(path, {
      method: 'POST',
      headers: jsonHeaders(session.cookie),
      body: '{}',
    });
    expect(retried.status).toBe(200);
    const [reopened] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, task.id));
    expect(reopened?.status).toBe('in_progress');

    await db
      .update(schema.agentRuns)
      .set({ status: 'failed' })
      .where(eq(schema.agentRuns.id, run.id));
    const again = await app.request(path, {
      method: 'POST',
      headers: jsonHeaders(session.cookie),
      body: '{}',
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      error: { code: 'task_not_blocked' },
    });
  });

  it('A7: log devolve a transcrição com texto e ferramentas, sem o prompt', async () => {
    const { db, app } = await fixture();
    const owner = await createTestSession(db);
    const { orgId, channelId, memberId } = await addMemberChannel(
      db,
      owner.user.id,
      { agent: true },
    );
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.orgId, orgId));
    if (!agent) throw new Error('fixture agent not found');
    const triggerMessageId = newId();
    const runId = newId();
    await db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: 'oi',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId: agent.id,
      channelId,
      triggerMessageId,
      status: 'failed',
      hop: 0,
      turnSeq: 1,
      reason: 'mention',
      errorCode: 'crashed',
      errorMessage: 'caiu',
      transcript: {
        version: 1,
        turns: [
          {
            attempt: 1,
            prompt: 'PROMPT-SECRETO',
            endedAt: '2026-12-17T00:00:00.000Z',
            events: [
              { type: 'text_delta', text: 'Olá ' },
              {
                type: 'tool_call',
                toolUseId: 't1',
                name: 'Bash',
                input: { command: 'ls' },
                origin: 'cli',
              },
              {
                type: 'tool_result',
                toolUseId: 't1',
                ok: true,
                output: 'a.txt',
              },
              { type: 'text_delta', text: 'mundo' },
            ],
          },
        ],
      },
    });
    const log = await app.request(`/api/orgs/${orgId}/runs/${runId}/log`, {
      headers: { cookie: owner.cookie },
    });
    expect(log.status).toBe(200);
    const text = await log.text();
    expect(text).not.toContain('PROMPT-SECRETO');
    expect(JSON.parse(text).transcript).toEqual([
      {
        attempt: 1,
        endedAt: '2026-12-17T00:00:00.000Z',
        text: 'Olá mundo',
        tools: [
          {
            name: 'Bash',
            input: '{"command":"ls"}',
            ok: true,
            output: 'a.txt',
          },
        ],
      },
    ]);
  });
});
