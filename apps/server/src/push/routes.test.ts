import { afterEach, describe, expect, it } from 'bun:test';
import { createECDH, randomBytes } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from '../app';
import { createAuth } from '../auth';
import { createEngineEvents, createMemoryEventBus } from '../realtime/events';
import { createTestSession } from '../test-auth';
import { isAllowedPushEndpoint, type PushRouteDeps } from './routes';
import { generateVapidKeys, type SendResult } from './webpush';

const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});

const keys = { ...generateVapidKeys(), subject: 'mailto:ops@example.com' };
function browserKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}
const FCM = 'https://fcm.googleapis.com/fcm/send/device-1';

async function fixture(
  opts: { enabled?: boolean; sendResult?: SendResult } = {},
) {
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
  const sent: Array<{ endpoint: string; payload: unknown }> = [];
  const push: PushRouteDeps = {
    config:
      opts.enabled === false
        ? { enabled: false, reason: 'missing' }
        : { enabled: true, keys },
    extraHosts: ['push.example.org'],
    send: async (target, payload) => {
      sent.push({ endpoint: target.endpoint, payload });
      return opts.sendResult ?? { result: 'ok', status: 201 };
    },
  };
  const app = createApp({
    db,
    auth,
    engine: engine as never,
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
    push,
  });
  const ana = await createTestSession(db);
  const bia = await createTestSession(db);
  const outsider = await createTestSession(db);
  const orgId = newId();
  const anaId = newId();
  const biaId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: anaId, orgId, userId: ana.user.id, role: 'owner' },
    { id: biaId, orgId, userId: bia.user.id, role: 'member' },
  ]);
  const call = (
    who: { cookie: string },
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(
      path.startsWith('/api/push') ? path : `/api/orgs/${orgId}${path}`,
      {
        method,
        headers: {
          cookie: who.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
  const subscribe = (
    who: { cookie: string },
    endpoint = FCM,
    extra: Record<string, unknown> = {},
  ) =>
    call(who, 'PUT', '/push/subscription', {
      subscription: { endpoint, keys: browserKeys() },
      locale: 'pt-BR',
      ...extra,
    });
  return {
    db,
    app,
    ana,
    bia,
    outsider,
    orgId,
    anaId,
    biaId,
    call,
    subscribe,
    sent,
  };
}
const DEFAULT_PREFS = {
  approval: true,
  blocked: true,
  done: true,
  whatsapp: true,
  preview: true,
};

describe('rotas de push (spec passo-12/16)', () => {
  it('A8: config diz se o push está ligado e qual a chave pública', async () => {
    const on = await fixture();
    expect(
      await (await on.call(on.ana, 'GET', '/api/push/config')).json(),
    ).toEqual({ enabled: true, publicKey: keys.publicKey });
  });

  it('A8: sem VAPID, config diz desligado e a inscrição responde 503 push_disabled', async () => {
    const off = await fixture({ enabled: false });
    expect(
      await (await off.call(off.ana, 'GET', '/api/push/config')).json(),
    ).toEqual({ enabled: false, publicKey: null });
    const res = await off.subscribe(off.ana);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'push_disabled',
    );
  });

  it('A8: inscreve o dispositivo com padrões, lê e atualiza as preferências', async () => {
    const f = await fixture();
    const created = await f.subscribe(f.ana, FCM, { prefs: { done: false } });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({
      subscription: {
        endpoint: FCM,
        locale: 'pt-BR',
        prefs: { ...DEFAULT_PREFS, done: false },
      },
    });
    const read = await f.call(
      f.ana,
      'GET',
      `/push/subscription?endpoint=${encodeURIComponent(FCM)}`,
    );
    expect(await read.json()).toEqual({
      subscription: {
        endpoint: FCM,
        locale: 'pt-BR',
        prefs: { ...DEFAULT_PREFS, done: false },
      },
    });
    const updated = await f.subscribe(f.ana, FCM, {
      locale: 'en-US',
      prefs: { preview: false },
    });
    expect(await updated.json()).toEqual({
      subscription: {
        endpoint: FCM,
        locale: 'en-US',
        prefs: { ...DEFAULT_PREFS, done: false, preview: false },
      },
    });
    const rows = await f.db.select().from(schema.pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      memberId: f.anaId,
      orgId: f.orgId,
      notifyDone: false,
      showPreview: false,
    });
  });

  it('A8: o mesmo endpoint vindo de outro membro passa a ser dele, com as preferências padrão', async () => {
    const f = await fixture();
    await f.subscribe(f.ana, FCM, { prefs: { approval: false } });
    const res = await f.subscribe(f.bia, FCM);
    expect(await res.json()).toEqual({
      subscription: { endpoint: FCM, locale: 'pt-BR', prefs: DEFAULT_PREFS },
    });
    const rows = await f.db.select().from(schema.pushSubscriptions);
    expect(rows.map((r) => r.memberId)).toEqual([f.biaId]);
    expect(
      (
        await f.call(
          f.ana,
          'GET',
          `/push/subscription?endpoint=${encodeURIComponent(FCM)}`,
        )
      ).status,
    ).toBe(404);
  });

  it('A8: valida endpoint e chaves; fora da org é 403', async () => {
    const f = await fixture();
    for (const endpoint of [
      'http://fcm.googleapis.com/x',
      'https://127.0.0.1/x',
      'https://intranet.local/x',
      'https://evil.example/x',
    ])
      expect([endpoint, (await f.subscribe(f.ana, endpoint)).status]).toEqual([
        endpoint,
        400,
      ]);
    const bad = await f.call(f.ana, 'PUT', '/push/subscription', {
      subscription: { endpoint: FCM, keys: { p256dh: 'abc', auth: 'x' } },
      locale: 'pt-BR',
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe(
      'invalid_subscription',
    );
    expect(
      (
        await f.call(f.ana, 'PUT', '/push/subscription', {
          subscription: { endpoint: FCM, keys: browserKeys() },
          locale: 'fr-FR',
        })
      ).status,
    ).toBe(400);
    expect((await f.subscribe(f.outsider)).status).toBe(403);
    expect(
      (await f.subscribe(f.ana, 'https://push.example.org/wpush/1')).status,
    ).toBe(200);
  });

  it('A8: remover é idempotente e só apaga o dispositivo do próprio membro', async () => {
    const f = await fixture();
    await f.subscribe(f.ana);
    expect(
      (await f.call(f.bia, 'DELETE', '/push/subscription', { endpoint: FCM }))
        .status,
    ).toBe(204);
    expect(await f.db.select().from(schema.pushSubscriptions)).toHaveLength(1);
    expect(
      (await f.call(f.ana, 'DELETE', '/push/subscription', { endpoint: FCM }))
        .status,
    ).toBe(204);
    expect(
      (await f.call(f.ana, 'DELETE', '/push/subscription', { endpoint: FCM }))
        .status,
    ).toBe(204);
    expect(await f.db.select().from(schema.pushSubscriptions)).toHaveLength(0);
  });

  it('A8: teste envia ao próprio dispositivo no idioma dele; sem inscrição é 404', async () => {
    const f = await fixture();
    expect(
      (await f.call(f.ana, 'POST', '/push/test', { endpoint: FCM })).status,
    ).toBe(404);
    await f.subscribe(f.ana, FCM, { locale: 'en-US' });
    const res = await f.call(f.ana, 'POST', '/push/test', { endpoint: FCM });
    expect(res.status).toBe(200);
    expect(f.sent).toEqual([
      {
        endpoint: FCM,
        payload: {
          v: 1,
          kind: 'test',
          tag: 'test',
          url: '/settings?tab=notifications',
          locale: 'en-US',
        },
      },
    ]);
  });

  it('A8: teste com inscrição expirada (410) apaga o dispositivo', async () => {
    const f = await fixture({ sendResult: { result: 'gone', status: 410 } });
    await f.subscribe(f.ana);
    const res = await f.call(f.ana, 'POST', '/push/test', { endpoint: FCM });
    expect(res.status).toBe(410);
    expect(
      await f.db
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, FCM)),
    ).toHaveLength(0);
  });

  it('A8: lista de hosts de push conhecidos (anti-SSRF)', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/a',
      'https://updates.push.services.mozilla.com/wpush/v2/a',
      'https://wns2-par02p.notify.windows.com/w/?token=a',
      'https://web.push.apple.com/abc',
    ])
      expect([ok, isAllowedPushEndpoint(ok, [])]).toEqual([ok, true]);
    for (const bad of [
      'https://fcm.googleapis.com:8443/fcm/send/a',
      'https://user:pw@fcm.googleapis.com/a',
      'https://fcm.googleapis.com.evil.example/a',
      'https://notify.windows.com.evil.example/a',
      'https://[::1]/a',
      'ftp://fcm.googleapis.com/a',
      'nada',
    ])
      expect([bad, isAllowedPushEndpoint(bad, [])]).toEqual([bad, false]);
    expect(
      isAllowedPushEndpoint('https://autopush.minha.casa/w/1', [
        'autopush.minha.casa',
      ]),
    ).toBe(true);
    expect(
      isAllowedPushEndpoint('https://a.minha.casa/w/1', ['*.minha.casa']),
    ).toBe(true);
  });
});
