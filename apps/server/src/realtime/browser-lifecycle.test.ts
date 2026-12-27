import { afterEach, describe, expect, it } from 'bun:test';
import { type Db, newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createAuth } from '../auth';
import { createTestSession } from '../test-auth';
import { createBrowserRealtime } from './browser';
import { createMemoryEventBus } from './events';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

const fakeSocket = () => {
  const closes: number[] = [];
  return {
    closes,
    send() {},
    close(code?: number) {
      closes.push(code ?? 0);
    },
  };
};
const req = new Request('http://localhost/api/ws?orgId=o1');

describe('ciclo de vida do socket do navegador', () => {
  it('A9: models.updated chega a todos os membros da org sem dados do login', async () => {
    const db = await createTestDb();
    databases.push(db);
    const ownerSession = await createTestSession(db);
    const memberSession = await createTestSession(db);
    const outsiderSession = await createTestSession(db);
    const orgId = newId();
    const outsiderOrgId = newId();
    await db.insert(schema.organizations).values([
      { id: orgId, name: 'Org', slug: orgId },
      { id: outsiderOrgId, name: 'Outside', slug: outsiderOrgId },
    ]);
    await db.insert(schema.members).values([
      {
        id: newId(),
        orgId,
        userId: ownerSession.user.id,
        role: 'owner',
      },
      {
        id: newId(),
        orgId,
        userId: memberSession.user.id,
        role: 'member',
      },
      {
        id: newId(),
        orgId: outsiderOrgId,
        userId: outsiderSession.user.id,
        role: 'owner',
      },
    ]);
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
      engine: {} as never,
      eventBus,
    });
    await realtime.ready;
    const ownerFrames: string[] = [];
    const memberFrames: string[] = [];
    const outsiderFrames: string[] = [];
    const ownerSocket = {
      send: (frame: string) => ownerFrames.push(frame),
      close() {},
    };
    const memberSocket = {
      send: (frame: string) => memberFrames.push(frame),
      close() {},
    };
    const outsiderSocket = {
      send: (frame: string) => outsiderFrames.push(frame),
      close() {},
    };
    for (const [socket, session, targetOrgId] of [
      [ownerSocket, ownerSession, orgId],
      [memberSocket, memberSession, orgId],
      [outsiderSocket, outsiderSession, outsiderOrgId],
    ] as const)
      await realtime.open(
        socket,
        new Request(`http://localhost/api/ws?orgId=${targetOrgId}`, {
          headers: { cookie: session.cookie },
        }),
      );

    await eventBus.publish({ type: 'models.updated', orgId });
    expect(ownerFrames.map((frame) => JSON.parse(frame))).toEqual([
      { type: 'models.updated', orgId },
    ]);
    expect(memberFrames.map((frame) => JSON.parse(frame))).toEqual([
      { type: 'models.updated', orgId },
    ]);
    expect(outsiderFrames).toEqual([]);
    await realtime.closeAll();
  });

  it('erro inesperado no open fecha o socket com 1011 e não o deixa pendente', async () => {
    const auth = {
      api: {
        getSession: async () => {
          throw new Error('sessão quebrou');
        },
      },
    };
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: auth as never,
      engine: {} as never,
    });
    const socket = fakeSocket();
    await rt.open(socket, req);
    expect(socket.closes).toEqual([1011]);
    await rt.closeAll();
    expect(socket.closes).toEqual([1011]);
  });

  it('closeAll fecha também os sockets que ainda estavam autenticando', async () => {
    let release: () => void = () => {};
    const auth = {
      api: {
        getSession: () =>
          new Promise<null>((resolve) => {
            release = () => resolve(null);
          }),
      },
    };
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: auth as never,
      engine: {} as never,
      eventBus: createMemoryEventBus(),
    });
    const socket = fakeSocket();
    const opening = rt.open(socket, req);
    await rt.closeAll();
    expect(socket.closes).toEqual([1001]);
    release();
    await opening;
    expect(socket.closes).toEqual([1001]);
  });

  it('preserva screen.subscribe enviado enquanto o socket ainda autentica', async () => {
    const db = await createTestDb();
    databases.push(db);
    const userId = newId();
    await db.insert(schema.user).values({
      id: userId,
      name: 'Test Member',
      email: `${userId}@example.com`,
    });
    const orgId = newId();
    const memberId = newId();
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Org', slug: orgId });
    await db.insert(schema.members).values({
      id: memberId,
      orgId,
      userId,
      role: 'owner',
    });

    let authStarted!: () => void;
    let releaseAuth!: () => void;
    const started = new Promise<void>((resolve) => {
      authStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseAuth = resolve;
    });
    const subscribed: Array<{ runId: string; memberId: string }> = [];
    const socket = fakeSocket();
    const rt = createBrowserRealtime({
      db,
      auth: {
        api: {
          getSession: async () => {
            authStarted();
            await gate;
            return { user: { id: userId } };
          },
        },
      } as never,
      engine: {} as never,
      eventBus: createMemoryEventBus(),
      screen: {
        subscribe: async (input: { runId: string; memberId: string }) => {
          subscribed.push(input);
          return { ok: true };
        },
      } as never,
    });
    await rt.ready;

    const opening = rt.open(
      socket,
      new Request(`http://localhost/api/ws?orgId=${orgId}`),
    );
    await started;
    await rt.message(
      socket,
      JSON.stringify({ type: 'screen.subscribe', runId: 'r1' }),
    );
    await rt.message(
      socket,
      JSON.stringify({ type: 'screen.subscribe', runId: 'x'.repeat(257) }),
    );
    releaseAuth();
    await opening;

    expect(subscribed).toEqual([
      expect.objectContaining({ runId: 'r1', memberId }),
    ]);
    expect(socket.closes).toEqual([]);
    await rt.closeAll();
  });

  it('channel.members invalida as autorizações em cache do relay de tela', async () => {
    const eventBus = createMemoryEventBus();
    const invalidated: string[] = [];
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: { api: { getSession: async () => null } } as never,
      engine: {} as never,
      eventBus,
      screen: {
        invalidateOrganization: async (orgId: string) => {
          invalidated.push(orgId);
        },
      } as never,
    });
    await rt.ready;
    await eventBus.publish({
      type: 'channel.members',
      orgId: 'o1',
      channelId: 'c1',
    });
    expect(invalidated).toEqual(['o1']);
    await rt.closeAll();
  });
});
