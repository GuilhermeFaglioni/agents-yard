import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Passo 12 · 13 (GUI-28): "Meu dia". Spec: docs/specs/passo-12/13-meu-dia.md.

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
const databases: TestDb[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function world() {
  const db = await createTestDb();
  databases.push(db);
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
  const gateway = createToolGateway({
    db,
    queue,
    events: { publish: async () => {} },
  });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    fileOperation: async () => {
      throw new Error('no runner');
    },
    trustedOrigins: ['http://localhost:3000'],
  });

  const orgId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: `org-${orgId}` });
  const person = async (role: 'owner' | 'member') => {
    const session = await createTestSession(db);
    const memberId = newId();
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId: session.user.id, role });
    return { memberId, cookie: session.cookie };
  };
  const owner = await person('owner');
  const a = await person('member');
  const b = await person('member');
  const outsider = { cookie: (await createTestSession(db)).cookie };

  const agent = async (handle: string, ownerMemberId: string | null) => {
    const id = newId();
    await db.insert(schema.agents).values({
      id,
      orgId,
      name: handle.toUpperCase(),
      handle,
      instructions: 'help',
      brain: 'claude_code',
      ownerMemberId,
    });
    return id;
  };
  const agentA = await agent('alfa', a.memberId);
  const agentB = await agent('beta', b.memberId);
  const agentLegacy = await agent('legado', null);

  const channel = async (
    name: string,
    memberIds: string[],
    agentIds: string[],
  ) => {
    const id = newId();
    await db.insert(schema.channels).values({ id, orgId, name });
    for (const memberId of memberIds)
      await db
        .insert(schema.channelMembers)
        .values({ id: newId(), orgId, channelId: id, memberId });
    for (const agentId of agentIds)
      await db
        .insert(schema.channelMembers)
        .values({ id: newId(), orgId, channelId: id, agentId });
    return id;
  };
  const channelA = await channel('canal-a', [a.memberId], [agentA]);
  const channelB = await channel('canal-b', [b.memberId], [agentB]);

  const goal = async (
    agentId: string,
    text: string,
    opts: {
      status?: 'active' | 'done';
      progress?: number;
      updatedAt?: Date;
    } = {},
  ) => {
    const id = newId();
    await db.insert(schema.agentGoals).values({
      id,
      orgId,
      agentId,
      text,
      status: opts.status ?? 'active',
      progress: opts.progress ?? 0,
      ...(opts.updatedAt ? { updatedAt: opts.updatedAt } : {}),
    });
    return id;
  };

  const run = async (opts: {
    agentId: string;
    channelId: string;
    authorMemberId: string;
    status: string;
    taskId?: string;
    finishedAt?: Date;
  }) => {
    const messageId = newId();
    await db.insert(schema.messages).values({
      id: messageId,
      orgId,
      channelId: opts.channelId,
      authorKind: 'member',
      authorMemberId: opts.authorMemberId,
      body: 'faz isso',
      hop: 0,
    });
    const id = newId();
    await db.insert(schema.agentRuns).values({
      id,
      orgId,
      agentId: opts.agentId,
      channelId: opts.channelId,
      triggerMessageId: messageId,
      status: opts.status,
      hop: 1,
      transcript: [],
      ...(opts.taskId ? { taskId: opts.taskId, reason: 'task' } : {}),
      ...(opts.status === 'failed'
        ? { errorCode: 'brain_error', errorMessage: 'O modelo caiu' }
        : {}),
      ...(opts.finishedAt ? { finishedAt: opts.finishedAt } : {}),
    });
    return id;
  };

  const task = async (opts: {
    agentId: string;
    createdByMemberId: string;
    channelId: string;
    status: string;
    title: string;
    blocker?: {
      reason: string;
      needs: string;
      by: 'agent' | 'system';
      code?: string;
    };
    completedAt?: Date;
  }) => {
    const id = newId();
    await db.insert(schema.tasks).values({
      id,
      orgId,
      channelId: opts.channelId,
      originChannelId: opts.channelId,
      title: opts.title,
      criteria: [{ id: 'c1', text: 'feito' }],
      assigneeKind: 'agent',
      assigneeAgentId: opts.agentId,
      createdByMemberId: opts.createdByMemberId,
      status: opts.status,
      blocker: opts.blocker ?? null,
      ...(opts.completedAt ? { completedAt: opts.completedAt } : {}),
    });
    return id;
  };

  const question = async (opts: {
    runId: string;
    agentId: string;
    channelId: string;
    askedMemberId: string;
    text: string;
    expiresAt?: Date;
  }) => {
    const id = newId();
    await db.insert(schema.agentQuestions).values({
      id,
      orgId,
      runId: opts.runId,
      agentId: opts.agentId,
      channelId: opts.channelId,
      askedMemberId: opts.askedMemberId,
      question: opts.text,
      options: [],
      ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
    });
    return id;
  };

  const approval = async (opts: {
    runId: string;
    agentId: string;
    channelId: string;
    title: string;
    deciderScope?: 'channel' | 'owner';
    expiresAt?: Date;
  }) => {
    const id = newId();
    await db.insert(schema.approvals).values({
      id,
      orgId,
      runId: opts.runId,
      agentId: opts.agentId,
      channelId: opts.channelId,
      toolName: 'Bash',
      input: { command: 'rm -rf build' },
      actionHash: newId(),
      title: opts.title,
      detail: 'rm -rf build',
      directory: '/srv/agents/alfa',
      reason: 'Comando fora do sandbox',
      risk: 'high',
      deciderScope: opts.deciderScope ?? 'channel',
      ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
    });
    return id;
  };

  const myDay = async (cookie: string, query = '') => {
    const response = await app.request(`/api/orgs/${orgId}/my-day${query}`, {
      headers: { cookie, origin: 'http://localhost:3000' },
    });
    return {
      status: response.status,
      body: (await response.json()) as MyDayBody,
    };
  };

  return {
    db,
    app,
    orgId,
    owner,
    a,
    b,
    outsider,
    agentA,
    agentB,
    agentLegacy,
    channelA,
    channelB,
    goal,
    run,
    task,
    question,
    approval,
    myDay,
  };
}

type Agent = { id: string; name: string; handle: string };
type MyDayBody = {
  scope: 'me' | 'team';
  goals: Array<{
    id: string;
    agent: Agent;
    text: string;
    progress: number;
    updatedAt: string;
    risk: 'blocked' | 'stalled' | 'on_track';
  }>;
  blocked: Array<{
    kind: 'question' | 'task' | 'run_failed';
    id: string;
    agent: Agent | null;
    retryable?: boolean;
    blocker?: { reason: string; needs: string; code: string | null } | null;
    question?: { id: string; question: string };
  }>;
  approvals: Array<{
    id: string;
    agent: Agent;
    directory: string | null;
    risk: string | null;
    status: string;
  }>;
  deliveries: Array<{
    id: string;
    title: string;
    agent: Agent | null;
    completedAt: string;
  }>;
  error?: { code: string };
};

describe('Meu dia (GUI-28)', () => {
  it('A1: membro vê só os objetivos ativos dos próprios agentes; owner leva também o agente sem dono', async () => {
    const w = await world();
    const gA = await w.goal(w.agentA, 'Meta de A', { progress: 40 });
    await w.goal(w.agentA, 'Meta concluída de A', {
      status: 'done',
      progress: 100,
    });
    const gB = await w.goal(w.agentB, 'Meta de B');
    const gL = await w.goal(w.agentLegacy, 'Meta legada');

    const forA = await w.myDay(w.a.cookie);
    expect(forA.status).toBe(200);
    expect(forA.body.scope).toBe('me');
    expect(forA.body.goals.map((g) => g.id)).toEqual([gA]);
    expect(forA.body.goals[0]).toMatchObject({
      text: 'Meta de A',
      progress: 40,
      agent: { id: w.agentA, handle: 'alfa', name: 'ALFA' },
    });

    const forOwner = await w.myDay(w.owner.cookie, '?scope=me');
    expect(forOwner.body.goals.map((g) => g.id)).toEqual([gL]);
    expect(forOwner.body.goals.map((g) => g.id)).not.toContain(gB);
  });

  it('A2: owner vê o time; membro com scope=team recebe 403; scope inválido 400; fora da org 403', async () => {
    const w = await world();
    const gA = await w.goal(w.agentA, 'Meta de A');
    const gB = await w.goal(w.agentB, 'Meta de B');

    const team = await w.myDay(w.owner.cookie, '?scope=team');
    expect(team.status).toBe(200);
    expect(team.body.scope).toBe('team');
    expect(team.body.goals.map((g) => g.id).sort()).toEqual([gA, gB].sort());

    const memberTeam = await w.myDay(w.a.cookie, '?scope=team');
    expect(memberTeam.status).toBe(403);
    expect(memberTeam.body.error?.code).toBe('not_owner');

    const invalid = await w.myDay(w.a.cookie, '?scope=x');
    expect(invalid.status).toBe(400);
    expect(invalid.body.error?.code).toBe('invalid_query');

    const outside = await w.myDay(w.outsider.cookie);
    expect(outside.status).toBe(403);
  });

  it('A4: impedimentos trazem a pergunta, a tarefa bloqueada e a run falha do próprio agente, nunca os de B', async () => {
    const w = await world();
    const now = Date.now();
    const runA = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_human',
    });
    const qA = await w.question({
      runId: runA,
      agentId: w.agentA,
      channelId: w.channelA,
      askedMemberId: w.a.memberId,
      text: 'Qual branch?',
    });
    const runOld = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_human',
    });
    await w.question({
      runId: runOld,
      agentId: w.agentA,
      channelId: w.channelA,
      askedMemberId: w.a.memberId,
      text: 'Expirada',
      expiresAt: new Date(now - HOUR),
    });
    const runB = await w.run({
      agentId: w.agentB,
      channelId: w.channelB,
      authorMemberId: w.b.memberId,
      status: 'waiting_human',
    });
    const qB = await w.question({
      runId: runB,
      agentId: w.agentB,
      channelId: w.channelB,
      askedMemberId: w.b.memberId,
      text: 'Pergunta de B',
    });
    const tA = await w.task({
      agentId: w.agentA,
      createdByMemberId: w.a.memberId,
      channelId: w.channelA,
      status: 'blocked',
      title: 'Publicar o site',
      blocker: {
        reason: 'Falta a chave do DNS',
        needs: 'A chave do provedor',
        by: 'agent',
      },
    });
    const tB = await w.task({
      agentId: w.agentB,
      createdByMemberId: w.b.memberId,
      channelId: w.channelB,
      status: 'blocked',
      title: 'Tarefa de B',
      blocker: { reason: 'x', needs: 'y', by: 'agent' },
    });
    const failedA = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'failed',
      finishedAt: new Date(now - HOUR),
    });
    const failedB = await w.run({
      agentId: w.agentB,
      channelId: w.channelB,
      authorMemberId: w.b.memberId,
      status: 'failed',
      finishedAt: new Date(now - HOUR),
    });
    const failedTaskRun = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'failed',
      taskId: tA,
      finishedAt: new Date(now - HOUR),
    });
    await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'failed',
      finishedAt: new Date(now - 8 * DAY),
    });

    const { body } = await w.myDay(w.a.cookie);
    const ids = body.blocked.map((item) => `${item.kind}:${item.id}`).sort();
    expect(ids).toEqual(
      [`question:${qA}`, `task:${tA}`, `run_failed:${failedA}`].sort(),
    );
    expect(ids.join()).not.toContain(qB);
    expect(ids.join()).not.toContain(tB);
    expect(ids.join()).not.toContain(failedB);
    expect(ids.join()).not.toContain(failedTaskRun);
    const byKind = Object.fromEntries(
      body.blocked.map((item) => [item.kind, item]),
    );
    expect(byKind.question?.question).toMatchObject({
      id: qA,
      question: 'Qual branch?',
    });
    expect(byKind.question?.agent?.id).toBe(w.agentA);
    expect(byKind.task?.blocker).toEqual({
      reason: 'Falta a chave do DNS',
      needs: 'A chave do provedor',
      code: null,
    });
    expect(byKind.run_failed).toMatchObject({
      retryable: true,
      agent: { id: w.agentA },
    });
  });

  it('A3: risco blocked (agente com impedimento), stalled (parado há mais de 72 h) e on_track, nessa ordem', async () => {
    const w = await world();
    const now = Date.now();
    const blockedAgent = w.agentA;
    const db = w.db;
    const calmId = newId();
    await db.insert(schema.agents).values({
      id: calmId,
      orgId: w.orgId,
      name: 'CALMO',
      handle: 'calmo',
      instructions: 'x',
      brain: 'claude_code',
      ownerMemberId: w.a.memberId,
    });
    const onTrack = await w.goal(calmId, 'Em dia', {
      progress: 10,
      updatedAt: new Date(now - HOUR),
    });
    const stalled = await w.goal(calmId, 'Parado', {
      progress: 50,
      updatedAt: new Date(now - 4 * DAY),
    });
    const finishedOld = await w.goal(calmId, 'Completo e antigo', {
      progress: 100,
      updatedAt: new Date(now - 10 * DAY),
    });
    const blockedGoal = await w.goal(blockedAgent, 'Travado', {
      progress: 80,
      updatedAt: new Date(now - HOUR),
    });
    await w.task({
      agentId: blockedAgent,
      createdByMemberId: w.a.memberId,
      channelId: w.channelA,
      status: 'blocked',
      title: 'Travou',
      blocker: { reason: 'r', needs: 'n', by: 'agent' },
    });

    const { body } = await w.myDay(w.a.cookie);
    const risk = Object.fromEntries(body.goals.map((g) => [g.id, g.risk]));
    expect(risk).toEqual({
      [blockedGoal]: 'blocked',
      [stalled]: 'stalled',
      [onTrack]: 'on_track',
      [finishedOld]: 'on_track',
    });
    expect(body.goals.map((g) => g.id)).toEqual([
      blockedGoal,
      stalled,
      onTrack,
      finishedOld,
    ]);
  });

  it('A5: aprovações pendentes só quando a pessoa pode decidir; owner no time vê as de todos', async () => {
    const w = await world();
    const now = Date.now();
    const runA = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_approval',
    });
    const apA = await w.approval({
      runId: runA,
      agentId: w.agentA,
      channelId: w.channelA,
      title: 'Apagar build',
    });
    const runB = await w.run({
      agentId: w.agentB,
      channelId: w.channelB,
      authorMemberId: w.b.memberId,
      status: 'waiting_approval',
    });
    const apB = await w.approval({
      runId: runB,
      agentId: w.agentB,
      channelId: w.channelB,
      title: 'Aprovação de B',
    });
    const runOwnerOnly = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_approval',
    });
    const apOwnerOnly = await w.approval({
      runId: runOwnerOnly,
      agentId: w.agentA,
      channelId: w.channelA,
      title: 'Desktop',
      deciderScope: 'owner',
    });
    const runExpired = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_approval',
    });
    const apExpired = await w.approval({
      runId: runExpired,
      agentId: w.agentA,
      channelId: w.channelA,
      title: 'Velha',
      expiresAt: new Date(now - HOUR),
    });

    const forA = await w.myDay(w.a.cookie);
    expect(forA.body.approvals.map((ap) => ap.id)).toEqual([apA]);
    expect(forA.body.approvals[0]).toMatchObject({
      status: 'pending',
      directory: '/srv/agents/alfa',
      risk: 'high',
      agent: { id: w.agentA, handle: 'alfa' },
    });

    const team = await w.myDay(w.owner.cookie, '?scope=team');
    const teamIds = team.body.approvals.map((ap) => ap.id).sort();
    expect(teamIds).toEqual([apA, apB, apOwnerOnly].sort());
    expect(teamIds).not.toContain(apExpired);
  });

  it('A6: entregas são tarefas concluídas nos últimos 7 dias, mais novas primeiro, no máximo 10', async () => {
    const w = await world();
    const now = Date.now();
    const recent: string[] = [];
    for (let i = 0; i < 11; i++)
      recent.push(
        await w.task({
          agentId: w.agentA,
          createdByMemberId: w.a.memberId,
          channelId: w.channelA,
          status: 'done',
          title: `Entrega ${i}`,
          completedAt: new Date(now - (i + 1) * HOUR),
        }),
      );
    await w.task({
      agentId: w.agentA,
      createdByMemberId: w.a.memberId,
      channelId: w.channelA,
      status: 'done',
      title: 'Antiga',
      completedAt: new Date(now - 8 * DAY),
    });
    const fromB = await w.task({
      agentId: w.agentB,
      createdByMemberId: w.b.memberId,
      channelId: w.channelB,
      status: 'done',
      title: 'Entrega de B',
      completedAt: new Date(now - HOUR),
    });

    const { body } = await w.myDay(w.a.cookie);
    expect(body.deliveries.map((d) => d.id)).toEqual(recent.slice(0, 10));
    expect(body.deliveries[0]).toMatchObject({
      title: 'Entrega 0',
      agent: { id: w.agentA },
    });
    expect(body.deliveries.map((d) => d.id)).not.toContain(fromB);
  });
});

describe('decisões de um agente ou tarefa (passo 15 · 08)', () => {
  const get = async (
    w: Awaited<ReturnType<typeof world>>,
    cookie: string,
    query: string,
  ) => {
    const response = await w.app.request(
      `/api/orgs/${w.orgId}/decisions${query}`,
      { headers: { cookie } },
    );
    return {
      status: response.status,
      body: (await response.json()) as {
        approvals: { id: string }[];
        questions: { id: string }[];
      },
    };
  };

  it('A3/A11: recorta por tarefa (com netas) e por agente antes do limite', async () => {
    const w = await world();
    const base = {
      agentId: w.agentA,
      createdByMemberId: w.a.memberId,
      channelId: w.channelA,
      status: 'in_progress',
    };
    const root = await w.task({ ...base, title: 'raiz' });
    const child = await w.task({ ...base, title: 'filha' });
    const grand = await w.task({ ...base, title: 'neta' });
    const link = (id: string, parentTaskId: string) =>
      w.db
        .update(schema.tasks)
        .set({ parentTaskId, rootTaskId: root })
        .where(eq(schema.tasks.id, id));
    await link(child, root);
    await link(grand, child);
    const ask = async (taskId: string, title: string) => {
      const runId = await w.run({
        agentId: w.agentA,
        channelId: w.channelA,
        authorMemberId: w.a.memberId,
        status: 'waiting_approval',
        taskId,
      });
      return {
        runId,
        id: await w.approval({
          runId,
          agentId: w.agentA,
          channelId: w.channelA,
          title,
        }),
      };
    };
    const old = await ask(root, 'antiga');
    // 110 pedidos mais antigos da raiz: passariam do limite global
    for (let i = 0; i < 110; i++)
      await w.approval({
        runId: old.runId,
        agentId: w.agentA,
        channelId: w.channelA,
        title: `antiga ${i}`,
      });
    const last = await ask(grand, 'da neta');
    const questionId = await w.question({
      runId: last.runId,
      agentId: w.agentA,
      channelId: w.channelA,
      askedMemberId: w.a.memberId,
      text: 'Posso?',
    });
    const ofChild = await get(w, w.a.cookie, `?taskId=${child}`);
    expect(ofChild.body.approvals.map((x) => x.id)).toEqual([last.id]);
    expect(ofChild.body.questions.map((x) => x.id)).toEqual([questionId]);
    const ofAgent = await get(w, w.owner.cookie, `?agentId=${w.agentA}`);
    expect(ofAgent.body.approvals.map((x) => x.id)).toContain(old.id);
    expect(
      (await get(w, w.owner.cookie, `?agentId=${w.agentB}`)).body.approvals,
    ).toEqual([]);
  });

  it('A6: quem não pode decidir não vê; consulta inválida e org alheia são recusadas', async () => {
    const w = await world();
    const runId = await w.run({
      agentId: w.agentA,
      channelId: w.channelA,
      authorMemberId: w.a.memberId,
      status: 'waiting_approval',
    });
    await w.approval({
      runId,
      agentId: w.agentA,
      channelId: w.channelA,
      title: 'só o dono',
      deciderScope: 'owner',
    });
    const q = `?agentId=${w.agentA}`;
    expect((await get(w, w.a.cookie, q)).body.approvals).toEqual([]);
    expect((await get(w, w.b.cookie, q)).body.approvals).toEqual([]);
    expect((await get(w, w.owner.cookie, q)).body.approvals).toHaveLength(1);
    expect((await get(w, w.owner.cookie, '')).status).toBe(400);
    expect((await get(w, w.outsider.cookie, q)).status).toBeGreaterThanOrEqual(
      403,
    );
    const task = await w.task({
      agentId: w.agentA,
      createdByMemberId: w.a.memberId,
      channelId: w.channelA,
      status: 'in_progress',
      title: 'do canal A',
    });
    expect((await get(w, w.b.cookie, `?taskId=${task}`)).status).not.toBe(200);
  });
});
