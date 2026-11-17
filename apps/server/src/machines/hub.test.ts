import { afterEach, describe, expect, it } from 'bun:test';
import { createTestDb } from '@agents-yard/db/testing';
import { schema } from '@agents-yard/db';
import { createMachineHub, type RunnerSocket } from './hub';

class FakeSocket implements RunnerSocket {
  data: Record<string, unknown> = {};
  sent: string[] = [];
  closed: Array<{ code?: number; reason?: string }> = [];
  send(value: string) { this.sent.push(value); }
  close(code?: number, reason?: string) { this.closed.push({ code, reason }); }
  frame(value: unknown) { return JSON.stringify(value); }
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(cleanup.splice(0).map((fn) => fn())); });

describe('MachineHub', () => {
  it('A6: rejeita token e protocolo inválidos, autentica, grava online e ignora close atrasado', async () => {
    const db = await createTestDb(); cleanup.push(() => db.$client.close());
    const token = 'secret-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db.insert(schema.organizations).values({ id: 'org', name: 'Org', slug: 'org' });
    await db.insert(schema.machines).values({ id: 'machine', orgId: 'org', name: 'Runner', tokenHash });
    const hub = createMachineHub({ db, clock: () => new Date(1000), timers: fakeTimers() });
    const rejected = new FakeSocket(); hub.open(rejected);
    await hub.message(rejected, JSON.stringify(hello('wrong')));
    expect(rejected.closed[0]?.code).toBe(1008);
    const old = new FakeSocket(); hub.open(old); await hub.message(old, JSON.stringify(hello(token, 1)));
    expect(old.closed[0]?.code).toBe(1008);
    const socket1 = new FakeSocket(); hub.open(socket1); await hub.message(socket1, JSON.stringify(hello(token)));
    expect(JSON.parse(socket1.sent[0]!)).toEqual({ type: 'welcome', protocolVersion: 2, machineId: 'machine' });
    expect((await db.select().from(schema.machines))[0]).toMatchObject({ online: true, protocolVersion: 2 });
    const socket2 = new FakeSocket(); hub.open(socket2); await hub.message(socket2, JSON.stringify(hello(token)));
    expect(socket1.closed[0]?.code).toBe(1000);
    await hub.close(socket1);
    expect((await db.select().from(schema.machines))[0]?.online).toBe(true);
    await hub.close(socket2);
    expect((await db.select().from(schema.machines))[0]?.online).toBe(false);
  });
});

function hello(token: string, protocolVersion: number = 2) {
  return { type: 'hello', token, protocolVersion, os: 'linux', arch: 'x64', runnerVersion: 'test', executors: { claude: { available: true, version: '1' } } };
}

function fakeTimers() {
  return { setTimeout: (_callback: () => void, _ms: number) => 1, clearTimeout: (_id: unknown) => {} };
}
