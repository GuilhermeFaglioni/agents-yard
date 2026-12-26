import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from '@agents-yard/engine';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md): envio e download de anexos.
const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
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
  const engine = createEngine({
    db,
    queue: new MemoryJobQueue(),
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway: {} as never },
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const outsider = await createTestSession(db);
  const orgId = newId();
  const otherOrgId = newId();
  const channelId = newId();
  const ownerMemberId = newId();
  await db.insert(schema.organizations).values([
    { id: orgId, name: 'Org', slug: orgId },
    { id: otherOrgId, name: 'Outra', slug: otherOrgId },
  ]);
  await db
    .insert(schema.members)
    .values({ id: ownerMemberId, orgId, userId: owner.user.id, role: 'owner' });
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'geral' });
  await db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId, channelId, memberId: ownerMemberId });
  const base = `/api/orgs/${orgId}/channels/${channelId}`;
  const upload = (
    files: File[],
    fields: Record<string, string> = {},
    headers: Record<string, string> = {},
  ) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    for (const file of files) form.append('files', file);
    return app.request(`${base}/messages`, {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin: 'http://localhost:3000',
        ...headers,
      },
      body: form,
    });
  };
  return {
    db,
    app,
    owner,
    outsider,
    orgId,
    otherOrgId,
    channelId,
    base,
    upload,
  };
}

// PNG 1×1 e PDF mínimo
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const png = (name = 'planta da área.png') =>
  new File([PNG], name, { type: 'image/png' });
const pdf = () =>
  new File(['%PDF-1.4\nstartxref\n0\n%%EOF'], 'contrato.pdf', {
    type: 'application/pdf',
  });
type Posted = {
  message: {
    id: string;
    body: string;
    attachments?: { id: string; name: string; mediaType: string }[];
  };
};
const code = async (response: Response) => [
  response.status,
  ((await response.json()) as { error: { code: string } }).error.code,
];

it('A2 e A4: multipart cria a mensagem com anexos, lista e não repete', async () => {
  const f = await fixture();
  const first = await f.upload([png(), pdf()], { body: ' ', clientId: 'c1' });
  expect(first.status).toBe(201);
  const { message } = (await first.json()) as Posted;
  expect(message.body).toBe('');
  expect(message.attachments?.map(({ name }) => name)).toEqual([
    'planta da área.png',
    'contrato.pdf',
  ]);
  const again = await f.upload([png(), pdf()], { body: '', clientId: 'c1' });
  expect(again.status).toBe(200);
  expect(((await again.json()) as Posted).message.id).toBe(message.id);
  const page = (await (
    await f.app.request(`${f.base}/messages`, {
      headers: { cookie: f.owner.cookie },
    })
  ).json()) as { messages: Posted['message'][] };
  expect(page.messages).toHaveLength(1);
  expect(page.messages[0]?.attachments).toEqual(message.attachments ?? []);
});

it('A3: recusas têm código próprio, nada é gravado e a origem continua conferida', async () => {
  const f = await fixture();
  const video = new File(['\0\0\0 ftypmp42'], 'v.png', { type: 'image/png' });
  expect(await code(await f.upload([video]))).toEqual([400, 'attachment_type']);
  expect(await code(await f.upload(new Array(6).fill(png())))).toEqual([
    400,
    'attachment_count',
  ]);
  const heavy = new File(
    ['%PDF-1.4', new Uint8Array(10 * 1024 * 1024), 'startxref\n0\n%%EOF'],
    'a.pdf',
  );
  expect(await code(await f.upload([heavy]))).toEqual([
    413,
    'attachment_too_large',
  ]);
  expect(await code(await f.upload([heavy, heavy]))).toEqual([
    413,
    'attachment_total',
  ]);
  expect(await code(await f.upload([], { body: '' }))).toEqual([
    400,
    'invalid_body',
  ]);
  expect(
    await code(await f.upload([png()], {}, { origin: 'https://evil.test' })),
  ).toEqual([403, 'forbidden_origin']);
  expect(await f.db.select().from(schema.messages)).toEqual([]);
});

it('A5: só quem lê o canal baixa, com cabeçalhos seguros', async () => {
  const f = await fixture();
  const { message } = (await (await f.upload([png(), pdf()])).json()) as Posted;
  const [image, document] = message.attachments ?? [];
  const get = (path: string, cookie = f.owner.cookie) =>
    f.app.request(path, { headers: { cookie } });
  const ok = await get(`${f.base}/attachments/${image?.id}`);
  expect(ok.status).toBe(200);
  expect(Buffer.from(await ok.arrayBuffer()).equals(PNG)).toBe(true);
  expect(ok.headers.get('content-type')).toBe('image/png');
  expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
  // o navegador guarda, mas pergunta ao servidor a cada uso
  expect(ok.headers.get('cache-control')).toBe('private, no-cache');
  const again = (cookie: string) =>
    f.app.request(`${f.base}/attachments/${image?.id}`, {
      headers: { cookie, 'if-none-match': ok.headers.get('etag') ?? '' },
    });
  expect((await again(f.owner.cookie)).status).toBe(304);
  expect((await again(f.outsider.cookie)).status).toBe(403);
  expect(ok.headers.get('content-security-policy')).toContain('sandbox');
  expect(ok.headers.get('content-disposition')).toContain(
    'inline; filename="planta da _rea.png"; filename*=UTF-8\'\'planta%20da%20%C3%A1rea.png',
  );
  expect(
    (await get(`${f.base}/attachments/${document?.id}`)).headers.get(
      'content-type',
    ),
  ).toBe('application/pdf');
  expect((await get(`${f.base}/attachments/nada`)).status).toBe(404);
  expect(
    (await get(`${f.base}/attachments/${image?.id}`, f.outsider.cookie)).status,
  ).toBe(403);
  const otherChannel = newId();
  await f.db
    .insert(schema.channels)
    .values({ id: otherChannel, orgId: f.orgId, name: 'outro' });
  const [member] = await f.db.select().from(schema.members);
  await f.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: f.orgId,
    channelId: otherChannel,
    memberId: member?.id ?? '',
  });
  expect(
    (
      await get(
        `/api/orgs/${f.orgId}/channels/${otherChannel}/attachments/${image?.id}`,
      )
    ).status,
  ).toBe(404);
});
