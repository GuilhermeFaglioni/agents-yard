import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createToolGateway, type TurnCtx } from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from '../../../../packages/engine/src/test-utils';
import { dispatchMcpPermission } from '../mcp-call';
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
  it('A9: chamada MCP comum expira em 30 s e elicitation autenticada recebe decisão aos 45 s', async () => {
    const fixture = await createEngineFixture();
    cleanup.push(() => fixture.close());
    const triggerMessageId = newId();
    const runId = newId();
    await fixture.db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId: fixture.orgId,
      channelId: fixture.channelId,
      authorKind: 'member',
      authorMemberId: fixture.memberId,
      body: 'Confirme a solicitação do conector.',
      hop: 0,
    });
    await fixture.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: fixture.orgId,
      agentId: fixture.yardieId,
      channelId: fixture.channelId,
      triggerMessageId,
      status: 'running',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    const ctx: TurnCtx = {
      orgId: fixture.orgId,
      runId,
      agentId: fixture.yardieId,
      channelId: fixture.channelId,
      triggerMemberId: fixture.memberId,
      turnSeq: 1,
      mcpServers: [{ id: 'calendar-id', name: 'calendar' }],
    };
    const start = Date.now();
    let fakeNow = start;
    const gatewayWaiter: { wake: (() => void) | null } = { wake: null };
    const approvals: Array<{ id: string }> = [];
    let resolveApproval!: (approval: { id: string }) => void;
    const approvalPublished = new Promise<{ id: string }>((resolve) => {
      resolveApproval = resolve;
    });
    const gateway = createToolGateway({
      db: fixture.db,
      queue: fixture.queue,
      clock: () => new Date(fakeNow),
      mcpElicitationTimeoutMs: 230_000,
      mcpElicitationWait: () =>
        new Promise<void>((resolve) => {
          gatewayWaiter.wake = resolve;
        }),
      events: {
        publish(event: never) {
          const item = event as {
            type: string;
            approval?: { id: string; status: string };
          };
          if (
            item.type === 'approval.updated' &&
            item.approval?.status === 'pending'
          ) {
            approvals.push(item.approval);
            resolveApproval(item.approval);
          }
        },
      },
    });
    const timers = new ManualTimers();
    let activeCall: (() => boolean) | undefined;
    let ordinaryActive: (() => boolean) | undefined;
    const hub = createMachineHub({
      db: fixture.db,
      timers,
      mcpCall: async (call, _turn, isActive) => {
        if (call.name === 'mcp__yard__elicitation') {
          activeCall = isActive;
          const result = await dispatchMcpPermission(
            gateway,
            ctx,
            call,
            undefined,
            isActive,
          );
          return { type: 'mcp.result', id: call.id, ok: true, result };
        }
        ordinaryActive = isActive;
        return new Promise(() => {});
      },
    });
    const [machine] = await fixture.db.select().from(schema.machines);
    if (!machine) throw new Error('A9: runner machine missing');
    const runnerToken = 'integration-runner-token';
    await fixture.db
      .update(schema.machines)
      .set({
        tokenHash: await Bun.CryptoHasher.hash('sha256', runnerToken, 'hex'),
      })
      .where(eq(schema.machines.id, machine.id));
    const socket = new FakeSocket();
    hub.open(socket);
    await hub.message(socket, JSON.stringify(hello(runnerToken)));
    const turn = {
      ...brainTurn(),
      orgId: fixture.orgId,
      runId,
      toolToken: 'integration-turn-token',
    };
    const turnController = new AbortController();
    const turnIterator = hub
      .request(machine.id, turn, turnController.signal)
      [Symbol.asyncIterator]();
    const turnNext = turnIterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const turnRequest = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'request') ??
        'null',
    ) as { id: string };
    const callFrame = (id: string, name: string, input: unknown) => ({
      type: 'mcp.call',
      id,
      turnId: turnRequest.id,
      toolToken: 'integration-turn-token',
      kind: 'permission',
      name,
      input,
      workdir: '/tmp/agent',
      home: '/tmp/home',
    });
    const ordinary = hub.message(
      socket,
      JSON.stringify(
        callFrame('ordinary-call', 'mcp__calendar__ordinary_tool', {}),
      ),
    );
    const elicitation = hub.message(
      socket,
      JSON.stringify(
        callFrame(`hook:${turnRequest.id}-2`, 'mcp__yard__elicitation', {
          mcp_server_name: 'calendar',
          message: 'Confirm this connector request?',
          mode: 'form',
          requested_schema: { type: 'object', properties: {} },
        }),
      ),
    );
    const approval = await approvalPublished;
    await waitFor(() => gatewayWaiter.wake !== null);
    fakeNow += 30_000;
    timers.advance(30_000);
    const wakeAtThirty = gatewayWaiter.wake as (() => void) | null;
    gatewayWaiter.wake = null;
    wakeAtThirty?.();
    await waitFor(() => gatewayWaiter.wake !== null);
    await ordinary;
    const ordinaryResult = socket.sent
      .map(
        (value) =>
          JSON.parse(value) as {
            type: string;
            id?: string;
            error?: { code?: string };
          },
      )
      .find(
        (frame) => frame.type === 'mcp.result' && frame.id === 'ordinary-call',
      );
    expect(ordinaryResult).toMatchObject({
      type: 'mcp.result',
      error: { code: 'timeout' },
    });
    expect(
      socket.sent.some((value) => {
        const frame = JSON.parse(value) as { type: string; id?: string };
        return (
          frame.type === 'mcp.result' && frame.id === `hook:${turnRequest.id}-2`
        );
      }),
    ).toBe(false);
    // A10: o prazo do hub encerra a chamada dele, e só a dele.
    expect(ordinaryActive?.()).toBe(false);
    expect(activeCall?.()).toBe(true);
    expect(approvals).toHaveLength(1);

    fakeNow += 15_000;
    timers.advance(15_000);
    await gateway.decideApproval({
      orgId: fixture.orgId,
      approvalId: approval.id,
      memberId: fixture.memberId,
      decision: 'approve',
    });
    const wakeAtFortyFive = gatewayWaiter.wake as (() => void) | null;
    gatewayWaiter.wake = null;
    wakeAtFortyFive?.();
    await elicitation;
    const elicitationResult = socket.sent
      .map(
        (value) =>
          JSON.parse(value) as { type: string; id?: string; result?: unknown },
      )
      .find(
        (frame) =>
          frame.type === 'mcp.result' &&
          frame.id === `hook:${turnRequest.id}-2`,
      );
    expect(elicitationResult?.result).toMatchObject({
      hookSpecificOutput: { action: 'accept', content: {} },
    });
    expect(fakeNow - start).toBe(45_000);
    // A10: respondida, a chamada acabou.
    expect(activeCall?.()).toBe(false);
    // A10: a queda do runner também encerra a chamada que ainda esperava.
    void hub.message(
      socket,
      JSON.stringify(
        callFrame('ordinary-call-2', 'mcp__calendar__ordinary_tool', {}),
      ),
    );
    await waitFor(() => ordinaryActive?.() === true);
    await hub.close(socket);
    expect(ordinaryActive?.()).toBe(false);
    turnController.abort();
    await turnNext;
  });
  it('A1: hello v14 aceita Codex opcional e guarda disponibilidade por máquina', async () => {
    const { db, socket, hub } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    expect(socket.closed).toEqual([]);
    expect(socket.sent.map((value) => JSON.parse(value))).toContainEqual({
      type: 'welcome',
      protocolVersion: 14,
      machineId: 'machine',
    });
    expect(
      (
        hub as unknown as { codexAvailable(machineId: string): boolean }
      ).codexAvailable('machine'),
    ).toBe(true);
  });
  it('A9: login por código valida o quadro, persiste só estado e mascara email recebido', async () => {
    const { db, hub, socket } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    await db.insert(schema.modelProviders).values({
      id: 'provider',
      orgId: 'org',
      name: 'ChatGPT',
      kind: 'chatgpt_subscription',
    });
    const starting = hub.startProviderLogin('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ),
    );
    const start = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ) ?? 'null',
    ) as { id: string };
    const pending = {
      type: 'provider.login.update',
      id: start.id,
      orgId: 'org',
      providerId: 'provider',
      status: 'pending',
      verificationUrl: 'https://auth.openai.com/codex/device',
      userCode: 'ABCD-EFGH',
    };
    await hub.message(
      socket,
      JSON.stringify({ ...pending, id: 'not-the-request', userCode: 'BAD' }),
    );
    await hub.message(
      socket,
      JSON.stringify({ ...pending, privateCredential: 'must be ignored' }),
    );
    expect(hub.getProviderLogin('machine', 'provider')).toBeUndefined();
    await hub.message(socket, JSON.stringify(pending));
    const result = await starting;
    expect(result).toMatchObject({
      ok: true,
      login: {
        status: 'pending',
        code: {
          url: 'https://auth.openai.com/codex/device',
          userCode: 'ABCD-EFGH',
        },
      },
    });
    expect(await db.select().from(schema.modelProviderLogins)).toEqual([]);
    const repeated = await hub.startProviderLogin('machine', 'org', 'provider');
    expect(repeated).toMatchObject({
      ok: true,
      login: {
        status: 'pending',
        code: {
          url: 'https://auth.openai.com/codex/device',
          userCode: 'ABCD-EFGH',
        },
      },
    });
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: start.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'connected',
        email: 'gui*lh@example.com',
        plan: 'plus',
      }),
    );
    await waitFor(async () =>
      (await db.select().from(schema.modelProviderLogins)).some(
        (login) => login.status === 'connected',
      ),
    );
    const [stored] = await db.select().from(schema.modelProviderLogins);
    expect(stored).toMatchObject({
      providerId: 'provider',
      machineId: 'machine',
      orgId: 'org',
      status: 'connected',
      email: 'g***@example.com',
      plan: 'plus',
    });
    expect(JSON.stringify(stored)).not.toContain('ABCD-EFGH');
  });
  it('A9: status transitório preserva connected e resposta velha não vence logout', async () => {
    const { db, hub, socket } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    await db.insert(schema.modelProviders).values({
      id: 'provider',
      orgId: 'org',
      name: 'ChatGPT',
      kind: 'chatgpt_subscription',
    });
    await db.insert(schema.modelProviderLogins).values({
      providerId: 'provider',
      machineId: 'machine',
      orgId: 'org',
      status: 'connected',
      email: 'g***@example.com',
      plan: 'plus',
    });

    const statusRequest = hub.providerStatus('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'provider.status'),
    );
    const status = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'provider.status',
      ) ?? 'null',
    ) as { id: string };
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: status.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'failed',
        message: 'credential_failed',
      }),
    );
    await statusRequest;
    expect(
      (await db.select().from(schema.modelProviderLogins))[0]?.status,
    ).toBe('connected');

    const oldStatusRequest = hub.providerStatus('machine', 'org', 'provider');
    await waitFor(
      () =>
        socket.sent.filter(
          (value) => JSON.parse(value).type === 'provider.status',
        ).length === 2,
    );
    const oldStatus = JSON.parse(
      socket.sent
        .filter((value) => JSON.parse(value).type === 'provider.status')
        .at(-1) ?? 'null',
    ) as { id: string };
    const logoutRequest = hub.logoutProvider('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'provider.logout'),
    );
    const logout = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'provider.logout',
      ) ?? 'null',
    ) as { id: string };
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: oldStatus.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'failed',
        message: 'account_unavailable',
      }),
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: logout.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'disconnected',
      }),
    );
    await logoutRequest;
    await oldStatusRequest;
    expect(
      (await db.select().from(schema.modelProviderLogins))[0]?.status,
    ).toBe('disconnected');
  });
  it('A9: conta que saiu fica desconectada, logout que falha mantém o estado e codex_missing encerra o pedido', async () => {
    const { db, hub, socket } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    await db.insert(schema.modelProviders).values({
      id: 'provider',
      orgId: 'org',
      name: 'ChatGPT',
      kind: 'chatgpt_subscription',
    });
    await db.insert(schema.modelProviderLogins).values({
      providerId: 'provider',
      machineId: 'machine',
      orgId: 'org',
      status: 'connected',
    });
    const reply = async (type: string, update: Record<string, string>) => {
      const find = () =>
        socket.sent.filter((value) => JSON.parse(value).type === type).at(-1);
      await waitFor(() => Boolean(find()));
      await hub.message(
        socket,
        JSON.stringify({
          type: 'provider.login.update',
          id: JSON.parse(find() ?? 'null').id,
          orgId: 'org',
          providerId: 'provider',
          ...update,
        }),
      );
    };
    const stored = async () =>
      (await db.select().from(schema.modelProviderLogins))[0]?.status;

    const logout = hub.logoutProvider('machine', 'org', 'provider');
    await reply('provider.logout', {
      status: 'failed',
      message: 'credential_failed',
    });
    expect(await logout).toEqual({ ok: false, code: 'logout_failed' });
    expect(await stored()).toBe('connected');

    const status = hub.providerStatus('machine', 'org', 'provider');
    await reply('provider.status', { status: 'disconnected' });
    await status;
    expect(await stored()).toBe('disconnected');

    const login = hub.startProviderLogin('machine', 'org', 'provider');
    await reply('provider.login.start', {
      status: 'failed',
      message: 'codex_missing',
    });
    expect(await login).toEqual({ ok: false, code: 'codex_missing' });
  });
  it('A9: status e logout expiram em 30 s; queda falha login pendente', async () => {
    const { db, hub, socket, timers } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    await db.insert(schema.modelProviders).values({
      id: 'provider',
      orgId: 'org',
      name: 'ChatGPT',
      kind: 'chatgpt_subscription',
    });

    const status = hub.providerStatus('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'provider.status'),
    );
    timers.advance(30_000);
    expect(await status).toEqual({ ok: false, code: 'logout_failed' });
    await hub.message(socket, JSON.stringify({ type: 'ping', ts: 1 }));
    const logout = hub.logoutProvider('machine', 'org', 'provider');
    timers.advance(30_000);
    expect(await logout).toEqual({ ok: false, code: 'logout_failed' });

    const starting = hub.startProviderLogin('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ),
    );
    const request = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ) ?? 'null',
    ) as { id: string };
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: request.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'pending',
        verificationUrl: 'https://auth.openai.com/codex/device',
        userCode: 'ABCD-EFGH',
      }),
    );
    expect((await starting).ok).toBe(true);
    await hub.close(socket);
    await waitFor(async () =>
      (await db.select().from(schema.modelProviderLogins)).some(
        (login) => login.status === 'failed',
      ),
    );
    expect(
      (await db.select().from(schema.modelProviderLogins))[0],
    ).toMatchObject({ status: 'failed', message: 'start_failed' });
    expect(hub.getProviderLogin('machine', 'provider')).toBeUndefined();
  });
  it('A9: login cancela no runner e grava failed/timeout após 15 min', async () => {
    const { db, hub, socket, timers } = await connectedHub({
      available: true,
      version: '0.179.0',
    });
    cleanup.push(() => db.$client.close());
    await db.insert(schema.modelProviders).values({
      id: 'provider',
      orgId: 'org',
      name: 'ChatGPT',
      kind: 'chatgpt_subscription',
    });
    const starting = hub.startProviderLogin('machine', 'org', 'provider');
    await waitFor(() =>
      socket.sent.some(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ),
    );
    const request = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'provider.login.start',
      ) ?? 'null',
    ) as { id: string };
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: request.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'pending',
        verificationUrl: 'https://auth.openai.com/codex/device',
        userCode: 'ABCD-EFGH',
      }),
    );
    expect((await starting).ok).toBe(true);
    await hub.message(socket, JSON.stringify({ type: 'ping', ts: 2 }));
    for (let i = 0; i < 18; i++) {
      timers.advance(50_000);
      if (i < 17)
        await hub.message(socket, JSON.stringify({ type: 'ping', ts: i }));
    }
    await waitFor(async () =>
      (await db.select().from(schema.modelProviderLogins)).some(
        (login) => login.message === 'timeout',
      ),
    );
    expect(
      socket.sent
        .map((value) => JSON.parse(value))
        .some(
          (frame) =>
            frame.type === 'provider.login.cancel' && frame.id === request.id,
        ),
    ).toBe(true);
    expect(
      (await db.select().from(schema.modelProviderLogins))[0],
    ).toMatchObject({ status: 'failed', message: 'timeout' });
    await hub.message(
      socket,
      JSON.stringify({
        type: 'provider.login.update',
        id: request.id,
        orgId: 'org',
        providerId: 'provider',
        status: 'connected',
        email: 'late@example.com',
      }),
    );
    expect(
      (await db.select().from(schema.modelProviderLogins))[0],
    ).toMatchObject({ status: 'failed', message: 'timeout' });
  });
  it('routes file operations through the oldest canonical machine when several exist', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    await db.insert(schema.machines).values({
      id: 'machine-new',
      orgId: 'org',
      name: 'Newer',
      tokenHash: 'newer-token',
    });
    const operation = hub.fileOperation('org', {
      type: 'fs.list',
      root: { kind: 'workspace' },
      path: '',
    });
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'fs.list'),
    );
    expect(JSON.parse(socket.sent.at(-1) ?? 'null').orgId).toBe('org');
    const frame = JSON.parse(socket.sent.at(-1) ?? 'null');
    await hub.message(
      socket,
      JSON.stringify({
        type: 'fs.result',
        id: frame.id,
        ok: true,
        result: { entries: [] },
      }),
    );
    await expect(operation).resolves.toMatchObject({ ok: true });
  });
  it('correlates filesystem operations with the authenticated v8 runner', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const operation = hub.fileOperation('org', {
      type: 'fs.list',
      root: { kind: 'workspace' },
      path: '',
    });
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'fs.list'),
    );
    const frame = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'fs.list') ??
        'null',
    );
    expect(frame).toMatchObject({
      type: 'fs.list',
      orgId: 'org',
      root: { kind: 'workspace' },
      path: '',
    });
    await hub.message(
      socket,
      JSON.stringify({
        type: 'fs.result',
        id: frame.id,
        ok: true,
        result: { entries: [] },
      }),
    );
    await expect(operation).resolves.toEqual({
      type: 'fs.result',
      id: frame.id,
      ok: true,
      result: { entries: [] },
    });
  });
  it('correlates git worktree requests with the authenticated v8 runner', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const operation = hub.gitWorktreeCreate('org', {
      teamId: 'team',
      repoUrl: 'https://example.test/repo.git',
      baseBranch: 'main',
      rootTaskId: '0123456789abcdef',
    });
    await waitFor(() =>
      socket.sent.some(
        (value) => JSON.parse(value).type === 'git.worktree.create',
      ),
    );
    const frame = JSON.parse(
      socket.sent.find(
        (value) => JSON.parse(value).type === 'git.worktree.create',
      ) ?? 'null',
    );
    expect(frame).toMatchObject({
      type: 'git.worktree.create',
      orgId: 'org',
      teamId: 'team',
      baseBranch: 'main',
    });
    await hub.message(
      socket,
      JSON.stringify({
        type: 'git.worktree.result',
        id: frame.id,
        ok: true,
        path: '/runner/worktrees/task',
      }),
    );
    await expect(operation).resolves.toMatchObject({
      ok: true,
      path: '/runner/worktrees/task',
    });
  });
  it('authorizes CLI argv only for the active run and returns the decision frame', async () => {
    const { db } = await connectedHub();
    cleanup.push(() => db.$client.close());
    let authorizations = 0;
    let authorizedHome = '';
    const hub = createMachineHub({
      db,
      cliAuthorize: (request) => {
        authorizations++;
        authorizedHome = request.home;
        return true;
      },
    });
    const socket = new FakeSocket();
    hub.open(socket);
    await hub.message(socket, JSON.stringify(hello('secret-token')));
    const turn = {
      ...brainTurn(),
      cliTools: [
        {
          id: 'cli-gh',
          name: 'GitHub',
          command: 'gh',
          description: 'GitHub',
          presetKey: 'gh',
        },
      ],
      turnCtx: {
        orgId: 'org',
        runId: 'run',
        agentId: 'agent',
        channelId: null,
        triggerMemberId: null,
        turnSeq: 4,
        cliCommands: ['gh'],
        trustedCliCommands: ['gh'],
        trustedCliPresetKeys: { gh: 'gh' },
      },
    };
    const iterator = hub
      .request('machine', turn as never, new AbortController().signal)
      [Symbol.asyncIterator]();
    const pending = iterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const rogueToken = 'other-machine-token';
    const rogueHash = await Bun.CryptoHasher.hash('sha256', rogueToken, 'hex');
    await db.insert(schema.machines).values({
      id: 'machine-other',
      orgId: 'org',
      name: 'Other runner',
      tokenHash: rogueHash,
    });
    const rogue = new FakeSocket();
    hub.open(rogue);
    await hub.message(rogue, JSON.stringify(hello(rogueToken)));
    await hub.message(
      rogue,
      JSON.stringify({
        type: 'cli.authorize',
        id: 'cli-rogue',
        runId: 'run',
        turnSeq: 4,
        cliToolId: 'cli-gh',
        argv: ['search', 'repos', 'yard'],
        cwd: '/work/agent',
      }),
    );
    await waitFor(() =>
      rogue.sent.some((value) => JSON.parse(value).type === 'cli.authorized'),
    );
    expect(
      JSON.parse(
        rogue.sent.find(
          (value) => JSON.parse(value).type === 'cli.authorized',
        ) ?? 'null',
      ),
    ).toMatchObject({ id: 'cli-rogue', allow: false });
    expect(authorizations).toBe(0);
    await hub.message(
      socket,
      JSON.stringify({
        type: 'cli.authorize',
        id: 'cli-1',
        runId: 'run',
        turnSeq: 4,
        cliToolId: 'cli-gh',
        argv: ['search', 'repos', 'yard'],
        cwd: '/work/agent',
        home: '/runner/home',
      }),
    );
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'cli.authorized'),
    );
    expect(
      JSON.parse(
        socket.sent.find(
          (value) => JSON.parse(value).type === 'cli.authorized',
        ) ?? 'null',
      ),
    ).toEqual({ type: 'cli.authorized', id: 'cli-1', allow: true });
    expect(authorizations).toBe(1);
    expect(authorizedHome).toBe('/runner/home');
    for (const [id, home] of [
      ['cli-empty-home', ''],
      ['cli-relative-home', 'runner/home'],
    ]) {
      await hub.message(
        socket,
        JSON.stringify({
          type: 'cli.authorize',
          id,
          runId: 'run',
          turnSeq: 4,
          cliToolId: 'cli-gh',
          argv: ['search'],
          cwd: '/work/agent',
          home,
        }),
      );
      await waitFor(() =>
        socket.sent.some(
          (value) =>
            JSON.parse(value).type === 'cli.authorized' &&
            JSON.parse(value).id === id,
        ),
      );
      expect(
        JSON.parse(
          socket.sent.find(
            (value) =>
              JSON.parse(value).type === 'cli.authorized' &&
              JSON.parse(value).id === id,
          ) ?? 'null',
        ),
      ).toMatchObject({ id, allow: false });
    }
    expect(authorizations).toBe(1);
    await hub.message(
      socket,
      JSON.stringify({
        type: 'cli.authorize',
        id: 'cli-2',
        runId: 'wrong-run',
        turnSeq: 4,
        cliToolId: 'cli-gh',
        argv: ['auth', 'token'],
        cwd: '/work/agent',
      }),
    );
    await waitFor(() =>
      socket.sent.some(
        (value) =>
          JSON.parse(value).type === 'cli.authorized' &&
          JSON.parse(value).id === 'cli-2',
      ),
    );
    expect(
      JSON.parse(
        socket.sent.find(
          (value) =>
            JSON.parse(value).type === 'cli.authorized' &&
            JSON.parse(value).id === 'cli-2',
        ) ?? 'null',
      ),
    ).toMatchObject({ id: 'cli-2', allow: false });
    expect(authorizations).toBe(1);
    const request = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'request') ??
        'null',
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id: request.id,
        ok: true,
        text: 'done',
        sessionId: 'session',
      }),
    );
    await pending;
    await hub.close(rogue);
  });

  it('retries a pending worktree removal after the canonical runner reconnects', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const removal = hub.gitWorktreeRemove('org', {
      teamId: 'team',
      rootTaskId: '0123456789abcdef',
    });
    await waitFor(() =>
      socket.sent.some(
        (value) => JSON.parse(value).type === 'git.worktree.remove',
      ),
    );
    await hub.close(socket);
    await expect(removal).rejects.toMatchObject({ code: 'machine_offline' });

    const token = 'secret-token';
    const replacement = new FakeSocket();
    hub.open(replacement);
    await hub.message(replacement, JSON.stringify(hello(token)));
    await waitFor(() =>
      replacement.sent.some(
        (value) => JSON.parse(value).type === 'git.worktree.remove',
      ),
    );
    const retry = JSON.parse(
      replacement.sent.find(
        (value) => JSON.parse(value).type === 'git.worktree.remove',
      ) ?? 'null',
    );
    expect(retry).toMatchObject({
      type: 'git.worktree.remove',
      orgId: 'org',
      teamId: 'team',
      rootTaskId: '0123456789abcdef',
    });
    await hub.message(
      replacement,
      JSON.stringify({ type: 'git.worktree.result', id: retry.id, ok: true }),
    );
  });

  it('publishes folder migration conflicts with the authenticated organization', async () => {
    const { db } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const published: unknown[] = [];
    const hub = createMachineHub({
      db,
      publishEvent: async (event) => {
        published.push(event);
      },
    });
    const socket = new FakeSocket();
    hub.open(socket);
    await hub.message(socket, JSON.stringify(hello('secret-token')));

    await hub.message(
      socket,
      JSON.stringify({
        type: 'agent.files_migration_conflict',
        agentId: 'agent-12345678',
        legacyPath: 'agents/yardie-agent1-legado',
        activePath: 'orgs/org/agents/agent-12345678',
      }),
    );

    expect(published).toEqual([
      {
        type: 'agent.files_migration_conflict',
        orgId: 'org',
        agentId: 'agent-12345678',
        legacyPath: 'agents/yardie-agent1-legado',
        activePath: 'orgs/org/agents/agent-12345678',
      },
    ]);
  });

  it('preserves shared task directories and tool restrictions in runner requests', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const controller = new AbortController();
    const iterator = hub
      .request(
        'machine',
        {
          ...brainTurn(),
          addDirs: ['tasks/0193abcd1234'],
          tools: ['Read', 'Glob', 'Grep'],
        },
        controller.signal,
      )
      [Symbol.asyncIterator]();
    const pending = iterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const frame = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'request') ??
        'null',
    );

    expect(frame.turn).toMatchObject({
      orgId: 'org',
      cwd: 'orgs/org/agents/agent',
      addDirs: ['tasks/0193abcd1234'],
      tools: ['Read', 'Glob', 'Grep'],
    });

    controller.abort();
    await pending;
  });

  it('A8: relays mcp.call only for the active turn with its token', async () => {
    const { db, socket, hub } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const calls: string[] = [];
    const inputs: unknown[] = [];
    const relayHub = createMachineHub({
      db,
      mcpCall: (call, turn) => {
        calls.push(`${call.kind}:${call.name ?? ''}:${turn.runId}`);
        inputs.push(call.input);
        return {
          type: 'mcp.result',
          id: call.id,
          ok: true,
          result: { tools: [] },
        };
      },
    });
    const relaySocket = new FakeSocket();
    relayHub.open(relaySocket);
    const token = 'secret-token';
    await relayHub.message(relaySocket, JSON.stringify(hello(token)));
    const turn = {
      ...brainTurn(),
      orgId: 'org',
      toolToken: 'active-turn-token',
    };
    const pending = relayHub
      .request('machine', turn, new AbortController().signal)
      [Symbol.asyncIterator]();
    const pendingNext = pending.next();
    await waitFor(() =>
      relaySocket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const request = JSON.parse(
      relaySocket.sent.find((value) => JSON.parse(value).type === 'request') ??
        'null',
    );
    await relayHub.message(
      relaySocket,
      JSON.stringify({
        type: 'mcp.call',
        id: 'bad',
        turnId: request.id,
        toolToken: 'wrong',
        kind: 'list',
        workdir: '/tmp/agent',
        home: '/tmp/home',
      }),
    );
    expect(JSON.parse(relaySocket.sent.at(-1) ?? 'null')).toMatchObject({
      type: 'mcp.result',
      id: 'bad',
      ok: false,
      error: { code: 'forbidden' },
    });
    await relayHub.message(
      relaySocket,
      JSON.stringify({
        type: 'mcp.call',
        id: 'good',
        turnId: request.id,
        toolToken: 'active-turn-token',
        kind: 'list',
        workdir: '/tmp/agent',
        home: '/tmp/home',
      }),
    );
    expect(JSON.parse(relaySocket.sent.at(-1) ?? 'null')).toMatchObject({
      type: 'mcp.result',
      id: 'good',
      ok: true,
      result: { tools: [] },
    });
    await relayHub.message(
      relaySocket,
      JSON.stringify({
        type: 'mcp.call',
        id: 'send-message',
        turnId: request.id,
        toolToken: 'active-turn-token',
        kind: 'call',
        name: 'send_message',
        input: {
          to: '#geral',
          text: 'Deploy concluído.',
          mentions: ['revisor'],
        },
        workdir: '/tmp/agent',
        home: '/tmp/home',
      }),
    );
    expect(calls).toEqual(['list::run', 'call:send_message:run']);
    expect(inputs).toEqual([
      undefined,
      { to: '#geral', text: 'Deploy concluído.', mentions: ['revisor'] },
    ]);
    await relayHub.message(
      relaySocket,
      JSON.stringify({
        type: 'event',
        id: request.id,
        event: {
          type: 'tool_call',
          toolUseId: 'toolu-1',
          name: 'Write',
          input: { file_path: 'notes.txt' },
          origin: 'cli',
        },
      }),
    );
    expect(await pendingNext).toMatchObject({
      value: { type: 'tool_call', toolUseId: 'toolu-1' },
      done: false,
    });
    await relayHub.message(
      relaySocket,
      JSON.stringify({
        type: 'result',
        id: request.id,
        ok: true,
        text: 'ok',
        sessionId: 'session',
      }),
    );
    expect(await pending.next()).toMatchObject({
      value: { type: 'done', text: 'ok' },
      done: false,
    });
    await pending.next();
    await relayHub.close(relaySocket);
    await hub.close(socket);
  });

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
        if (property !== 'update')
          return Reflect.get(target, property, receiver);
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
    await db
      .insert(schema.organizations)
      .values({ id: 'slow-org', name: 'Slow', slug: 'slow' })
      .onConflictDoNothing();
    await db
      .insert(schema.machines)
      .values({
        id: 'slow-machine',
        orgId: 'slow-org',
        name: 'Slow Runner',
        tokenHash,
      })
      .onConflictDoNothing();
    const slowHub = createMachineHub({ db: delayedDb as typeof db });
    slowHub.open(blocked);
    const helloPending = slowHub.message(blocked, JSON.stringify(hello(token)));
    await started;
    const iterator = slowHub
      .request(
        'slow-machine',
        { ...brainTurn(), orgId: 'slow-org' },
        new AbortController().signal,
      )
      [Symbol.asyncIterator]();
    const request = iterator.next();
    expect(blocked.sent).toHaveLength(0);
    releaseUpdate();
    await helloPending;
    expect(await request).toMatchObject({
      value: { type: 'error', code: 'machine_offline' },
      done: false,
    });
    expect(JSON.parse(blocked.sent[0] ?? 'null').type).toBe('welcome');
  });

  it('01-A1: preflight CLI usa cli.check autenticado e guarda apenas availability', async () => {
    const db = await createTestDb();
    cleanup.push(() => db.$client.close());
    const token = 'cli-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db
      .insert(schema.organizations)
      .values({ id: 'org-cli', name: 'Org', slug: 'org-cli' });
    await db.insert(schema.machines).values({
      id: 'machine-cli',
      orgId: 'org-cli',
      name: 'Runner',
      tokenHash,
    });
    const hub = createMachineHub({ db });
    const socket = new FakeSocket();
    hub.open(socket);
    await hub.message(socket, JSON.stringify(hello(token)));
    const check = hub.cliCheck('machine-cli', 'gh');
    const request = JSON.parse(socket.sent[1] ?? 'null') as {
      type: string;
      id: string;
      command: string;
    };
    expect(request).toMatchObject({ type: 'cli.check', command: 'gh' });
    await hub.message(
      socket,
      JSON.stringify({
        type: 'cli.result',
        id: request.id,
        availability: 'installed',
      }),
    );
    await expect(check).resolves.toBe('installed');
    await hub.close(socket);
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
    await hub.message(old, JSON.stringify(hello(token, 2)));
    expect(old.closed[0]?.code).toBe(1008);
    const v3 = new FakeSocket();
    hub.open(v3);
    await hub.message(v3, JSON.stringify(hello(token, 3)));
    expect(v3.closed[0]?.code).toBe(1008);
    const v4 = new FakeSocket();
    hub.open(v4);
    await hub.message(v4, JSON.stringify(hello(token, 4)));
    expect(v4.closed[0]?.code).toBe(1008);
    const v5 = new FakeSocket();
    hub.open(v5);
    await hub.message(v5, JSON.stringify(hello(token, 5)));
    expect(v5.closed[0]?.code).toBe(1008);
    const v6 = new FakeSocket();
    hub.open(v6);
    await hub.message(v6, JSON.stringify(hello(token, 6)));
    expect(v6.closed[0]?.code).toBe(1008);
    const v7 = new FakeSocket();
    hub.open(v7);
    await hub.message(v7, JSON.stringify(hello(token, 7)));
    expect(v7.closed[0]?.code).toBe(1008);
    const v9 = new FakeSocket();
    hub.open(v9);
    await hub.message(v9, JSON.stringify(hello(token, 9)));
    expect(v9.closed[0]?.code).toBe(1008);
    const v10 = new FakeSocket();
    hub.open(v10);
    await hub.message(v10, JSON.stringify(hello(token, 10)));
    expect(v10.closed[0]?.code).toBe(1008);
    // Passo 15 · 02, A10: o v11 ignoraria o provedor e gastaria o login do computador.
    const v11 = new FakeSocket();
    hub.open(v11);
    await hub.message(v11, JSON.stringify(hello(token, 11)));
    expect(v11.closed[0]?.code).toBe(1008);
    // Passo 15 · 03, A9: o v12 não conhece os anexos do turno.
    const v12 = new FakeSocket();
    hub.open(v12);
    await hub.message(v12, JSON.stringify(hello(token, 12)));
    expect(v12.closed[0]?.code).toBe(1008);
    // Passo 15 · 04, A1: o v13 não conhece o executor Codex e o login por código.
    const v13 = new FakeSocket();
    hub.open(v13);
    await hub.message(v13, JSON.stringify(hello(token, 13)));
    expect(v13.closed[0]?.code).toBe(1008);
    const socket1 = new FakeSocket();
    hub.open(socket1);
    await hub.message(socket1, JSON.stringify(hello(token)));
    expect(JSON.parse(socket1.sent[0] ?? 'null')).toEqual({
      type: 'welcome',
      protocolVersion: 14,
      machineId: 'machine',
    });
    expect((await db.select().from(schema.machines))[0]).toMatchObject({
      online: true,
      protocolVersion: 14,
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
    await hub.message(socket1, 'x'.repeat(16 * 1024 * 1024 + 1));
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

  it('fecha com 1008 JSON inválido e frame que não seja hello antes da autenticação', async () => {
    const { db, hub } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const invalidJson = new FakeSocket();
    hub.open(invalidJson);
    await hub.message(invalidJson, '{');
    expect(invalidJson.closed.at(-1)?.code).toBe(1008);
    const wrongFrame = new FakeSocket();
    hub.open(wrongFrame);
    await hub.message(wrongFrame, JSON.stringify({ type: 'ping', ts: 1 }));
    expect(wrongFrame.closed.at(-1)?.code).toBe(1008);
  });

  it('ignora frames recebidos em socket fechado ou substituído', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    await hub.close(socket);
    const closesAfterClose = socket.closed.length;
    await hub.message(socket, '{');
    expect(socket.closed).toHaveLength(closesAfterClose);

    const replacementHub = await connectedHub();
    cleanup.push(() => replacementHub.db.$client.close());
    const token = 'secret-token';
    const replacement = new FakeSocket();
    replacementHub.hub.open(replacement);
    await replacementHub.hub.message(replacement, JSON.stringify(hello(token)));
    const closesAfterReplace = replacementHub.socket.closed.length;
    await replacementHub.hub.message(replacementHub.socket, '{');
    expect(replacementHub.socket.closed).toHaveLength(closesAfterReplace);
  });

  it('fecha com 1008 quando recebe um segundo hello no socket autenticado', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    await hub.message(socket, JSON.stringify(hello('secret-token')));
    expect(socket.closed.at(-1)?.code).toBe(1008);
  });

  it('cancela um hello duplicado que chega enquanto a atualização online aguarda', async () => {
    const db = await createTestDb();
    cleanup.push(() => db.$client.close());
    const token = 'pending-hello-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db
      .insert(schema.organizations)
      .values({ id: 'pending-org', name: 'Pending', slug: 'pending' });
    await db.insert(schema.machines).values({
      id: 'pending-machine',
      orgId: 'pending-org',
      name: 'Pending runner',
      tokenHash,
    });
    const originalUpdate = db.update.bind(db);
    let release!: () => void;
    let started!: () => void;
    let block = true;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const updateStarted = new Promise<void>((resolve) => (started = resolve));
    const delayedDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== 'update')
          return Reflect.get(target, property, receiver);
        return (...args: Parameters<typeof db.update>) => {
          const query = originalUpdate(...args);
          return {
            set(...setArgs: Parameters<typeof query.set>) {
              const withSet = query.set(...setArgs);
              return {
                where(...whereArgs: Parameters<typeof withSet.where>) {
                  if (!block) return withSet.where(...whereArgs);
                  block = false;
                  started();
                  return gate.then(() => withSet.where(...whereArgs));
                },
              };
            },
          };
        };
      },
    });
    const hub = createMachineHub({ db: delayedDb as typeof db });
    const socket = new FakeSocket();
    hub.open(socket);
    const firstHello = hub.message(socket, JSON.stringify(hello(token)));
    await updateStarted;
    await hub.message(socket, JSON.stringify(hello(token)));
    expect(socket.closed.at(-1)?.code).toBe(1008);
    release();
    await firstHello;
    expect(socket.sent).toHaveLength(0);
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

    const replaced = await connectedHub();
    cleanup.push(() => replaced.db.$client.close());
    const turn = replaced.hub
      .request('machine', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    const turnResult = turn.next();
    await waitFor(() =>
      replaced.socket.sent.some(
        (value) => JSON.parse(value).type === 'request',
      ),
    );
    const token = 'secret-token';
    const replacement = new FakeSocket();
    replaced.hub.open(replacement);
    await replaced.hub.message(replacement, JSON.stringify(hello(token)));
    expect(await turnResult).toMatchObject({
      value: { type: 'error', code: 'crashed' },
      done: false,
    });
    expect(replaced.socket.closed.at(-1)?.code).toBe(1000);
    await replaced.hub.close(replaced.socket);
    expect((await replaced.db.select().from(schema.machines))[0]?.online).toBe(
      true,
    );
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

  it('A10 (passo 15 · 02): o provedor do turno chega ao runner', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const provider = { kind: 'anthropic' as const, key: 'sk-teste' };
    const controller = new AbortController();
    const iterator = hub
      .request('machine', { ...brainTurn(), provider }, controller.signal)
      [Symbol.asyncIterator]();
    const next = iterator.next();
    const sent = () =>
      socket.sent
        .map((value) => JSON.parse(value))
        .find((frame) => frame.type === 'request');
    await waitFor(() => Boolean(sent()));
    expect(sent().turn.provider).toEqual(provider);
    controller.abort();
    await next;
  });

  it('A6 (passo 15 · 03): os anexos do turno chegam ao runner', async () => {
    const { db, hub, socket } = await connectedHub();
    cleanup.push(() => db.$client.close());
    const attachments = [
      {
        id: 'a1',
        name: 'a.png',
        mediaType: 'image/png' as const,
        contentBase64: 'eA==',
        inline: true,
      },
    ];
    const controller = new AbortController();
    const next = hub
      .request('machine', { ...brainTurn(), attachments }, controller.signal)
      [Symbol.asyncIterator]()
      .next();
    const sent = () =>
      socket.sent
        .map((value) => JSON.parse(value))
        .find((frame) => frame.type === 'request');
    await waitFor(() => Boolean(sent()));
    expect(sent().turn.attachments).toEqual(attachments);
    controller.abort();
    await next;
  });

  it('cancela quando o consumidor abandona o turno e inclui orgId no protocolo v8', async () => {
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
    expect(request.turn.orgId).toBe('org');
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
    const iterator = hub
      .request('machine', brainTurn(), new AbortController().signal)
      [Symbol.asyncIterator]();
    const waiting = iterator.next();
    await waitFor(() =>
      socket.sent.some((value) => JSON.parse(value).type === 'request'),
    );
    const id = JSON.parse(
      socket.sent.find((value) => JSON.parse(value).type === 'request') ?? '{}',
    ).id;
    const other = new FakeSocket();
    const otherToken = 'other-token';
    const otherTokenHash = await Bun.CryptoHasher.hash(
      'sha256',
      otherToken,
      'hex',
    );
    await db.insert(schema.machines).values({
      id: 'other-machine',
      orgId: 'org',
      name: 'Other runner',
      tokenHash: otherTokenHash,
    });
    hub.open(other);
    await hub.message(other, JSON.stringify(hello(otherToken)));
    const malformedEvents = [
      {
        type: 'usage',
        source: 'plan',
        model: 'm',
        inputTokens: -1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        partial: false,
      },
      { type: 'limit', resetsAt: 'invalid-date' },
      { type: 'done', text: 'unexpected', sessionId: null },
      {
        type: 'error',
        code: 'crashed',
        message: 'unexpected',
        retryable: true,
      },
    ];
    for (const event of malformedEvents) {
      await hub.message(socket, JSON.stringify({ type: 'event', id, event }));
    }
    await hub.message(
      socket,
      JSON.stringify({
        type: 'event',
        id: 'unknown-id',
        event: { type: 'text_delta', text: 'unknown' },
      }),
    );
    await hub.message(
      other,
      JSON.stringify({
        type: 'event',
        id,
        event: { type: 'text_delta', text: 'wrong socket' },
      }),
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id,
        ok: 'yes',
        text: 'bad',
        sessionId: null,
      }),
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id,
        ok: false,
        error: { code: 'not-a-brain-error', message: 'bad', retryable: true },
      }),
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id: 'unknown-id',
        ok: true,
        text: 'unknown',
        sessionId: null,
      }),
    );
    await hub.message(
      other,
      JSON.stringify({
        type: 'result',
        id,
        ok: true,
        text: 'wrong socket',
        sessionId: null,
      }),
    );
    await hub.message(
      socket,
      JSON.stringify({
        type: 'result',
        id,
        ok: false,
        error: { code: 'timeout', message: 'runner timeout', retryable: true },
      }),
    );
    expect(await waiting).toEqual({
      value: {
        type: 'error',
        code: 'timeout',
        message: 'runner timeout',
        retryable: true,
      },
      done: false,
    });
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
  });

  it('atualiza lastSeenAt quando o relógio avança dez segundos', async () => {
    const db = await createTestDb();
    cleanup.push(() => db.$client.close());
    const token = 'clock-token';
    const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
    await db
      .insert(schema.organizations)
      .values({ id: 'clock-org', name: 'Clock', slug: 'clock' });
    await db.insert(schema.machines).values({
      id: 'clock-machine',
      orgId: 'clock-org',
      name: 'Clock runner',
      tokenHash,
    });
    let now = 1_000;
    const hub = createMachineHub({ db, clock: () => new Date(now) });
    const socket = new FakeSocket();
    hub.open(socket);
    await hub.message(socket, JSON.stringify(hello(token)));
    now += 10_000;
    await hub.message(socket, JSON.stringify({ type: 'ping', ts: now }));
    await waitFor(
      async () =>
        (await db.select().from(schema.machines))[0]?.lastSeenAt?.getTime() ===
        now,
    );
    const machine = (await db.select().from(schema.machines))[0];
    expect(machine?.lastSeenAt).toEqual(new Date(now));
  });

  it('não registra hello fechado ou expirado durante a leitura do banco e limpa o timer', async () => {
    for (const finish of ['close', 'timeout'] as const) {
      const db = await createTestDb();
      cleanup.push(() => db.$client.close());
      const token = `slow-${finish}`;
      const tokenHash = await Bun.CryptoHasher.hash('sha256', token, 'hex');
      await db
        .insert(schema.organizations)
        .values({ id: 'slow-org', name: 'Slow', slug: 'slow' });
      await db.insert(schema.machines).values({
        id: 'slow-machine',
        orgId: 'slow-org',
        name: 'Slow Runner',
        tokenHash,
      });
      let release!: () => void;
      let started!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const selectStarted = new Promise<void>((resolve) => (started = resolve));
      const delayedDb = new Proxy(db, {
        get(target, property, receiver) {
          if (property !== 'select')
            return Reflect.get(target, property, receiver);
          return (...args: Parameters<typeof db.select>) => {
            const query = db.select(...args);
            return {
              from(...fromArgs: Parameters<typeof query.from>) {
                const result = query.from(...fromArgs);
                return {
                  // biome-ignore lint/suspicious/noThenProperty: this fakes Drizzle's awaitable query boundary.
                  then(
                    resolve: (value: unknown) => unknown,
                    reject: (reason: unknown) => unknown,
                  ) {
                    started();
                    return gate.then(() =>
                      Promise.resolve(result).then(resolve, reject),
                    );
                  },
                };
              },
            };
          };
        },
      });
      const timers = new ManualTimers();
      const hub = createMachineHub({ db: delayedDb as typeof db, timers });
      const socket = new FakeSocket();
      hub.open(socket);
      const helloPending = hub.message(socket, JSON.stringify(hello(token)));
      await selectStarted;
      if (finish === 'close') await hub.close(socket);
      else timers.advance(10_000);
      release();
      await helloPending;
      expect(socket.sent).toHaveLength(0);
      expect((await db.select().from(schema.machines))[0]?.online).toBe(false);
      expect(timers.count).toBe(0);
    }
  });
});

function hello(
  token: string,
  protocolVersion: number = 14,
  codex?: { available: boolean; version: string | null },
) {
  return {
    type: 'hello',
    token,
    protocolVersion,
    os: 'linux',
    arch: 'x64',
    runnerVersion: 'test',
    executors: {
      claude: { available: true, version: '1' },
      ...(codex ? { codex } : {}),
    },
    capabilities: {
      browser: { installed: false },
      desktop: {
        platform: 'linux',
        supported: false,
        accessibility: 'unknown',
        screenRecording: 'unknown',
      },
    },
  };
}

async function connectedHub(codex?: {
  available: boolean;
  version: string | null;
}) {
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
  await hub.message(socket, JSON.stringify(hello(token, 14, codex)));
  return { db, hub, socket, timers };
}

function brainTurn() {
  return {
    orgId: 'org',
    runId: 'run',
    agent: {
      id: 'agent',
      handle: 'yardie',
      name: 'Yardie',
      model: null,
      effort: null,
    },
    sessionKey: 'agent:channel',
    resumeSessionId: null,
    systemPrompt: 'stable',
    prompt: 'hello',
    toolToken: 'fixture-turn-token',
    cwd: 'orgs/org/agents/agent',
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 20 && !(await predicate()); i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
}

class ManualTimers {
  private callbacks = new Map<
    number,
    { callback: () => void; dueAt: number }
  >();
  private nextId = 0;
  private now = 0;
  get count() {
    return this.callbacks.size;
  }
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
