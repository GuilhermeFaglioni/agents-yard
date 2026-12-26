import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { and, eq } from 'drizzle-orm';
import { createScreenService, EVIDENCE_LIMITS } from './screen';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const jpg = (text: string) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(text)]).toString(
    'base64',
  );

async function setup(
  f: Fixture,
  now = { value: new Date('2026-12-01T12:00:00Z') },
) {
  const events: Array<Record<string, unknown>> = [];
  const denied: Array<[string, string, string]> = [];
  const writes = new Map<string, number>();
  const svc = createScreenService({
    db: f.db,
    clock: () => now.value,
    publish: async (e) => {
      events.push(e as never);
    },
    denyApprovals: async (orgId, runId, reason) => {
      denied.push([orgId, runId, reason]);
    },
    evidence: {
      dir: '/evidence',
      write: async (path, bytes) => {
        writes.set(path, bytes.byteLength);
      },
      remove: async (path) => {
        writes.delete(path);
      },
    },
  });
  const [machine] = await f.db.select().from(schema.machines);
  return { svc, events, denied, writes, now, machineId: machine?.id as string };
}

async function makeRun(
  f: Fixture,
  agentId = f.yardieId,
  status = 'running',
  memberId = f.memberId,
) {
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: memberId,
    body: 'oi',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status,
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

it('A26: sessão de navegador é criada no primeiro uso, reaproveitada e termina com end_reason do mapa', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, events, machineId } = await setup(f);
    const runId = await makeRun(f);
    const first = await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId,
    });
    const again = await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId,
    });
    expect(again.sessionId).toBe(first.sessionId);
    expect(
      events.filter((e) => e.type === 'browser.session.started'),
    ).toHaveLength(1);
    expect(
      await svc.endSession({
        orgId: f.orgId,
        sessionId: first.sessionId,
        reason: 'idle',
      }),
    ).toMatchObject({ endReason: 'idle' });
    expect(
      await svc.endSession({
        orgId: f.orgId,
        sessionId: first.sessionId,
        reason: 'error',
      }),
    ).toBeNull();
    const row = (await f.db.select().from(schema.screenSessions))[0];
    expect(row).toMatchObject({ kind: 'browser', endReason: 'idle' });
    expect(events.at(-1)).toMatchObject({
      type: 'browser.session.ended',
      endReason: 'idle',
      sessionId: first.sessionId,
    });
    await expect(
      svc.endSession({
        orgId: f.orgId,
        sessionId: first.sessionId,
        reason: 'runner_lost' as never,
      }),
    ).resolves.toBeNull();
    // depois de terminada, nova sessão pode abrir (índice parcial)
    const next = await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId,
    });
    expect(next.sessionId).not.toBe(first.sessionId);
  } finally {
    await f.close();
  }
});

it('A25: uma sessão de desktop por máquina e por agente', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, machineId } = await setup(f);
    const run1 = await makeRun(f);
    const run2 = await makeRun(f, f.outsiderAgentId);
    const s = await svc.startDesktopSession({
      orgId: f.orgId,
      runId: run1,
      agentId: f.yardieId,
      machineId,
      approvalId: null,
      validity: '15m',
    });
    expect(s.expiresAt?.toISOString()).toBe('2026-12-01T12:15:00.000Z');
    await expect(
      svc.startDesktopSession({
        orgId: f.orgId,
        runId: run2,
        agentId: f.outsiderAgentId,
        machineId,
        approvalId: null,
        validity: '1h',
      }),
    ).rejects.toMatchObject({ code: 'desktop_machine_busy' });
    const run = await svc.startDesktopSession({
      orgId: f.orgId,
      runId: run1,
      agentId: f.yardieId,
      machineId,
      approvalId: null,
      validity: 'run',
    });
    expect(run.sessionId).toBe(s.sessionId); // mesma sessão ativa do agente
  } finally {
    await f.close();
  }
});

it('A26: varredura encerra vencidas, run terminal e runner perdido; waiting_* preserva a sessão', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, machineId, now, denied } = await setup(f);
    const waiting = await makeRun(f, f.yardieId, 'waiting_approval');
    const b = await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId: waiting,
      agentId: f.yardieId,
      machineId,
    });
    for (const st of ['waiting_input', 'waiting_agents', 'waiting_human'])
      await f.db
        .update(schema.agentRuns)
        .set({ status: st })
        .where(eq(schema.agentRuns.id, waiting));
    expect(await svc.sweep()).toEqual([]);
    expect(
      (
        await f.db
          .select()
          .from(schema.screenSessions)
          .where(eq(schema.screenSessions.id, b.sessionId))
      )[0]?.endedAt,
    ).toBeNull();
    // run terminal
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'done' })
      .where(eq(schema.agentRuns.id, waiting));
    const ended = await svc.sweep();
    expect(ended).toEqual([{ sessionId: b.sessionId, endReason: 'run_ended' }]);
    // desktop vencido
    const run2 = await makeRun(f, f.outsiderAgentId);
    const d = await svc.startDesktopSession({
      orgId: f.orgId,
      runId: run2,
      agentId: f.outsiderAgentId,
      machineId,
      approvalId: null,
      validity: '15m',
    });
    now.value = new Date(now.value.getTime() + 16 * 60_000);
    expect(await svc.sweep()).toEqual([
      { sessionId: d.sessionId, endReason: 'expired' },
    ]);
    expect(
      denied.some(
        ([, runId, reason]) => runId === run2 && reason === 'expired',
      ),
    ).toBe(true);
    // runner perdido (> 60 s offline)
    const run3 = await makeRun(f);
    const b3 = await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId: run3,
      agentId: f.yardieId,
      machineId,
    });
    await f.db
      .update(schema.machines)
      .set({
        online: false,
        lastSeenAt: new Date(now.value.getTime() - 61_000),
      })
      .where(eq(schema.machines.id, machineId));
    expect(await svc.sweep()).toEqual([
      { sessionId: b3.sessionId, endReason: 'runner_lost' },
    ]);
  } finally {
    await f.close();
  }
});

it('A29: encerrar sessão de desktop nega aprovações pendentes; endRunSessions fecha todas', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, machineId, denied } = await setup(f);
    const runId = await makeRun(f);
    await svc.ensureBrowserSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId,
    });
    const d = await svc.startDesktopSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId,
      approvalId: null,
      validity: 'run',
    });
    await svc.endSession({
      orgId: f.orgId,
      sessionId: d.sessionId,
      reason: 'stopped_by_user',
      stoppedByMemberId: f.memberId,
    });
    expect(denied).toContainEqual([f.orgId, runId, 'stopped_by_user']);
    const row = (
      await f.db
        .select()
        .from(schema.screenSessions)
        .where(eq(schema.screenSessions.id, d.sessionId))
    )[0];
    expect(row).toMatchObject({
      endReason: 'stopped_by_user',
      stoppedByMemberId: f.memberId,
    });
    const ended = await svc.endRunSessions(f.orgId, runId, 'run_ended');
    expect(ended).toHaveLength(1);
    expect(await svc.listActive(f.orgId, runId)).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A27/A33: evidência grava arquivo, linha e passo; aplica limites; desktop oculto para quem não vê', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, writes } = await setup(f);
    const runId = await makeRun(f);
    const jpeg = jpg('jpegbytes');
    const ok = await svc.storeEvidence({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      kind: 'desktop',
      seq: 1,
      mime: 'image/jpeg',
      data: jpeg,
    });
    expect(ok).toMatchObject({ ok: true });
    expect([...writes.keys()]).toEqual([
      `/evidence/${f.orgId}/${runId}/desktop-1.jpg`,
    ]);
    const [row] = await f.db
      .select()
      .from(schema.runEvidence)
      .where(eq(schema.runEvidence.runId, runId));
    expect(row).toMatchObject({ kind: 'desktop', bytes: 12, seq: 1 });
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, runId),
          eq(schema.agentRunSteps.kind, 'screenshot'),
        ),
      );
    expect(steps).toHaveLength(1);
    expect(steps[0]?.evidenceId).toBe(ok.evidenceId as string);
    // visibilidade
    const ownerView = await svc.getEvidence({
      orgId: f.orgId,
      runId,
      evidenceId: ok.evidenceId as string,
      memberId: f.memberId,
    });
    expect(ownerView).toMatchObject({ hidden: false, kind: 'desktop' });
    const other = await svc.getEvidence({
      orgId: f.orgId,
      runId,
      evidenceId: ok.evidenceId as string,
      memberId: f.outsiderMemberId,
    });
    expect(other).toEqual({ hidden: true, kind: 'desktop' });
    const asController = await svc.getEvidence({
      orgId: f.orgId,
      runId,
      evidenceId: ok.evidenceId as string,
      memberId: f.outsiderMemberId,
      controllerMemberId: f.outsiderMemberId,
    });
    expect(asController).toMatchObject({ hidden: false });
    const browser = await svc.storeEvidence({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      kind: 'browser',
      seq: 1,
      mime: 'image/jpeg',
      data: jpeg,
    });
    expect(
      await svc.getEvidence({
        orgId: f.orgId,
        runId,
        evidenceId: browser.evidenceId as string,
        memberId: f.outsiderMemberId,
      }),
    ).toMatchObject({ hidden: false, kind: 'browser' });
    // limites
    const big = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.alloc(EVIDENCE_LIMITS.maxBytes),
    ]).toString('base64');
    expect(
      await svc.storeEvidence({
        orgId: f.orgId,
        runId,
        agentId: f.yardieId,
        kind: 'browser',
        seq: 2,
        mime: 'image/jpeg',
        data: big,
      }),
    ).toEqual({ ok: false, code: 'evidence_limit' });
    expect(
      await svc.storeEvidence({
        orgId: f.orgId,
        runId,
        agentId: f.yardieId,
        kind: 'browser',
        seq: 3,
        mime: 'image/png',
        data: jpeg,
      }),
    ).toEqual({ ok: false, code: 'evidence_limit' });
    for (let i = 10; i < 10 + EVIDENCE_LIMITS.perRun; i++)
      await svc.storeEvidence({
        orgId: f.orgId,
        runId,
        agentId: f.yardieId,
        kind: 'browser',
        seq: i,
        mime: 'image/jpeg',
        data: jpeg,
      });
    expect(
      await svc.storeEvidence({
        orgId: f.orgId,
        runId,
        agentId: f.yardieId,
        kind: 'browser',
        seq: 999,
        mime: 'image/jpeg',
        data: jpeg,
      }),
    ).toEqual({ ok: false, code: 'evidence_limit' });
  } finally {
    await f.close();
  }
});

it('A33: limite por organização e retenção de 30 dias', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, now, writes } = await setup(f);
    const runId = await makeRun(f);
    await f.db.insert(schema.runEvidence).values({
      id: newId(),
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      kind: 'browser',
      seq: 500,
      path: '/x/old.jpg',
      bytes: EVIDENCE_LIMITS.perOrg,
      sha256: 'x',
      createdAt: new Date(now.value.getTime() - 31 * 86_400_000),
    });
    const jpeg = jpg('jpeg');
    expect(
      await svc.storeEvidence({
        orgId: f.orgId,
        runId,
        agentId: f.yardieId,
        kind: 'browser',
        seq: 1,
        mime: 'image/jpeg',
        data: jpeg,
      }),
    ).toEqual({ ok: false, code: 'evidence_limit' });
    writes.set('/x/old.jpg', 1);
    expect(await svc.purgeEvidence()).toBe(1);
    expect(writes.has('/x/old.jpg')).toBe(false);
    expect(
      (
        await svc.storeEvidence({
          orgId: f.orgId,
          runId,
          agentId: f.yardieId,
          kind: 'browser',
          seq: 1,
          mime: 'image/jpeg',
          data: jpeg,
        })
      ).ok,
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it('rev 2: limites atômicos sob concorrência, duplicata concorrente e limpeza do arquivo em falha', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, writes } = await setup(f);
    const runId = await makeRun(f);
    const results = await Promise.all(
      Array.from({ length: EVIDENCE_LIMITS.perRun + 8 }, (_, i) =>
        svc.storeEvidence({
          orgId: f.orgId,
          runId,
          agentId: f.yardieId,
          kind: 'browser',
          seq: i + 1,
          mime: 'image/jpeg',
          data: jpg(`x${i}`),
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(EVIDENCE_LIMITS.perRun);
    expect(
      await f.db
        .select()
        .from(schema.runEvidence)
        .where(eq(schema.runEvidence.runId, runId)),
    ).toHaveLength(EVIDENCE_LIMITS.perRun);
    expect(writes.size).toBe(EVIDENCE_LIMITS.perRun);
    // mesma sequência em paralelo: uma linha só, ambos ok com o mesmo id
    const run2 = await makeRun(f);
    const [a, b] = await Promise.all(
      [1, 2].map(() =>
        svc.storeEvidence({
          orgId: f.orgId,
          runId: run2,
          agentId: f.yardieId,
          kind: 'desktop',
          seq: 7,
          mime: 'image/jpeg',
          data: jpg('dup'),
        }),
      ),
    );
    expect(a?.ok && b?.ok && a.evidenceId === b.evidenceId).toBe(true);
    // falha ao gravar: sem linha e sem arquivo órfão
    const removed: string[] = [];
    const failing = createScreenService({
      db: f.db,
      evidence: {
        dir: '/ev',
        write: async () => {
          throw new Error('disco cheio');
        },
        remove: async (p) => void removed.push(p),
      },
    });
    const run3 = await makeRun(f);
    expect(
      await failing.storeEvidence({
        orgId: f.orgId,
        runId: run3,
        agentId: f.yardieId,
        kind: 'browser',
        seq: 1,
        mime: 'image/jpeg',
        data: jpg('z'),
      }),
    ).toMatchObject({ ok: false });
    expect(
      await f.db
        .select()
        .from(schema.runEvidence)
        .where(eq(schema.runEvidence.runId, run3)),
    ).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('rev 18/19: só JPEG de verdade e só da máquina do agente', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, machineId } = await setup(f);
    const runId = await makeRun(f);
    const base = {
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      kind: 'browser' as const,
      seq: 1,
      mime: 'image/jpeg',
    };
    expect(
      (
        await svc.storeEvidence({
          ...base,
          data: Buffer.from('<html>').toString('base64'),
        })
      ).ok,
    ).toBe(false);
    expect(
      await svc.storeEvidence({
        ...base,
        machineId: 'outra-maquina',
        data: jpg('a'),
      }),
    ).toMatchObject({ ok: false, code: 'not_found' });
    expect(
      (await svc.storeEvidence({ ...base, machineId, data: jpg('a') })).ok,
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it('rev 10: falha em denyApprovals não impede encerrar a sessão', async () => {
  const f = await createEngineFixture();
  try {
    const events: unknown[] = [];
    const svc = createScreenService({
      db: f.db,
      publish: (e) => void events.push(e),
      denyApprovals: async () => {
        throw new Error('boom');
      },
    });
    const [machine] = await f.db.select().from(schema.machines);
    const runId = await makeRun(f);
    const d = await svc.startDesktopSession({
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      machineId: machine?.id as string,
      approvalId: null,
      validity: 'run',
    });
    await expect(
      svc.endSession({
        orgId: f.orgId,
        sessionId: d.sessionId,
        reason: 'stopped_by_user',
      }),
    ).resolves.toMatchObject({ endReason: 'stopped_by_user' });
    expect(
      events.some(
        (e) => (e as { type: string }).type === 'desktop.session.ended',
      ),
    ).toBe(true);
  } finally {
    await f.close();
  }
});

it('N1: erro antes da gravação num reenvio não apaga o arquivo existente', async () => {
  const f = await createEngineFixture();
  try {
    const { svc, writes } = await setup(f);
    const runId = await makeRun(f);
    const base = {
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      kind: 'browser' as const,
      seq: 1,
      mime: 'image/jpeg',
      data: jpg('a'),
    };
    expect((await svc.storeEvidence(base)).ok).toBe(true);
    const removed: string[] = [];
    const broken = Object.create(f.db);
    broken.transaction = async () => {
      throw new Error('lock timeout');
    };
    const flaky = createScreenService({
      db: broken,
      evidence: {
        dir: '/evidence',
        write: async () => {},
        remove: async (p) => void removed.push(p),
      },
    });
    expect((await flaky.storeEvidence(base)).ok).toBe(false);
    expect(removed).toEqual([]);
    expect(writes.size).toBe(1);
  } finally {
    await f.close();
  }
});
