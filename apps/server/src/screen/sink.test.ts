import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createScreenService } from '@agents-yard/engine';
import { createScreenSink } from './sink';

const dbs: Array<{ $client: { close(): Promise<void> } }> = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});
const jpg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff]),
  Buffer.from('x'),
]).toString('base64');

async function setup() {
  const db = await createTestDb();
  dbs.push(db);
  const orgId = newId();
  const m1 = newId();
  const m2 = newId();
  const agentId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'O', slug: orgId });
  await db.insert(schema.machines).values([
    { id: m1, orgId, name: 'a', tokenHash: m1 },
    { id: m2, orgId, name: 'b', tokenHash: m2 },
  ]);
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Y',
    handle: 'yy',
    instructions: '',
    brain: 'claude_code',
    machineId: m1,
  });
  await db.insert(schema.channels).values({ id: 'c1', orgId, name: 'geral' });
  const run = async (id: string) => {
    await db.insert(schema.messages).values({
      id: `msg-${id}`,
      orgId,
      channelId: 'c1',
      authorKind: 'system',
      body: 'x',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id,
      orgId,
      agentId,
      channelId: 'c1',
      triggerMessageId: `msg-${id}`,
      status: 'running',
      hop: 0,
      turnSeq: 1,
      transcript: {},
    });
  };
  await run('runA');
  const registered: Array<[string, string, string]> = [];
  const published: Array<{
    type: string;
    orgId: string;
    event: Record<string, unknown>;
  }> = [];
  const service = createScreenService({
    db,
    evidence: { dir: '/e', write: async () => {} },
  });
  const sink = createScreenSink({
    db,
    service,
    relay: {
      registerSession: (
        _o: string,
        runId: string,
        kind: string,
        ref: { sessionId: string },
      ) => void registered.push([runId, kind, ref.sessionId]),
      onFrame: async () => {},
      sessionEnded() {},
    } as never,
    gateway: { denyScreenApprovals: async () => 0 },
    publish: async (event) => {
      published.push(event as never);
    },
  });
  return {
    db,
    orgId,
    m1,
    m2,
    agentId,
    run,
    sink,
    registered,
    service,
    published,
  };
}

it('A3b/rev 1: screen.started de outra execução do mesmo agente não registra a sessão alheia', async () => {
  const f = await setup();
  const ctx = { orgId: f.orgId, machineId: f.m1 };
  await f.sink.started(ctx, {
    runId: 'runA',
    agentId: f.agentId,
    startedAt: 'x',
  });
  expect(f.registered).toHaveLength(1);
  await f.run('runB');
  await f.sink.started(ctx, {
    runId: 'runB',
    agentId: f.agentId,
    startedAt: 'x',
  });
  expect(f.registered).toHaveLength(1);
  expect(f.registered.every(([run]) => run === 'runA')).toBe(true);
  const sessions = await f.db.select().from(schema.screenSessions);
  expect(sessions).toHaveLength(1);
  expect(sessions[0]?.runId).toBe('runA');
});

it('rev 19: evidence.upload de outra máquina é recusado', async () => {
  const f = await setup();
  const frame = {
    runId: 'runA',
    seq: 1,
    kind: 'browser' as const,
    mime: 'image/jpeg',
    data: jpg,
  };
  expect(
    await f.sink.evidenceUpload({ orgId: f.orgId, machineId: f.m2 }, frame),
  ).toMatchObject({ ok: false });
  expect(
    await f.sink.evidenceUpload({ orgId: f.orgId, machineId: f.m1 }, frame),
  ).toMatchObject({ ok: true });
});

it('rev final: capacidades reavaliadas pelo runner são publicadas para a organização', async () => {
  const f = await setup();
  await f.sink.permissions(
    { orgId: f.orgId, machineId: f.m1 },
    { accessibility: 'denied', screenRecording: 'granted' },
  );
  expect(f.published).toEqual([
    {
      type: 'screen.event',
      orgId: f.orgId,
      event: {
        type: 'screen.permissions.changed',
        orgId: f.orgId,
        machineId: f.m1,
      },
    },
  ]);
});
