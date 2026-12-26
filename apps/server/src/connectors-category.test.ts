import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createAuthorizationUrl,
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { decryptSecret } from './secrets';
import { createTestSession } from './test-auth';

// Passo 12 · 18 (GUI-39): catálogo de conectores por categoria.
const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
let previousKey: string | undefined;
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
  if (previousKey === undefined) delete process.env.SECRETS_KEY;
  else process.env.SECRETS_KEY = previousKey;
});

async function fixture() {
  const db = await createTestDb();
  dbs.push(db);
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
  });
  const owner = await createTestSession(db);
  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db
    .insert(schema.members)
    .values({ id: newId(), orgId, userId: owner.user.id, role: 'owner' });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { db, call };
}

type CatalogEntry = {
  key: string;
  category: string;
  source: string;
  setup: string;
  setupNote?: unknown;
};

it('A5: o catálogo devolve categoria, origem e o que falta configurar', async () => {
  previousKey = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 3).toString('base64');
  const { call } = await fixture();
  const res = await call('GET', '/connectors/catalog');
  expect(res.status).toBe(200);
  const { connectors } = (await res.json()) as { connectors: CatalogEntry[] };
  const find = (key: string) => connectors.find((entry) => entry.key === key);
  expect(find('linear-mcp')).toMatchObject({
    category: 'productivity',
    source: 'official',
    setup: 'ready',
  });
  expect(find('google-calendar-mcp')).toMatchObject({
    category: 'calendar',
    setup: 'oauth-app',
  });
  expect(find('hevy-mcp')).toMatchObject({
    category: 'health',
    source: 'community',
    setup: 'credentials',
  });
  expect(find('hevy-mcp')?.setupNote).toBeTruthy();
});

it('instalação de MCP grava nome aceito pelo runner (sem espaço), mantendo o nome legível do catálogo', async () => {
  previousKey = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 4).toString('base64');
  const { db, call } = await fixture();
  const res = await call(
    'POST',
    '/connectors/catalog/google-calendar-mcp/install',
    { oauthClient: { clientId: 'cliente-x', clientSecret: ' segredo-x\n' } },
  );
  expect(res.status).toBe(201);
  const dto = (await res.json()) as { id: string };
  const [row] = await db
    .select()
    .from(schema.mcpServers)
    .where(eq(schema.mcpServers.id, dto.id));
  expect(row?.name).toBe('Google-Agenda');
  // espaço ou quebra de linha colados junto fazem o Google recusar o cliente
  expect(
    decryptSecret<string>(
      row?.oauthClientSecretCiphertext ?? '',
      process.env.SECRETS_KEY,
      {
        orgId: row?.orgId ?? '',
        table: 'mcp_servers',
        recordId: dto.id,
        field: 'oauth_client_secret_ciphertext',
      },
    ),
  ).toBe('segredo-x');
  expect(row?.name).toMatch(/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/);
});
it('A6: preset oauth-app exige client ID próprio e preset comum recusa oauthClient', async () => {
  previousKey = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 4).toString('base64');
  const { db, call } = await fixture();
  const missing = await call(
    'POST',
    '/connectors/catalog/google-calendar-mcp/install',
    {},
  );
  expect(missing.status).toBe(400);
  expect(
    ((await missing.json()) as { error: { code: string } }).error.code,
  ).toBe('oauth_client_required');
  const ok = await call(
    'POST',
    '/connectors/catalog/google-calendar-mcp/install',
    {
      oauthClient: { clientId: 'meu-cliente', clientSecret: 'segredo-oauth' },
    },
  );
  expect(ok.status).toBe(201);
  const dto = (await ok.json()) as { id: string; auth: string };
  expect(dto.auth).toBe('oauth');
  expect(JSON.stringify(dto)).not.toContain('segredo-oauth');
  const [row] = await db
    .select()
    .from(schema.mcpServers)
    .where(eq(schema.mcpServers.id, dto.id));
  expect(row?.oauthClientId).toBe('meu-cliente');
  expect(row?.oauthClientSecretCiphertext).toBeTruthy();
  const wrong = await call('POST', '/connectors/catalog/linear-mcp/install', {
    oauthClient: { clientId: 'x' },
  });
  expect(wrong.status).toBe(400);
  expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe(
    'invalid_body',
  );
});

it('A7: preset local (stdio) grava comando, argumentos e env do preset', async () => {
  previousKey = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 5).toString('base64');
  const { db, call } = await fixture();
  const res = await call('POST', '/connectors/catalog/hevy-mcp/install', {
    secrets: { HEVY_API_KEY: 'chave-hevy' },
  });
  expect(res.status).toBe(201);
  const dto = (await res.json()) as { id: string };
  const [row] = await db
    .select()
    .from(schema.mcpServers)
    .where(eq(schema.mcpServers.id, dto.id));
  expect(row).toMatchObject({
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'hevy-mcp'],
    url: null,
  });
  expect(row?.envCiphertext).toBeTruthy();
  expect(JSON.stringify(dto)).not.toContain('chave-hevy');
});

it('A8: a autorização leva os escopos do preset', async () => {
  const result = await createAuthorizationUrl(
    {
      issuer: 'https://accounts.example.com',
      authorizationEndpoint: 'https://accounts.example.com/authorize',
      tokenEndpoint: 'https://accounts.example.com/token',
    },
    'http://localhost:3000/api/mcp-oauth/callback',
    'state',
    'verifier',
    { clientId: 'meu-cliente' },
    ['scope.a', 'scope.b'],
  );
  const params = new URL(result.url).searchParams;
  expect(params.get('scope')).toBe('scope.a scope.b');
  expect(params.has('access_type')).toBe(false);
});

it('Google: pede acesso prolongado, senão a conexão morre em uma hora', async () => {
  const result = await createAuthorizationUrl(
    {
      issuer: 'https://accounts.google.com',
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
    },
    'http://localhost:3000/api/mcp-oauth/callback',
    'state',
    'verifier',
    { clientId: 'meu-cliente' },
  );
  const params = new URL(result.url).searchParams;
  expect(params.get('access_type')).toBe('offline');
  expect(params.get('prompt')).toBe('consent');
});
