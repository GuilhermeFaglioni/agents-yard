import { ApiError, type ChatApi } from './api';
import type {
  AgentDTO,
  CliToolDTO,
  ConnectorPresetDTO,
  McpServerDTO,
  PresetSecretField,
  ServerEvent,
} from './types';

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
  | 'connectorCatalog'
  | 'installConnector'
  | 'setAgentMcpServers'
  | 'setAgentCliTools'
>;

/** MCPs e CLIs falsos (passo 8) para `VITE_FAKE=1` e testes: mesmo contrato das rotas e dos eventos. */
export function createFakePasso8(
  ws: { agents: Map<string, AgentDTO> },
  emit: (e: ServerEvent) => void,
  opts: { presetSeeds?: boolean } = {},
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
  if (opts.presetSeeds) {
    mcps.push({
      id: 'm5',
      name: 'Linear',
      transport: 'http',
      auth: 'oauth',
      trusted: false,
      url: 'https://mcp.linear.app/mcp',
      secretNames: [],
      hasCredentials: true,
      oauthStatus: 'expired',
      oauthExpiresAt: null,
      presetKey: 'linear-mcp',
    });
    clis.push(
      {
        id: 'c4',
        name: 'Supabase CLI',
        command: 'supabase',
        description: 'Supabase CLI',
        trusted: false,
        envNames: ['SUPABASE_ACCESS_TOKEN'],
        availability: 'missing',
        presetKey: 'supabase',
      },
      {
        id: 'c5',
        name: 'GitLab CLI',
        command: 'glab',
        description: 'GitLab CLI',
        trusted: false,
        envNames: ['GITLAB_TOKEN'],
        availability: 'installed',
        presetKey: 'glab',
      },
    );
  }
  /** Binários "instalados" no computador falso. */
  const installed = new Set(['gh', 'glab', 'aws', 'git', 'bun', 'node']);
  const l = (pt: string, en = pt) => ({ 'pt-BR': pt, 'en-US': en });
  const field = (
    name: string,
    label: string,
    over: Partial<PresetSecretField> = {},
  ): PresetSecretField => ({
    name,
    label: l(label),
    help: l('Crie um token.', 'Create a token.'),
    whereToGet: `https://exemplo.dev/tokens/${name}`,
    ...over,
  });
  const cliPreset = (
    key: string,
    name: string,
    command: string,
    install: string,
    envFields: PresetSecretField[],
    loginHint?: string,
    gitCredential = false,
  ): ConnectorPresetDTO => ({
    key,
    kind: 'cli',
    name: l(name),
    description: l(`CLI do ${name}`, `${name} CLI`),
    iconKey: key,
    homepage: `https://exemplo.dev/${key}`,
    docsUrl: `https://exemplo.dev/${key}`,
    category: 'development',
    source: 'official',
    setup:
      !loginHint && envFields.some((f) => !f.optional)
        ? 'credentials'
        : 'ready',
    command,
    install: { macos: install, linux: install },
    envFields,
    ...(loginHint ? { loginHint } : {}),
    gitCredential,
    trustedDefault: false,
    installed: null,
  });
  const mcpPreset = (
    key: string,
    name: string,
    over: Partial<Extract<ConnectorPresetDTO, { kind: 'mcp' }>>,
  ): ConnectorPresetDTO => ({
    key,
    kind: 'mcp',
    name: l(name),
    description: l(
      `Conecte ${name} ao agente`,
      `Connect ${name} to your agent`,
    ),
    iconKey: key,
    homepage: `https://exemplo.dev/${key}`,
    docsUrl: `https://exemplo.dev/${key}`,
    category: 'development',
    source: 'official',
    setup: 'ready',
    transport: 'http',
    auth: 'oauth',
    secretFields: [],
    trustedDefault: false,
    installed: null,
    ...over,
  });
  /** Catálogo falso: só o que o back confirmou (sem Notion/Sentry). */
  const catalog: ConnectorPresetDTO[] = [
    cliPreset(
      'gh',
      'GitHub CLI',
      'gh',
      'brew install gh',
      [field('GH_TOKEN', 'Token de acesso pessoal')],
      'gh auth login',
      true,
    ),
    cliPreset(
      'glab',
      'GitLab CLI',
      'glab',
      'brew install glab',
      [field('GITLAB_TOKEN', 'Token do GitLab')],
      'glab auth login',
      true,
    ),
    cliPreset(
      'vercel',
      'Vercel CLI',
      'vercel',
      'npm install -g vercel',
      [field('VERCEL_TOKEN', 'Token Vercel')],
      'vercel login',
    ),
    cliPreset(
      'supabase',
      'Supabase CLI',
      'supabase',
      'brew install supabase/tap/supabase',
      [field('SUPABASE_ACCESS_TOKEN', 'Token Supabase')],
    ),
    cliPreset(
      'stripe',
      'Stripe CLI',
      'stripe',
      'brew install stripe/stripe-cli/stripe',
      [field('STRIPE_API_KEY', 'Chave de API Stripe', { optional: true })],
      'stripe login',
    ),
    cliPreset(
      'fly',
      'Fly.io CLI',
      'fly',
      'brew install flyctl',
      [field('FLY_API_TOKEN', 'Token Fly.io', { optional: true })],
      'fly auth login',
    ),
    mcpPreset('github-mcp', 'GitHub', {
      url: 'https://api.githubcopilot.com/mcp/',
      authOptions: ['oauth', 'token'],
      secretFields: [
        field('GITHUB_PAT', 'Token de acesso pessoal', {
          header: 'Authorization',
          prefix: 'Bearer ',
        }),
      ],
    }),
    mcpPreset('linear-mcp', 'Linear', {
      url: 'https://mcp.linear.app/mcp',
      category: 'productivity',
    }),
    mcpPreset('context7-mcp', 'Context7', {
      url: 'https://mcp.context7.com/mcp',
      auth: 'header',
      secretFields: [
        field('CONTEXT7_API_KEY', 'Chave de API Context7', {
          optional: true,
          header: 'Authorization',
          prefix: 'Bearer ',
        }),
      ],
    }),
    // Passo 12 · 18: um pouco de cada categoria (o catálogo real tem mais).
    mcpPreset('deepwiki-mcp', 'DeepWiki', {
      url: 'https://mcp.deepwiki.com/mcp',
      auth: 'none',
      description: l(
        'Perguntas sobre repositórios públicos',
        'Ask about public repositories',
      ),
    }),
    mcpPreset('google-calendar-mcp', 'Google Agenda', {
      url: 'https://calendarmcp.googleapis.com/mcp/v1',
      category: 'calendar',
      setup: 'oauth-app',
      oauthApp: true,
      setupNote: l(
        'Crie um cliente OAuth no Google Cloud e informe o client ID e o secret.',
        'Create an OAuth client in Google Cloud and enter its client ID and secret.',
      ),
      description: l(
        'Eventos e disponibilidade da agenda',
        'Calendar events and availability',
      ),
    }),
    mcpPreset('calcom-mcp', 'Cal.com', {
      url: 'https://mcp.cal.com/mcp',
      category: 'calendar',
      description: l('Agendamentos e horários', 'Bookings and availability'),
    }),
    mcpPreset('hevy-mcp', 'Hevy', {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'hevy-mcp'],
      auth: 'none',
      category: 'health',
      source: 'community',
      setup: 'credentials',
      setupNote: l(
        'Servidor da comunidade. A chave exige o plano Pro.',
        'Community server. The key requires Hevy Pro.',
      ),
      secretFields: [field('HEVY_API_KEY', 'Chave de API do Hevy')],
      description: l(
        'Treinos de academia e rotinas',
        'Gym workouts and routines',
      ),
    }),
    mcpPreset('strava-mcp', 'Strava', {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@r-huijts/strava-mcp-server'],
      auth: 'none',
      category: 'health',
      source: 'community',
      setup: 'credentials',
      secretFields: [field('STRAVA_CLIENT_ID', 'Client ID do Strava')],
      description: l(
        'Corridas, pedais e estatísticas',
        'Runs, rides and stats',
      ),
    }),
    mcpPreset('slack-mcp', 'Slack', {
      url: 'https://mcp.slack.com/mcp',
      category: 'communication',
      setup: 'oauth-app',
      oauthApp: true,
      setupNote: l(
        'Crie um app no Slack e informe o client ID e o secret.',
        'Create a Slack app and enter its client ID and secret.',
      ),
      description: l('Mensagens e canais', 'Messages and channels'),
    }),
    mcpPreset('discord-mcp', 'Discord', {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'mcp-discord'],
      auth: 'none',
      category: 'communication',
      source: 'community',
      setup: 'credentials',
      secretFields: [field('DISCORD_TOKEN', 'Token do bot')],
      description: l(
        'Mensagens de um servidor, via bot',
        'Server messages, via bot',
      ),
    }),
    mcpPreset('figma-mcp', 'Figma', {
      url: 'https://mcp.figma.com/mcp',
      category: 'design',
      setup: 'restricted',
      restricted: true,
      setupNote: l(
        'O Figma só libera clientes aprovados no catálogo dele.',
        'Figma only allows clients approved in its catalog.',
      ),
      description: l('Arquivos e frames de design', 'Design files and frames'),
    }),
    mcpPreset('exa-mcp', 'Exa', {
      url: 'https://mcp.exa.ai/mcp',
      auth: 'header',
      category: 'research',
      secretFields: [
        field('EXA_API_KEY', 'Chave de API da Exa', {
          optional: true,
          header: 'x-api-key',
        }),
      ],
      description: l('Busca na web para agentes', 'Web search for agents'),
    }),
  ];
  const notify = (e: object) => emit(e as ServerEvent);
  const names = (v?: Record<string, string>) => Object.keys(v ?? {});
  const find = <T extends { id: string }>(list: T[], id: string): T => {
    const row = list.find((x) => x.id === id);
    if (!row) throw new ApiError(404, 'not_found');
    return row;
  };
  const linkedTo = (k: 'mcp' | 'cli', id: string) =>
    [...ws.agents.values()]
      .filter((a) => (k === 'mcp' ? a.mcpServerIds : a.cliToolIds).includes(id))
      .map((a) => a.id);
  const touchAgents = (mutate: (a: AgentDTO) => void) => {
    for (const a of ws.agents.values()) {
      const before = JSON.stringify([a.mcpServerIds, a.cliToolIds]);
      mutate(a);
      if (before !== JSON.stringify([a.mcpServerIds, a.cliToolIds]))
        notify({ type: 'agent.updated', agent: { ...a } });
    }
  };

  const api: Api = {
    mcpServers: async () =>
      mcps.map((m) => ({ ...m, linkedAgentIds: linkedTo('mcp', m.id) })),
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
    cliTools: async () =>
      clis.map((c) => ({ ...c, linkedAgentIds: linkedTo('cli', c.id) })),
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
    connectorCatalog: async (_o, agentId) => {
      const withMachine = agentId && ws.agents.get(agentId)?.machineId;
      return catalog.map((p) => {
        const row =
          p.kind === 'mcp'
            ? mcps.find((m) => m.presetKey === p.key)
            : clis.find((c) => c.presetKey === p.key);
        if (!row) return { ...p, installed: null };
        if (p.kind === 'mcp')
          return {
            ...p,
            auth: (row as McpServerDTO).auth,
            installed: { id: row.id },
            oauthStatus: (row as McpServerDTO).oauthStatus,
          };
        return {
          ...p,
          installed: { id: row.id },
          ...(withMachine
            ? { availability: (row as CliToolDTO).availability }
            : {}),
        };
      });
    },
    installConnector: async (orgId, key, input) => {
      const preset = catalog.find((p) => p.key === key);
      if (!preset) throw new ApiError(404, 'not_found');
      const taken =
        preset.kind === 'mcp'
          ? mcps.some((m) => m.presetKey === key)
          : clis.some((c) => c.presetKey === key);
      if (taken) throw new ApiError(409, 'preset_already_installed');
      const oauthApp = preset.kind === 'mcp' && !!preset.oauthApp;
      if (input.oauthClient && !oauthApp)
        throw new ApiError(400, 'invalid_body');
      if (oauthApp && !input.oauthClient?.clientId)
        throw new ApiError(400, 'oauth_client_required');
      const agentIds = input.agentIds ?? [];
      if (
        new Set(agentIds).size !== agentIds.length ||
        agentIds.some((id) => !ws.agents.has(id))
      )
        throw new ApiError(400, 'invalid_agent_ids');
      const link = (k: 'mcp' | 'cli', id: string) => {
        for (const agentId of agentIds) {
          const a = ws.agents.get(agentId);
          if (!a) continue;
          if (k === 'mcp') a.mcpServerIds = [...a.mcpServerIds, id];
          else a.cliToolIds = [...a.cliToolIds, id];
          notify({ type: 'agent.updated', agent: { ...a } });
        }
      };
      const name = input.name ?? preset.name['pt-BR'];
      const secretNames = Object.keys(input.secrets ?? {});
      if (preset.kind === 'mcp') {
        const auth =
          input.authMode === 'token'
            ? 'header'
            : input.authMode === 'oauth'
              ? 'oauth'
              : preset.auth === 'header' &&
                  preset.secretFields.some(
                    (field) => field.header && field.optional,
                  ) &&
                  !preset.secretFields.some((field) =>
                    input.secrets?.[field.name]?.trim(),
                  )
                ? 'none'
                : preset.auth;
        const dto: McpServerDTO = {
          id: `m${++counter}`,
          name,
          transport: preset.transport,
          auth,
          trusted: input.trusted ?? false,
          ...(preset.url ? { url: preset.url } : {}),
          ...(preset.command ? { command: preset.command } : {}),
          ...(preset.transport === 'stdio' ? { args: preset.args ?? [] } : {}),
          secretNames: secretNames.length
            ? preset.secretFields
                .filter((f) => secretNames.includes(f.name))
                .map((f) => f.header ?? f.name)
            : [],
          hasCredentials: secretNames.length > 0,
          oauthStatus: 'disconnected',
          oauthExpiresAt: null,
          presetKey: key,
        };
        mcps.push(dto);
        link('mcp', dto.id);
        notify({ type: 'mcp_server.updated', orgId, mcpServerId: dto.id });
        return { ...dto, linkedAgentIds: agentIds };
      }
      const dto: CliToolDTO = {
        id: `c${++counter}`,
        name,
        command: preset.command,
        description: preset.description['pt-BR'],
        trusted: input.trusted ?? false,
        envNames: secretNames,
        availability: 'unknown',
        presetKey: key,
      };
      clis.push(dto);
      link('cli', dto.id);
      notify({ type: 'cli_tool.updated', orgId, cliToolId: dto.id });
      return { ...dto, linkedAgentIds: agentIds };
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
