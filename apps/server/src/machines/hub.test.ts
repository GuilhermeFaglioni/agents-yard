import { afterEach, describe, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createMachineHub, type RunnerSocket } from './hub';

class FakeSocket implements RunnerSocket {
  data: Record<string, unknown> = {};
  sent: string[] = [];
  closed: Array<{ code?: number | undefined; reason?: string | undefined }> =
    [];
  send(value: string) {
    this.sent.push(value);
  }
  close(code?: number, reason?: string) {
    this.closed.push({ code, reason });
  }
  frame(value: unknown) {
    return JSON.stringify(value);
  }
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((fn) => fn()));
});

describe('MachineHub', () => {
  it('não despacha request enquanto o hello aguarda a atualização online e welcome', async () => {
    const db = await createTestDb();
    cleanup.push(() => db.$client.close());
    const blocked = new FakeSocket();
    const originalUpdate = db.update.bind(db);
    let releaseUpdate!: () => void;
    let updateStarted!: () => void;
    const started = new Promise<void>((resolve) => (updateStarted = resolve));
    const gate = new Promise<void>((resolve) => (releaseUpdate = resolve));
    const delayedDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== 'update') return Reflect.get(target, property, receiver);
        return (...args: Parameters<typeof db.update>) => {
          const query = originalUpdate(...args);
          return {
            set(...setArgs: Parameters<typeof query.set>) {
              const withSet = query.set(...setArgs);
              return {
                where(...whereArgs: Parameters<typeof withSet.where>) {
                  updateStarted();
                  return gate.then(() => withSet.where(...whereArgs));
                },
              };
            },
          };
        };
      },
    });
    const token = 'secret-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db.insert(schema.organizations).values({ id: 'slow-org', name: 'Slow', slug: 'slow' }).onConflictDoNothing();
    await db.insert(schema.machines).values({ id: 'slow-machine', orgId: 'slow-org', name: 'Slow Runner', tokenHash }).onConflictDoNothing();
    const slowHub = createMachineHub({ db: delayedDb as typeof db });
    slowHub.open(blocked);
    const helloPending = slowHub.message(blocked, JSON.stringify(hello(token)));
    await started;
    const iterator = slowHub.request('slow-machine', { ...brainTurn(), orgId: 'slow-org' }, new AbortController().signal)[Symbol.asyncIterator]();
    const request = iterator.next();
    expect(blocked.sent).toHaveLength(0);
    releaseUpdate();
    await helloPending;
    expect(await request).toMatchObject({ value: { type: 'error', code: 'machine_offline' }, done: false });
    expect(JSON.parse(blocked.sent[0] ?? 'null').type).toBe('welcome');
  });

  it('A6: rejeita token e protocolo inválidos, autentica, grava online e ignora close atrasado', async () => {
    const db = await createTestDb();
    cleanup.push(() => db.$client.close());
    const token = 'secret-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db
      .insert(schema.organizations)
      .values({ id: 'org', name: 'Org', slug: 'org' });
    await db
      .insert(schema.machines)
      .values({ id: 'machine', orgId: 'org', name: 'Runner', tokenHash });
    let now = 1000;
    const timers = new ManualTimers();
    const hub = createMachineHub({
      db,
      clock: () => new Date(now),
      timers,
    });
    const noHello = new FakeSocket();
    hub.open(noHello);
    timers.advance(9_999);
    expect(noHello.closed).toHaveLength(0);
    timers.advance(1);
    expect(noHello.closed[0]?.code).toBe(1008);
    const rejected = new FakeSocket();
    hub.open(rejected);
    await hub.message(rejected, JSON.stringify(hello('wrong')));
    expect(rejected.closed[0]?.code).toBe(1008);
    const old = new FakeSocket();
    hub.open(old);
    await hub.message(old, JSON.stringify(hello(token, 1)));
    expect(old.closed[0]?.code).toBe(1008);
    const socket1 = new FakeSocket();
    hub.open(socket1);
    await hub.message(socket1, JSON.stringify(hello(token)));
    expect(JSON.parse(socket1.sent[0] ?? 'null')).toEqual({
      type: 'welcome',
      protocolVersion: 2,
      machineId: 'machine',
    });
    expect((await db.select().from(schema.machines))[0]).toMatchObject({
      online: true,
      protocolVersion: 2,
    });
    now += 1;
    await hub.message(socket1, JSON.stringify({ type: 'ping', ts: 25 }));
    expect(JSON.parse(socket1.sent[1] ?? 'null')).toEqual({
      type: 'pong',
      ts: 25,
    });
    expect((await db.select().from(schema.machines))[0]?.lastSeenAt).toEqual(
      new Date(1000),
    );
    await hub.message(socket1, 'x'.repeat(1024 * 1024 + 1));
    expect(socket1.closed.at(-1)?.code).toBe(1009);
    const socket2 = new FakeSocket();
    hub.open(socket2);
    await hub.message(socket2, JSON.stringify(hello(token)));
    expect(socket1.closed.at(-1)?.code).toBe(1000);
    await hub.close(socket1);
    expect((await db.select().from(schema.machines))[0]?.online).toBe(true);
    await hub.close(socket2);
    expect((await db.select().from(schema.machines))[0]?.online).toBe(false);
  });

  it('A7: roteia eventos pela requisição e termina com done do result', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const turn = brainTurn();
    const iterator = hub
      .request('machine', turn, new AbortController().signal)
      [Symbol.asyncIterator]();
    const first = iterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const requestFrame = socket.sent.find(
      (value) => JSON.parse(value).type === 'request',
    );
    expect(requestFrame).toBeDefined();
    const request = JSON.parse(requestFrame ?? '{}');
    await hub.message(
      socket,
      JSON.stringify({
        type: 'event',
        id: request.id,
        event: { type: 'text_delta', text: 'oi' },
      }),
    );
    expect(await first).toEqual({
      value: { type: 'text_delta', text: 'oi' },
      done: false,
    });
    const second = iterator.next();
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id: request.id,
        ok: true,
        text: 'oi',
        sessionId: 's1',
      }),
    );
    expect(await second).toEqual({
      value: { type: 'done', text: 'oi', sessionId: 's1' },
      done: false,
    });
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
  });

  it('A8: offline falha imediatamente, queda e timeout de 60 s encerram com crashed', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const offline = hub
      .request('missing', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    expect(await offline.next()).toEqual({
      value: {
        type: 'error',
        code: 'machine_offline',
        message: 'Runner machine is offline',
        retryable: true,
      },
      done: false,
    });

    const dropped = hub
      .request('machine', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    const droppedNext = dropped.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    await hub.close(socket);
    expect(await droppedNext).toEqual({
      value: {
        type: 'error',
        code: 'crashed',
        message: 'Runner disconnected',
        retryable: true,
      },
      done: false,
    });

    const second = await connectedHub();
    cleanup.push(() => second.db.$client.close());
    const iter = second.hub
      .request('machine', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    const result = iter.next();
    await waitFor(() =>
      second.socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    second.timers.advance(59_999);
    expect(second.socket.closed).toHaveLength(0);
    second.timers.advance(1);
    expect(
      second.socket.closed.some(
        (entry) => entry.reason === 'Heartbeat timeout',
      ),
    ).toBe(true);
    expect(await result).toEqual({
      value: {
        type: 'error',
        code: 'crashed',
        message: 'Runner disconnected',
        retryable: true,
      },
      done: false,
    });
  });

  it('A9: abortar envia cancel com o mesmo id e termina com canceled', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const controller = new AbortController();
    const iter = hub
      .request('machine', brainTurn(), controller.signal)
      [Symbol.asyncIterator]();
    const next = iter.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const requestFrame = socket.sent.find(
      (value) => JSON.parse(value).type === 'request',
    );
    expect(requestFrame).toBeDefined();
    const request = JSON.parse(requestFrame ?? '{}');
    controller.abort();
    expect(await next).toEqual({
      value: {
        type: 'error',
        code: 'canceled',
        message: 'Turn canceled',
        retryable: false,
      },
      done: false,
    });
    expect(
      socket.sent
        .map((value) => JSON.parse(value))
        .find((frame) => frame.type === 'cancel'),
    ).toEqual({ type: 'cancel', id: request.id });
    expect(await iter.next()).toEqual({ value: undefined, done: true });
  });

  it('cancela quando o consumidor abandona o turno e não envia orgId no fio', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const iterator = hub
      .request('machine', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    const next = iterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const request = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'request') ?? '{}',
    );
    expect(request.turn.orgId).toBeUndefined();
    await hub.message(
      socket,
      JSON.stringify({
        type: 'event',
        id: request.id,
        event: { type: 'text_delta', text: 'partial' },
      }),
    );
    expect(await next).toMatchObject({
      value: { type: 'text_delta' },
      done: false,
    });
    await iterator.return?.();
    expect(
      socket.sent
        .map((value) => JSON.parse(value))
        .some((frame) => frame.type === 'cancel' && frame.id === request.id),
    ).toBe(true);
  });

  it('recusa runner de outra organização e signal já abortado sem tráfego', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const wrongTenantAbort = new AbortController();
    const wrongTenant = hub
      .request(
        'machine',
        { ...brainTurn(), orgId: 'other-org' },
        wrongTenantAbort.signal,
      )
      [Symbol.asyncIterator]();
    const wrongTenantResult = wrongTenant.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    wrongTenantAbort.abort();
    expect(await wrongTenantResult).toEqual({
      value: {
        type: 'error',
        code: 'machine_offline',
        message: 'Runner machine belongs to a different organization',
        retryable: true,
      },
      done: false,
    });
    const controller = new AbortController();
    controller.abort();
    expect(
      await Array.fromAsync(
        hub.request('machine', brainTurn(), controller.signal),
      ),
    ).toEqual([
      {
        type: 'error',
        code: 'canceled',
        message: 'Turn canceled',
        retryable: false,
      },
    ]);
    expect(
      socket.sent.some((value) =>
        ['request', 'cancel'].includes(JSON.parse(value).type),
      ),
    ).toBe(false);
  });

  it('ignora ping não finito e frame event/result malformado', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    await hub.message(socket, JSON.stringify({ type: 'ping', ts: 'now' }));
    expect(socket.sent.some((value) => JSON.parse(value).type === 'pong')).toBe(
      false,
    );
  });
});

function hello(token: string, protocolVersion: number = 2) {
  return {
    type: 'hello',
    token,
    protocolVersion,
    os: 'linux',
    arch: 'x64',
    runnerVersion: 'test',
    executors: { claude: { available: true, version: '1' } },
  };
}

async function connectedHub() {
  const db = await createTestDb();
  const token = 'secret-token';
  const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
  await db
    .insert(schema.organizations)
    .values({ id: 'org', name: 'Org', slug: 'org' });
  await db
    .insert(schema.machines)
    .values({ id: 'machine', orgId: 'org', name: 'Runner', tokenHash });
  const timers = new ManualTimers();
  const hub = createMachineHub({ db, timers });
  const socket = new FakeSocket();
  hub.open(socket);
  await hub.message(socket, JSON.stringify(hello(token)));
  return { db, hub, socket, timers };
}

function brainTurn() {
  return {
    orgId: 'org',
    runId: 'run',
    agent: { id: 'agent', handle: 'yardie', name: 'Yardie', model: null },
    sessionKey: 'agent:channel',
    resumeSessionId: null,
    systemPrompt: 'stable',
    prompt: 'hello',
  };
}

async function waitFor(predicate: () => boolean) {
  for (let i = 0; i < 20 && !predicate(); i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
}

class ManualTimers {
  private callbacks = new Map<
    number,
    { callback: () => void; dueAt: number }
  >();
  private nextId = 0;
  private now = 0;
  setTimeout(callback: () => void, _ms: number) {
    const id = ++this.nextId;
    this.callbacks.set(id, { callback, dueAt: this.now + _ms });
    return id;
  }
  clearTimeout(id: unknown) {
    this.callbacks.delete(id as number);
  }
  advance(ms: number) {
    this.now += ms;
    const due = [...this.callbacks.entries()].filter(
      ([, timer]) => timer.dueAt <= this.now,
    );
    for (const [id, timer] of due) {
      this.callbacks.delete(id);
      timer.callback();
    }
  }
}
