import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// docs/specs/passo-12/11-paleta-de-comandos.md (GUI-26)

type Db = Awaited<ReturnType<typeof createTestDb>>;
const databases: Db[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

async function fixture() {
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
  const engine = createEngine({
    db,
    queue: new MemoryJobQueue(),
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const app = createApp({
    db,
    auth,
    engine,
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const orgId = newId();
  const ownerId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: `org-${orgId}` });
  await db
    .insert(schema.members)
    .values({ id: ownerId, orgId, userId: owner.user.id, role: 'owner' });
  const agentId = newId();
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Yardie',
    handle: 'yardie',
    instructions: 'help',
    brain: 'claude_code',
  });
  const channel = async (name: string, memberIds: string[]) => {
    const id = newId();
    await db.insert(schema.channels).values({ id, orgId, name });
    for (const memberId of memberIds)
      await db
        .insert(schema.channelMembers)
        .values({ id: newId(), orgId, channelId: id, memberId });
    return id;
  };
  const member = async (role: 'owner' | 'member' = 'member') => {
    const session = await createTestSession(db);
    const id = newId();
    await db
      .insert(schema.members)
      .values({ id, orgId, userId: session.user.id, role });
    return { id, cookie: session.cookie };
  };
  let clock = Date.parse('2026-12-17T10:00:00.000Z');
  const message = async (
    channelId: string,
    body: string,
    author: { kind: 'member' | 'agent' | 'system'; id?: string } = {
      kind: 'member',
      id: ownerId,
    },
  ) => {
    const id = newId();
    clock += 1000;
    await db.insert(schema.messages).values({
      id,
      orgId,
      channelId,
      authorKind: author.kind,
      authorMemberId: author.kind === 'member' ? author.id : null,
      authorAgentId: author.kind === 'agent' ? author.id : null,
      body,
      hop: 0,
      createdAt: new Date(clock),
    });
    return id;
  };
  const task = async (input: {
    title: string;
    description?: string;
    originChannelId?: string | null;
    createdByMemberId?: string;
  }) => {
    const id = newId();
    clock += 1000;
    await db.insert(schema.tasks).values({
      id,
      orgId,
      title: input.title,
      description: input.description ?? '',
      criteria: [],
      status: 'open',
      assigneeKind: 'agent',
      assigneeAgentId: agentId,
      createdByMemberId: input.createdByMemberId ?? ownerId,
      originChannelId: input.originChannelId ?? null,
      channelId: input.originChannelId ?? null,
      updatedAt: new Date(clock),
    });
    return id;
  };
  const search = async (cookie: string, q: string, limit?: number) => {
    const params = new URLSearchParams({ q });
    if (limit) params.set('limit', String(limit));
    return app.request(`/api/orgs/${orgId}/search?${params}`, {
      headers: { cookie },
    });
  };
  return {
    db,
    app,
    orgId,
    ownerId,
    ownerCookie: owner.cookie,
    agentId,
    channel,
    member,
    message,
    task,
    search,
  };
}

type SearchBody = {
  messages: {
    id: string;
    channelId: string;
    author: { kind: string; id: string; name: string };
    createdAt: string;
    snippet: string;
  }[];
  tasks: {
    id: string;
    title: string;
    status: string;
    snippet: string | null;
  }[];
  agents: {
    id: string;
    name: string;
    handle: string;
    snippet: string | null;
  }[];
};

describe('GET /search (GUI-26)', () => {
  it('A1: devolve mensagens de canais em que é membro, com autor e trecho; esconde canal alheio e apagado; 403 fora da org', async () => {
    const f = await fixture();
    const bia = await f.member();
    const geral = await f.channel('geral', [f.ownerId, bia.id]);
    const secreto = await f.channel('secreto', [f.ownerId]);
    const velho = await f.channel('velho', [f.ownerId, bia.id]);
    const longText = `${'a '.repeat(60)}precisamos revisar o deploy de sexta ${'b '.repeat(80)}`;
    const visible = await f.message(geral, longText);
    await f.message(geral, 'Deploy feito pelo agente', {
      kind: 'agent',
      id: f.agentId,
    });
    await f.message(geral, 'deploy anunciado pelo sistema', { kind: 'system' });
    await f.message(secreto, 'deploy secreto');
    await f.message(velho, 'deploy antigo');
    await f.db
      .update(schema.channels)
      .set({ deletedAt: new Date() })
      .where(eq(schema.channels.id, velho));

    const res = await f.search(bia.cookie, 'deploy');
    expect(res.status).toBe(200);
    const body = (await res.json()) as SearchBody;
    expect(body.messages.map((m) => m.channelId)).toEqual([geral, geral]);
    const fromOwner = body.messages.find((m) => m.id === visible);
    expect(fromOwner?.author).toEqual({
      kind: 'member',
      id: f.ownerId,
      name: 'Test Member',
    });
    expect(fromOwner?.snippet.startsWith('…')).toBe(true);
    expect(fromOwner?.snippet.endsWith('…')).toBe(true);
    expect(fromOwner?.snippet).toContain('revisar o deploy de sexta');
    expect(fromOwner?.snippet.length).toBeLessThanOrEqual(130);
    const fromAgent = body.messages.find((m) => m.author.kind === 'agent');
    expect(fromAgent?.author.name).toBe('Yardie');
    expect(fromAgent?.snippet).toBe('Deploy feito pelo agente');

    const stranger = await createTestSession(f.db);
    const denied = await f.app.request(`/api/orgs/${f.orgId}/search?q=deploy`, {
      headers: { cookie: stranger.cookie },
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: 'not_member' },
    });
  });

  it('A2: tarefas por título ou descrição respeitam a visibilidade; agentes por nome, handle ou descrição, sem apagados', async () => {
    const f = await fixture();
    const bia = await f.member();
    const geral = await f.channel('geral', [f.ownerId, bia.id]);
    const secreto = await f.channel('secreto', [f.ownerId]);
    const byTitle = await f.task({ title: 'Landing nova do site' });
    const byDesc = await f.task({
      title: 'Ajustar rodapé',
      description: 'Trocar o texto da landing antiga pelo novo',
      originChannelId: geral,
    });
    await f.task({ title: 'Landing secreta', originChannelId: secreto });
    const mineInSecret = await f.task({
      title: 'Landing da Bia',
      originChannelId: secreto,
      createdByMemberId: bia.id,
    });

    const res = await f.search(bia.cookie, 'landing', 20);
    const body = (await res.json()) as SearchBody;
    expect(body.tasks.map((t) => t.id).sort()).toEqual(
      [byTitle, byDesc, mineInSecret].sort(),
    );
    expect(body.tasks.find((t) => t.id === byTitle)).toEqual({
      id: byTitle,
      title: 'Landing nova do site',
      status: 'open',
      snippet: null,
    });
    expect(body.tasks.find((t) => t.id === byDesc)?.snippet).toBe(
      'Trocar o texto da landing antiga pelo novo',
    );

    await f.db.insert(schema.agents).values([
      {
        id: newId(),
        orgId: f.orgId,
        name: 'Revisora',
        handle: 'revisora',
        description: 'Revisa a landing e o blog',
        instructions: 'x',
        brain: 'claude_code',
      },
      {
        id: newId(),
        orgId: f.orgId,
        name: 'Landing Bot',
        handle: 'lbot',
        instructions: 'x',
        brain: 'claude_code',
        deletedAt: new Date(),
      },
    ]);
    const agents = (await (
      await f.search(bia.cookie, 'landing')
    ).json()) as SearchBody;
    expect(agents.agents).toEqual([
      {
        id: expect.any(String),
        name: 'Revisora',
        handle: 'revisora',
        snippet: 'Revisa a landing e o blog',
      },
    ]);
    const byHandle = (await (
      await f.search(bia.cookie, 'yard')
    ).json()) as SearchBody;
    expect(byHandle.agents).toEqual([
      { id: f.agentId, name: 'Yardie', handle: 'yardie', snippet: null },
    ]);
  });

  it('A3: consulta curta devolve vazio; % e _ são literais; limit corta cada grupo do mais recente', async () => {
    const f = await fixture();
    const geral = await f.channel('geral', [f.ownerId]);
    await f.message(geral, 'subiu 500 vezes');
    const percent = await f.message(geral, 'subiu 50% hoje');
    await f.message(geral, 'axb');
    const underscore = await f.message(geral, 'a_b');
    for (const q of ['', ' ', 'x', ' 5 '])
      expect(await (await f.search(f.ownerCookie, q)).json()).toEqual({
        messages: [],
        tasks: [],
        agents: [],
      });
    const pct = (await (
      await f.search(f.ownerCookie, '50%')
    ).json()) as SearchBody;
    expect(pct.messages.map((m) => m.id)).toEqual([percent]);
    const und = (await (
      await f.search(f.ownerCookie, 'a_b')
    ).json()) as SearchBody;
    expect(und.messages.map((m) => m.id)).toEqual([underscore]);

    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1)
      ids.push(await f.message(geral, `relatório ${i}`));
    for (let i = 0; i < 3; i += 1) await f.task({ title: `relatório ${i}` });
    const limited = (await (
      await f.search(f.ownerCookie, 'relatório', 2)
    ).json()) as SearchBody;
    expect(limited.messages.map((m) => m.id)).toEqual(ids.slice(2).reverse());
    expect(limited.tasks.map((t) => t.title)).toEqual([
      'relatório 2',
      'relatório 1',
    ]);
    const byDefault = (await (
      await f.search(f.ownerCookie, 'relatório')
    ).json()) as SearchBody;
    expect(byDefault.messages).toHaveLength(4);
    const capped = (await (
      await f.search(f.ownerCookie, 'relatório', 500)
    ).json()) as SearchBody;
    expect(capped.messages).toHaveLength(4);
  });
});

describe('GET /approvals/pending (GUI-26)', () => {
  it('A4: lista só pendentes, não expirados, de canais em que é membro e que a pessoa pode decidir', async () => {
    const f = await fixture();
    const bia = await f.member();
    const geral = await f.channel('geral', [f.ownerId, bia.id]);
    const secreto = await f.channel('secreto', [f.ownerId]);
    const approval = async (
      channelId: string,
      triggerAuthor: string,
      over: Partial<typeof schema.approvals.$inferInsert> = {},
    ) => {
      const triggerMessageId = await f.message(channelId, 'faça', {
        kind: 'member',
        id: triggerAuthor,
      });
      const runId = newId();
      await f.db.insert(schema.agentRuns).values({
        id: runId,
        orgId: f.orgId,
        agentId: f.agentId,
        channelId,
        triggerMessageId,
        status: 'waiting_approval',
        hop: 0,
        turnSeq: 1,
        reason: 'mention',
        transcript: { version: 1, turns: [] },
      });
      const id = newId();
      await f.db.insert(schema.approvals).values({
        id,
        orgId: f.orgId,
        runId,
        agentId: f.agentId,
        channelId,
        toolName: 'Bash',
        input: {},
        actionHash: id,
        title: `Rodar ${id.slice(0, 4)}`,
        detail: 'ls',
        risk: 'low',
        ...over,
      });
      return id;
    };
    const biaOwn = await approval(geral, bia.id);
    const ownerOwn = await approval(geral, f.ownerId);
    const ownerScope = await approval(geral, bia.id, { deciderScope: 'owner' });
    await approval(geral, bia.id, { status: 'approved' });
    await approval(geral, bia.id, { expiresAt: new Date(Date.now() - 60_000) });
    const secret = await approval(secreto, f.ownerId);

    const list = async (cookie: string) => {
      const res = await f.app.request(
        `/api/orgs/${f.orgId}/approvals/pending`,
        { headers: { cookie } },
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { approvals: { id: string }[] }).approvals;
    };
    const forBia = await list(bia.cookie);
    expect(forBia.map((a) => a.id)).toEqual([biaOwn]);
    expect(forBia[0] as unknown).toEqual({
      id: biaOwn,
      channelId: geral,
      taskId: null,
      agent: { id: f.agentId, name: 'Yardie' },
      title: expect.stringMatching(/^Rodar /),
      risk: 'low',
    });
    expect((await list(f.ownerCookie)).map((a) => a.id).sort()).toEqual(
      [biaOwn, ownerOwn, ownerScope, secret].sort(),
    );
    // passo 15 · 08, A6: tarefa sem canal (WhatsApp) também entra, só para quem decide.
    const semCanal = await approval(geral, bia.id, {
      channelId: null,
      deciderScope: 'owner',
      toolName: 'whatsapp_send_text',
    });
    await approval(geral, bia.id, { channelId: null, toolName: 'add_rule' });
    expect(
      ((await list(f.ownerCookie)) as { id: string; channelId?: unknown }[])
        .filter((a) => a.channelId === null)
        .map((a) => a.id),
    ).toEqual([semCanal]);
    expect((await list(bia.cookie)).map((a) => a.id)).toEqual([biaOwn]);
  });
});
