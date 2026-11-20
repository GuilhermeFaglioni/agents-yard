import { ApiError, type ChatApi } from './api';
import type { AgentDTO, CliToolDTO, McpServerDTO, ServerEvent } from './types';

type Api = Pick<
  ChatApi,
  | 'mcpServers'
  | 'createMcpServer'
  | 'updateMcpServer'
  | 'deleteMcpServer'
  | 'connectMcpServer'
  | 'cliTools'
  | 'createCliTool'
  | 'updateCliTool'
  | 'deleteCliTool'
  | 'checkCliTool'
  | 'checkCliCommand'
  | 'setAgentMcpServers'
  | 'setAgentCliTools'
>;

/** MCPs e CLIs falsos (passo 8) para `VITE_FAKE=1` e testes: mesmo contrato das rotas e dos eventos. */
export function createFakePasso8(
  ws: { agents: Map<string, AgentDTO> },
  emit: (e: ServerEvent) => void,
): { api: Api } {
  let counter = 800;
  const mcps: McpServerDTO[] = [
    {
      id: 'm1',
      name: 'GitHub',
      transport: 'http',
      auth: 'oauth',
      trusted: false,
      url: 'https://mcp.exemplo.dev/github',
      secretNames: [],
      hasCredentials: true,
      oauthStatus: 'connected',
      oauthExpiresAt: null,
    },
    {
      id: 'm2',
      name: 'Notion',
      transport: 'http',
      auth: 'oauth',
      trusted: false,
      url: 'https://mcp.exemplo.dev/notion',
      secretNames: [],
      hasCredentials: true,
      oauthStatus: 'expired',
      oauthExpiresAt: null,
    },
    {
      id: 'm3',
      name: 'servidor-teste',
      transport: 'http',
      auth: 'header',
      trusted: true,
      url: 'http://localhost:8787/mcp',
      secretNames: ['Authorization'],
      hasCredentials: true,
      oauthStatus: 'disconnected',
      oauthExpiresAt: null,
    },
    {
      id: 'm4',
      name: 'Filesystem',
      transport: 'stdio',
      auth: 'none',
      trusted: false,
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', './workspace'],
      secretNames: ['LOG_LEVEL'],
      hasCredentials: true,
      oauthStatus: 'disconnected',
      oauthExpiresAt: null,
    },
  ];
  const clis: CliToolDTO[] = [
    {
      id: 'c1',
      name: 'GitHub CLI',
      command: 'gh',
      description: 'Issues, PRs e repositórios do GitHub',
      trusted: false,
      envNames: ['GH_TOKEN'],
      availability: 'installed',
    },
    {
      id: 'c2',
      name: 'Vercel',
      command: 'vercel',
      description: 'Deploys e domínios',
      trusted: false,
      envNames: ['VERCEL_TOKEN'],
      availability: 'missing',
    },
    {
      id: 'c3',
      name: 'AWS CLI',
      command: 'aws',
      description: 'Buckets e recursos da AWS',
      trusted: true,
      envNames: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
      availability: 'installed',
    },
  ];
  /** Binários "instalados" no computador falso. */
  const installed = new Set(['gh', 'aws', 'git', 'bun', 'node']);
  const notify = (e: object) => emit(e as ServerEvent);
  const names = (v?: Record<string, string>) => Object.keys(v ?? {});
  const find = <T extends { id: string }>(list: T[], id: string): T => {
    const row = list.find((x) => x.id === id);
    if (!row) throw new ApiError(404, 'not_found');
    return row;
  };
  const touchAgents = (mutate: (a: AgentDTO) => void) => {
    for (const a of ws.agents.values()) {
      const before = JSON.stringify([a.mcpServerIds, a.cliToolIds]);
      mutate(a);
      if (before !== JSON.stringify([a.mcpServerIds, a.cliToolIds]))
        notify({ type: 'agent.updated', agent: { ...a } });
    }
  };

  const api: Api = {
    mcpServers: async () => mcps.map((m) => ({ ...m })),
    createMcpServer: async (orgId, input) => {
      if (mcps.some((m) => m.name === input.name))
        throw new ApiError(409, 'name_taken');
      const dto: McpServerDTO = {
        id: `m${++counter}`,
        name: input.name,
        transport: input.transport,
        auth: input.auth,
        trusted: input.trusted,
        ...(input.url ? { url: input.url } : {}),
        ...(input.command ? { command: input.command } : {}),
        ...(input.transport === 'stdio' ? { args: input.args ?? [] } : {}),
        secretNames: names(input.headers ?? input.env),
        hasCredentials: !!(input.headers ?? input.env),
        oauthStatus: 'disconnected',
        oauthExpiresAt: null,
      };
      mcps.push(dto);
      notify({ type: 'mcp_server.updated', orgId, mcpServerId: dto.id });
      return { ...dto };
    },
    updateMcpServer: async (orgId, id, patch) => {
      const row = find(mcps, id);
      if (patch.name && mcps.some((m) => m.id !== id && m.name === patch.name))
        throw new ApiError(409, 'name_taken');
      const reset =
        (patch.auth !== undefined && patch.auth !== row.auth) ||
        (patch.url !== undefined && patch.url !== row.url);
      Object.assign(row, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.transport !== undefined
          ? { transport: patch.transport }
          : {}),
        ...(patch.auth !== undefined ? { auth: patch.auth } : {}),
        ...(patch.trusted !== undefined ? { trusted: patch.trusted } : {}),
        ...(patch.url !== undefined ? { url: patch.url } : {}),
        ...(patch.command !== undefined ? { command: patch.command } : {}),
        ...(patch.args !== undefined ? { args: patch.args } : {}),
        ...(patch.headers !== undefined
          ? { secretNames: names(patch.headers) }
          : {}),
        ...(patch.env !== undefined ? { secretNames: names(patch.env) } : {}),
        ...(reset ? { oauthStatus: 'disconnected' as const } : {}),
      });
      row.hasCredentials = row.secretNames.length > 0 || row.auth === 'oauth';
      notify({ type: 'mcp_server.updated', orgId, mcpServerId: id });
      return { ...row };
    },
    deleteMcpServer: async (orgId, id) => {
      find(mcps, id);
      mcps.splice(
        mcps.findIndex((m) => m.id === id),
        1,
      );
      touchAgents((a) => {
        a.mcpServerIds = a.mcpServerIds.filter((x) => x !== id);
      });
      notify({ type: 'mcp_server.deleted', orgId, mcpServerId: id });
    },
    connectMcpServer: async (orgId, id) => {
      const row = find(mcps, id);
      if (row.auth !== 'oauth') throw new ApiError(404, 'not_found');
      row.oauthStatus = 'pending';
      notify({ type: 'mcp_oauth.updated', orgId, mcpServerId: id });
      return {
        authorizationUrl: `https://auth.exemplo.dev/authorize?state=${id}`,
      };
    },
    cliTools: async () => clis.map((c) => ({ ...c })),
    createCliTool: async (orgId, input) => {
      if (clis.some((c) => c.name === input.name))
        throw new ApiError(409, 'name_taken');
      const dto: CliToolDTO = {
        id: `c${++counter}`,
        name: input.name,
        command: input.command,
        description: input.description,
        trusted: input.trusted,
        envNames: names(input.env),
        availability: 'unknown',
      };
      clis.push(dto);
      notify({ type: 'cli_tool.updated', orgId, cliToolId: dto.id });
      return { ...dto };
    },
    updateCliTool: async (orgId, id, patch) => {
      const row = find(clis, id);
      if (patch.name && clis.some((c) => c.id !== id && c.name === patch.name))
        throw new ApiError(409, 'name_taken');
      Object.assign(row, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.command !== undefined
          ? { command: patch.command, availability: 'unknown' as const }
          : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        ...(patch.trusted !== undefined ? { trusted: patch.trusted } : {}),
        ...(patch.env !== undefined ? { envNames: names(patch.env) } : {}),
      });
      notify({ type: 'cli_tool.updated', orgId, cliToolId: id });
      return { ...row };
    },
    deleteCliTool: async (orgId, id) => {
      find(clis, id);
      clis.splice(
        clis.findIndex((c) => c.id === id),
        1,
      );
      touchAgents((a) => {
        a.cliToolIds = a.cliToolIds.filter((x) => x !== id);
      });
      notify({ type: 'cli_tool.deleted', orgId, cliToolId: id });
    },
    checkCliTool: async (_o, id, agentId) => {
      const row = find(clis, id);
      const agent = ws.agents.get(agentId);
      if (!agent) throw new ApiError(404, 'not_found');
      row.availability = agent.machineId
        ? installed.has(row.command) || row.id === 'c1' || row.id === 'c3'
          ? 'installed'
          : 'missing'
        : 'unknown';
      return { ...row };
    },
    checkCliCommand: async (_o, agentId, command) => {
      const agent = ws.agents.get(agentId);
      if (!agent) throw new ApiError(404, 'not_found');
      if (!agent.machineId) return 'unknown';
      return installed.has(command) ? 'installed' : 'missing';
    },
    setAgentMcpServers: async (_o, agentId, serverIds) => {
      const a = ws.agents.get(agentId);
      if (!a) throw new ApiError(404, 'not_found');
      if (serverIds.some((id) => !mcps.some((m) => m.id === id)))
        throw new ApiError(400, 'invalid_body');
      a.mcpServerIds = [...serverIds];
      notify({ type: 'agent.updated', agent: { ...a } });
    },
    setAgentCliTools: async (_o, agentId, cliToolIds) => {
      const a = ws.agents.get(agentId);
      if (!a) throw new ApiError(404, 'not_found');
      if (cliToolIds.some((id) => !clis.some((c) => c.id === id)))
        throw new ApiError(400, 'invalid_body');
      a.cliToolIds = [...cliToolIds];
      notify({ type: 'agent.updated', agent: { ...a } });
    },
  };
  return { api };
}
