import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createScreenService,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { and, eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createScreenRelay } from './screen/relay';
import { createTestSession } from './test-auth';

const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});
const MAC = {
  browser: { installed: true },
  desktop: {
    platform: 'darwin',
    supported: true,
    accessibility: 'granted',
    screenRecording: 'granted',
  },
};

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
  const queue = new MemoryJobQueue();
  const engine = createEngine({
    db,
    queue,
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const gateway = createToolGateway({ db, queue, events: { publish() {} } });
  const sent: Array<[string, Record<string, unknown>]> = [];
  const published: Array<{ type: string; event: Record<string, unknown> }> = [];
  const profileDeletes: Array<{ resolve: (v: { ok: boolean }) => void }> = [];
  const hub = {
    online: true,
    sendToMachine: (m: string, f: Record<string, unknown>) => {
      sent.push([m, f]);
      return true;
    },
    isOnline() {
      return hub.online;
    },
    deleteBrowserProfile: () =>
      new Promise<{ ok: boolean }>((resolve) =>
        profileDeletes.push({ resolve }),
      ),
  };
  const evidenceFiles = new Map<string, Uint8Array>();
  const relayRef: {
    current?: {
      sessionEnded(runId: string, kind: 'browser' | 'desktop'): void;
    };
  } = {};
  const service = createScreenService({
    db,
    publish: async () => {},
    denyApprovals: (orgId, runId, reason) =>
      gateway.denyScreenApprovals(orgId, runId, reason),
    onEnded: (info) => {
      relayRef.current?.sessionEnded(info.runId, info.kind);
      if (
        ['expired', 'run_ended', 'stopped_by_user', 'disabled'].includes(
          info.endReason,
        )
      )
        sent.push([
          info.machineId,
          {
            type: 'screen.stop',
            runId: info.runId,
            sessionKind: info.kind,
            reason: info.endReason,
          },
        ]);
    },
    evidence: {
      dir: '/ev',
      write: async (p, b) => void evidenceFiles.set(p, b),
      read: async (p) => evidenceFiles.get(p) ?? new Uint8Array(),
      remove: async () => {},
    },
  });
  const relay = createScreenRelay({
    sendToRunner: (m, f) => void sent.push([m, f as never]),
    viewer: async (orgId, runId, memberId) =>
      service.viewerRoles(orgId, runId, memberId),
    findSession: async (orgId, runId, kind) => {
      const s = (await service.listActive(orgId, runId)).find(
        (x) => x.kind === kind,
      );
      return s
        ? {
            sessionId: s.id,
            kind: s.kind as 'browser' | 'desktop',
            machineId: s.machineId,
          }
        : null;
    },
    publish: async () => {},
  });
  relayRef.current = relay;
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    screen: {
      service,
      relay,
      hub,
      gateway,
      publish: (e) => void published.push(e),
    },
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const member = await createTestSession(db);
  const orgId = newId();
  const ownerMemberId = newId();
  const memberMemberId = newId();
  const channelId = newId();
  const machineId = newId();
  const agentId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: ownerMemberId, orgId, userId: owner.user.id, role: 'owner' },
    { id: memberMemberId, orgId, userId: member.user.id, role: 'member' },
  ]);
  await db
    .insert(schema.channels)
    .values({ id: channelId, orgId, name: 'geral' });
  await db.insert(schema.channelMembers).values([
    { id: newId(), orgId, channelId, memberId: ownerMemberId },
    { id: newId(), orgId, channelId, memberId: memberMemberId },
  ]);
  await db.insert(schema.machines).values({
    id: machineId,
    orgId,
    name: 'Mac',
    tokenHash: machineId,
    online: true,
    capabilities: MAC,
  });
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Yardie',
    handle: 'yardie',
    instructions: 'x',
    brain: 'claude_code',
    machineId,
  });
  const call = (
    who: { cookie: string },
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        cookie: who.cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    published,
    db,
    app,
    owner,
    member,
    orgId,
    ownerMemberId,
    memberMemberId,
    channelId,
    machineId,
    agentId,
    call,
    sent,
    hub,
    profileDeletes,
    service,
    gateway,
    relay,
  };
}

it('A22: config do agente: GET para membros, PATCH/PUT/reset só do dono', async () => {
  const f = await fixture();
  const base = `/agents/${f.agentId}/browser-desktop`;
  const got = await f.call(f.member, 'GET', base);
  expect(got.status).toBe(200);
  expect(await got.json()).toMatchObject({
    settings: {
      browserEnabled: false,
      desktopEnabled: false,
      browserProfileResetAt: null,
    },
    domains: [],
    apps: [],
    activeSessions: [],
    runner: {
      online: true,
      browser: { installed: true },
      desktop: { platform: 'darwin', accessibility: 'granted' },
    },
  });
  for (const [m, p, b] of [
    ['PATCH', base, { browserEnabled: true }],
    ['PUT', `${base}/browser-domains`, { domains: [] }],
    ['PUT', `${base}/desktop-apps`, { apps: [] }],
    ['POST', `${base}/browser-profile/reset`, undefined],
  ] as const) {
    const res = await f.call(f.member, m, p, b);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'not_agent_owner',
    );
  }
  const patched = await f.call(f.owner, 'PATCH', base, {
    browserEnabled: true,
    desktopEnabled: true,
  });
  expect(patched.status).toBe(200);
  expect(await patched.json()).toMatchObject({
    settings: { browserEnabled: true, desktopEnabled: true },
  });
  expect((await f.call(f.owner, 'PATCH', base, { nope: 1 })).status).toBe(400);
  await f.db.update(schema.machines).set({
    capabilities: {
      ...MAC,
      desktop: { ...MAC.desktop, accessibility: 'denied' },
    },
  });
  expect(
    await (
      await f.call(f.owner, 'PATCH', base, { desktopEnabled: true })
    ).json(),
  ).toMatchObject({ warnings: ['desktop_permissions_missing'] });
  await f.db.update(schema.machines).set({
    capabilities: {
      ...MAC,
      desktop: { ...MAC.desktop, platform: 'linux', supported: false },
    },
  });
  const unsupported = await f.call(f.owner, 'PATCH', base, {
    desktopEnabled: true,
  });
  expect(unsupported.status).toBe(400);
  expect(
    ((await unsupported.json()) as { error: { code: string } }).error.code,
  ).toBe('desktop_unsupported_platform');
});

it('A22: domínios normalizados, sufixo público e formato inválido → invalid_domain; apps com limite', async () => {
  const f = await fixture();
  const put = (domains: unknown[]) =>
    f.call(
      f.owner,
      'PUT',
      `/agents/${f.agentId}/browser-desktop/browser-domains`,
      { domains },
    );
  const ok = await put([
    { domain: 'Exemplo.COM', freeActions: true },
    { domain: 'noticias.co.uk' },
  ]);
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({
    domains: [
      { domain: 'exemplo.com', freeActions: true },
      { domain: 'noticias.co.uk', freeActions: false },
    ],
  });
  for (const bad of [
    'com',
    '[::1]',
    'a.com\u0000',
    'co.uk',
    'github.io',
    'https://x.com',
    'x.com:8080',
    'x.com/caminho',
    'sem espaço.com',
    '',
  ]) {
    const res = await put([{ domain: bad }]);
    expect(res.status, bad).toBe(400);
    expect(
      ((await res.json()) as { error: { code: string } }).error.code,
      bad,
    ).toBe('invalid_domain');
  }
  expect(
    (
      await put(
        Array.from({ length: 101 }, (_, i) => ({
          domain: `d${i}.exemplo.com`,
        })),
      )
    ).status,
  ).toBe(400);
  expect((await put([{ domain: 'a.com' }, { domain: 'A.com' }])).status).toBe(
    400,
  );
  const apps = (n: number) =>
    f.call(
      f.owner,
      'PUT',
      `/agents/${f.agentId}/browser-desktop/desktop-apps`,
      {
        apps: Array.from({ length: n }, (_, i) => ({
          bundleId: `com.app.n${i}`,
          name: `App ${i}`,
        })),
      },
    );
  expect((await apps(2)).status).toBe(200);
  expect((await apps(51)).status).toBe(400);
  expect(await f.db.select().from(schema.agentDesktopApps)).toHaveLength(2);
});

it('A22: reset do perfil: 202, 409 browser_session_active/runner_offline/reset_in_progress', async () => {
  const f = await fixture();
  const url = `/agents/${f.agentId}/browser-desktop/browser-profile/reset`;
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  f.hub.online = false;
  expect(await code(await f.call(f.owner, 'POST', url))).toBe('runner_offline');
  f.hub.online = true;
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const s = await f.service.ensureBrowserSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
  });
  const busy = await f.call(f.owner, 'POST', url);
  expect(busy.status).toBe(409);
  expect(await code(busy)).toBe('browser_session_active');
  await f.service.endSession({
    orgId: f.orgId,
    sessionId: s.sessionId,
    reason: 'closed_by_agent',
  });
  expect((await f.call(f.owner, 'POST', url)).status).toBe(202);
  expect(await code(await f.call(f.owner, 'POST', url))).toBe(
    'reset_in_progress',
  );
  f.profileDeletes[0]?.resolve({ ok: true });
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  const [agent] = await f.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, f.agentId));
  expect(agent?.browserProfileResetAt).not.toBeNull();
  expect((await f.call(f.owner, 'POST', url)).status).toBe(202);
});

it('A29/A22: desligar encerra sessões com disabled, manda screen.stop e nega aprovações de desktop pendentes', async () => {
  const f = await fixture();
  await f.db
    .update(schema.agents)
    .set({ browserEnabled: true, desktopEnabled: true });
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'waiting_approval',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  await f.service.ensureBrowserSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
  });
  await f.db.insert(schema.approvals).values({
    id: newId(),
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    toolName: 'desktop_session',
    input: {},
    actionHash: 'h',
    title: 't',
    detail: 'd',
    deciderScope: 'owner',
  });
  const res = await f.call(
    f.owner,
    'PATCH',
    `/agents/${f.agentId}/browser-desktop`,
    { browserEnabled: false, desktopEnabled: false },
  );
  expect(res.status).toBe(200);
  const [session] = await f.db.select().from(schema.screenSessions);
  expect(session).toMatchObject({ endReason: 'disabled' });
  expect(
    f.sent.some(
      ([, fr]) =>
        fr.type === 'screen.stop' &&
        fr.reason === 'disabled' &&
        fr.sessionKind === 'browser',
    ),
  ).toBe(true);
  const [approval] = await f.db.select().from(schema.approvals);
  expect(approval?.status).toBe('denied');
});

it('A23: a rota de decisão é estrita, exige validity só ao aprovar desktop_session e o dono decide desktop', async () => {
  const f = await fixture();
  await f.db.update(schema.agents).set({ desktopEnabled: true });
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'waiting_approval',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const id = newId();
  await f.db.insert(schema.approvals).values({
    id,
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    channelId: f.channelId,
    toolName: 'desktop_session',
    input: { requestedReason: 'x' },
    actionHash: 'h',
    title: 'Sessão de desktop',
    detail: 'd',
    deciderScope: 'owner',
  });
  const decide = (who: { cookie: string }, body: unknown) =>
    f.call(who, 'POST', `/approvals/${id}/decision`, body);
  const code = async (r: Response) =>
    ((await r.json()) as { error: { code: string } }).error.code;
  const asStarter = await decide(f.member, {
    decision: 'approve',
    validity: '15m',
  });
  expect(asStarter.status).toBe(403);
  expect(await code(asStarter)).toBe('not_owner');
  expect(
    (await decide(f.owner, { decision: 'approve', validity: '15m', extra: 1 }))
      .status,
  ).toBe(400);
  expect((await decide(f.owner, { decision: 'approve' })).status).toBe(400);
  expect(
    (await decide(f.owner, { decision: 'approve', validity: '2h' })).status,
  ).toBe(400);
  expect(
    (await decide(f.owner, { decision: 'deny', rememberRule: 'não' })).status,
  ).toBe(400);
  const done = await decide(f.owner, { decision: 'approve', validity: '1h' });
  expect(done.status).toBe(200);
  expect(await code(await decide(f.owner, { decision: 'deny' }))).toBe(
    'already_decided',
  );
});

it('R16: GET /runs/:runId/screen lista sessões, omite o desktop de quem não pode ver e 403 sem acesso à conversa', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  await f.service.ensureBrowserSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
  });
  await f.service.startDesktopSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
    approvalId: null,
    validity: '15m',
  });
  const asOwner = (await (
    await f.call(f.owner, 'GET', `/runs/${runId}/screen`)
  ).json()) as {
    sessions: Array<{
      kind: string;
      controlledBy: unknown;
      helpRequested: unknown;
    }>;
  };
  expect(asOwner.sessions.map((s) => s.kind).sort()).toEqual([
    'browser',
    'desktop',
  ]);
  expect(asOwner.sessions[0]).toMatchObject({
    controlledBy: null,
    helpRequested: null,
  });
  const asMember = (await (
    await f.call(f.member, 'GET', `/runs/${runId}/screen`)
  ).json()) as { sessions: Array<{ kind: string }> };
  expect(asMember.sessions.map((s) => s.kind)).toEqual(['browser']);
  await f.db
    .delete(schema.channelMembers)
    .where(and(eq(schema.channelMembers.memberId, f.memberMemberId)));
  const forbidden = await f.call(f.member, 'GET', `/runs/${runId}/screen`);
  expect(forbidden.status).toBe(403);
  expect(
    ((await forbidden.json()) as { error: { code: string } }).error.code,
  ).toBe('screen_forbidden');
});

it('A31: o catálogo não lista playwright-mcp e a instalação devolve 404 preset_not_found', async () => {
  const f = await fixture();
  const catalog = (await (
    await f.call(f.owner, 'GET', '/connectors/catalog')
  ).json()) as {
    presets?: Array<{ key: string }>;
    connectors?: Array<{ key: string }>;
  };
  const keys = JSON.stringify(catalog);
  expect(keys).not.toContain('playwright');
  const res = await f.call(
    f.owner,
    'POST',
    '/connectors/catalog/playwright-mcp/install',
    {},
  );
  expect(res.status).toBe(404);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
    'preset_not_found',
  );
});

it('A27: GET evidence de desktop nega quem não pode ver (hidden) e entrega a imagem ao dono', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const stored = await f.service.storeEvidence({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    kind: 'desktop',
    seq: 1,
    mime: 'image/jpeg',
    data: Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.from('jpg'),
    ]).toString('base64'),
  });
  const hidden = await f.call(
    f.member,
    'GET',
    `/runs/${runId}/evidence/${stored.evidenceId}`,
  );
  expect(hidden.status).toBe(200);
  expect(await hidden.json()).toEqual({ hidden: true, kind: 'desktop' });
  const owner = await f.call(
    f.owner,
    'GET',
    `/runs/${runId}/evidence/${stored.evidenceId}`,
  );
  expect(owner.status).toBe(200);
  expect(owner.headers.get('content-type')).toBe('image/jpeg');
  expect(
    Buffer.from(await owner.arrayBuffer())
      .subarray(3)
      .toString(),
  ).toBe('jpg');
  expect(owner.headers.get('x-content-type-options')).toBe('nosniff');
});

it('A22: permissões da máquina: membro lê, só o dono pede nova checagem', async () => {
  const f = await fixture();
  expect(
    await (
      await f.call(f.member, 'GET', `/machines/${f.machineId}/permissions`)
    ).json(),
  ).toMatchObject({
    machineId: f.machineId,
    online: true,
    desktop: { accessibility: 'granted' },
  });
  expect(
    (
      await f.call(
        f.member,
        'POST',
        `/machines/${f.machineId}/permissions/recheck`,
      )
    ).status,
  ).toBe(403);
  const recheck = await f.call(
    f.owner,
    'POST',
    `/machines/${f.machineId}/permissions/recheck`,
  );
  expect(recheck.status).toBe(202);
  expect(f.sent).toContainEqual([
    f.machineId,
    { type: 'capabilities.refresh' },
  ]);
  expect(f.published).toHaveLength(0);
  expect(
    (await f.call(f.owner, 'GET', `/machines/${newId()}/permissions`)).status,
  ).toBe(404);
});

it('rev 8: IDN vira punycode antes de validar', async () => {
  const f = await fixture();
  const res = await f.call(
    f.owner,
    'PUT',
    `/agents/${f.agentId}/browser-desktop/browser-domains`,
    { domains: [{ domain: 'Bücher.exemplo.com' }] },
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    domains: [{ domain: 'xn--bcher-kva.exemplo.com' }],
  });
});

it('rev 16: Parar manda screen.stop uma única vez', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const s = await f.service.ensureBrowserSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
  });
  const res = await f.call(f.owner, 'POST', `/runs/${runId}/screen/stop`, {
    sessionId: s.sessionId,
  });
  expect(res.status).toBe(200);
  expect(f.sent.filter(([, fr]) => fr.type === 'screen.stop')).toHaveLength(1);
});

it('rev 17: excluir o agente nega as aprovações de desktop pendentes', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.ownerMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'done',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  await f.db.insert(schema.approvals).values({
    id: newId(),
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    toolName: 'desktop_session',
    input: {},
    actionHash: 'h',
    title: 't',
    detail: 'd',
    deciderScope: 'owner',
  });
  f.hub.deleteBrowserProfile = async () => ({ ok: true });
  const res = await f.call(f.owner, 'DELETE', `/agents/${f.agentId}`);
  expect(res.status).toBe(204);
  const [approval] = await f.db.select().from(schema.approvals);
  expect(approval?.status).toBe('denied');
});

it('N5: recusa do runner no reset do perfil vira evento de realtime', async () => {
  const f = await fixture();
  const url = `/agents/${f.agentId}/browser-desktop/browser-profile/reset`;
  expect((await f.call(f.owner, 'POST', url)).status).toBe(202);
  f.profileDeletes[0]?.resolve({ ok: false, code: 'session_active' } as never);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  expect(
    f.published.find((e) => e.event.type === 'browser.profile.reset')?.event,
  ).toMatchObject({ agentId: f.agentId, ok: false, code: 'session_active' });
  const [agent] = await f.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, f.agentId));
  expect(agent?.browserProfileResetAt).toBeNull();
});

it('A45: GET /runs/:runId/screen devolve canControl e runs incluem startedByMemberId', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  await f.service.ensureBrowserSession({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    machineId: f.machineId,
  });

  const third = await createTestSession(f.db);
  const thirdMemberId = newId();
  await f.db.insert(schema.members).values({
    id: thirdMemberId,
    orgId: f.orgId,
    userId: third.user.id,
    role: 'member',
  });
  await f.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: f.orgId,
    channelId: f.channelId,
    memberId: thirdMemberId,
  });

  const ownerScreen = (await (
    await f.call(f.owner, 'GET', `/runs/${runId}/screen`)
  ).json()) as { canControl: boolean };
  const starterScreen = (await (
    await f.call(f.member, 'GET', `/runs/${runId}/screen`)
  ).json()) as { canControl: boolean };
  const otherScreen = (await (
    await f.call(third, 'GET', `/runs/${runId}/screen`)
  ).json()) as { canControl: boolean };
  expect(ownerScreen.canControl).toBe(true);
  expect(starterScreen.canControl).toBe(true);
  expect(otherScreen.canControl).toBe(false);

  const feed = (await (
    await f.call(f.member, 'GET', `/channels/${f.channelId}/messages`)
  ).json()) as {
    runs: Array<{ id: string; startedByMemberId: string | null }>;
  };
  expect(feed.runs.find((r) => r.id === runId)?.startedByMemberId).toBe(
    f.memberMemberId,
  );
});

it('A46: passos screenshot vêm em GET messages e GET tasks/:id/runs com evidenceId e hidden por visibilidade', async () => {
  const f = await fixture();
  const messageId = newId();
  const runId = newId();
  const taskId = newId();
  const taskRunId = newId();
  const third = await createTestSession(f.db);
  const thirdMemberId = newId();
  await f.db.insert(schema.members).values({
    id: thirdMemberId,
    orgId: f.orgId,
    userId: third.user.id,
    role: 'member',
  });
  await f.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: f.orgId,
    channelId: f.channelId,
    memberId: thirdMemberId,
  });

  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberMemberId,
    body: 'x',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const jpg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff]),
    Buffer.from('jpg'),
  ]).toString('base64');
  const browserEv = await f.service.storeEvidence({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    kind: 'browser',
    seq: 1,
    mime: 'image/jpeg',
    data: jpg,
  });
  const desktopEv = await f.service.storeEvidence({
    orgId: f.orgId,
    runId,
    agentId: f.agentId,
    kind: 'desktop',
    seq: 1,
    mime: 'image/jpeg',
    data: jpg,
  });

  // Outro membro: vê browser com evidenceId, vê desktop com hidden:true e evidenceId:null
  const otherFeed = (await (
    await f.call(third, 'GET', `/channels/${f.channelId}/messages`)
  ).json()) as {
    steps: Array<{
      kind: string;
      evidenceId?: string | null;
      hidden?: boolean;
      data?: { kind?: string };
    }>;
  };
  const otherBrowser = otherFeed.steps.find(
    (s) => s.kind === 'screenshot' && s.data?.kind === 'browser',
  );
  const otherDesktop = otherFeed.steps.find(
    (s) => s.kind === 'screenshot' && s.data?.kind === 'desktop',
  );
  expect(otherBrowser).toMatchObject({
    kind: 'screenshot',
    evidenceId: browserEv.evidenceId,
  });
  expect(otherBrowser?.hidden).toBeFalsy();
  expect(otherDesktop).toMatchObject({
    kind: 'screenshot',
    hidden: true,
    evidenceId: null,
  });

  // Iniciador e dono: veem desktop com evidenceId e sem hidden
  const starterFeed = (await (
    await f.call(f.member, 'GET', `/channels/${f.channelId}/messages`)
  ).json()) as {
    steps: Array<{
      kind: string;
      evidenceId?: string | null;
      hidden?: boolean;
      data?: { kind?: string };
    }>;
  };
  const starterDesktop = starterFeed.steps.find(
    (s) => s.kind === 'screenshot' && s.data?.kind === 'desktop',
  );
  expect(starterDesktop).toMatchObject({
    kind: 'screenshot',
    evidenceId: desktopEv.evidenceId,
  });
  expect(starterDesktop?.hidden).toBeFalsy();

  // Tarefa: GET /tasks/:taskId/runs também inclui screenshot com a mesma regra
  await f.db.insert(schema.tasks).values({
    id: taskId,
    orgId: f.orgId,
    title: 'T',
    criteria: [{ id: 'c1', text: 'Done' }],
    createdByMemberId: f.memberMemberId,
    assigneeKind: 'agent',
    assigneeAgentId: f.agentId,
    verifierAgentId: f.agentId,
    originChannelId: f.channelId,
    status: 'in_progress',
  });
  await f.db.insert(schema.agentRuns).values({
    id: taskRunId,
    orgId: f.orgId,
    agentId: f.agentId,
    channelId: f.channelId,
    taskId,
    reason: 'task',
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  const taskDesktopEv = await f.service.storeEvidence({
    orgId: f.orgId,
    runId: taskRunId,
    agentId: f.agentId,
    kind: 'desktop',
    seq: 1,
    mime: 'image/jpeg',
    data: jpg,
  });

  const otherRuns = (await (
    await f.call(third, 'GET', `/tasks/${taskId}/runs`)
  ).json()) as {
    runs: Array<{
      id: string;
      startedByMemberId: string | null;
      steps: Array<{
        kind: string;
        evidenceId?: string | null;
        hidden?: boolean;
      }>;
    }>;
  };
  expect(otherRuns.runs[0]?.startedByMemberId).toBe(f.memberMemberId);
  expect(
    otherRuns.runs[0]?.steps.find((s) => s.kind === 'screenshot'),
  ).toMatchObject({
    kind: 'screenshot',
    hidden: true,
    evidenceId: null,
  });

  const ownerRuns = (await (
    await f.call(f.owner, 'GET', `/tasks/${taskId}/runs`)
  ).json()) as {
    runs: Array<{
      id: string;
      steps: Array<{
        kind: string;
        evidenceId?: string | null;
        hidden?: boolean;
      }>;
    }>;
  };
  const ownerStep = ownerRuns.runs[0]?.steps.find(
    (s) => s.kind === 'screenshot',
  );
  expect(ownerStep).toMatchObject({
    kind: 'screenshot',
    evidenceId: taskDesktopEv.evidenceId,
  });
  expect(ownerStep?.hidden).toBeFalsy();

  // O seam simula um controlador comum autorizado pelo relay, distinto do dono e do iniciador.
  const controller = await createTestSession(f.db);
  const controllerMemberId = newId();
  await f.db.insert(schema.members).values({
    id: controllerMemberId,
    orgId: f.orgId,
    userId: controller.user.id,
    role: 'member',
  });
  await f.db.insert(schema.channelMembers).values({
    id: newId(),
    orgId: f.orgId,
    channelId: f.channelId,
    memberId: controllerMemberId,
  });
  const session = await f.service.startDesktopSession({
    orgId: f.orgId,
    runId: taskRunId,
    agentId: f.agentId,
    machineId: f.machineId,
    approvalId: null,
    validity: '15m',
  });
  f.relay.controllerOf = (sessionId) =>
    sessionId === session.sessionId ? controllerMemberId : null;

  const controllerRuns = (await (
    await f.call(controller, 'GET', `/tasks/${taskId}/runs`)
  ).json()) as {
    runs: Array<{
      id: string;
      startedByMemberId: string | null;
      steps: Array<{
        kind: string;
        evidenceId?: string | null;
        hidden?: boolean;
      }>;
    }>;
  };
  expect(controllerRuns.runs[0]?.startedByMemberId).toBe(f.memberMemberId);
  expect(
    controllerRuns.runs[0]?.steps.find((s) => s.kind === 'screenshot'),
  ).toMatchObject({
    kind: 'screenshot',
    evidenceId: taskDesktopEv.evidenceId,
  });
  expect(
    controllerRuns.runs[0]?.steps.find((s) => s.kind === 'screenshot')?.hidden,
  ).toBeFalsy();

  const plainMemberRuns = (await (
    await f.call(third, 'GET', `/tasks/${taskId}/runs`)
  ).json()) as {
    runs: Array<{
      id: string;
      steps: Array<{
        kind: string;
        evidenceId?: string | null;
        hidden?: boolean;
      }>;
    }>;
  };
  expect(
    plainMemberRuns.runs[0]?.steps.find((s) => s.kind === 'screenshot'),
  ).toMatchObject({
    kind: 'screenshot',
    hidden: true,
    evidenceId: null,
  });
});
