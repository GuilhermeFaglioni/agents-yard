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

// GUI-46: Agents Yard como servidor MCP. Spec: docs/specs/mcp/01-servidor-mcp.md.

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
const databases: TestDb[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

const ORIGIN = 'http://localhost:3000';

async function world() {
  const db = await createTestDb();
  databases.push(db);
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: ORIGIN,
    trustedOrigins: [ORIGIN],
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
    trustedOrigins: [ORIGIN],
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
  const member = await person('member');
  const agentId = newId();
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'ALFA',
    handle: 'alfa',
    instructions: 'help',
    brain: 'claude_code',
    ownerMemberId: owner.memberId,
  });

  const createToken = async (
    cookie: string,
    body: { name: string; scopes?: string[] },
  ) => {
    const response = await app.request(`/api/orgs/${orgId}/mcp-tokens`, {
      method: 'POST',
      headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as {
      token: string;
      accessToken: { id: string; prefix: string; scopes: string[] };
    };
  };
  let rpcId = 0;
  const mcp = (
    token: string | null,
    method: string,
    params?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method,
        ...(params !== undefined ? { params } : {}),
      }),
    });
  const call = async (token: string, name: string, args: unknown = {}) => {
    const response = await mcp(token, 'tools/call', { name, arguments: args });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result: {
        isError?: boolean;
        content: { type: string; text: string }[];
        structuredContent?: Record<string, unknown>;
      };
    };
    return body.result;
  };
  return { db, app, orgId, owner, member, agentId, createToken, mcp, call };
}

describe('servidor MCP (GUI-46)', () => {
  it('A1: o token volta uma vez em claro e a listagem mostra só prefixo, nome e escopos', async () => {
    const w = await world();
    const created = await w.createToken(w.owner.cookie, {
      name: 'Claude Code',
    });
    expect(created.token).toMatch(/^ay_pat_[A-Za-z0-9_-]{32,}$/);
    expect(created.accessToken.scopes).toEqual(['read', 'tasks:create']);
    expect(created.token.startsWith(created.accessToken.prefix)).toBe(true);
    const list = await w.app.request(`/api/orgs/${w.orgId}/mcp-tokens`, {
      headers: { cookie: w.owner.cookie },
    });
    expect(list.status).toBe(200);
    const text = await list.text();
    expect(text).not.toContain(created.token);
    const { tokens } = JSON.parse(text) as {
      tokens: { name: string; prefix: string; scopes: string[] }[];
    };
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({
      name: 'Claude Code',
      prefix: created.accessToken.prefix,
      scopes: ['read', 'tasks:create'],
    });
    const [row] = await w.db.select().from(schema.mcpAccessTokens);
    expect(row?.tokenHash).not.toContain(created.token);
  });

  it('A2: sem token ou com token revogado o /mcp devolve 401 com WWW-Authenticate', async () => {
    const w = await world();
    const missing = await w.mcp(null, 'initialize', {});
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toContain('Bearer');
    const wrong = await w.mcp('ay_pat_nao-existe', 'tools/list');
    expect(wrong.status).toBe(401);
    const created = await w.createToken(w.owner.cookie, { name: 'cli' });
    const revoke = await w.app.request(
      `/api/orgs/${w.orgId}/mcp-tokens/${created.accessToken.id}`,
      { method: 'DELETE', headers: { cookie: w.owner.cookie, origin: ORIGIN } },
    );
    expect(revoke.status).toBe(200);
    const revoked = await w.mcp(created.token, 'tools/list');
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get('www-authenticate')).toContain('Bearer');
    expect(
      ((await revoked.json()) as { error: { message: string } }).error.message,
    ).toMatch(/revog|invál/i);
  });

  it('A3: initialize e tools/list respondem com as sete ferramentas', async () => {
    const w = await world();
    const { token } = await w.createToken(w.owner.cookie, { name: 'cli' });
    const init = await w.mcp(token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'teste', version: '1' },
    });
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as {
      result: {
        protocolVersion: string;
        capabilities: { tools?: object };
        serverInfo: { name: string };
      };
    };
    expect(initBody.result.protocolVersion).toBe('2025-06-18');
    expect(initBody.result.capabilities.tools).toBeDefined();
    expect(initBody.result.serverInfo.name).toBe('agents-yard');
    const notified = await w.app.request('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }),
    });
    expect(notified.status).toBe(202);
    const ping = await w.mcp(token, 'ping');
    expect(((await ping.json()) as { result: unknown }).result).toEqual({});
    const list = await w.mcp(token, 'tools/list');
    const { result } = (await list.json()) as {
      result: { tools: { name: string; inputSchema: { type: string } }[] };
    };
    expect(result.tools.map((tool) => tool.name).sort()).toEqual([
      'create_task',
      'decide_approval',
      'get_task',
      'list_agents',
      'list_pending_approvals',
      'list_tasks',
      'my_day',
    ]);
    for (const tool of result.tools)
      expect(tool.inputSchema.type).toBe('object');
  });

  it('A4: create_task cria a tarefa para um agente e get_task a mostra concluída', async () => {
    const w = await world();
    const { token } = await w.createToken(w.owner.cookie, { name: 'cli' });
    const agents = await w.call(token, 'list_agents');
    expect(agents.isError).toBeFalsy();
    expect(agents.content[0]?.text).toContain('alfa');
    const created = await w.call(token, 'create_task', {
      title: 'Revisar o README',
      criteria: ['README sem links quebrados'],
      agent: 'alfa',
    });
    expect(created.isError).toBeFalsy();
    const task = (
      created.structuredContent as {
        task: { id: string; assigneeKind?: string };
      }
    ).task;
    const [row] = await w.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, task.id));
    expect(row?.title).toBe('Revisar o README');
    expect(row?.assigneeAgentId).toBe(w.agentId);
    await w.db
      .update(schema.tasks)
      .set({ status: 'done' })
      .where(eq(schema.tasks.id, task.id));
    const read = await w.call(token, 'get_task', { taskId: task.id });
    expect(read.isError).toBeFalsy();
    expect(
      (read.structuredContent as { task: { status: string } }).task.status,
    ).toBe('done');
    const listed = await w.call(token, 'list_tasks', { status: 'done' });
    expect(listed.content[0]?.text).toContain('Revisar o README');
    const [used] = await w.db.select().from(schema.mcpAccessTokens);
    expect(used?.lastUsedAt).toBeInstanceOf(Date);
  });

  it('A5: token só com read chamando create_task recebe o erro de escopo e nada é criado', async () => {
    const w = await world();
    const { token } = await w.createToken(w.owner.cookie, {
      name: 'leitura',
      scopes: ['read'],
    });
    const result = await w.call(token, 'create_task', {
      title: 'Não deve existir',
      criteria: [],
      agent: 'alfa',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('escopo "tasks:create"');
    expect(await w.db.select().from(schema.tasks)).toHaveLength(0);
    const myDay = await w.call(token, 'my_day');
    expect(myDay.isError).toBeFalsy();
  });

  it('A6: decide_approval exige approvals:decide e segue a regra da REST', async () => {
    const w = await world();
    const channelId = newId();
    await w.db
      .insert(schema.channels)
      .values({ id: channelId, orgId: w.orgId, name: 'geral' });
    await w.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: w.orgId,
      channelId,
      memberId: w.owner.memberId,
    });
    const messageId = newId();
    await w.db.insert(schema.messages).values({
      id: messageId,
      orgId: w.orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: w.owner.memberId,
      body: 'rode',
      hop: 0,
    });
    const runId = newId();
    await w.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: w.orgId,
      agentId: w.agentId,
      channelId,
      triggerMessageId: messageId,
      status: 'waiting_approval',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    const approvalId = newId();
    await w.db.insert(schema.approvals).values({
      id: approvalId,
      orgId: w.orgId,
      runId,
      agentId: w.agentId,
      channelId,
      toolName: 'Read',
      input: {},
      actionHash: 'hash',
      title: 'Ler um arquivo',
      detail: 'Precisa de aprovação',
    });
    const plain = await w.createToken(w.owner.cookie, { name: 'padrão' });
    const denied = await w.call(plain.token, 'decide_approval', {
      approvalId,
      decision: 'deny',
    });
    expect(denied.isError).toBe(true);
    expect(denied.content[0]?.text).toContain('escopo "approvals:decide"');

    const memberToken = await w.createToken(w.member.cookie, {
      name: 'membro',
      scopes: ['read', 'approvals:decide'],
    });
    const forbidden = await w.call(memberToken.token, 'decide_approval', {
      approvalId,
      decision: 'deny',
    });
    expect(forbidden.isError).toBe(true);
    expect(forbidden.content[0]?.text).toMatch(/403|404/);

    const ownerToken = await w.createToken(w.owner.cookie, {
      name: 'dono',
      scopes: ['read', 'approvals:decide'],
    });
    const pending = await w.call(ownerToken.token, 'list_pending_approvals');
    expect(pending.content[0]?.text).toContain('Ler um arquivo');
    const decided = await w.call(ownerToken.token, 'decide_approval', {
      approvalId,
      decision: 'deny',
    });
    expect(decided.isError).toBeFalsy();
    const [approval] = await w.db
      .select()
      .from(schema.approvals)
      .where(eq(schema.approvals.id, approvalId));
    expect(approval?.status).toBe('denied');
  });

  it('A7: get_task de tarefa invisível devolve o mesmo erro da REST', async () => {
    const w = await world();
    const { token } = await w.createToken(w.member.cookie, { name: 'membro' });
    const missing = await w.call(token, 'get_task', { taskId: newId() });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain('404');
    expect(missing.content[0]?.text).toContain('not_found');
  });

  it('A8: outro membro não lista nem revoga o token alheio', async () => {
    const w = await world();
    const created = await w.createToken(w.owner.cookie, { name: 'do dono' });
    const list = await w.app.request(`/api/orgs/${w.orgId}/mcp-tokens`, {
      headers: { cookie: w.member.cookie },
    });
    expect(((await list.json()) as { tokens: unknown[] }).tokens).toHaveLength(
      0,
    );
    const revoke = await w.app.request(
      `/api/orgs/${w.orgId}/mcp-tokens/${created.accessToken.id}`,
      {
        method: 'DELETE',
        headers: { cookie: w.member.cookie, origin: ORIGIN },
      },
    );
    expect(revoke.status).toBe(404);
    const still = await w.mcp(created.token, 'ping');
    expect(still.status).toBe(200);
  });

  it('A9: Origin não confiável no /mcp devolve 403', async () => {
    const w = await world();
    const { token } = await w.createToken(w.owner.cookie, { name: 'cli' });
    const response = await w.mcp(token, 'ping', undefined, {
      origin: 'https://evil.example',
    });
    expect(response.status).toBe(403);
    const trusted = await w.mcp(token, 'ping', undefined, { origin: ORIGIN });
    expect(trusted.status).toBe(200);
  });

  it('A10: membro removido da org perde o token', async () => {
    const w = await world();
    const { token } = await w.createToken(w.member.cookie, { name: 'membro' });
    expect((await w.mcp(token, 'ping')).status).toBe(200);
    await w.db
      .delete(schema.members)
      .where(eq(schema.members.id, w.member.memberId));
    expect((await w.mcp(token, 'ping')).status).toBe(401);
  });
});
