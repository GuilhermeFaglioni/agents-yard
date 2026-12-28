import { afterEach, beforeEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Passo 15 · 02 (docs/specs/passo-15/02-provedores-de-ia.md)
const KEY = 'sk-segredo-de-teste-123';
const closers: (() => Promise<unknown>)[] = [];
let previous: string | undefined;
beforeEach(() => {
  previous = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
});
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  if (previous === undefined) delete process.env.SECRETS_KEY;
  else process.env.SECRETS_KEY = previous;
});

async function fixture(modelFetch?: typeof fetch, providerHub?: unknown) {
  const db = await createTestDb();
  closers.push(() => db.$client.close());
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const eventBus = createMemoryEventBus();
  const queue = new MemoryJobQueue();
  const engine = createEngine({
    db,
    queue,
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const gateway = createToolGateway({ db, queue, events: { publish() {} } });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
    models: {
      decisionFromEnv: 'jev',
      ...(modelFetch ? { fetch: modelFetch } : {}),
      ...(providerHub ? { providerHub: providerHub as never } : {}),
    },
  });
  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  const as = async (role: 'owner' | 'member' | null) => {
    const session = await createTestSession(db);
    if (role)
      await db
        .insert(schema.members)
        .values({ id: newId(), orgId, userId: session.user.id, role });
    return async (method: string, path: string, body?: unknown) => {
      const res = await app.request(`/api/orgs/${orgId}${path}`, {
        method,
        headers: {
          cookie: session.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      expect(text).not.toContain(KEY);
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
  };
  return {
    db,
    orgId,
    owner: await as('owner'),
    member: await as('member'),
    as,
  };
}

it('A9: dono gerencia login por computador, membro vê estado sem código e org alheia não acessa', async () => {
  const machineId = newId();
  const code = {
    url: 'https://auth.openai.com/codex/device',
    userCode: 'ABCD-EFGH',
    expiresAt: '2026-12-27T15:00:00.000Z',
  };
  const login = {
    machineId,
    machineName: 'Notebook',
    online: true,
    codex: true,
    status: 'pending',
    email: null,
    plan: null,
    message: null,
    code,
  };
  let logoutCalls = 0;
  let online = true;
  let logoutOk = true;
  const providerHub = {
    isOnline: () => online,
    codexAvailable: () => true,
    getProviderLogin: () => login,
    startProviderLogin: async () => ({ ok: true, login }),
    cancelProviderLogin: async () => ({ ok: true }),
    logoutProvider: async () => {
      logoutCalls += 1;
      if (!logoutOk) return { ok: false, code: 'logout_failed' as const };
      return {
        ok: true,
        login: { ...login, status: 'disconnected', code: undefined },
      };
    },
  };
  const { owner, member, as, db, orgId } = await fixture(
    undefined,
    providerHub,
  );
  const created = await owner('POST', '/model-providers', {
    name: 'Assinatura ChatGPT',
    kind: 'chatgpt_subscription',
  });
  expect(created.status).toBe(201);
  const providerId = created.body.provider.id as string;
  await db
    .insert(schema.machines)
    .values({ id: machineId, orgId, name: 'Notebook', tokenHash: machineId });
  await db.insert(schema.modelProviderLogins).values({
    providerId,
    machineId,
    orgId,
    status: 'connected',
  });

  const started = await owner(
    'POST',
    `/model-providers/${providerId}/logins/${machineId}`,
  );
  expect(started).toMatchObject({
    status: 200,
    body: { login: { status: 'pending', code } },
  });
  const memberView = await member('GET', '/model-providers');
  expect(memberView.body.providers[0]?.logins[0]).toMatchObject({
    machineId,
    status: 'pending',
  });
  expect(memberView.body.providers[0]?.logins[0]).not.toHaveProperty('code');
  expect(
    (
      await member(
        'DELETE',
        `/model-providers/${providerId}/logins/${machineId}`,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await owner(
        'DELETE',
        `/model-providers/${providerId}/logins/${machineId}`,
      )
    ).status,
  ).toBe(200);
  expect(logoutCalls).toBe(1);
  online = false;
  expect(
    (await owner('DELETE', `/model-providers/${providerId}`)).body.error.code,
  ).toBe('machine_offline');
  online = true;
  logoutOk = false;
  expect(
    (await owner('DELETE', `/model-providers/${providerId}`)).body.error.code,
  ).toBe('logout_failed');
  expect(
    await db
      .select({ id: schema.modelProviders.id })
      .from(schema.modelProviders),
  ).toEqual([{ id: providerId }]);
  expect(logoutCalls).toBe(2);

  // A credencial pode ter ficado no computador sem o servidor saber: com ele no ar, quem confirma é o runner,
  // com o estado atrasado ou ainda sem estado nenhum.
  const calls = logoutCalls;
  for (const lost of [
    () => db.update(schema.modelProviderLogins).set({ status: 'disconnected' }),
    () => db.delete(schema.modelProviderLogins),
  ]) {
    await lost();
    for (const path of [`/logins/${machineId}`, ''])
      expect(
        (await owner('DELETE', `/model-providers/${providerId}${path}`)).body
          .error.code,
      ).toBe('logout_failed');
  }
  expect(logoutCalls).toBe(calls + 4);

  const outside = await as(null);
  expect((await outside('GET', '/model-providers')).status).toBe(403);
  const otherMachineId = newId();
  await db.insert(schema.organizations).values({
    id: 'other-org',
    name: 'Other',
    slug: 'other-org',
  });
  await db.insert(schema.machines).values({
    id: otherMachineId,
    orgId: 'other-org',
    name: 'Outside',
    tokenHash: otherMachineId,
  });
  expect(
    (
      await owner(
        'POST',
        `/model-providers/${providerId}/logins/${otherMachineId}`,
      )
    ).status,
  ).toBe(404);
});

it('A2: dono gerencia, membro só lê e a chave nunca volta', async () => {
  const { owner, member, as } = await fixture();
  const input = { name: 'Claude API', kind: 'anthropic', key: KEY };
  expect((await member('POST', '/model-providers', input)).status).toBe(403);
  const created = await owner('POST', '/model-providers', input);
  expect(created.status).toBe(201);
  const { id } = created.body.provider;
  expect(created.body.provider).toMatchObject({ hasKey: true });

  const list = await member('GET', '/model-providers');
  expect(list.body).toMatchObject({
    providers: [{ id, name: 'Claude API', agentCount: 0 }],
    settings: { agentProviderId: null, decision: { mode: 'env' } },
    decisionFromEnv: 'jev',
  });
  expect((await (await as(null))('GET', '/model-providers')).status).toBe(403);

  const patched = await owner('PATCH', `/model-providers/${id}`, {
    name: 'API',
  });
  expect(patched.body.provider).toMatchObject({ name: 'API', hasKey: true });
  for (const [method, path, body] of [
    ['PATCH', `/model-providers/${id}`, { name: 'X' }],
    ['DELETE', `/model-providers/${id}`, undefined],
    ['POST', '/model-providers/test', { id }],
    ['PATCH', '/model-settings', { agentProviderId: id }],
  ] as const)
    expect((await member(method, path, body)).status).toBe(403);

  const settings = await owner('PATCH', '/model-settings', {
    agentProviderId: id,
    decision: { mode: 'provider', providerId: id, minConfidence: 0.7 },
  });
  expect(settings.body.settings).toMatchObject({
    agentProviderId: id,
    decision: { mode: 'provider', providerId: id, minConfidence: 0.7 },
  });
  expect((await owner('DELETE', `/model-providers/${id}`)).status).toBe(200);
  expect((await owner('GET', '/model-providers')).body.settings).toMatchObject({
    agentProviderId: null,
    decision: { mode: 'env' },
  });
});

it('A3: corpo inválido e regras do cadastro viram 400 e 409 com código', async () => {
  const { owner } = await fixture();
  const post = (body: unknown) => owner('POST', '/model-providers', body);
  expect((await post({ name: 'x', kind: 'codex' })).body.error.code).toBe(
    'invalid_body',
  );
  expect((await post({ name: 'x', kind: 'jev' })).body.error.code).toBe(
    'key_required',
  );
  const ok = { name: 'x', kind: 'jev', key: KEY };
  expect((await post(ok)).status).toBe(201);
  expect(await post(ok)).toMatchObject({
    status: 409,
    body: { error: { code: 'name_taken' } },
  });
  for (const decision of [
    { minConfidence: 2 },
    { timeoutMs: 10 },
    { mode: 'x' },
  ])
    expect((await owner('PATCH', '/model-settings', { decision })).status).toBe(
      400,
    );
});

it('A5: teste de conexão devolve o motivo sem a chave', async () => {
  const { owner } = await fixture(
    (async () =>
      new Response(JSON.stringify({ error: { message: `no ${KEY}` } }), {
        status: 401,
      })) as unknown as typeof fetch,
  );
  const { body, status } = await owner('POST', '/model-providers/test', {
    kind: 'anthropic',
    key: KEY,
  });
  expect(status).toBe(200);
  expect(body.result).toEqual({
    ok: false,
    reason: 'http',
    status: 401,
    detail: 'no [redacted]',
  });
});

it('A6: a rota de agentes aceita e valida o provedor', async () => {
  const { owner } = await fixture();
  const { body } = await owner('POST', '/model-providers', {
    name: 'API',
    kind: 'anthropic',
    key: KEY,
  });
  const agent = {
    handle: 'novo',
    name: 'Novo',
    instructions: '',
    modelProviderMode: 'provider',
  };
  expect(
    (await owner('POST', '/agents', { ...agent, modelProviderId: 'nada' })).body
      .error.code,
  ).toBe('invalid_provider');
  const created = await owner('POST', '/agents', {
    ...agent,
    modelProviderId: body.provider.id,
  });
  expect(created.body.agent.modelProviderId).toBe(body.provider.id);
  const patched = await owner('PATCH', `/agents/${created.body.agent.id}`, {
    modelProviderMode: 'machine',
  });
  expect(patched.body.agent).toMatchObject({
    modelProviderMode: 'machine',
    modelProviderId: null,
  });
});
