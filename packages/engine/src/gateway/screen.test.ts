import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { and, eq } from 'drizzle-orm';
import { createEngineFixture } from '../test-utils';
import { approvalDeliveryLine, createToolGateway } from './gateway';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const MAC = {
  browser: { installed: true },
  desktop: {
    platform: 'darwin',
    supported: true,
    accessibility: 'granted',
    screenRecording: 'granted',
  },
};

async function setup(
  f: Fixture,
  flags: { browser?: boolean; desktop?: boolean } = { desktop: true },
  now = { value: new Date('2026-12-01T12:00:00Z') },
) {
  await f.db
    .update(schema.agents)
    .set({
      browserEnabled: Boolean(flags.browser),
      desktopEnabled: Boolean(flags.desktop),
    })
    .where(eq(schema.agents.id, f.yardieId));
  await f.db
    .update(schema.machines)
    .set({ capabilities: MAC })
    .where(eq(schema.machines.orgId, f.orgId));
  const gateway = createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish() {} },
    clock: () => now.value,
  });
  return { gateway, now };
}

async function runCtx(
  f: Fixture,
  opts: {
    agentId?: string;
    starterMemberId?: string;
    status?: string;
    body?: string;
  } = {},
) {
  const messageId = newId();
  const runId = newId();
  const starter = opts.starterMemberId ?? f.memberId;
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: starter,
    body: opts.body ?? 'abra o app',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: opts.agentId ?? f.yardieId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: opts.status ?? 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return {
    orgId: f.orgId,
    runId,
    agentId: opts.agentId ?? f.yardieId,
    channelId: f.channelId,
    triggerMemberId: starter,
    turnSeq: 1,
  };
}

async function starterMember(f: Fixture) {
  const userId = newId();
  const memberId = newId();
  await f.db
    .insert(schema.user)
    .values({ id: userId, name: 'Iniciou', email: `${userId}@test` });
  await f.db
    .insert(schema.members)
    .values({ id: memberId, orgId: f.orgId, userId, role: 'member' });
  await f.db
    .insert(schema.channelMembers)
    .values({ id: newId(), orgId: f.orgId, channelId: f.channelId, memberId });
  return memberId;
}

const text = (r: { content: string }) => r.content;
const status = (r: { content: string }) =>
  JSON.parse(r.content).status as string;
const one = async <T>(p: Promise<T[]>) => {
  const [row] = await p;
  if (!row) throw new Error('row expected');
  return row;
};

it('A23: desktop_session nasce pendente, só do dono, expira em 10 min e trunca requestedReason', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f, { desktop: true, browser: true });
    const ctx = await runCtx(f);
    const long = `${'x'.repeat(250)}\u0007​ fim`;
    const res = await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: { tool_name: 'desktop_session', input: { requestedReason: long } },
    });
    expect(status(res)).toBe('approval_pending');
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    expect(row).toMatchObject({
      toolName: 'desktop_session',
      deciderScope: 'owner',
      status: 'pending',
      validity: null,
    });
    expect(row.expiresAt.getTime() - now.value.getTime()).toBe(10 * 60_000);
    const reason = (row.input as { requestedReason: string }).requestedReason;
    expect(Array.from(reason).length).toBeLessThanOrEqual(200);
    expect(reason).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    // idempotente: o mesmo pedido pendente não cria outra linha
    expect(
      status(
        await gateway.call(ctx, {
          name: 'yard_request_approval',
          input: {
            tool_name: 'desktop_session',
            input: { requestedReason: long },
          },
        }),
      ),
    ).toBe('approval_pending');
    expect(
      await f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    ).toHaveLength(1);
    // outros tipos duram 24 h e usam o escopo do canal
    const nav = await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'browser_navigate',
        input: {
          domain: 'noticias.exemplo.com',
          url: 'https://noticias.exemplo.com/a',
        },
      },
    });
    expect(status(nav)).toBe('approval_pending');
    const navRow = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx.runId),
            eq(schema.approvals.toolName, 'browser_navigate'),
          ),
        ),
    );
    expect(navRow).toMatchObject({ deciderScope: 'channel' });
    expect(navRow.expiresAt.getTime() - now.value.getTime()).toBe(10 * 60_000);
    expect(
      (
        await gateway.call(ctx, {
          name: 'yard_request_approval',
          input: { tool_name: 'bash', input: {} },
        })
      ).isError,
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it('A23: só o dono decide desktop; validity só ao aprovar desktop_session; rememberRule recusado', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f);
    const starter = await starterMember(f);
    const ctx = await runCtx(f, { starterMemberId: starter });
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'desktop_session',
        input: { requestedReason: 'abrir Notas' },
      },
    });
    const approval = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    const base = { orgId: f.orgId, approvalId: approval.id };
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: starter,
        decision: 'approve',
        validity: '15m',
      }),
    ).rejects.toMatchObject({ code: 'Forbidden' });
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.outsiderMemberId,
        decision: 'deny',
      }),
    ).rejects.toMatchObject({ code: 'Forbidden' });
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.memberId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'ValidationError' });
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.memberId,
        decision: 'approve',
        validity: '15m',
        rememberRule: 'x',
      }),
    ).rejects.toMatchObject({ code: 'ValidationError' });
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.memberId,
        decision: 'deny',
        rememberRule: 'não faça isso',
      }),
    ).rejects.toMatchObject({ code: 'ValidationError' });
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.memberId,
        decision: 'deny',
        validity: '1h',
      }),
    ).rejects.toMatchObject({ code: 'ValidationError' });
    const done = await gateway.decideApproval({
      ...base,
      memberId: f.memberId,
      decision: 'approve',
      validity: '1h',
    });
    expect(done.status).toBe('approved');
    await expect(
      gateway.decideApproval({
        ...base,
        memberId: f.memberId,
        decision: 'deny',
      }),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'already_decided' });
    // validity fica fora do input e do hash
    const saved = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.id, approval.id)),
    );
    expect(saved.validity).toBe('1h');
    expect(JSON.stringify(saved.input)).not.toContain('1h');
  } finally {
    await f.close();
  }
});

it('A24: pedido de sessão, waiting_approval, decisão, queued e linha da tabela R3', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f);
    const ctx = await runCtx(f);
    expect((await gateway.listTools(ctx)).map((t) => t.name)).toContain(
      'desktop_request_session',
    );
    const res = await gateway.call(ctx, {
      name: 'desktop_request_session',
      input: { motivo: 'escrever teste no Notas' },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('approval_pending');
    expect(text(res)).toContain(
      'Aguardando aprovação. Encerre o turno agora; você será retomado com a decisão.',
    );
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    const approval = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: approval.id,
      memberId: f.memberId,
      decision: 'approve',
      validity: '15m',
    });
    const run = await one(
      f.db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, ctx.runId)),
    );
    expect(run).toMatchObject({ status: 'queued', turnSeq: 2 });
    expect(
      f.queue.jobs.some(
        (j) => j.name === 'agent_run.execute' && j.payload.runId === ctx.runId,
      ),
    ).toBe(true);
    const session = await one(
      f.db
        .select()
        .from(schema.screenSessions)
        .where(eq(schema.screenSessions.runId, ctx.runId)),
    );
    expect(session).toMatchObject({
      kind: 'desktop',
      validity: '15m',
      approvalId: approval.id,
      endedAt: null,
    });
    expect(session.expiresAt?.getTime()).toBe(
      now.value.getTime() + 15 * 60_000,
    );
    // linhas entregues ao agente (tabela R3)
    const hora = '12:15';
    const approved = {
      ...approval,
      status: 'approved',
      validity: '15m',
      title: 't',
    };
    expect(
      approvalDeliveryLine(approved as never, 'Ana', { until: hora }),
    ).toBe(
      'Aprovado por Ana: sessão de desktop por 15 min (válida até 12:15). Use as ferramentas desktop_*.',
    );
    expect(
      approvalDeliveryLine({ ...approved, validity: 'run' } as never, 'Ana'),
    ).toBe(
      'Aprovado por Ana: sessão de desktop até o fim da execução (sem horário limite). Use as ferramentas desktop_*.',
    );
    expect(
      approvalDeliveryLine(
        {
          ...approved,
          toolName: 'desktop_dangerous',
          title: 'cmd+q no Safari',
        } as never,
        'Ana',
      ),
    ).toBe('Aprovado por Ana: cmd+q no Safari. Pode executar agora.');
    expect(
      approvalDeliveryLine(
        { ...approved, status: 'denied', title: 'Sessão de desktop' } as never,
        'Ana',
      ),
    ).toBe(
      'Negado por Ana: Sessão de desktop. Não execute; siga sem isso ou proponha alternativa.',
    );
    expect(
      approvalDeliveryLine(
        { ...approved, status: 'expired', title: 'Sessão de desktop' } as never,
        'Ana',
      ),
    ).toBe('Pedido de aprovação expirou: Sessão de desktop.');
    expect(
      approvalDeliveryLine(
        {
          ...approved,
          status: 'denied',
          decidedByMemberId: null,
          title: 'Sessão de desktop',
        } as never,
        'Ana',
        { system: 'agente desligado' },
      ),
    ).toBe('Cancelado: agente desligado.');
  } finally {
    await f.close();
  }
});

it('A25: desktop_request_session recusa máquina ocupada e agente desligado sem criar aprovação', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f);
    const ctx = await runCtx(f);
    const other = await runCtx(f, {
      agentId: f.outsiderAgentId,
      status: 'running',
    });
    await f.db.insert(schema.screenSessions).values({
      id: newId(),
      orgId: f.orgId,
      agentId: f.outsiderAgentId,
      runId: other.runId,
      kind: 'desktop',
      machineId: (await one(f.db.select().from(schema.machines))).id,
      validity: 'run',
      startedAt: now.value,
    });
    const busy = await gateway.call(ctx, {
      name: 'desktop_request_session',
      input: { motivo: 'abrir app' },
    });
    expect(busy).toMatchObject({ isError: true });
    expect(text(busy)).toContain('desktop_machine_busy');
    expect(
      await f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    ).toHaveLength(0);
    await f.db
      .update(schema.agents)
      .set({ desktopEnabled: false })
      .where(eq(schema.agents.id, f.yardieId));
    const off = await gateway.call(ctx, {
      name: 'desktop_request_session',
      input: { motivo: 'abrir app' },
    });
    expect(text(off)).toContain('desktop_not_enabled');
    expect((await gateway.listTools(ctx)).map((t) => t.name)).not.toContain(
      'desktop_request_session',
    );
  } finally {
    await f.close();
  }
});

it('A33b/A29: aprovar com máquina ocupada → 409 e denied; desktop desligado → desktop_disabled; revogação nega pendentes', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f, { desktop: true, browser: true });
    const machineId = (await one(f.db.select().from(schema.machines))).id;
    const ctx = await runCtx(f, { status: 'running' });
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: { tool_name: 'desktop_session', input: { requestedReason: 'a' } },
    });
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    const approval = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    const other = await runCtx(f, { agentId: f.outsiderAgentId });
    await f.db.insert(schema.screenSessions).values({
      id: newId(),
      orgId: f.orgId,
      agentId: f.outsiderAgentId,
      runId: other.runId,
      kind: 'desktop',
      machineId,
      validity: 'run',
      startedAt: now.value,
    });
    await expect(
      gateway.decideApproval({
        orgId: f.orgId,
        approvalId: approval.id,
        memberId: f.memberId,
        decision: 'approve',
        validity: '15m',
      }),
    ).rejects.toMatchObject({
      code: 'Conflict',
      message: 'desktop_machine_busy',
    });
    expect(
      (
        await one(
          f.db
            .select()
            .from(schema.approvals)
            .where(eq(schema.approvals.id, approval.id)),
        )
      ).status,
    ).toBe('denied');
    expect(
      await f.db
        .select()
        .from(schema.screenSessions)
        .where(eq(schema.screenSessions.runId, ctx.runId)),
    ).toHaveLength(0);
    await f.db.delete(schema.screenSessions);

    // desktop desligado
    const ctx2 = await runCtx(f);
    await gateway.call(ctx2, {
      name: 'yard_request_approval',
      input: { tool_name: 'desktop_session', input: { requestedReason: 'b' } },
    });
    const pending = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx2.runId),
            eq(schema.approvals.status, 'pending'),
          ),
        ),
    );
    await f.db
      .update(schema.agents)
      .set({ desktopEnabled: false })
      .where(eq(schema.agents.id, f.yardieId));
    await expect(
      gateway.decideApproval({
        orgId: f.orgId,
        approvalId: pending.id,
        memberId: f.memberId,
        decision: 'approve',
        validity: '15m',
      }),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'desktop_disabled' });

    // revogação / parar / fim do run negam as pendentes de desktop
    await f.db
      .update(schema.agents)
      .set({ desktopEnabled: true })
      .where(eq(schema.agents.id, f.yardieId));
    const ctx3 = await runCtx(f);
    await gateway.call(ctx3, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'desktop_dangerous',
        input: { action: 'key', summary: 'cmd+q' },
      },
    });
    await gateway.call(ctx3, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'browser_navigate',
        input: { domain: 'a.com', url: 'https://a.com/' },
      },
    });
    await gateway.denyScreenApprovals(
      f.orgId,
      ctx3.runId,
      'permissions_revoked',
    );
    const rows = await f.db
      .select()
      .from(schema.approvals)
      .where(eq(schema.approvals.runId, ctx3.runId));
    expect(rows.find((r) => r.toolName === 'desktop_dangerous')?.status).toBe(
      'denied',
    );
    expect(rows.find((r) => r.toolName === 'browser_navigate')?.status).toBe(
      'pending',
    );
  } finally {
    await f.close();
  }
});

it('A24: browser_navigate aprovado vale uma vez para o host e aparece em approvedDomains', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, { browser: true });
    const ctx = await runCtx(f);
    const input = {
      domain: 'noticias.exemplo.com',
      url: 'https://noticias.exemplo.com/a',
    };
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: { tool_name: 'browser_navigate', input },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    await expect(
      gateway.decideApproval({
        orgId: f.orgId,
        approvalId: row.id,
        memberId: f.memberId,
        decision: 'approve',
        validity: '15m',
      }),
    ).rejects.toMatchObject({ code: 'ValidationError' });
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: row.id,
      memberId: f.memberId,
      decision: 'approve',
    });
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running', turnSeq: 2 })
      .where(eq(schema.agentRuns.id, ctx.runId));
    const again = await gateway.call(
      { ...ctx, turnSeq: 2 },
      {
        name: 'yard_request_approval',
        input: { tool_name: 'browser_navigate', input },
      },
    );
    expect(status(again)).toBe('approved');
  } finally {
    await f.close();
  }
});

it('A30: request_human_help volta na hora, run vai a waiting_human; resolved → queued; 30 min → help_timeout', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f, { desktop: true });
    const ctx = await runCtx(f);
    expect((await gateway.listTools(ctx)).map((t) => t.name)).toContain(
      'request_human_help',
    );
    const res = await gateway.call(ctx, {
      name: 'request_human_help',
      input: { motivo: 'captcha no login' },
    });
    expect(res.isError).toBe(false);
    expect(status(res)).toBe('waiting_human');
    expect(
      (
        await gateway.call(ctx, {
          name: 'request_human_help',
          input: { motivo: 'de novo' },
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await gateway.call(ctx, {
          name: 'request_human_help',
          input: { motivo: '' },
        })
      ).isError,
    ).toBe(true);
    const help = await one(
      f.db
        .select()
        .from(schema.runHumanHelp)
        .where(eq(schema.runHumanHelp.runId, ctx.runId)),
    );
    expect(help).toMatchObject({
      status: 'pending',
      motivo: 'captcha no login',
    });
    expect(help.expiresAt.getTime() - now.value.getTime()).toBe(30 * 60_000);
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_human' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    await gateway.resolveHelp({
      orgId: f.orgId,
      runId: ctx.runId,
      outcome: 'resolved',
    });
    expect(
      await one(
        f.db
          .select()
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, ctx.runId)),
      ),
    ).toMatchObject({ status: 'queued', turnSeq: 2 });
    expect(
      (
        await one(
          f.db
            .select()
            .from(schema.runHumanHelp)
            .where(eq(schema.runHumanHelp.runId, ctx.runId)),
        )
      ).status,
    ).toBe('resolved');
    // timeout
    const ctx2 = await runCtx(f);
    await gateway.call(ctx2, {
      name: 'request_human_help',
      input: { motivo: 'login' },
    });
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_human' })
      .where(eq(schema.agentRuns.id, ctx2.runId));
    expect(await gateway.expireHelps()).toBe(0);
    now.value = new Date(now.value.getTime() + 31 * 60_000);
    expect(await gateway.expireHelps()).toBe(1);
    expect(
      await one(
        f.db
          .select()
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, ctx2.runId)),
      ),
    ).toMatchObject({ status: 'failed', errorCode: 'help_timeout' });
    expect(
      (
        await one(
          f.db
            .select()
            .from(schema.runHumanHelp)
            .where(eq(schema.runHumanHelp.runId, ctx2.runId)),
        )
      ).status,
    ).toBe('timeout');
  } finally {
    await f.close();
  }
});

it('A30: sem navegador nem desktop ligados não existe request_human_help', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, {});
    const ctx = await runCtx(f);
    expect((await gateway.listTools(ctx)).map((t) => t.name)).not.toContain(
      'request_human_help',
    );
    expect(
      (
        await gateway.call(ctx, {
          name: 'request_human_help',
          input: { motivo: 'x' },
        })
      ).isError,
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it('rev 3/11: aprovar desktop_dangerous com desktop desligado → desktop_disabled; permissões faltando na decisão', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f);
    const ctx = await runCtx(f);
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'desktop_dangerous',
        input: { action: 'key', summary: 'cmd+q' },
      },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    await f.db
      .update(schema.agents)
      .set({ desktopEnabled: false })
      .where(eq(schema.agents.id, f.yardieId));
    await expect(
      gateway.decideApproval({
        orgId: f.orgId,
        approvalId: row.id,
        memberId: f.memberId,
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'desktop_disabled' });
    const ctx2 = await runCtx(f);
    await f.db
      .update(schema.agents)
      .set({ desktopEnabled: true })
      .where(eq(schema.agents.id, f.yardieId));
    await gateway.call(ctx2, {
      name: 'yard_request_approval',
      input: { tool_name: 'desktop_session', input: { requestedReason: 'x' } },
    });
    const pending = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.runId, ctx2.runId),
            eq(schema.approvals.status, 'pending'),
          ),
        ),
    );
    await f.db.update(schema.machines).set({
      capabilities: {
        ...MAC,
        desktop: { ...MAC.desktop, accessibility: 'denied' },
      },
    });
    await expect(
      gateway.decideApproval({
        orgId: f.orgId,
        approvalId: pending.id,
        memberId: f.memberId,
        decision: 'approve',
        validity: '15m',
      }),
    ).rejects.toMatchObject({
      code: 'Conflict',
      message: 'desktop_permissions_missing',
    });
    expect(await f.db.select().from(schema.screenSessions)).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('rev 11: yard_request_approval desktop_session usa as checagens de ocupada/permissão e não cria aprovação', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway, now } = await setup(f);
    const ctx = await runCtx(f);
    const other = await runCtx(f, { agentId: f.outsiderAgentId });
    const machineId = (await one(f.db.select().from(schema.machines))).id;
    await f.db.insert(schema.screenSessions).values({
      id: newId(),
      orgId: f.orgId,
      agentId: f.outsiderAgentId,
      runId: other.runId,
      kind: 'desktop',
      machineId,
      validity: 'run',
      startedAt: now.value,
    });
    const busy = await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: { tool_name: 'desktop_session', input: { requestedReason: 'a' } },
    });
    expect(busy.isError).toBe(true);
    expect(busy.content).toContain('desktop_machine_busy');
    await f.db.update(schema.machines).set({
      capabilities: {
        ...MAC,
        desktop: { ...MAC.desktop, screenRecording: 'denied' },
      },
    });
    expect(
      (
        await gateway.call(ctx, {
          name: 'yard_request_approval',
          input: {
            tool_name: 'desktop_session',
            input: { requestedReason: 'a' },
          },
        })
      ).content,
    ).toContain('desktop_permissions_missing');
    expect(
      await f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    ).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('rev 12/20: execuções verify são recusadas e motivo > 500 é rejeitado sem truncar', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, { desktop: true, browser: true });
    const ctx = await runCtx(f);
    for (const [name, input] of [
      ['request_human_help', { motivo: 'x'.repeat(501) }],
      ['desktop_request_session', { motivo: 'x'.repeat(501) }],
    ] as const) {
      expect((await gateway.call(ctx, { name, input })).isError, name).toBe(
        true,
      );
    }
    expect(await f.db.select().from(schema.runHumanHelp)).toHaveLength(0);
    expect(await f.db.select().from(schema.approvals)).toHaveLength(0);
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'verify' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    for (const [name, input] of [
      ['request_human_help', { motivo: 'ok' }],
      ['desktop_request_session', { motivo: 'ok' }],
      [
        'yard_request_approval',
        {
          tool_name: 'browser_navigate',
          input: { domain: 'a.com', url: 'https://a.com/' },
        },
      ],
    ] as const)
      expect((await gateway.call(ctx, { name, input })).isError, name).toBe(
        true,
      );
  } finally {
    await f.close();
  }
});

it('rev 6/8: o domínio da aprovação sai da URL; divergência é recusada; IDN vira punycode', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, { desktop: true, browser: true });
    const ctx = await runCtx(f);
    const call = (tool_name: string, input: Record<string, unknown>) =>
      gateway.call(ctx, {
        name: 'yard_request_approval',
        input: { tool_name, input },
      });
    expect(
      (
        await call('browser_navigate', {
          domain: 'confiavel.com',
          url: 'https://atacante.exemplo/x',
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await call('browser_submit', {
          domain: 'confiavel.com',
          formAction: 'https://atacante.exemplo/p',
          fields: ['q'],
        })
      ).isError,
    ).toBe(true);
    expect(await f.db.select().from(schema.approvals)).toHaveLength(0);
    expect(
      status(
        await call('browser_navigate', {
          url: 'https://Bücher.Exemplo.com/x?q=1',
        }),
      ),
    ).toBe('approval_pending');
    const row = await one(f.db.select().from(schema.approvals));
    expect(row.input).toEqual({
      domain: 'xn--bcher-kva.exemplo.com',
      url: 'https://xn--bcher-kva.exemplo.com/x',
    });
  } finally {
    await f.close();
  }
});

it('rev 4: closeRun encerra as sessões da execução (run_ended) depois do commit', async () => {
  const f = await createEngineFixture();
  try {
    const ended: Array<[string, string, string]> = [];
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
      endRunSessions: async (o, r, reason) => void ended.push([o, r, reason]),
    });
    const ctx = await runCtx(f, { status: 'done' });
    const publish = await f.db.transaction((tx) =>
      gateway.closeRun(tx, ctx.runId),
    );
    expect(ended).toEqual([]);
    await publish();
    expect(ended).toEqual([[f.orgId, ctx.runId, 'run_ended']]);
  } finally {
    await f.close();
  }
});

it('rev deferred: approvedApps traz o bundleId das aprovações de app aprovadas', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f);
    const ctx = await runCtx(f);
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'desktop_dangerous',
        input: {
          action: 'app',
          summary: 'Abrir Notas',
          bundleId: 'com.apple.Notes',
        },
      },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: row.id,
      memberId: f.memberId,
      decision: 'approve',
    });
    const { buildScreenTurn } = await import('../screen');
    const machineId = (await one(f.db.select().from(schema.machines))).id;
    await f.db.insert(schema.screenSessions).values({
      id: newId(),
      orgId: f.orgId,
      agentId: f.yardieId,
      runId: ctx.runId,
      kind: 'desktop',
      machineId,
      validity: 'run',
      startedAt: new Date(),
    });
    const turn = await buildScreenTurn(f.db, {
      orgId: f.orgId,
      runId: ctx.runId,
      agentId: f.yardieId,
    });
    expect(turn.desktop.session?.approvedApps).toEqual(['com.apple.Notes']);
  } finally {
    await f.close();
  }
});

it('N4: o detalhe da aprovação de app mostra o bundleId', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f);
    const ctx = await runCtx(f);
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'desktop_dangerous',
        input: {
          action: 'app',
          summary: 'Abrir Notas',
          bundleId: 'com.apple.Notes',
        },
      },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    expect(row.detail).toContain('com.apple.Notes');
  } finally {
    await f.close();
  }
});

it('GUI-13 A3: browser_navigate para host não citado grava aviso e risk high', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, { browser: true });
    const ctx = await runCtx(f, { body: 'abra o site exemplo.com' });
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'browser_navigate',
        input: { url: 'https://outro-site.com/' },
      },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    expect(row).toMatchObject({
      risk: 'high',
      reason:
        'Endereço não informado pela pessoa: outro-site.com. Confira antes de aprovar.',
    });
  } finally {
    await f.close();
  }
});

it('GUI-13 A3: browser_navigate para host citado antes pela pessoa no canal não gera aviso', async () => {
  const f = await createEngineFixture();
  try {
    const { gateway } = await setup(f, { browser: true });
    await f.db.insert(schema.messages).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: 'o site é https://Exemplo.com',
      hop: 0,
    });
    const ctx = await runCtx(f, { body: 'pode abrir agora' });
    await gateway.call(ctx, {
      name: 'yard_request_approval',
      input: {
        tool_name: 'browser_navigate',
        input: { url: 'https://exemplo.com/a' },
      },
    });
    const row = await one(
      f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.runId, ctx.runId)),
    );
    expect(row).toMatchObject({
      toolName: 'browser_navigate',
      risk: null,
      reason: null,
    });
  } finally {
    await f.close();
  }
});
