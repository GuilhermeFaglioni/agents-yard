import { afterEach, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
import { createMachineHub, type RunnerSocket } from './hub';

class FakeSocket implements RunnerSocket {
  data: Record<string, unknown> = {};
  sent: Array<Record<string, unknown>> = [];
  closed: Array<number | undefined> = [];
  send(value: string) {
    this.sent.push(JSON.parse(value));
  }
  close(code?: number) {
    this.closed.push(code);
  }
}
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((fn) => fn()));
});
const caps = {
  browser: { installed: true, version: '1.57.0' },
  desktop: {
    platform: 'darwin',
    supported: true,
    hostApp: 'Terminal',
    accessibility: 'granted',
    screenRecording: 'denied',
  },
};
const hello = (token: string, extra: Record<string, unknown> = {}) => ({
  type: 'hello',
  token,
  protocolVersion: 13,
  os: 'darwin',
  arch: 'arm64',
  runnerVersion: 't',
  executors: { claude: { available: true, version: '1' } },
  capabilities: caps,
  ...extra,
});
const waitFor = async (p: () => boolean) => {
  for (let i = 0; i < 50 && !p(); i++)
    await new Promise((r) => setTimeout(r, 0));
};

async function setup() {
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
  const calls: Array<[string, unknown, unknown]> = [];
  const screen = {
    started: async (c: unknown, f: unknown) =>
      void calls.push(['started', c, f]),
    ended: async (c: unknown, f: unknown) => void calls.push(['ended', c, f]),
    frame: async (c: unknown, f: unknown) => void calls.push(['frame', c, f]),
    tabs: async (c: unknown, f: unknown) => void calls.push(['tabs', c, f]),
    navResult: async (c: unknown, f: unknown) =>
      void calls.push(['navResult', c, f]),
    controlAck: async (c: unknown, f: unknown) =>
      void calls.push(['controlAck', c, f]),
    permissions: async (c: unknown, f: unknown) =>
      void calls.push(['permissions', c, f]),
    profileDeleted: async (c: unknown, f: unknown) =>
      void calls.push(['profileDeleted', c, f]),
    evidenceUpload: async (c: unknown, f: unknown) => {
      calls.push(['evidence', c, f]);
      return { evidenceId: 'ev-1', ok: true };
    },
  };
  const hub = createMachineHub({ db, screen });
  const socket = new FakeSocket();
  hub.open(socket);
  await hub.message(socket, JSON.stringify(hello(token)));
  return { db, hub, socket, calls, token };
}

it('A20: v10 e hello sem capabilities fecham com 1008; v11 com capabilities é aceito e persistido', async () => {
  const { db, hub, socket, token } = await setup();
  expect(socket.closed).toEqual([]);
  expect(socket.sent[0]).toMatchObject({
    type: 'welcome',
    protocolVersion: 13,
  });
  const [m] = await db
    .select()
    .from(schema.machines)
    .where(eq(schema.machines.id, 'machine'));
  expect(m?.protocolVersion).toBe(13);
  expect(m?.capabilities).toMatchObject({
    browser: { installed: true },
    desktop: { platform: 'darwin', screenRecording: 'denied' },
  });
  const v10 = new FakeSocket();
  hub.open(v10);
  await hub.message(v10, JSON.stringify(hello(token, { protocolVersion: 10 })));
  expect(v10.closed).toEqual([1008]);
  const { capabilities: _c, ...noCaps } = hello(token);
  const nocaps = new FakeSocket();
  hub.open(nocaps);
  await hub.message(nocaps, JSON.stringify(noCaps));
  expect(nocaps.closed).toEqual([1008]);
  const badCaps = new FakeSocket();
  hub.open(badCaps);
  await hub.message(
    badCaps,
    JSON.stringify(
      hello(token, {
        capabilities: { browser: { installed: 'yes' }, desktop: caps.desktop },
      }),
    ),
  );
  expect(badCaps.closed).toEqual([1008]);
});

it('A21: o turno sempre vai com browser e desktop (desligados quando ausentes)', async () => {
  const { hub, socket } = await setup();
  const turn = {
    orgId: 'org',
    runId: 'run',
    agent: { id: 'a', handle: 'y', name: 'Y', model: null, effort: null },
    sessionKey: 'k',
    resumeSessionId: null,
    systemPrompt: 's',
    prompt: 'p',
    toolToken: 'tok',
    cwd: 'orgs/org/agents/a',
  };
  const it1 = hub
    .request('machine', turn as never, new AbortController().signal)
    [Symbol.asyncIterator]();
  void it1.next();
  await waitFor(() => socket.sent.some((f) => f.type === 'request'));
  const sent = socket.sent.find((f) => f.type === 'request') as {
    turn: Record<string, unknown>;
  };
  expect(sent.turn.browser).toEqual({ enabled: false, domains: [] });
  expect(sent.turn.desktop).toEqual({ enabled: false, apps: [] });
  const withCfg = {
    ...turn,
    runId: 'run2',
    browser: {
      enabled: true,
      domains: [{ domain: 'a.com', freeActions: false }],
      approvedDomains: ['b.a.com'],
    },
    desktop: { enabled: false, apps: [] },
  };
  const it2 = hub
    .request('machine', withCfg as never, new AbortController().signal)
    [Symbol.asyncIterator]();
  void it2.next();
  await waitFor(
    () => socket.sent.filter((f) => f.type === 'request').length === 2,
  );
  const second = socket.sent.filter((f) => f.type === 'request')[1] as {
    turn: { browser: unknown };
  };
  expect(second.turn.browser).toMatchObject({
    enabled: true,
    approvedDomains: ['b.a.com'],
  });
});

it('A33c: screen.started chega ao serviço com org e máquina autenticadas; frames inválidos são ignorados', async () => {
  const { hub, socket, calls } = await setup();
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.started',
      runId: 'r1',
      agentId: 'a1',
      sessionKind: 'browser',
      startedAt: '2026-12-01T12:00:00Z',
    }),
  );
  expect(calls).toEqual([
    [
      'started',
      { orgId: 'org', machineId: 'machine' },
      { runId: 'r1', agentId: 'a1', startedAt: '2026-12-01T12:00:00Z' },
    ],
  ]);
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.started',
      runId: 'r1',
      agentId: 'a1',
      sessionKind: 'desktop',
      startedAt: 'x',
    }),
  );
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.started',
      runId: 'r1',
      agentId: 'a1',
      sessionKind: 'browser',
      startedAt: 'x',
      orgId: 'evil',
    }),
  );
  expect(calls).toHaveLength(1);
});

it('R15: screen.frame, screen.ended, control.ack e permissions seguem para o serviço; limites de frame', async () => {
  const { hub, socket, calls, db } = await setup();
  const frame = {
    type: 'screen.frame',
    runId: 'r1',
    sessionKind: 'desktop',
    seq: 1,
    ts: 1,
    width: 10,
    height: 10,
    mime: 'image/jpeg',
    data: 'AAAA',
  };
  await hub.message(socket, JSON.stringify(frame));
  await hub.message(
    socket,
    JSON.stringify({ ...frame, data: 'A'.repeat(273069) }),
  );
  await hub.message(
    socket,
    JSON.stringify({
      ...frame,
      data: undefined,
      placeholder: 'sensitive_focus',
    }),
  );
  await hub.message(socket, JSON.stringify({ ...frame, placeholder: 'other' }));
  await hub.message(
    socket,
    JSON.stringify({ ...frame, placeholder: 'sensitive_focus' }),
  ); // data + placeholder
  expect(calls.filter((c) => c[0] === 'frame')).toHaveLength(2);
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.ended',
      runId: 'r1',
      sessionKind: 'desktop',
      reason: 'expired',
      endedAt: '2026-12-01T12:15:00Z',
    }),
  );
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.ended',
      runId: 'r1',
      sessionKind: 'desktop',
      reason: 'runner_lost',
      endedAt: 'x',
    }),
  );
  expect(calls.filter((c) => c[0] === 'ended')).toHaveLength(1);
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.control.ack',
      runId: 'r1',
      action: 'take',
      ok: false,
      code: 'human_control',
    }),
  );
  expect(calls.filter((c) => c[0] === 'controlAck')).toHaveLength(1);
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.permissions',
      accessibility: 'granted',
      screenRecording: 'granted',
    }),
  );
  expect(calls.filter((c) => c[0] === 'permissions')).toHaveLength(1);
  const [m] = await db.select().from(schema.machines);
  expect(
    (m?.capabilities as { desktop: { screenRecording: string } } | undefined)
      ?.desktop.screenRecording,
  ).toBe('granted');
});

it('A3/A4: o hub valida screen.tabs e screen.nav.result antes de passar ao relay', async () => {
  const { hub, socket, calls } = await setup();
  const tabs = {
    type: 'screen.tabs',
    runId: 'r1',
    sessionKind: 'browser',
    tabs: [
      {
        id: 'tab-1',
        url: 'https://example.com',
        title: 'Example',
        active: true,
      },
    ],
  };
  await hub.message(socket, JSON.stringify(tabs));
  await hub.message(
    socket,
    JSON.stringify({
      ...tabs,
      tabs: [{ ...tabs.tabs[0], title: 'x'.repeat(201) }],
    }),
  );
  await hub.message(
    socket,
    JSON.stringify({
      type: 'screen.nav.result',
      runId: 'r1',
      controlEpoch: 1,
      requestId: 'nav-1',
      ok: false,
      code: 'domain_not_allowed',
    }),
  );
  expect(calls.filter((c) => c[0] === 'tabs')).toEqual([
    ['tabs', { orgId: 'org', machineId: 'machine' }, tabs],
  ]);
  expect(calls.filter((c) => c[0] === 'navResult')).toEqual([
    [
      'navResult',
      { orgId: 'org', machineId: 'machine' },
      {
        type: 'screen.nav.result',
        runId: 'r1',
        controlEpoch: 1,
        requestId: 'nav-1',
        ok: false,
        code: 'domain_not_allowed',
      },
    ],
  ]);
});

it('rev final: capabilities.updated do runner atualiza a máquina e publica a nova permissão', async () => {
  const { hub, socket, calls, db } = await setup();
  const updated = {
    browser: { installed: false },
    desktop: {
      platform: 'darwin',
      supported: true,
      hostApp: 'Agents Yard',
      accessibility: 'denied',
      screenRecording: 'granted',
    },
  };
  await hub.message(
    socket,
    JSON.stringify({ type: 'capabilities.updated', capabilities: updated }),
  );
  const [machine] = await db
    .select()
    .from(schema.machines)
    .where(eq(schema.machines.id, 'machine'));
  expect(machine?.capabilities).toEqual(updated);
  expect(calls).toContainEqual([
    'permissions',
    { orgId: 'org', machineId: 'machine' },
    { accessibility: 'denied', screenRecording: 'granted' },
  ]);
});

it('A33: evidence.upload devolve evidence.stored com o kind; acima de 1 MiB é recusado sem chamar o serviço', async () => {
  const { hub, socket, calls } = await setup();
  const up = {
    type: 'evidence.upload',
    runId: 'r1',
    seq: 3,
    kind: 'browser',
    mime: 'image/jpeg',
    data: Buffer.from('x').toString('base64'),
  };
  await hub.message(socket, JSON.stringify(up));
  await waitFor(() => socket.sent.some((f) => f.type === 'evidence.stored'));
  expect(socket.sent.find((f) => f.type === 'evidence.stored')).toEqual({
    type: 'evidence.stored',
    runId: 'r1',
    seq: 3,
    kind: 'browser',
    evidenceId: 'ev-1',
    ok: true,
  });
  const huge = {
    ...up,
    seq: 4,
    data: Buffer.alloc(1024 * 1024 + 1).toString('base64'),
  };
  await hub.message(socket, JSON.stringify(huge));
  await waitFor(
    () => socket.sent.filter((f) => f.type === 'evidence.stored').length === 2,
  );
  expect(
    socket.sent.filter((f) => f.type === 'evidence.stored')[1],
  ).toMatchObject({
    seq: 4,
    kind: 'browser',
    ok: false,
    code: 'evidence_limit',
  });
  expect(calls.filter((c) => c[0] === 'evidence')).toHaveLength(1);
});

it('R15: sendToMachine entrega frames do servidor e deleteBrowserProfile correlaciona o requestId', async () => {
  const { hub, socket } = await setup();
  expect(
    hub.sendToMachine('machine', {
      type: 'screen.stop',
      runId: 'r1',
      sessionKind: 'browser',
      reason: 'stopped_by_user',
    }),
  ).toBe(true);
  expect(socket.sent.at(-1)).toMatchObject({ type: 'screen.stop' });
  expect(hub.sendToMachine('ausente', { type: 'screen.stop' })).toBe(false);
  expect(hub.isOnline('machine')).toBe(true);
  const pending = hub.deleteBrowserProfile('machine', 'agent-1');
  await waitFor(() =>
    socket.sent.some((f) => f.type === 'browser.profile.delete'),
  );
  const req = socket.sent.find((f) => f.type === 'browser.profile.delete') as {
    requestId: string;
    agentId: string;
  };
  expect(req.agentId).toBe('agent-1');
  await hub.message(
    socket,
    JSON.stringify({
      type: 'browser.profile.deleted',
      requestId: req.requestId,
      ok: true,
    }),
  );
  await expect(pending).resolves.toEqual({ ok: true });
});
