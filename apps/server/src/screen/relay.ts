/**
 * Relay de tela (passo 10 · fatia 03), só em memória: nada que passa aqui (frames, `screen.input`)
 * é persistido, registrado ou publicado no event bus. Ver `docs/specs/passo-10/03-back.md` R8.
 */
export const FRAME_MAX_BASE64 = 273068;
export const MAX_VIEWERS = 4;
export const CONTROL_LOSS_MS = 30_000;
const MAX_INPUT_PER_SECOND = 60;
const VIEWER_CACHE_TTL_MS = 5_000;

type Kind = 'browser' | 'desktop';
type Viewer = { canSee: boolean; isOwner: boolean; isStarter: boolean };
type Socket = { send(data: string): unknown };
type SessionRef = { sessionId: string; machineId: string };
type RelayEvent = {
  type: 'screen.control.changed';
  orgId: string;
  runId: string;
  sessionId: string;
  controlledBy: string | null;
  auto?: true;
};

export class ScreenRelayError extends Error {
  constructor(
    public readonly code:
      | 'screen_forbidden'
      | 'viewer_limit'
      | 'not_owner_or_starter'
      | 'screen_control_taken'
      | 'screen_not_found'
      | 'screen_runner_unavailable'
      | 'no_control'
      | 'invalid_input'
      | 'rate_limited',
  ) {
    super(code);
  }
}

const INPUT_KEYS = [
  'kind',
  'x',
  'y',
  'button',
  'key',
  'text',
  'dx',
  'dy',
  'navAction',
  'url',
  'tabId',
];
const NAV_ACTIONS = [
  'goto',
  'back',
  'forward',
  'reload',
  'tab_new',
  'tab_activate',
  'tab_close',
];

export function createScreenRelay(deps: {
  sendToRunner(machineId: string, frame: Record<string, unknown>): unknown;
  viewer(orgId: string, runId: string, memberId: string): Promise<Viewer>;
  findSession(
    orgId: string,
    runId: string,
    kind: Kind,
  ): Promise<SessionRef | null>;
  publish(event: RelayEvent): Promise<void> | void;
  log?: (...args: unknown[]) => void;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}) {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimeout ?? ((h) => clearTimeout(h as never));

  type Sub = {
    socket: Socket;
    orgId: string;
    runId: string;
    memberId: string;
    viewer: Viewer;
  };
  type CachedViewer = {
    viewer: Viewer;
    expiresAt: number;
    pending?: Promise<Viewer>;
  };
  const subs = new Set<Sub>();
  const closedSockets = new WeakSet<Socket>();
  const bySocket = new Map<Socket, Sub[]>();
  const watchState = new Map<string, boolean>();
  const sessions = new Map<
    string,
    SessionRef & { orgId: string; runId: string; kind: Kind }
  >();
  const pendingSessionLookups = new Map<string, object>();
  const controllers = new Map<
    string,
    { memberId: string; orgId: string; runId: string; controlEpoch: number }
  >();
  const controlEpochs = new Map<string, number>();
  const navRequests = new Map<
    string,
    { sessionId: string; memberId: string; controlEpoch: number }
  >();
  let nextNavRequestId = 0;
  const lossTimers = new Map<string, unknown>();
  const inputWindow = new Map<string, { start: number; count: number }>();
  const lastTabs = new Map<string, Record<string, unknown>>();
  const viewerCache = new Map<string, CachedViewer>();

  const sessionKey = (runId: string, kind: Kind) => `${runId}:${kind}`;
  const viewerKey = (orgId: string, runId: string, memberId: string) =>
    `${orgId}\0${runId}\0${memberId}`;

  async function currentViewer(
    orgId: string,
    runId: string,
    memberId: string,
  ): Promise<Viewer> {
    const key = viewerKey(orgId, runId, memberId);
    const cached = viewerCache.get(key);
    if (cached?.pending) return cached.pending;
    if (cached && cached.expiresAt > now()) return cached.viewer;
    const denied: Viewer = { canSee: false, isOwner: false, isStarter: false };
    const pending = deps
      .viewer(orgId, runId, memberId)
      .catch(() => denied)
      .then((viewer) => {
        if (viewerCache.get(key)?.pending === pending)
          viewerCache.set(key, {
            viewer,
            expiresAt: now() + VIEWER_CACHE_TTL_MS,
          });
        return viewer;
      });
    viewerCache.set(key, {
      viewer: cached?.viewer ?? denied,
      expiresAt: 0,
      pending,
    });
    return pending;
  }

  async function resolveSession(orgId: string, runId: string, kind: Kind) {
    const key = sessionKey(runId, kind);
    const known = sessions.get(key);
    if (known) return known;
    const lookup = {};
    pendingSessionLookups.set(key, lookup);
    const found = await deps.findSession(orgId, runId, kind);
    if (pendingSessionLookups.get(key) !== lookup) return null;
    pendingSessionLookups.delete(key);
    if (!found) return null;
    const current = sessions.get(key);
    if (current) return current;
    const entry = { ...found, orgId, runId, kind };
    sessions.set(key, entry);
    return entry;
  }
  function bySessionId(sessionId: string) {
    for (const entry of sessions.values())
      if (entry.sessionId === sessionId) return entry;
    return null;
  }
  async function sessionById(orgId: string, runId: string, sessionId: string) {
    const cached = bySessionId(sessionId);
    if (cached && cached.runId === runId) return cached;
    for (const kind of ['browser', 'desktop'] as const) {
      const entry = await resolveSession(orgId, runId, kind);
      if (entry?.sessionId === sessionId) return entry;
    }
    return null;
  }

  const entitled = (sub: Sub, kind: Kind, controller?: string) =>
    kind === 'browser'
      ? sub.viewer.canSee
      : sub.viewer.isOwner ||
        sub.viewer.isStarter ||
        controller === sub.memberId;

  /** O teto de 4 conta pessoas (membros distintos), não abas. */
  function viewerCount(runId: string, kind: Kind) {
    const controller = controllers.get(sessionKey(runId, kind))?.memberId;
    const members = new Set<string>();
    for (const sub of subs)
      if (sub.runId === runId && entitled(sub, kind, controller))
        members.add(sub.memberId);
    return members.size;
  }
  function sendWatch(runId: string, kind: Kind, watching: boolean) {
    const session = sessions.get(sessionKey(runId, kind));
    if (!session) return;
    const sent = deps.sendToRunner(session.machineId, {
      type: 'screen.watch',
      runId,
      sessionKind: kind,
      watching,
    });
    watchState.set(sessionKey(runId, kind), sent === false ? false : watching);
  }

  async function subscribe(input: {
    orgId: string;
    runId: string;
    memberId: string;
    socket: Socket;
  }): Promise<
    { ok: true } | { ok: false; code: 'screen_forbidden' | 'viewer_limit' }
  > {
    const viewer = await currentViewer(
      input.orgId,
      input.runId,
      input.memberId,
    );
    if (closedSockets.has(input.socket))
      return { ok: false, code: 'screen_forbidden' };
    if (!viewer.canSee) return { ok: false, code: 'screen_forbidden' };
    const sub: Sub = { ...input, viewer };
    for (const kind of ['browser', 'desktop'] as const)
      if (entitled(sub, kind))
        await resolveSession(input.orgId, input.runId, kind);
    if (closedSockets.has(input.socket))
      return { ok: false, code: 'screen_forbidden' };
    if (
      [...subs].some(
        (other) =>
          other.socket === input.socket &&
          other.orgId === input.orgId &&
          other.runId === input.runId &&
          other.memberId === input.memberId,
      )
    )
      return { ok: true };
    // Daqui em diante é síncrono: checar o teto e inscrever não podem ser separados por um await.
    const alreadyViewing = (kind: Kind) =>
      [...subs].some(
        (other) =>
          other.runId === input.runId &&
          other.memberId === input.memberId &&
          entitled(
            other,
            kind,
            controllers.get(sessionKey(input.runId, kind))?.memberId,
          ),
      );
    for (const kind of ['browser', 'desktop'] as const)
      if (
        entitled(sub, kind) &&
        !alreadyViewing(kind) &&
        viewerCount(input.runId, kind) >= MAX_VIEWERS
      )
        return { ok: false, code: 'viewer_limit' };
    const before = {
      browser: viewerCount(input.runId, 'browser'),
      desktop: viewerCount(input.runId, 'desktop'),
    };
    subs.add(sub);
    // Reconectou: os timers de devolução pendentes deste membro nesta execução deixam de valer.
    for (const [sessionId, controller] of controllers) {
      if (
        controller.memberId !== input.memberId ||
        controller.runId !== input.runId
      )
        continue;
      const timer = lossTimers.get(sessionId);
      if (timer === undefined) continue;
      clearTimer(timer);
      lossTimers.delete(sessionId);
    }
    bySocket.set(input.socket, [...(bySocket.get(input.socket) ?? []), sub]);
    for (const kind of ['browser', 'desktop'] as const)
      if (before[kind] === 0 && entitled(sub, kind))
        sendWatch(input.runId, kind, true);
    const cachedTabs = lastTabs.get(sessionKey(input.runId, 'browser'));
    if (cachedTabs && viewer.canSee) {
      const currentViewer = await refreshAuthorization(
        input.orgId,
        input.runId,
        input.memberId,
      );
      if (currentViewer.canSee && subs.has(sub))
        safeSend(input.socket, cachedTabs);
    }
    return { ok: true };
  }

  const safeSend = (socket: Socket, payload: unknown) => {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      /* socket fechado */
    }
  };

  function removeSubscription(sub: Sub) {
    subs.delete(sub);
    const list = bySocket.get(sub.socket) ?? [];
    const remaining = list.filter((item) => item !== sub);
    if (remaining.length) bySocket.set(sub.socket, remaining);
    else bySocket.delete(sub.socket);
    for (const kind of ['browser', 'desktop'] as const)
      if (viewerCount(sub.runId, kind) === 0) sendWatch(sub.runId, kind, false);
  }

  async function releaseMemberControls(
    orgId: string,
    runId: string,
    memberId: string,
  ) {
    const sessionIds = new Set<string>();
    for (const [key, controller] of controllers) {
      if (
        controller.memberId === memberId &&
        controller.orgId === orgId &&
        controller.runId === runId &&
        bySessionId(key)
      )
        sessionIds.add(key);
    }
    for (const sessionId of sessionIds)
      await release({ orgId, runId, sessionId, memberId }, true).catch(
        () => {},
      );
  }

  async function refreshAuthorization(
    orgId: string,
    runId: string,
    memberId: string,
  ) {
    const viewer = await currentViewer(orgId, runId, memberId);
    for (const sub of [...subs])
      if (
        sub.orgId === orgId &&
        sub.runId === runId &&
        sub.memberId === memberId
      ) {
        sub.viewer = viewer;
        if (!viewer.canSee) removeSubscription(sub);
      }
    if (!viewer.canSee || (!viewer.isOwner && !viewer.isStarter))
      await releaseMemberControls(orgId, runId, memberId);
    return viewer;
  }

  function unsubscribe(socket: Socket) {
    const list = [...(bySocket.get(socket) ?? [])];
    for (const sub of list) removeSubscription(sub);
    return list;
  }

  async function onFrame(
    ctx: { orgId: string; machineId: string },
    frame: {
      runId: string;
      sessionKind: Kind;
      data?: string;
      placeholder?: string;
      [key: string]: unknown;
    },
  ) {
    if (
      typeof frame.data === 'string' &&
      frame.data.length > FRAME_MAX_BASE64
    ) {
      log('screen_frame_dropped', {
        runId: frame.runId,
        sessionKind: frame.sessionKind,
      });
      return;
    }
    const session = await resolveSession(
      ctx.orgId,
      frame.runId,
      frame.sessionKind,
    );
    if (
      !session ||
      sessions.get(sessionKey(frame.runId, frame.sessionKind))?.sessionId !==
        session.sessionId ||
      session.machineId !== ctx.machineId
    )
      return;
    for (const sub of [...subs]) {
      if (sub.runId !== frame.runId || sub.orgId !== ctx.orgId) continue;
      const viewer = await refreshAuthorization(
        sub.orgId,
        sub.runId,
        sub.memberId,
      );
      if (!viewer.canSee || !subs.has(sub)) continue;
      const controller = controllers.get(
        sessionKey(frame.runId, frame.sessionKind),
      )?.memberId;
      if (!entitled(sub, frame.sessionKind, controller)) continue;
      // O marcador de foco sensível vai a todos, menos ao controlador humano que está digitando.
      if (
        frame.placeholder === 'sensitive_focus' &&
        controller === sub.memberId
      )
        continue;
      if (frame.placeholder === 'sensitive_focus') {
        // O marcador nunca leva imagem (R9e).
        const { data: _omitted, ...marker } = frame;
        safeSend(sub.socket, marker);
      } else safeSend(sub.socket, { ...frame });
    }
  }

  async function onTabs(
    ctx: { orgId: string; machineId: string },
    frame: {
      runId: string;
      sessionKind: 'browser';
      tabs: unknown[];
      [key: string]: unknown;
    },
  ) {
    const session = await resolveSession(ctx.orgId, frame.runId, 'browser');
    if (
      !session ||
      sessions.get(sessionKey(frame.runId, 'browser'))?.sessionId !==
        session.sessionId ||
      session.machineId !== ctx.machineId ||
      frame.tabs.length > 20
    )
      return;
    const payload = { ...frame };
    lastTabs.set(sessionKey(frame.runId, 'browser'), payload);
    for (const sub of [...subs]) {
      if (sub.runId !== frame.runId || sub.orgId !== ctx.orgId) continue;
      const viewer = await refreshAuthorization(
        sub.orgId,
        sub.runId,
        sub.memberId,
      );
      if (
        viewer.canSee &&
        subs.has(sub) &&
        sessions.get(sessionKey(frame.runId, 'browser'))?.sessionId ===
          session.sessionId
      )
        safeSend(sub.socket, payload);
    }
  }

  async function onNavResult(
    ctx: { orgId: string; machineId: string },
    frame: { runId: string; [key: string]: unknown },
  ) {
    const session = await resolveSession(ctx.orgId, frame.runId, 'browser');
    if (
      !session ||
      sessions.get(sessionKey(frame.runId, 'browser'))?.sessionId !==
        session.sessionId ||
      session.machineId !== ctx.machineId
    )
      return;
    const controller = controllers.get(sessionKey(frame.runId, 'browser'));
    const requestId =
      typeof frame.requestId === 'string' ? frame.requestId : '';
    const controlEpoch =
      typeof frame.controlEpoch === 'number' ? frame.controlEpoch : -1;
    const request = navRequests.get(requestId);
    if (
      !controller ||
      controller.orgId !== ctx.orgId ||
      controller.runId !== frame.runId ||
      controller.memberId !== request?.memberId ||
      controller.controlEpoch !== controlEpoch ||
      request?.controlEpoch !== controlEpoch ||
      request?.sessionId !== session.sessionId
    )
      return;
    navRequests.delete(requestId);
    const {
      controlEpoch: _controlEpoch,
      requestId: _requestId,
      ...clientFrame
    } = frame;
    for (const sub of [...subs]) {
      if (
        sub.runId !== frame.runId ||
        sub.orgId !== ctx.orgId ||
        sub.memberId !== controller.memberId
      )
        continue;
      const viewer = await refreshAuthorization(
        sub.orgId,
        sub.runId,
        sub.memberId,
      );
      const current = controllers.get(sessionKey(frame.runId, 'browser'));
      if (
        viewer.canSee &&
        subs.has(sub) &&
        current?.memberId === controller.memberId &&
        current.orgId === controller.orgId &&
        current.controlEpoch === controlEpoch
      )
        safeSend(sub.socket, clientFrame);
    }
  }

  async function authorizeControl(
    orgId: string,
    runId: string,
    sessionId: string,
    memberId: string,
  ) {
    const viewer = await refreshAuthorization(orgId, runId, memberId);
    if (!viewer.isOwner && !viewer.isStarter)
      throw new ScreenRelayError('not_owner_or_starter');
    const session = await sessionById(orgId, runId, sessionId);
    if (!session) throw new ScreenRelayError('screen_not_found');
    return session;
  }

  async function announce(
    session: { orgId: string; runId: string; sessionId: string },
    controlledBy: string | null,
    auto?: true,
  ) {
    await deps.publish({
      type: 'screen.control.changed',
      orgId: session.orgId,
      runId: session.runId,
      sessionId: session.sessionId,
      controlledBy,
      ...(auto ? { auto } : {}),
    });
  }

  async function take(input: {
    orgId: string;
    runId: string;
    sessionId: string;
    memberId: string;
  }) {
    const session = await authorizeControl(
      input.orgId,
      input.runId,
      input.sessionId,
      input.memberId,
    );
    const current = controllers.get(session.sessionId);
    if (current && current.memberId !== input.memberId)
      throw new ScreenRelayError('screen_control_taken');
    const controlEpoch = (controlEpochs.get(session.sessionId) ?? 0) + 1;
    const sent = deps.sendToRunner(session.machineId, {
      type: 'screen.control',
      runId: input.runId,
      sessionId: session.sessionId,
      action: 'take',
      memberId: input.memberId,
      controlEpoch,
    });
    if (sent === false) throw new ScreenRelayError('screen_runner_unavailable');
    controlEpochs.set(session.sessionId, controlEpoch);
    for (const [requestId, request] of navRequests)
      if (request.sessionId === session.sessionId)
        navRequests.delete(requestId);
    controllers.set(session.sessionId, {
      memberId: input.memberId,
      orgId: input.orgId,
      runId: input.runId,
      controlEpoch,
    });
    // O controlador do desktop passa a ter direito aos frames dele (R12).
    controllers.set(sessionKey(input.runId, session.kind), {
      memberId: input.memberId,
      orgId: input.orgId,
      runId: input.runId,
      controlEpoch,
    });
    const timer = lossTimers.get(session.sessionId);
    if (timer !== undefined) clearTimer(timer);
    lossTimers.delete(session.sessionId);
    // Sem WebSocket aberto o controlador já está "perdido": o relógio de 30 s começa agora.
    if (!hasSocket(input.memberId, input.runId))
      armLoss(session.sessionId, input.memberId, input.orgId, input.runId);
    await announce(session, input.memberId);
    return { sessionId: session.sessionId };
  }

  async function release(
    input: {
      orgId: string;
      runId: string;
      sessionId: string;
      memberId: string;
    },
    auto?: true,
  ) {
    const session = auto
      ? await sessionById(input.orgId, input.runId, input.sessionId)
      : await authorizeControl(
          input.orgId,
          input.runId,
          input.sessionId,
          input.memberId,
        );
    if (!session) throw new ScreenRelayError('screen_not_found');
    controllers.delete(session.sessionId);
    controllers.delete(sessionKey(input.runId, session.kind));
    const timer = lossTimers.get(session.sessionId);
    if (timer !== undefined) clearTimer(timer);
    lossTimers.delete(session.sessionId);
    deps.sendToRunner(session.machineId, {
      type: 'screen.control',
      runId: input.runId,
      sessionId: session.sessionId,
      action: 'release',
      memberId: input.memberId,
      controlEpoch: controlEpochs.get(session.sessionId) ?? 0,
    });
    for (const [requestId, request] of navRequests)
      if (request.sessionId === session.sessionId)
        navRequests.delete(requestId);
    await announce(session, null, auto);
    return { sessionId: session.sessionId };
  }

  async function input(args: {
    orgId: string;
    runId: string;
    sessionId: string;
    memberId: string;
    input: Record<string, unknown>;
  }) {
    const viewer = await refreshAuthorization(
      args.orgId,
      args.runId,
      args.memberId,
    );
    const session = await sessionById(args.orgId, args.runId, args.sessionId);
    const controller = session ? controllers.get(session.sessionId) : undefined;
    if (
      !session ||
      controller?.memberId !== args.memberId ||
      (!viewer.isOwner && !viewer.isStarter)
    )
      throw new ScreenRelayError('no_control');
    const body = args.input;
    const kinds = ['mouse', 'key', 'scroll', 'text', 'nav'];
    const action = String(body?.navAction ?? '');
    const navFieldsValid =
      body?.kind !== 'nav' ||
      (session.kind === 'browser' &&
        NAV_ACTIONS.includes(action) &&
        (body.url === undefined ||
          (typeof body.url === 'string' && body.url.length <= 2048)) &&
        (body.tabId === undefined ||
          (typeof body.tabId === 'string' && body.tabId.length <= 64)) &&
        (action === 'goto'
          ? typeof body.url === 'string' && body.tabId === undefined
          : action === 'tab_new'
            ? body.tabId === undefined
            : ['tab_activate', 'tab_close'].includes(action)
              ? typeof body.tabId === 'string' && body.url === undefined
              : body.url === undefined && body.tabId === undefined));
    const navKeysValid =
      body?.kind !== 'nav' ||
      Object.keys(body).every((key) =>
        [
          'kind',
          'navAction',
          ...(action === 'goto' || action === 'tab_new' ? ['url'] : []),
          ...(action === 'tab_activate' || action === 'tab_close'
            ? ['tabId']
            : []),
        ].includes(key),
      );
    const nonNavFieldsValid =
      body?.kind === 'nav' ||
      ['navAction', 'url', 'tabId'].every((key) => body?.[key] === undefined);
    const valid =
      body &&
      typeof body === 'object' &&
      kinds.includes(String(body.kind)) &&
      navFieldsValid &&
      navKeysValid &&
      nonNavFieldsValid &&
      Object.keys(body).every((key) => INPUT_KEYS.includes(key)) &&
      (body.text === undefined ||
        (typeof body.text === 'string' && body.text.length <= 4000)) &&
      (body.key === undefined ||
        (typeof body.key === 'string' && body.key.length <= 64));
    if (!valid) {
      // Sigilo: o registro leva só o tipo e o tamanho, nunca o conteúdo.
      log('invalid_input', {
        kind: kinds.includes(String(body?.kind)) ? body.kind : null,
        size: JSON.stringify(body ?? null).length,
      });
      throw new ScreenRelayError('invalid_input');
    }
    const t = now();
    const window = inputWindow.get(session.sessionId);
    if (!window || t - window.start >= 1000)
      inputWindow.set(session.sessionId, { start: t, count: 1 });
    else if (++window.count > MAX_INPUT_PER_SECOND)
      throw new ScreenRelayError('rate_limited');
    const frame: Record<string, unknown> = {
      type: 'screen.input',
      runId: args.runId,
      sessionKind: session.kind,
      controlEpoch: controller.controlEpoch,
      ...body,
    };
    if (body.kind === 'nav') {
      const requestId = `nav-${++nextNavRequestId}`;
      const controlEpoch = controller.controlEpoch;
      frame.requestId = requestId;
      navRequests.set(requestId, {
        sessionId: session.sessionId,
        memberId: args.memberId,
        controlEpoch,
      });
    }
    deps.sendToRunner(session.machineId, frame);
  }

  function armLoss(
    sessionId: string,
    memberId: string,
    orgId: string,
    runId: string,
  ) {
    if (lossTimers.has(sessionId)) return;
    const handle = setTimer(() => {
      lossTimers.delete(sessionId);
      if (controllers.get(sessionId)?.memberId !== memberId) return;
      void release({ orgId, runId, sessionId, memberId }, true).catch(() => {});
    }, CONTROL_LOSS_MS);
    lossTimers.set(sessionId, handle);
  }
  const hasSocket = (memberId: string, runId: string) =>
    [...subs].some((sub) => sub.memberId === memberId && sub.runId === runId);

  /** Perder o WebSocket do controlador por 30 s devolve o controle (R11b). */
  function socketClosed(socket: Socket) {
    closedSockets.add(socket);
    const closed = unsubscribe(socket);
    for (const sub of closed) {
      if (hasSocket(sub.memberId, sub.runId)) continue; // outra aba continua aberta
      for (const [sessionId, controller] of [...controllers.entries()]) {
        if (
          controller.memberId !== sub.memberId ||
          controller.runId !== sub.runId
        )
          continue;
        if (!bySessionId(sessionId)) continue;
        armLoss(sessionId, sub.memberId, sub.orgId, sub.runId);
      }
    }
  }

  function controllerOf(sessionId: string) {
    return controllers.get(sessionId)?.memberId ?? null;
  }
  /** O controle some junto com a sessão (fim, Parar, desligar). */
  function sessionEnded(runId: string, kind: Kind) {
    const key = sessionKey(runId, kind);
    const entry = sessions.get(key);
    if (entry) {
      controllers.delete(entry.sessionId);
      for (const [requestId, request] of navRequests)
        if (request.sessionId === entry.sessionId)
          navRequests.delete(requestId);
      const timer = lossTimers.get(entry.sessionId);
      if (timer !== undefined) clearTimer(timer);
      lossTimers.delete(entry.sessionId);
      inputWindow.delete(entry.sessionId);
    }
    controllers.delete(sessionKey(runId, kind));
    if (kind === 'browser') lastTabs.delete(sessionKey(runId, kind));
    sessions.delete(key);
    pendingSessionLookups.delete(key);
    if (entry) controlEpochs.delete(entry.sessionId);
    watchState.delete(key);
  }
  function registerSession(
    orgId: string,
    runId: string,
    kind: Kind,
    ref: SessionRef,
  ) {
    const key = sessionKey(runId, kind);
    pendingSessionLookups.delete(key);
    sessions.set(key, { ...ref, orgId, runId, kind });
    // A inscrição pode chegar antes de a sessão criada pelo mcp.call existir.
    // Reenvia quando o runner registra a sessão se ainda não recebeu o watch.
    if (viewerCount(runId, kind) > 0 && watchState.get(key) !== true)
      sendWatch(runId, kind, true);
  }

  function invalidateViewer(orgId: string, runId: string, memberId: string) {
    viewerCache.delete(viewerKey(orgId, runId, memberId));
  }

  async function invalidateOrganization(orgId: string) {
    const prefix = `${orgId}\0`;
    for (const key of viewerCache.keys())
      if (key.startsWith(prefix)) viewerCache.delete(key);
    const targets = new Map<string, { runId: string; memberId: string }>();
    for (const sub of subs)
      if (sub.orgId === orgId)
        targets.set(`${sub.runId}\0${sub.memberId}`, {
          runId: sub.runId,
          memberId: sub.memberId,
        });
    for (const controller of controllers.values())
      if (controller.orgId === orgId)
        targets.set(`${controller.runId}\0${controller.memberId}`, {
          runId: controller.runId,
          memberId: controller.memberId,
        });
    await Promise.all(
      [...targets.values()].map(({ runId, memberId }) =>
        refreshAuthorization(orgId, runId, memberId),
      ),
    );
  }

  return {
    subscribe,
    unsubscribe,
    onFrame,
    take,
    release: (input: Parameters<typeof release>[0]) => release(input),
    input,
    socketClosed,
    controllerOf,
    sessionEnded,
    registerSession,
    onTabs,
    onNavResult,
    invalidateViewer,
    invalidateOrganization,
  };
}
export type ScreenRelay = ReturnType<typeof createScreenRelay>;
