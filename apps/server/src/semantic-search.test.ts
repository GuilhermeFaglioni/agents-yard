import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from '@agents-yard/engine';
import type { Embedder } from '@agents-yard/providers';
import { createApp } from './app';
import { createAuth } from './auth';
import { createTestSession } from './test-auth';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

async function fixture(embedder?: Embedder) {
  const db = await createTestDb();
  databases.push(db);
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const engine = createEngine({
    db,
    queue: new MemoryJobQueue(),
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: { publish() {} },
  });
  const app = createApp({
    db,
    auth,
    engine,
    trustedOrigins: ['http://localhost:3000'],
    ...(embedder ? { embedder } : {}),
  });
  const owner = await createTestSession(db);
  const orgId = newId();
  const memberId = newId();
  const channelId = newId();
  const secretChannelId = newId();
  const agentId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: `org-${orgId}` });
  await db
    .insert(schema.members)
    .values({ id: memberId, orgId, userId: owner.user.id, role: 'owner' });
  await db.insert(schema.channels).values([
    { id: channelId, orgId, name: 'geral' },
    { id: secretChannelId, orgId, name: 'diretoria' },
  ]);
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, memberId });
  await db
    .insert(schema.agents)
    .values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: '',
      brain: 'claude_code',
    });
  const insertMessage = async (body: string, channel: string) => {
    const id = newId();
    await db
      .insert(schema.messages)
      .values({
        id,
        orgId,
        channelId: channel,
        authorKind: 'member',
        authorMemberId: memberId,
        body,
        hop: 0,
      });
    return id;
  };
  return {
    db,
    app,
    owner,
    orgId,
    channelId,
    secretChannelId,
    agentId,
    insertMessage,
  };
}

const get = (app: ReturnType<typeof createApp>, path: string, cookie: string) =>
  app.request(path, { headers: { cookie, origin: 'http://localhost:3000' } });

it('A9: a rota valida q, recusa quem não é da org e devolve só o que a pessoa vê, um resultado por fonte', async () => {
  const f = await fixture();
  const visible = await f.insertMessage(
    `Contrato do fornecedor de energia vence em abril. ${'O contrato do fornecedor precisa de revisão jurídica. '.repeat(30)}`,
    f.channelId,
  );
  const hidden = await f.insertMessage(
    'Contrato do fornecedor: valor sigiloso',
    f.secretChannelId,
  );
  const ruleId = newId();
  await f.db
    .insert(schema.agentRules)
    .values({
      id: ruleId,
      orgId: f.orgId,
      agentId: f.agentId,
      text: 'Contratos de fornecedor sempre passam pelo jurídico',
      source: 'human_message',
    });
  const base = `/api/orgs/${f.orgId}/search/semantic`;

  expect((await get(f.app, `${base}?q=a`, f.owner.cookie)).status).toBe(400);
  expect(
    (await get(f.app, `${base}?q=${'x'.repeat(501)}`, f.owner.cookie)).status,
  ).toBe(400);
  expect(
    (await get(f.app, `${base}?q=contrato&kinds=task`, f.owner.cookie)).status,
  ).toBe(400);
  const stranger = await createTestSession(f.db);
  expect((await get(f.app, `${base}?q=contrato`, stranger.cookie)).status).toBe(
    403,
  );

  const response = await get(
    f.app,
    `${base}?q=${encodeURIComponent('contrato do fornecedor')}`,
    f.owner.cookie,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    embedder: string;
    results: {
      kind: string;
      sourceId: string;
      channelId: string | null;
      snippet: string;
      score: number;
    }[];
  };
  expect(body.embedder).toBe('hash-ngram-v1:256');
  const ids = body.results.map((row) => row.sourceId);
  expect(ids).toEqual(expect.arrayContaining([visible, ruleId]));
  expect(ids).not.toContain(hidden);
  expect(ids.filter((id) => id === visible)).toHaveLength(1);
  expect(body.results.find((row) => row.sourceId === visible)?.channelId).toBe(
    f.channelId,
  );

  const onlyRules = (await (
    await get(
      f.app,
      `${base}?q=${encodeURIComponent('contrato do fornecedor')}&kinds=rule&limit=1`,
      f.owner.cookie,
    )
  ).json()) as { results: { kind: string; sourceId: string }[] };
  expect(onlyRules.results).toEqual([
    expect.objectContaining({ kind: 'rule', sourceId: ruleId }),
  ]);
});

it('A9: embedder fora do ar responde 503 embeddings_unavailable', async () => {
  const f = await fixture({
    id: 'openai:fora:256',
    dimensions: 256,
    local: false,
    async embed() {
      throw new Error('embedding_http_502');
    },
  });
  const response = await get(
    f.app,
    `/api/orgs/${f.orgId}/search/semantic?q=contrato`,
    f.owner.cookie,
  );
  expect(response.status).toBe(503);
  expect(
    ((await response.json()) as { error: { code: string } }).error.code,
  ).toBe('embeddings_unavailable');
});
