import { expect, it } from 'bun:test';
import { createScreenRelay, FRAME_MAX_BASE64 } from './relay';

type Role = { canSee: boolean; isOwner: boolean; isStarter: boolean };
const roles: Record<string, Role> = {
  owner: { canSee: true, isOwner: true, isStarter: false },
  starter: { canSee: true, isOwner: false, isStarter: true },
  peer: { canSee: true, isOwner: false, isStarter: false },
  stranger: { canSee: false, isOwner: false, isStarter: false },
};

class Sock {
  sent: Array<Record<string, unknown>> = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
}

function harness() {
  const toRunner: Array<{ machineId: string; frame: Record<string, unknown> }> =
    [];
  const logs: unknown[][] = [];
  const published: Array<Record<string, unknown>> = [];
  const timers: Array<{
    fn: () => void;
    ms: number;
    id: number;
    cancelled?: boolean;
  }> = [];
  const relay = createScreenRelay({
    sendToRunner: (machineId, frame) => {
      toRunner.push({ machineId, frame: frame as Record<string, unknown> });
    },
    viewer: async (_org, _run, memberId) =>
      roles[memberId] ?? (roles.stranger as Role),
    findSession: async (_org, runId, kind) => ({
      sessionId: `${runId}-${kind}`,
      machineId: 'm1',
    }),
    publish: async (e) => {
      published.push(e as never);
    },
    log: (...args) => {
      logs.push(args);
    },
    setTimeout: (fn, ms) => {
      const t = { fn, ms, id: timers.length };
      timers.push(t);
      return t.id;
    },
    clearTimeout: (id) => {
      const t = timers[id as number];
      if (t) t.cancelled = true;
    },
  });
  return { relay, toRunner, logs, published, timers };
}
const frame = (
  kind: 'browser' | 'desktop',
  extra: Record<string, unknown> = {},
) => ({
  type: 'screen.frame',
  runId: 'r1',
  sessionKind: kind,
  seq: 1,
  ts: 1,
  width: 10,
  height: 10,
  mime: 'image/jpeg',
  data: 'AAAA',
  ...extra,
});
const ctx = { orgId: 'o1', machineId: 'm1' };

it('A27: frames de desktop só vão a dono, quem iniciou e controlador; navegador a quem vê a conversa', async () => {
  const { relay } = harness();
  const socks = Object.fromEntries(
    ['owner', 'starter', 'peer', 'stranger'].map((m) => [m, new Sock()]),
  );
  for (const [m, s] of Object.entries(socks))
    await relay.subscribe({ orgId: 'o1', runId: 'r1', memberId: m, socket: s });
  await relay.onFrame(ctx, frame('desktop'));
  await relay.onFrame(ctx, frame('browser'));
  const kinds = (m: string) =>
    (socks[m] as Sock).sent
      .filter((x) => x.type === 'screen.frame')
      .map((x) => x.sessionKind);
  expect(kinds('owner')).toEqual(['desktop', 'browser']);
  expect(kinds('starter')).toEqual(['desktop', 'browser']);
  expect(kinds('peer')).toEqual(['browser']);
  expect(kinds('stranger')).toEqual([]);
  // controlador atual passa a ver o desktop
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });
  expect(
    (socks.peer as Sock).sent.some((x) => x.sessionKind === 'desktop'),
  ).toBe(false);
});

it('A27: marcador sensitive_focus vai a todos menos ao controlador, que continua vendo a tela', async () => {
  const { relay } = harness();
  const owner = new Sock();
  const starter = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'starter',
    socket: starter,
  });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'starter',
  });
  await relay.onFrame(ctx, {
    type: 'screen.frame',
    runId: 'r1',
    sessionKind: 'browser',
    seq: 2,
    ts: 2,
    width: 0,
    height: 0,
    mime: 'image/jpeg',
    placeholder: 'sensitive_focus',
  });
  const last = (s: Sock) =>
    s.sent.filter((x) => x.type === 'screen.frame').at(-1);
  expect(last(owner)).toMatchObject({ placeholder: 'sensitive_focus' });
  expect(last(owner)?.data).toBeUndefined();
  expect(last(starter)).toBeUndefined(); // o controlador não recebe o marcador; recebe a imagem real
  await relay.onFrame(ctx, frame('browser', { seq: 3 }));
  expect(last(starter)).toMatchObject({ data: 'AAAA' });
});

it('R8: descarta frame acima de 273068 caracteres, máx. 4 espectadores, watch por contagem', async () => {
  const { relay, toRunner, logs } = harness();
  expect(FRAME_MAX_BASE64).toBe(273068);
  const sockets = [0, 1, 2, 3, 4].map(() => new Sock());
  const results = [];
  for (const s of sockets)
    results.push(
      await relay.subscribe({
        orgId: 'o1',
        runId: 'r1',
        memberId: 'owner',
        socket: s,
      }),
    );
  expect(results.map((r) => r.ok)).toEqual([true, true, true, true, false]);
  expect(results[4]).toMatchObject({ ok: false, code: 'viewer_limit' });
  const watch = toRunner.filter((x) => x.frame.type === 'screen.watch');
  expect(
    watch.filter(
      (w) => w.frame.watching === true && w.frame.sessionKind === 'browser',
    ),
  ).toHaveLength(1);
  await relay.onFrame(
    ctx,
    frame('browser', { data: 'A'.repeat(FRAME_MAX_BASE64 + 1) }),
  );
  expect(
    (sockets[0] as Sock).sent.filter((x) => x.type === 'screen.frame'),
  ).toHaveLength(0);
  expect(logs.some((l) => l[0] === 'screen_frame_dropped')).toBe(true);
  for (const s of sockets.slice(0, 4)) relay.unsubscribe(s);
  expect(
    toRunner.filter(
      (x) =>
        x.frame.type === 'screen.watch' &&
        x.frame.watching === false &&
        x.frame.sessionKind === 'browser',
    ),
  ).toHaveLength(1);
});

it('R8: assumir/devolver só dono ou iniciador, um controlador por sessão e devolução automática após 30 s', async () => {
  const { relay, toRunner, published, timers } = harness();
  await expect(
    relay.take({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'peer',
    }),
  ).rejects.toMatchObject({ code: 'not_owner_or_starter' });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'starter',
  });
  expect(toRunner.at(-1)).toMatchObject({
    frame: {
      type: 'screen.control',
      runId: 'r1',
      sessionId: 'r1-browser',
      action: 'take',
      memberId: 'starter',
    },
  });
  await expect(
    relay.take({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
    }),
  ).rejects.toMatchObject({ code: 'screen_control_taken' });
  // por sessão: o desktop do mesmo run é independente
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });
  expect(published.at(-1)).toMatchObject({
    type: 'screen.control.changed',
    sessionId: 'r1-desktop',
    controlledBy: 'owner',
  });
  expect(relay.controllerOf('r1-browser')).toBe('starter');
  const sock = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'starter',
    socket: sock,
  });
  relay.socketClosed(sock);
  const timer = timers.at(-1);
  expect(timer?.ms).toBe(30_000);
  timer?.fn();
  await Promise.resolve();
  expect(relay.controllerOf('r1-browser')).toBeNull();
  expect(
    toRunner.some(
      (x) =>
        x.frame.type === 'screen.control' &&
        x.frame.action === 'release' &&
        x.frame.sessionId === 'r1-browser',
    ),
  ).toBe(true);
  expect(
    published.some(
      (e) =>
        e.type === 'screen.control.changed' &&
        e.controlledBy === null &&
        e.auto === true,
    ),
  ).toBe(true);
  await expect(
    relay.release({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-desktop',
      memberId: 'peer',
    }),
  ).rejects.toMatchObject({ code: 'not_owner_or_starter' });
  await relay.release({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });
  expect(relay.controllerOf('r1-desktop')).toBeNull();
});

it('A28: screen.input só com controle e nunca registra, publica nem persiste text/key', async () => {
  const { relay, toRunner, logs, published } = harness();
  const SECRET = 'senha-super-secreta-123';
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
      input: { kind: 'text', text: SECRET },
    }),
  ).rejects.toMatchObject({ code: 'no_control' });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
  });
  await relay.input({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
    input: { kind: 'text', text: SECRET },
  });
  await relay.input({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
    input: { kind: 'key', key: 'Enter' },
  });
  expect(
    toRunner.filter((x) => x.frame.type === 'screen.input').map((x) => x.frame),
  ).toEqual([
    { type: 'screen.input', runId: 'r1', kind: 'text', text: SECRET },
    { type: 'screen.input', runId: 'r1', kind: 'key', key: 'Enter' },
  ]);
  // outro membro não injeta input
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'starter',
      input: { kind: 'text', text: SECRET },
    }),
  ).rejects.toMatchObject({ code: 'no_control' });
  // validação inválida: registra só kind e tamanho
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
      input: { kind: 'text', text: SECRET, bogus: 1 } as never,
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  const dump = JSON.stringify([logs, published]);
  expect(dump).not.toContain(SECRET);
  expect(dump).not.toContain('Enter');
  expect(
    logs.some(
      (l) =>
        JSON.stringify(l).includes('invalid_input') &&
        JSON.stringify(l).includes('"kind":"text"'),
    ),
  ).toBe(true);
});
