import { expect, it } from 'bun:test';
import { createScreenRelay, FRAME_MAX_BASE64 } from './relay';

type Role = { canSee: boolean; isOwner: boolean; isStarter: boolean };
const roles: Record<string, Role> = {
  owner: { canSee: true, isOwner: true, isStarter: false },
  starter: { canSee: true, isOwner: false, isStarter: true },
  peer: { canSee: true, isOwner: false, isStarter: false },
  stranger: { canSee: false, isOwner: false, isStarter: false },
  ...Object.fromEntries(
    ['v1', 'v2', 'v3', 'v4', 'v5'].map((m) => [
      m,
      { canSee: true, isOwner: true, isStarter: false },
    ]),
  ),
};

class Sock {
  sent: Array<Record<string, unknown>> = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
}

function harness() {
  const currentRoles = { ...roles };
  let currentTime = 0;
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
      currentRoles[memberId] ?? (currentRoles.stranger as Role),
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
    now: () => currentTime,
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
  return {
    relay,
    toRunner,
    logs,
    published,
    timers,
    currentRoles,
    advance: (ms: number) => {
      currentTime += ms;
    },
  };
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
        memberId: `v${sockets.indexOf(s) + 1}`,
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

it('R8: uma sessão criada depois da inscrição passa a receber screen.watch', async () => {
  const toRunner: Array<{ machineId: string; frame: Record<string, unknown> }> =
    [];
  const relay = createScreenRelay({
    sendToRunner: (machineId, frame) => {
      toRunner.push({ machineId, frame });
    },
    viewer: async () => ({ canSee: true, isOwner: true, isStarter: false }),
    findSession: async () => null,
    publish: async () => {},
  });
  const socket = new Sock();

  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket,
  });
  expect(toRunner).toHaveLength(0);

  // A execução abre o browser via mcp.call depois que a aba Tela já se inscreveu.
  relay.registerSession('o1', 'r1', 'browser', {
    sessionId: 'session-r1-browser',
    machineId: 'm1',
  });

  expect(toRunner).toEqual([
    {
      machineId: 'm1',
      frame: {
        type: 'screen.watch',
        runId: 'r1',
        sessionKind: 'browser',
        watching: true,
      },
    },
  ]);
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
  const timer = timers[0]; // armado no take do starter, que não tinha WebSocket
  expect(timer?.ms).toBe(30_000);
  timer?.fn();
  await new Promise((r) => setTimeout(r, 0));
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
    {
      type: 'screen.input',
      runId: 'r1',
      sessionKind: 'browser',
      controlEpoch: 1,
      kind: 'text',
      text: SECRET,
    },
    {
      type: 'screen.input',
      runId: 'r1',
      sessionKind: 'browser',
      controlEpoch: 1,
      kind: 'key',
      key: 'Enter',
    },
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

it('A3: repassa screen.tabs aos viewers e entrega o último ao novo inscrito', async () => {
  const { relay, currentRoles } = harness();
  currentRoles.late = { canSee: true, isOwner: false, isStarter: false };
  const owner = new Sock();
  const peer = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'peer',
    socket: peer,
  });
  const tabs = {
    type: 'screen.tabs',
    runId: 'r1',
    sessionKind: 'browser' as const,
    tabs: [
      {
        id: 'tab-1',
        url: 'https://example.com',
        title: 'Example',
        active: true,
      },
    ],
  };
  await relay.onTabs(ctx, tabs);
  expect(owner.sent).toContainEqual(tabs);
  expect(peer.sent).toContainEqual(tabs);
  const late = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'late',
    socket: late,
  });
  expect(late.sent).toContainEqual(tabs);
});

it('A3: descarta screen.tabs quando a sessão termina durante a resolução', async () => {
  const { relay } = harness();
  const owner = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  const tabs = {
    type: 'screen.tabs',
    runId: 'r1',
    sessionKind: 'browser' as const,
    tabs: [],
  };
  const pending = relay.onTabs(ctx, tabs);
  relay.sessionEnded('r1', 'browser');
  await pending;
  expect(owner.sent).not.toContainEqual(tabs);
});

it('A3: uma resolução atrasada não ressuscita nem armazena abas de sessão encerrada', async () => {
  const { currentRoles } = harness();
  let finishLookup:
    | ((value: { sessionId: string; machineId: string } | null) => void)
    | undefined;
  let lookups = 0;
  const delayed = createScreenRelay({
    sendToRunner: () => {},
    viewer: async (_org, _run, memberId) =>
      currentRoles[memberId] ?? currentRoles.stranger!,
    findSession: async (_org, _run, kind) => {
      if (kind !== 'browser') return null;
      lookups++;
      if (lookups > 1) return null;
      return new Promise((resolve) => {
        finishLookup = resolve;
      });
    },
    publish: async () => {},
  });
  const tabs = {
    type: 'screen.tabs',
    runId: 'r1',
    sessionKind: 'browser' as const,
    tabs: [],
  };
  const pending = delayed.onTabs(ctx, tabs);
  await Promise.resolve();
  delayed.sessionEnded('r1', 'browser');
  finishLookup?.({ sessionId: 'old-session', machineId: 'm1' });
  await pending;
  const late = new Sock();
  await delayed.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: late,
  });
  expect(late.sent).not.toContainEqual(tabs);
});

it('A4: nav só entra pelo controlador e screen.nav.result só volta para ele', async () => {
  const { relay, toRunner, logs, published, currentRoles } = harness();
  const owner = new Sock();
  const peer = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'peer',
    socket: peer,
  });
  const nav = { kind: 'nav', navAction: 'goto', url: 'https://example.com' };
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'peer',
      input: nav,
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
    input: nav,
  });
  const sentNav = toRunner.at(-1)?.frame;
  const requestId = sentNav?.requestId as string;
  expect(sentNav).toMatchObject({
    type: 'screen.input',
    runId: 'r1',
    sessionKind: 'browser',
    ...nav,
    controlEpoch: 1,
    requestId: expect.any(String),
  });
  const result = {
    type: 'screen.nav.result',
    runId: 'r1',
    controlEpoch: 1,
    requestId,
    ok: false,
    code: 'domain_not_allowed',
  };
  await relay.onNavResult(ctx, result);
  expect(owner.sent).toContainEqual({
    type: 'screen.nav.result',
    runId: 'r1',
    ok: false,
    code: 'domain_not_allowed',
  });
  expect(peer.sent).not.toContainEqual(result);

  const secretUrl = 'https://example.com/private?token=nav-secret';
  await relay.input({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
    input: { ...nav, url: secretUrl },
  });
  const staleRequestId = toRunner.at(-1)?.frame.requestId as string;
  expect(toRunner.some((entry) => entry.frame.url === secretUrl)).toBe(true);
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
      input: { ...nav, url: secretUrl, extra: 'not-allowed' },
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  expect(logs).toHaveLength(1);
  expect(JSON.stringify([logs, published])).not.toContain('nav-secret');
  currentRoles.peer = { canSee: true, isOwner: false, isStarter: true };
  relay.invalidateViewer('o1', 'r1', 'peer');
  await relay.release({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
  });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'peer',
  });
  const oldResultCount = peer.sent.filter(
    (item) => item.type === 'screen.nav.result',
  ).length;
  await relay.onNavResult(ctx, { ...result, requestId: staleRequestId });
  expect(
    peer.sent.filter((item) => item.type === 'screen.nav.result'),
  ).toHaveLength(oldResultCount);
});

it('rev final: revalida o acesso ao entregar frames e encerra inscrição sem acesso', async () => {
  const { relay, currentRoles, advance } = harness();
  const owner = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });

  advance(5_001);
  currentRoles.owner = { canSee: false, isOwner: false, isStarter: false };
  await relay.onFrame(ctx, frame('browser'));

  expect(
    owner.sent.filter((entry) => entry.type === 'screen.frame'),
  ).toHaveLength(0);
  expect(relay.controllerOf('r1-desktop')).toBeNull();
});

it('rev final: membro que perde papel de dono não conserva controle nem envia input', async () => {
  const { relay, currentRoles, advance, toRunner } = harness();
  const owner = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });

  advance(5_001);
  currentRoles.owner = { canSee: true, isOwner: false, isStarter: false };
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-desktop',
      memberId: 'owner',
      input: { kind: 'text', text: 'não deve passar' },
    }),
  ).rejects.toMatchObject({ code: 'no_control' });

  await relay.onFrame(ctx, frame('desktop'));
  expect(
    owner.sent.filter((entry) => entry.type === 'screen.frame'),
  ).toHaveLength(0);
  expect(relay.controllerOf('r1-desktop')).toBeNull();
  expect(toRunner.some((item) => item.frame.type === 'screen.input')).toBe(
    false,
  );
});

it('rev final: channel.members invalida o cache e encerra acesso revogado sem esperar o TTL', async () => {
  const { relay, currentRoles } = harness();
  const owner = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-desktop',
    memberId: 'owner',
  });

  currentRoles.owner = { canSee: false, isOwner: false, isStarter: false };
  await relay.invalidateOrganization('o1');

  expect(relay.controllerOf('r1-desktop')).toBeNull();
  expect(relay.unsubscribe(owner)).toHaveLength(0);
});

it('rev 7/15: o teto de 4 conta pessoas, não abas; inscrições simultâneas não furam o teto', async () => {
  const { relay } = harness();
  const tabs = [0, 1, 2, 3, 4, 5].map(() => new Sock());
  for (const t of tabs)
    expect(
      (
        await relay.subscribe({
          orgId: 'o1',
          runId: 'r1',
          memberId: 'v1',
          socket: t,
        })
      ).ok,
    ).toBe(true);
  const { relay: relay2 } = harness();
  const racers = await Promise.all(
    ['v1', 'v2', 'v3', 'v4', 'v5'].map((m) =>
      relay2.subscribe({
        orgId: 'o1',
        runId: 'r1',
        memberId: m,
        socket: new Sock(),
      }),
    ),
  );
  expect(racers.filter((r) => r.ok)).toHaveLength(4);
});

it('rev 5: o marcador sensitive_focus nunca leva data', async () => {
  const { relay } = harness();
  const owner = new Sock();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: owner,
  });
  await relay.onFrame(ctx, {
    ...frame('browser', { placeholder: 'sensitive_focus' }),
  });
  const got = owner.sent.find((x) => x.placeholder === 'sensitive_focus');
  expect(got).toBeDefined();
  expect(got && 'data' in got).toBe(false);
});

it('rev 13/14: sem WS o timer de 30 s arma no take; fechar uma aba com outra aberta não devolve', async () => {
  const { relay, timers } = harness();
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'starter',
  });
  expect(timers.at(-1)?.ms).toBe(30_000); // starter não tem socket
  timers.at(-1)?.fn();
  await Promise.resolve();
  expect(relay.controllerOf('r1-browser')).toBeNull();

  const h = harness();
  const a = new Sock();
  const b = new Sock();
  await h.relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'starter',
    socket: a,
  });
  await h.relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'starter',
    socket: b,
  });
  await h.relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'starter',
  });
  const before = h.timers.length;
  h.relay.socketClosed(a);
  expect(h.timers.length).toBe(before);
  h.relay.socketClosed(b);
  expect(h.timers.length).toBe(before + 1);
});

it('rev 21: o log de entrada inválida só leva tipos conhecidos', async () => {
  const { relay, logs } = harness();
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
  });
  await expect(
    relay.input({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
      input: { kind: 'SENHA-123', text: 'x' },
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  expect(JSON.stringify(logs)).not.toContain('SENHA-123');
});

it('N2: reconectar limpa o timer de devolução pendente do membro', async () => {
  const { relay, timers } = harness();
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'starter',
  });
  expect(timers[0]?.cancelled).toBeFalsy();
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'starter',
    socket: new Sock(),
  });
  expect(timers[0]?.cancelled).toBe(true);
});

it('não inscreve socket que fecha enquanto a sessão é resolvida', async () => {
  let release!: (
    value: { sessionId: string; machineId: string } | null,
  ) => void;
  let started!: () => void;
  const finding = new Promise<void>((resolve) => {
    started = resolve;
  });
  const toRunner: Array<Record<string, unknown>> = [];
  const relay = createScreenRelay({
    sendToRunner: (_machineId, frame) => {
      toRunner.push(frame);
    },
    viewer: async () => ({ canSee: true, isOwner: true, isStarter: false }),
    findSession: async (_orgId, _runId, kind) =>
      kind === 'browser'
        ? await new Promise((resolve) => {
            release = resolve;
            started();
          })
        : null,
    publish: () => {},
  });
  const socket = new Sock();
  const subscribing = relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket,
  });
  await finding;
  relay.socketClosed(socket);
  release({ sessionId: 'r1-browser', machineId: 'm1' });
  await subscribing;
  await relay.onFrame(ctx, frame('browser'));
  expect(
    socket.sent.filter((item) => item.type === 'screen.frame'),
  ).toHaveLength(0);
  expect(
    toRunner.some(
      (item) => item.type === 'screen.watch' && item.watching === true,
    ),
  ).toBe(false);
});

it('envia screen.watch ao registrar sessão já resolvida no cache', async () => {
  let sessionAvailable = false;
  const toRunner: Array<Record<string, unknown>> = [];
  const relay = createScreenRelay({
    sendToRunner: (_machineId, frame) => {
      toRunner.push(frame);
    },
    viewer: async () => ({ canSee: true, isOwner: true, isStarter: false }),
    findSession: async (_orgId, runId, kind) =>
      sessionAvailable && kind === 'browser'
        ? { sessionId: `${runId}-browser`, machineId: 'm1' }
        : null,
    publish: () => {},
  });
  await relay.subscribe({
    orgId: 'o1',
    runId: 'r1',
    memberId: 'owner',
    socket: new Sock(),
  });
  sessionAvailable = true;
  await relay.take({
    orgId: 'o1',
    runId: 'r1',
    sessionId: 'r1-browser',
    memberId: 'owner',
  });
  toRunner.length = 0;
  relay.registerSession('o1', 'r1', 'browser', {
    sessionId: 'r1-browser',
    machineId: 'm1',
  });
  expect(toRunner).toContainEqual({
    type: 'screen.watch',
    runId: 'r1',
    sessionKind: 'browser',
    watching: true,
  });
});

it('não assume controle quando o runner está indisponível', async () => {
  const published: Array<Record<string, unknown>> = [];
  const relay = createScreenRelay({
    sendToRunner: () => false,
    viewer: async () => ({ canSee: true, isOwner: true, isStarter: false }),
    findSession: async (_orgId, runId, kind) => ({
      sessionId: `${runId}-${kind}`,
      machineId: 'm1',
    }),
    publish: (event) => {
      published.push(event);
    },
  });
  await expect(
    relay.take({
      orgId: 'o1',
      runId: 'r1',
      sessionId: 'r1-browser',
      memberId: 'owner',
    }),
  ).rejects.toMatchObject({ code: 'screen_runner_unavailable' });
  expect(relay.controllerOf('r1-browser')).toBeNull();
  expect(published).toHaveLength(0);
});

it('inscrição repetida do mesmo socket para a execução é idempotente', async () => {
  const { relay, toRunner } = harness();
  const socket = new Sock();
  const input = { orgId: 'o1', runId: 'r1', memberId: 'owner', socket };
  await relay.subscribe(input);
  await relay.subscribe(input);
  await relay.onFrame(ctx, frame('browser'));
  expect(
    socket.sent.filter((item) => item.type === 'screen.frame'),
  ).toHaveLength(1);
  expect(
    toRunner.filter(
      (item) =>
        item.frame.type === 'screen.watch' &&
        item.frame.sessionKind === 'browser' &&
        item.frame.watching === true,
    ),
  ).toHaveLength(1);
});
