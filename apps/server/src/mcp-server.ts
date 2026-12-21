import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';

// GUI-46: o Agents Yard como servidor MCP. Spec: docs/specs/mcp/01-servidor-mcp.md.
// Transporte "Streamable HTTP" sem estado: cada POST /mcp leva uma mensagem JSON-RPC e volta em JSON.
// Cada ferramenta chama a rota REST equivalente por dentro, com o membro do token, para que as
// permissões sejam exatamente as mesmas da web.

export const MCP_SCOPES = [
  'read',
  'tasks:create',
  'workflows:run',
  'approvals:decide',
] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
const DEFAULT_SCOPES: McpScope[] = ['read', 'tasks:create'];
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const TOKEN_PREFIX = 'ay_pat_';
const MAX_TOKENS_PER_MEMBER = 20;

export type McpPrincipal = { userId: string; orgId: string; tokenId: string };
/** Só objetos criados aqui contam: ninguém de fora consegue pôr um principal no `env` da requisição. */
const principals = new WeakSet<object>();

export function mcpPrincipalFrom(env: unknown): McpPrincipal | null {
  const candidate = (env as { mcpPrincipal?: unknown } | undefined)
    ?.mcpPrincipal;
  return candidate && typeof candidate === 'object' && principals.has(candidate)
    ? (candidate as McpPrincipal)
    : null;
}

/** Sessão equivalente à do navegador para o membro do token (usada pelo middleware de `/api/*`). */
export async function mcpSessionFor(db: Db, principal: McpPrincipal) {
  const [user] = await db
    .select()
    .from(schema.user)
    .where(eq(schema.user.id, principal.userId));
  if (!user) return null;
  const now = new Date();
  return {
    user,
    session: {
      id: `mcp:${principal.tokenId}`,
      userId: user.id,
      token: '',
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: 'agents-yard-mcp',
    },
  };
}

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const tokenCreateInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(z.enum(MCP_SCOPES))
      .min(1)
      .refine((scopes) => new Set(scopes).size === scopes.length)
      .optional(),
  })
  .strict();

type ToolResult = {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
type CallRest = (
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
) => Promise<{ status: number; body: Record<string, unknown> }>;
type Tool = {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  run(args: Record<string, unknown>, rest: CallRest): Promise<ToolResult>;
};

const ok = (body: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
  structuredContent: body,
});
const fail = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
});
const restResult = (response: {
  status: number;
  body: Record<string, unknown>;
}): ToolResult => {
  if (response.status >= 200 && response.status < 300) return ok(response.body);
  const error = response.body.error as
    | { code?: string; message?: string }
    | undefined;
  return fail(
    `Erro ${response.status} ${error?.code ?? 'error'}: ${error?.message ?? 'a rota recusou o pedido'}`,
  );
};

const resolveAgent = async (
  ref: string,
  rest: CallRest,
): Promise<{ id: string } | ToolResult> => {
  const response = await rest('GET', '/agents');
  if (response.status !== 200) return restResult(response);
  const agents = (response.body.agents ?? []) as {
    id: string;
    handle: string;
  }[];
  const handle = ref.replace(/^@/, '').toLowerCase();
  const agent = agents.find(
    (item) => item.id === ref || item.handle.toLowerCase() === handle,
  );
  return agent
    ? { id: agent.id }
    : fail(
        `Agente "${ref}" não encontrado. Use list_agents para ver os handles disponíveis.`,
      );
};

const argsError = (error: z.ZodError) =>
  fail(
    `Argumentos inválidos: ${error.issues
      .map((issue) => `${issue.path.join('.') || 'entrada'} ${issue.message}`)
      .join('; ')}`,
  );

const taskStatus = [
  'open',
  'in_progress',
  'in_review',
  'done',
  'blocked',
  'canceled',
] as const;

const TOOLS: Tool[] = [
  {
    name: 'list_agents',
    title: 'Listar agentes',
    description:
      'Lista os agentes da organização (id, handle, nome e atividade). Use o handle em create_task.',
    scope: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async run(_args, rest) {
      const response = await rest('GET', '/agents');
      if (response.status !== 200) return restResult(response);
      const agents = (
        (response.body.agents ?? []) as Record<string, unknown>[]
      ).map(({ id, handle, name, status, activity }) => ({
        id,
        handle,
        name,
        status,
        activity,
      }));
      return ok({ agents });
    },
  },
  {
    name: 'list_tasks',
    title: 'Listar tarefas',
    description:
      'Lista as tarefas que você vê, com filtros opcionais por status, por agente responsável ou só as suas.',
    scope: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: [...taskStatus] },
        agent: {
          type: 'string',
          description: 'Handle ou id do agente responsável.',
        },
        mine: { type: 'boolean', description: 'Só tarefas atribuídas a você.' },
      },
      additionalProperties: false,
    },
    async run(args, rest) {
      const parsed = z
        .object({
          status: z.enum(taskStatus).optional(),
          agent: z.string().min(1).optional(),
          mine: z.boolean().optional(),
        })
        .strict()
        .safeParse(args);
      if (!parsed.success) return argsError(parsed.error);
      const query = new URLSearchParams();
      if (parsed.data.status) query.set('status', parsed.data.status);
      if (parsed.data.mine) query.set('mine', '1');
      if (parsed.data.agent) {
        const agent = await resolveAgent(parsed.data.agent, rest);
        if (!('id' in agent)) return agent;
        query.set('assigneeKind', 'agent');
        query.set('assigneeId', agent.id);
      }
      const search = query.toString();
      return restResult(
        await rest('GET', `/tasks${search ? `?${search}` : ''}`),
      );
    },
  },
  {
    name: 'get_task',
    title: 'Ler tarefa',
    description:
      'Mostra uma tarefa com status, critérios, eventos e atividade recente.',
    scope: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
    async run(args, rest) {
      const parsed = z
        .object({ taskId: z.string().min(1) })
        .strict()
        .safeParse(args);
      if (!parsed.success) return argsError(parsed.error);
      return restResult(
        await rest('GET', `/tasks/${encodeURIComponent(parsed.data.taskId)}`),
      );
    },
  },
  {
    name: 'create_task',
    title: 'Criar tarefa',
    description:
      'Cria uma tarefa para um agente (handle ou id em "agent") ou para outro responsável ("assignee"). O agente começa a trabalhar sozinho; acompanhe com get_task.',
    scope: 'tasks:create',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        criteria: {
          type: 'array',
          items: { type: 'string' },
          description: 'Critérios de pronto.',
        },
        agent: { type: 'string', description: 'Handle ou id do agente.' },
        assignee: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['agent', 'team', 'member'] },
            id: { type: 'string' },
          },
          required: ['kind', 'id'],
          additionalProperties: false,
        },
        dueAt: { type: 'string', format: 'date-time' },
      },
      required: ['title'],
      additionalProperties: false,
    },
    async run(args, rest) {
      const parsed = z
        .object({
          title: z.string().trim().min(1),
          description: z.string().optional(),
          criteria: z.array(z.string()).optional(),
          agent: z.string().min(1).optional(),
          assignee: z
            .object({
              kind: z.enum(['agent', 'team', 'member']),
              id: z.string().min(1),
            })
            .strict()
            .optional(),
          dueAt: z.string().datetime().optional(),
        })
        .strict()
        .safeParse(args);
      if (!parsed.success) return argsError(parsed.error);
      let assignee = parsed.data.assignee;
      if (!assignee) {
        if (!parsed.data.agent)
          return fail('Informe "agent" (handle ou id) ou "assignee".');
        const agent = await resolveAgent(parsed.data.agent, rest);
        if (!('id' in agent)) return agent;
        assignee = { kind: 'agent', id: agent.id };
      }
      return restResult(
        await rest('POST', '/tasks', {
          title: parsed.data.title,
          criteria: parsed.data.criteria ?? [],
          assignee,
          ...(parsed.data.description !== undefined
            ? { description: parsed.data.description }
            : {}),
          ...(parsed.data.dueAt ? { dueAt: parsed.data.dueAt } : {}),
        }),
      );
    },
  },
  {
    name: 'my_day',
    title: 'Meu dia',
    description:
      'O "Meu dia": o que precisa de você agora, o que os agentes estão fazendo e o que terminou. "team" é só para donos da organização.',
    scope: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { scope: { type: 'string', enum: ['me', 'team'] } },
      additionalProperties: false,
    },
    async run(args, rest) {
      const parsed = z
        .object({ scope: z.enum(['me', 'team']).optional() })
        .strict()
        .safeParse(args);
      if (!parsed.success) return argsError(parsed.error);
      return restResult(
        await rest('GET', `/my-day?scope=${parsed.data.scope ?? 'me'}`),
      );
    },
  },
  {
    name: 'list_pending_approvals',
    title: 'Aprovações pendentes',
    description:
      'Lista as aprovações que esperam uma decisão sua (ferramenta, motivo, risco, diretório).',
    scope: 'read',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async run(_args, rest) {
      return restResult(await rest('GET', '/approvals/pending'));
    },
  },
  {
    name: 'decide_approval',
    title: 'Decidir aprovação',
    description:
      'Aprova ou nega uma aprovação pendente. Exige um token com o escopo approvals:decide (desligado por padrão).',
    scope: 'approvals:decide',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        approvalId: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'deny'] },
      },
      required: ['approvalId', 'decision'],
      additionalProperties: false,
    },
    async run(args, rest) {
      const parsed = z
        .object({
          approvalId: z.string().min(1),
          decision: z.enum(['approve', 'deny']),
        })
        .strict()
        .safeParse(args);
      if (!parsed.success) return argsError(parsed.error);
      return restResult(
        await rest(
          'POST',
          `/approvals/${encodeURIComponent(parsed.data.approvalId)}/decision`,
          { decision: parsed.data.decision },
        ),
      );
    },
  },
];

const toolListing = () =>
  TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: `${tool.description} Escopo: ${tool.scope}.`,
    inputSchema: tool.inputSchema,
    annotations: { readOnlyHint: tool.readOnly, openWorldHint: false },
  }));

type RpcMessage = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};
const rpcError = (id: unknown, code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

export function registerMcpRoutes(
  // biome-ignore lint/suspicious/noExplicitAny: a app do servidor tem tipos de Variables próprios
  app: Hono<any>,
  { db, trustedOrigins }: { db: Db; trustedOrigins: string[] },
) {
  const memberOf = async (orgId: string, userId: string) => {
    const [member] = await db
      .select()
      .from(schema.members)
      .where(
        and(eq(schema.members.orgId, orgId), eq(schema.members.userId, userId)),
      );
    return member;
  };
  // biome-ignore lint/suspicious/noExplicitAny: contexto da app principal
  const tokenRouteMember = async (c: Context<any>) => {
    if (mcpPrincipalFrom(c.env)) return { error: 'token' as const };
    const userId = (c.get('session') as { user: { id: string } }).user.id;
    const member = await memberOf(c.req.param('orgId') ?? '', userId);
    return member ? { member } : { error: 'member' as const };
  };
  const denied = (
    // biome-ignore lint/suspicious/noExplicitAny: contexto da app principal
    c: Context<any>,
    error: 'token' | 'member',
  ) =>
    error === 'token'
      ? c.json(
          {
            error: {
              code: 'token_not_allowed',
              message: 'Tokens do MCP não gerenciam tokens',
            },
          },
          403,
        )
      : c.json(
          {
            error: {
              code: 'not_member',
              message: 'Not a member of this organization',
            },
          },
          403,
        );

  app.get('/api/orgs/:orgId/mcp-tokens', async (c) => {
    const found = await tokenRouteMember(c);
    if ('error' in found) return denied(c, found.error);
    const rows = await db
      .select()
      .from(schema.mcpAccessTokens)
      .where(
        and(
          eq(schema.mcpAccessTokens.memberId, found.member.id),
          isNull(schema.mcpAccessTokens.revokedAt),
        ),
      )
      .orderBy(desc(schema.mcpAccessTokens.createdAt));
    return c.json({
      tokens: rows.map((row) => ({
        id: row.id,
        name: row.name,
        prefix: row.prefix,
        scopes: row.scopes,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
      })),
    });
  });

  app.post('/api/orgs/:orgId/mcp-tokens', async (c) => {
    const found = await tokenRouteMember(c);
    if ('error' in found) return denied(c, found.error);
    const body = tokenCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      return c.json(
        { error: { code: 'invalid_body', message: 'Invalid token' } },
        400,
      );
    const active = await db
      .select({ id: schema.mcpAccessTokens.id })
      .from(schema.mcpAccessTokens)
      .where(
        and(
          eq(schema.mcpAccessTokens.memberId, found.member.id),
          isNull(schema.mcpAccessTokens.revokedAt),
        ),
      );
    if (active.length >= MAX_TOKENS_PER_MEMBER)
      return c.json(
        {
          error: {
            code: 'token_limit',
            message: `At most ${MAX_TOKENS_PER_MEMBER} active tokens`,
          },
        },
        409,
      );
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const row = {
      id: newId(),
      orgId: found.member.orgId,
      memberId: found.member.id,
      name: body.data.name,
      prefix: token.slice(0, TOKEN_PREFIX.length + 8),
      tokenHash: hashToken(token),
      scopes: body.data.scopes ?? DEFAULT_SCOPES,
    };
    const [created] = await db
      .insert(schema.mcpAccessTokens)
      .values(row)
      .returning();
    return c.json(
      {
        token,
        accessToken: {
          id: row.id,
          name: row.name,
          prefix: row.prefix,
          scopes: row.scopes,
          createdAt: created?.createdAt ?? null,
          lastUsedAt: null,
        },
      },
      201,
    );
  });

  app.delete('/api/orgs/:orgId/mcp-tokens/:tokenId', async (c) => {
    const found = await tokenRouteMember(c);
    if ('error' in found) return denied(c, found.error);
    const revoked = await db
      .update(schema.mcpAccessTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.mcpAccessTokens.id, c.req.param('tokenId')),
          eq(schema.mcpAccessTokens.memberId, found.member.id),
          isNull(schema.mcpAccessTokens.revokedAt),
        ),
      )
      .returning({ id: schema.mcpAccessTokens.id });
    if (revoked.length === 0)
      return c.json(
        { error: { code: 'not_found', message: 'Token not found' } },
        404,
      );
    return c.json({ ok: true });
  });

  app.get('/mcp', (c) =>
    c.json(
      rpcError(null, -32000, 'Este servidor não abre fluxo SSE; use POST.'),
      405,
      {
        Allow: 'POST',
      },
    ),
  );
  app.delete('/mcp', (c) =>
    c.json(
      rpcError(null, -32000, 'Sessões não são usadas neste servidor.'),
      405,
      {
        Allow: 'POST',
      },
    ),
  );

  app.post('/mcp', async (c) => {
    const origin = c.req.header('origin');
    if (origin && !trustedOrigins.includes(origin))
      return c.json(rpcError(null, -32000, 'Origin is not trusted'), 403);
    const unauthorized = (message: string) =>
      c.json(rpcError(null, -32001, message), 401, {
        'WWW-Authenticate': 'Bearer realm="agents-yard"',
      });
    const bearer = /^Bearer\s+(\S+)$/i.exec(
      c.req.header('authorization') ?? '',
    )?.[1];
    if (!bearer)
      return unauthorized(
        'Token ausente. Envie "Authorization: Bearer <token>" com um token criado em Configurações > MCP.',
      );
    const [found] = await db
      .select({
        tokenId: schema.mcpAccessTokens.id,
        scopes: schema.mcpAccessTokens.scopes,
        orgId: schema.members.orgId,
        userId: schema.members.userId,
      })
      .from(schema.mcpAccessTokens)
      .innerJoin(
        schema.members,
        and(
          eq(schema.members.id, schema.mcpAccessTokens.memberId),
          eq(schema.members.orgId, schema.mcpAccessTokens.orgId),
        ),
      )
      .where(
        and(
          eq(schema.mcpAccessTokens.tokenHash, hashToken(bearer)),
          isNull(schema.mcpAccessTokens.revokedAt),
        ),
      );
    if (!found) return unauthorized('Token inválido ou revogado.');
    await db
      .update(schema.mcpAccessTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(schema.mcpAccessTokens.id, found.tokenId));

    let message: RpcMessage;
    try {
      message = (await c.req.json()) as RpcMessage;
    } catch {
      return c.json(rpcError(null, -32700, 'Parse error'), 400);
    }
    if (!message || typeof message !== 'object' || Array.isArray(message))
      return c.json(
        rpcError(null, -32600, 'Invalid Request: envie uma mensagem por vez'),
        400,
      );
    if (typeof message.method !== 'string' || message.id === undefined)
      return c.body(null, 202);
    const id = message.id;
    const params = (message.params ?? {}) as Record<string, unknown>;
    const reply = (result: unknown) => c.json({ jsonrpc: '2.0', id, result });

    switch (message.method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        return reply({
          protocolVersion:
            typeof requested === 'string' &&
            PROTOCOL_VERSIONS.includes(requested)
              ? requested
              : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: 'agents-yard',
            title: 'Agents Yard',
            version: '1.0.0',
          },
          instructions:
            'Agents Yard: crie tarefas para agentes (create_task), acompanhe-as (get_task, list_tasks), veja o "Meu dia" (my_day) e decida aprovações (decide_approval, se o token permitir).',
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: toolListing() });
      case 'tools/call': {
        const tool = TOOLS.find((item) => item.name === params.name);
        if (!tool)
          return c.json(
            rpcError(
              id,
              -32602,
              `Ferramenta desconhecida: ${String(params.name)}`,
            ),
          );
        if (!found.scopes.includes(tool.scope))
          return reply(
            fail(
              `Este token não tem o escopo "${tool.scope}", exigido por ${tool.name}. Crie um token com esse escopo em Configurações > MCP.`,
            ),
          );
        const principal: McpPrincipal = {
          userId: found.userId,
          orgId: found.orgId,
          tokenId: found.tokenId,
        };
        principals.add(principal);
        const rest: CallRest = async (method, path, body) => {
          const response = await app.fetch(
            new Request(`http://yard.internal/api/orgs/${found.orgId}${path}`, {
              method,
              headers:
                body !== undefined
                  ? { 'content-type': 'application/json' }
                  : {},
              ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            }),
            { mcpPrincipal: principal },
          );
          const json = (await response.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          return { status: response.status, body: json };
        };
        const args =
          params.arguments &&
          typeof params.arguments === 'object' &&
          !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        try {
          return reply(await tool.run(args, rest));
        } catch (error) {
          console.error('mcp tool failed', { tool: tool.name, error });
          return reply(fail('Erro interno ao executar a ferramenta.'));
        }
      }
      default:
        return c.json(
          rpcError(id, -32601, `Método não suportado: ${message.method}`),
        );
    }
  });
}
