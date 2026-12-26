export type LocalizedText = { 'pt-BR': string; 'en-US': string };
/** Passo 12 · 18: categorias fixas, na ordem em que a tela mostra. */
export const connectorCategories = [
  'productivity',
  'development',
  'calendar',
  'health',
  'communication',
  'design',
  'research',
  'finance',
  'storage',
] as const;
export type ConnectorCategory = (typeof connectorCategories)[number];
/** `official`: publicado pelo próprio fornecedor; `community`: projeto aberto de terceiros. */
export type ConnectorSource = 'official' | 'community';
/** O que ainda falta para o preset funcionar (ver `presetSetup`). */
export type ConnectorSetup =
  | 'ready'
  | 'credentials'
  | 'oauth-app'
  | 'local-login'
  | 'restricted';
type BasePreset = {
  key: string;
  kind: 'mcp' | 'cli';
  name: LocalizedText;
  description: LocalizedText;
  iconKey: string;
  homepage: string;
  docsUrl: string;
  category: ConnectorCategory;
  source: ConnectorSource;
  /** Explica o que falta quando o preset não fica pronto num clique. */
  setupNote?: LocalizedText;
};
export type SecretField = {
  name: string;
  label: LocalizedText;
  help: LocalizedText;
  whereToGet?: string;
  optional?: boolean;
  header?: string;
  prefix?: string;
};
export type McpPreset = BasePreset & {
  kind: 'mcp';
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  auth: 'none' | 'header' | 'oauth';
  authOptions?: Array<'oauth' | 'token'>;
  secretFields: SecretField[];
  /** O fornecedor não aceita registro dinâmico: precisa de client ID de um app OAuth próprio. */
  oauthApp?: boolean;
  /** Escopos pedidos na autorização (Google exige). */
  oauthScopes?: string[];
  /** O fornecedor só libera clientes aprovados. */
  restricted?: boolean;
  /** Comando de login único no computador do agente (servidores locais). */
  localLogin?: string;
  trustedDefault: false;
};
export type CliPreset = BasePreset & {
  kind: 'cli';
  command: string;
  install: { macos: string; linux: string };
  envFields: SecretField[];
  loginHint?: string;
  gitCredential: boolean;
  trustedDefault: false;
};
export type ConnectorPreset = McpPreset | CliPreset;
const text = (pt: string, en: string): LocalizedText => ({
  'pt-BR': pt,
  'en-US': en,
});
const field = (
  name: string,
  labelPt: string,
  labelEn: string,
  helpPt: string,
  helpEn: string,
  url: string,
  optional = false,
  header?: string,
  prefix?: string,
): SecretField => ({
  name,
  label: text(labelPt, labelEn),
  help: text(helpPt, helpEn),
  optional,
  ...(header ? { header } : {}),
  ...(prefix ? { prefix } : {}),
  ...(url ? { whereToGet: url } : {}),
});
const cli = (
  key: string,
  label: string,
  command: string,
  docsUrl: string,
  macos: string,
  linux = macos,
  envFields: SecretField[] = [],
  loginHint?: string,
  gitCredential = false,
  description = text(`CLI do ${label}`, `${label} CLI`),
): CliPreset => ({
  key,
  kind: 'cli',
  name: text(label, label),
  description,
  category: 'development',
  source: 'official',
  iconKey: key,
  homepage: docsUrl,
  docsUrl,
  command,
  install: { macos, linux },
  envFields,
  ...(loginHint ? { loginHint } : {}),
  gitCredential,
  trustedDefault: false,
});
type McpOptions = {
  key: string;
  label: string;
  category: ConnectorCategory;
  pt: string;
  en: string;
  docsUrl: string;
  source?: ConnectorSource;
  /** HTTP remoto. */
  url?: string;
  /** Servidor local (stdio). */
  command?: 'npx' | 'uvx';
  args?: string[];
  auth?: McpPreset['auth'];
  secretFields?: SecretField[];
  authOptions?: McpPreset['authOptions'];
  oauthApp?: boolean;
  oauthScopes?: string[];
  restricted?: boolean;
  localLogin?: string;
  note?: [string, string];
};
const mcp = (o: McpOptions): McpPreset => ({
  key: o.key,
  kind: 'mcp',
  name: text(o.label, o.label),
  description: text(o.pt, o.en),
  iconKey: o.key,
  homepage: o.docsUrl,
  docsUrl: o.docsUrl,
  category: o.category,
  source: o.source ?? 'official',
  ...(o.note ? { setupNote: text(o.note[0], o.note[1]) } : {}),
  transport: o.command ? 'stdio' : 'http',
  ...(o.url ? { url: o.url } : {}),
  ...(o.command ? { command: o.command, args: o.args ?? [] } : {}),
  auth: o.command ? 'none' : (o.auth ?? 'oauth'),
  secretFields: o.secretFields ?? [],
  ...(o.authOptions ? { authOptions: o.authOptions } : {}),
  ...(o.oauthApp ? { oauthApp: true } : {}),
  ...(o.oauthScopes ? { oauthScopes: o.oauthScopes } : {}),
  ...(o.restricted ? { restricted: true } : {}),
  ...(o.localLogin ? { localLogin: o.localLogin } : {}),
  trustedDefault: false,
});
/** Token como `Authorization: Bearer …` (opção "token" de presets OAuth). */
const bearer = (
  name: string,
  labelPt: string,
  labelEn: string,
  url: string,
  optional = false,
) =>
  field(
    name,
    labelPt,
    labelEn,
    optional
      ? 'Opcional; sem ela o servidor usa o plano gratuito.'
      : 'Cole o token gerado na conta do serviço.',
    optional
      ? 'Optional; without it the server uses the free tier.'
      : 'Paste the token generated in your account.',
    url,
    optional,
    'Authorization',
    'Bearer ',
  );
/** Variável de ambiente de um servidor local. */
const env = (
  name: string,
  labelPt: string,
  labelEn: string,
  url: string,
  optional = false,
) =>
  field(
    name,
    labelPt,
    labelEn,
    optional ? 'Opcional.' : 'Obrigatório para o servidor funcionar.',
    optional ? 'Optional.' : 'Required for the server to work.',
    url,
    optional,
  );
const OAUTH_APP_NOTE: [string, string] = [
  'O fornecedor não aceita registro automático: crie um app OAuth na conta dele e informe o client ID e o secret.',
  'The vendor does not allow automatic registration: create an OAuth app in their console and enter its client ID and secret.',
];
const GOOGLE_NOTE: [string, string] = [
  'Crie um cliente OAuth do tipo "aplicativo da Web" no Google Cloud, ative a API do produto e informe o client ID e o secret.',
  'Create a "Web application" OAuth client in Google Cloud, enable the product API and enter its client ID and secret.',
];
const GOOGLE_MCP_DOCS =
  'https://developers.google.com/workspace/guides/configure-mcp-servers';
const NODE_NOTE: [string, string] = [
  'Roda no computador do agente com `npx` (precisa do Node.js instalado).',
  'Runs on the agent computer with `npx` (requires Node.js).',
];

/** Passo 12 · 18: o que ainda falta para o preset funcionar. */
export function presetSetup(preset: ConnectorPreset): ConnectorSetup {
  if (preset.kind === 'cli')
    return !preset.loginHint &&
      preset.envFields.some((field) => !field.optional)
      ? 'credentials'
      : 'ready';
  if (preset.restricted) return 'restricted';
  if (preset.oauthApp) return 'oauth-app';
  if (preset.localLogin) return 'local-login';
  const oauthCapable =
    preset.auth === 'oauth' || !!preset.authOptions?.includes('oauth');
  if (!oauthCapable && preset.secretFields.some((field) => !field.optional))
    return 'credentials';
  return 'ready';
}

/**
 * Fonte estática: apenas endpoints e instruções confirmados em documentação oficial (conferidos em
 * 18/12/2026). Presets da comunidade levam `source: 'community'`.
 */
const presets: ConnectorPreset[] = [
  cli(
    'gh',
    'GitHub CLI',
    'gh',
    'https://cli.github.com/manual/',
    'brew install gh',
    '(type -p wget >/dev/null || (sudo apt update && sudo apt install wget -y)) && sudo mkdir -p -m 755 /etc/apt/keyrings && out=$(mktemp) && wget -nv -O$out https://cli.github.com/packages/githubcli-archive-keyring.gpg && cat $out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null && sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg && sudo mkdir -p -m 755 /etc/apt/sources.list.d && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null && sudo apt update && sudo apt install gh -y',
    [
      field(
        'GH_TOKEN',
        'Token de acesso pessoal',
        'Personal access token',
        'Ou autentique na máquina com `gh auth login`.',
        'Alternatively run `gh auth login` on the runner.',
        'https://github.com/settings/personal-access-tokens',
      ),
    ],
    'gh auth login',
    true,
  ),
  cli(
    'glab',
    'GitLab CLI',
    'glab',
    'https://docs.gitlab.com/cli/',
    'brew install glab',
    'brew install glab',
    [
      field(
        'GITLAB_TOKEN',
        'Token de acesso pessoal',
        'Personal access token',
        'Crie um token pessoal do GitLab.',
        'Create a GitLab personal access token.',
        'https://gitlab.com/-/user_settings/personal_access_tokens',
      ),
    ],
    'glab auth login',
    true,
  ),
  cli(
    'vercel',
    'Vercel CLI',
    'vercel',
    'https://vercel.com/docs/cli',
    'npm install -g vercel',
    'npm install -g vercel',
    [
      field(
        'VERCEL_TOKEN',
        'Token Vercel',
        'Vercel token',
        'Crie um token nas configurações da conta Vercel.',
        'Create an access token in Vercel account settings.',
        'https://vercel.com/account/tokens',
      ),
    ],
    'vercel login',
  ),
  cli(
    'supabase',
    'Supabase CLI',
    'supabase',
    'https://supabase.com/docs/guides/local-development/cli/getting-started',
    'brew install supabase/tap/supabase',
    'curl -fsSL https://raw.githubusercontent.com/supabase/cli/main/install | bash',
    [
      field(
        'SUPABASE_ACCESS_TOKEN',
        'Token Supabase',
        'Supabase token',
        'Crie um token nas configurações da conta Supabase.',
        'Create an access token in Supabase account settings.',
        'https://supabase.com/dashboard/account/tokens',
      ),
    ],
  ),
  cli(
    'stripe',
    'Stripe CLI',
    'stripe',
    'https://docs.stripe.com/stripe-cli',
    'brew install stripe',
    'curl -fsSL https://cli.stripe.com/install.sh | sh',
    [
      field(
        'STRIPE_API_KEY',
        'Chave secreta da Stripe',
        'Stripe secret key',
        'Opcional; também pode autenticar com `stripe login`.',
        'Optional; you can also authenticate with `stripe login`.',
        'https://dashboard.stripe.com/apikeys',
        true,
      ),
    ],
    'stripe login',
  ),
  cli(
    'fly',
    'Fly.io CLI',
    'fly',
    'https://fly.io/docs/flyctl/install/',
    'brew install flyctl',
    'curl -L https://fly.io/install.sh | sh',
    [
      field(
        'FLY_API_TOKEN',
        'Token da Fly.io',
        'Fly.io API token',
        'Opcional; também pode autenticar com `fly auth login`.',
        'Optional; you can also authenticate with `fly auth login`.',
        'https://fly.io/user/personal_access_tokens',
        true,
      ),
    ],
    'fly auth login',
  ),
  // ------------------------------------------------------------ produtividade
  mcp({
    key: 'notion-mcp',
    label: 'Notion',
    category: 'productivity',
    pt: 'Páginas, bancos de dados e busca no Notion',
    en: 'Pages, databases and search in Notion',
    docsUrl: 'https://developers.notion.com/docs/get-started-with-mcp',
    url: 'https://mcp.notion.com/mcp',
  }),
  mcp({
    key: 'linear-mcp',
    label: 'Linear',
    category: 'productivity',
    pt: 'Issues, projetos e ciclos do Linear',
    en: 'Linear issues, projects and cycles',
    docsUrl: 'https://linear.app/docs/mcp',
    url: 'https://mcp.linear.app/mcp',
  }),
  mcp({
    key: 'atlassian-mcp',
    label: 'Jira e Confluence',
    category: 'productivity',
    pt: 'Issues do Jira e páginas do Confluence (Atlassian Rovo)',
    en: 'Jira issues and Confluence pages (Atlassian Rovo)',
    docsUrl:
      'https://developer.atlassian.com/cloud/rovo-mcp/guides/configuring-authentication-via-api-token/',
    url: 'https://mcp.atlassian.com/v2/mcp',
  }),
  mcp({
    key: 'asana-mcp',
    label: 'Asana',
    category: 'productivity',
    pt: 'Tarefas, projetos e portfólios do Asana',
    en: 'Asana tasks, projects and portfolios',
    docsUrl:
      'https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server',
    url: 'https://mcp.asana.com/v2/mcp',
    oauthApp: true,
    note: OAUTH_APP_NOTE,
  }),
  mcp({
    key: 'monday-mcp',
    label: 'monday.com',
    category: 'productivity',
    pt: 'Quadros, itens e atualizações do monday.com',
    en: 'monday.com boards, items and updates',
    docsUrl:
      'https://developer.monday.com/api-reference/docs/integrate-with-monday-mcp',
    url: 'https://mcp.monday.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'MONDAY_TOKEN',
        'Token de API pessoal',
        'Personal API token',
        'https://developer.monday.com/api-reference/docs/authentication',
      ),
    ],
  }),
  mcp({
    key: 'clickup-mcp',
    label: 'ClickUp',
    category: 'productivity',
    pt: 'Tarefas, listas e documentos do ClickUp',
    en: 'ClickUp tasks, lists and docs',
    docsUrl:
      'https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server',
    url: 'https://mcp.clickup.com/mcp',
  }),
  mcp({
    key: 'todoist-mcp',
    label: 'Todoist',
    category: 'productivity',
    pt: 'Tarefas, projetos e prazos do Todoist',
    en: 'Todoist tasks, projects and due dates',
    docsUrl: 'https://github.com/Doist/todoist-mcp',
    url: 'https://ai.todoist.net/mcp',
  }),
  mcp({
    key: 'airtable-mcp',
    label: 'Airtable',
    category: 'productivity',
    pt: 'Bases, tabelas e registros do Airtable',
    en: 'Airtable bases, tables and records',
    docsUrl: 'https://airtable.com/developers/agents/mcp/other',
    url: 'https://mcp.airtable.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'AIRTABLE_PAT',
        'Token de acesso pessoal',
        'Personal access token',
        'https://airtable.com/create/tokens',
      ),
    ],
  }),
  mcp({
    key: 'zapier-mcp',
    label: 'Zapier',
    category: 'productivity',
    pt: 'Ações em milhares de apps pelas automações do Zapier',
    en: 'Actions in thousands of apps through Zapier',
    docsUrl: 'https://docs.zapier.com/mcp/get-started/authentication',
    url: 'https://mcp.zapier.com/api/v1/connect',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'ZAPIER_MCP_TOKEN',
        'Token de conexão',
        'Connection token',
        'https://mcp.zapier.com/',
      ),
    ],
  }),
  mcp({
    key: 'google-tasks-mcp',
    label: 'Google Tasks',
    category: 'productivity',
    pt: 'Listas e tarefas do Google Tasks',
    en: 'Google Tasks lists and tasks',
    docsUrl: GOOGLE_MCP_DOCS,
    url: 'https://tasksmcp.googleapis.com/mcp/v1',
    oauthApp: true,
    oauthScopes: ['https://www.googleapis.com/auth/tasks'],
    note: GOOGLE_NOTE,
  }),
  // ---------------------------------------------------------- desenvolvimento
  mcp({
    key: 'github-mcp',
    label: 'GitHub',
    category: 'development',
    pt: 'Repositórios, issues e pull requests do GitHub',
    en: 'GitHub repositories, issues and pull requests',
    docsUrl:
      'https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server',
    url: 'https://api.githubcopilot.com/mcp/',
    secretFields: [
      field(
        'GITHUB_PAT',
        'Token de acesso pessoal',
        'Personal access token',
        'Token com as permissões necessárias do GitHub.',
        'Token with the required GitHub permissions.',
        'https://github.com/settings/personal-access-tokens',
        false,
        'Authorization',
        'Bearer ',
      ),
    ],
    authOptions: ['oauth', 'token'],
  }),
  mcp({
    key: 'context7-mcp',
    label: 'Context7',
    category: 'development',
    pt: 'Documentação atualizada de bibliotecas e frameworks',
    en: 'Up-to-date docs for libraries and frameworks',
    docsUrl: 'https://context7.com/docs/installation',
    url: 'https://mcp.context7.com/mcp',
    auth: 'header',
    secretFields: [
      field(
        'CONTEXT7_API_KEY',
        'Chave de API Context7',
        'Context7 API key',
        'Opcional; a chave aumenta os limites de uso.',
        'Optional; an API key provides higher rate limits.',
        'https://context7.com/dashboard',
        true,
        'Authorization',
        'Bearer ',
      ),
    ],
  }),
  mcp({
    key: 'sentry-mcp',
    label: 'Sentry',
    category: 'development',
    pt: 'Erros, eventos e releases do Sentry',
    en: 'Sentry errors, events and releases',
    docsUrl: 'https://mcp.sentry.dev/',
    url: 'https://mcp.sentry.dev/mcp',
  }),
  mcp({
    key: 'supabase-mcp',
    label: 'Supabase',
    category: 'development',
    pt: 'Banco, tabelas, migrações e logs do Supabase',
    en: 'Supabase database, tables, migrations and logs',
    docsUrl: 'https://supabase.com/docs/guides/ai-tools/mcp',
    url: 'https://mcp.supabase.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'SUPABASE_ACCESS_TOKEN',
        'Token de acesso pessoal',
        'Personal access token',
        'https://supabase.com/dashboard/account/tokens',
      ),
    ],
  }),
  mcp({
    key: 'neon-mcp',
    label: 'Neon',
    category: 'development',
    pt: 'Projetos, branches e consultas no Postgres da Neon',
    en: 'Neon Postgres projects, branches and queries',
    docsUrl: 'https://neon.com/docs/ai/neon-mcp-server',
    url: 'https://mcp.neon.tech/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'NEON_API_KEY',
        'Chave de API da Neon',
        'Neon API key',
        'https://console.neon.tech/app/settings/api-keys',
      ),
    ],
  }),
  mcp({
    key: 'cloudflare-mcp',
    label: 'Cloudflare',
    category: 'development',
    pt: 'Workers, DNS, R2 e o restante da API da Cloudflare',
    en: 'Workers, DNS, R2 and the rest of the Cloudflare API',
    docsUrl:
      'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
    url: 'https://mcp.cloudflare.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'CLOUDFLARE_API_TOKEN',
        'Token de API',
        'API token',
        'https://dash.cloudflare.com/profile/api-tokens',
      ),
    ],
  }),
  mcp({
    key: 'cloudflare-docs-mcp',
    label: 'Cloudflare Docs',
    category: 'development',
    pt: 'Busca na documentação da Cloudflare, sem login',
    en: 'Search the Cloudflare docs, no sign-in',
    docsUrl:
      'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    auth: 'none',
  }),
  mcp({
    key: 'netlify-mcp',
    label: 'Netlify',
    category: 'development',
    pt: 'Sites, deploys e variáveis da Netlify',
    en: 'Netlify sites, deploys and variables',
    docsUrl: 'https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/',
    url: 'https://mcp.netlify.com/mcp',
  }),
  mcp({
    key: 'prisma-mcp',
    label: 'Prisma Postgres',
    category: 'development',
    pt: 'Bancos do Prisma Postgres, esquema e migrações',
    en: 'Prisma Postgres databases, schema and migrations',
    docsUrl: 'https://www.prisma.io/docs/ai/tools/mcp-server',
    url: 'https://mcp.prisma.io/mcp',
  }),
  mcp({
    key: 'postman-mcp',
    label: 'Postman',
    category: 'development',
    pt: 'Coleções, ambientes e testes de API do Postman',
    en: 'Postman collections, environments and API tests',
    docsUrl:
      'https://learning.postman.com/docs/reference/postman-api/postman-mcp-server/postman-mcp-remote-server',
    url: 'https://mcp.postman.com/minimal',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'POSTMAN_API_KEY',
        'Chave de API do Postman',
        'Postman API key',
        'https://postman.co/settings/me/api-keys',
      ),
    ],
  }),
  mcp({
    key: 'huggingface-mcp',
    label: 'Hugging Face',
    category: 'development',
    pt: 'Modelos, datasets e Spaces do Hugging Face',
    en: 'Hugging Face models, datasets and Spaces',
    docsUrl: 'https://github.com/huggingface/hf-mcp-server',
    url: 'https://huggingface.co/mcp',
    auth: 'header',
    secretFields: [
      bearer(
        'HF_TOKEN',
        'Token do Hugging Face',
        'Hugging Face token',
        'https://huggingface.co/settings/tokens',
        true,
      ),
    ],
  }),
  mcp({
    key: 'deepwiki-mcp',
    label: 'DeepWiki',
    category: 'development',
    pt: 'Perguntas sobre qualquer repositório público do GitHub',
    en: 'Ask about any public GitHub repository',
    docsUrl: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp',
    url: 'https://mcp.deepwiki.com/mcp',
    auth: 'none',
  }),
  mcp({
    key: 'mslearn-mcp',
    label: 'Microsoft Learn',
    category: 'development',
    pt: 'Documentação oficial da Microsoft e do Azure, sem login',
    en: 'Official Microsoft and Azure docs, no sign-in',
    docsUrl: 'https://github.com/MicrosoftDocs/mcp',
    url: 'https://learn.microsoft.com/api/mcp',
    auth: 'none',
  }),
  // -------------------------------------------------------------------- agenda
  mcp({
    key: 'google-calendar-mcp',
    label: 'Google Agenda',
    category: 'calendar',
    pt: 'Eventos, disponibilidade e convites do Google Agenda',
    en: 'Google Calendar events, availability and invites',
    docsUrl: GOOGLE_MCP_DOCS,
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    oauthApp: true,
    oauthScopes: [
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.events.freebusy',
      'https://www.googleapis.com/auth/calendar.events',
    ],
    note: GOOGLE_NOTE,
  }),
  mcp({
    key: 'calcom-mcp',
    label: 'Cal.com',
    category: 'calendar',
    pt: 'Agendamentos, tipos de evento e horários do Cal.com',
    en: 'Cal.com bookings, event types and availability',
    docsUrl: 'https://cal.com/docs/mcp-server',
    url: 'https://mcp.cal.com/mcp',
  }),
  mcp({
    key: 'calendly-mcp',
    label: 'Calendly',
    category: 'calendar',
    pt: 'Eventos agendados e links do Calendly',
    en: 'Calendly scheduled events and links',
    docsUrl: 'https://developer.calendly.com/calendly-mcp-server',
    url: 'https://mcp.calendly.com',
  }),
  mcp({
    key: 'ms365-mcp',
    label: 'Outlook e Microsoft 365',
    category: 'calendar',
    pt: 'Agenda, e-mail e Teams do Microsoft 365',
    en: 'Microsoft 365 calendar, mail and Teams',
    docsUrl: 'https://github.com/softeria/ms-365-mcp-server',
    source: 'community',
    command: 'npx',
    args: ['-y', '@softeria/ms-365-mcp-server'],
    localLogin: 'npx -y @softeria/ms-365-mcp-server --login',
    note: [
      'Servidor da comunidade. Antes de usar, entre na conta Microsoft uma vez no computador do agente com o comando de login.',
      'Community server. Sign in to your Microsoft account once on the agent computer with the login command.',
    ],
  }),
  // --------------------------------------------------------- saúde e academia
  mcp({
    key: 'strava-mcp',
    label: 'Strava',
    category: 'health',
    pt: 'Treinos, segmentos e estatísticas do Strava',
    en: 'Strava activities, segments and stats',
    docsUrl: 'https://github.com/r-huijts/strava-mcp',
    source: 'community',
    command: 'npx',
    args: ['-y', '@r-huijts/strava-mcp-server'],
    secretFields: [
      env(
        'STRAVA_CLIENT_ID',
        'Client ID da API do Strava',
        'Strava API client ID',
        'https://www.strava.com/settings/api',
      ),
      env(
        'STRAVA_CLIENT_SECRET',
        'Client secret da API do Strava',
        'Strava API client secret',
        'https://www.strava.com/settings/api',
      ),
      env(
        'STRAVA_REFRESH_TOKEN',
        'Refresh token',
        'Refresh token',
        'https://www.strava.com/settings/api',
        true,
      ),
    ],
    note: [
      'Servidor da comunidade. Crie um app na API do Strava e informe o client ID e o secret.',
      'Community server. Create a Strava API app and enter its client ID and secret.',
    ],
  }),
  mcp({
    key: 'hevy-mcp',
    label: 'Hevy',
    category: 'health',
    pt: 'Treinos de academia, rotinas e exercícios do Hevy',
    en: 'Hevy gym workouts, routines and exercises',
    docsUrl: 'https://github.com/chrisdoc/hevy-mcp',
    source: 'community',
    command: 'npx',
    args: ['-y', 'hevy-mcp'],
    secretFields: [
      env(
        'HEVY_API_KEY',
        'Chave de API do Hevy',
        'Hevy API key',
        'https://hevy.com/settings?developer',
      ),
    ],
    note: [
      'Servidor da comunidade. A chave de API do Hevy exige o plano Pro.',
      'Community server. The Hevy API key requires Hevy Pro.',
    ],
  }),
  mcp({
    key: 'garmin-mcp',
    label: 'Garmin Connect',
    category: 'health',
    pt: 'Atividades, sono, passos e frequência cardíaca do Garmin',
    en: 'Garmin activities, sleep, steps and heart rate',
    docsUrl: 'https://github.com/Taxuspt/garmin_mcp',
    source: 'community',
    command: 'uvx',
    args: [
      '--python',
      '3.12',
      '--from',
      'git+https://github.com/Taxuspt/garmin_mcp',
      'garmin-mcp',
    ],
    localLogin:
      'uvx --python 3.12 --from git+https://github.com/Taxuspt/garmin_mcp garmin-mcp-auth',
    note: [
      'Servidor da comunidade (Python, `uvx`). Entre na conta Garmin uma vez no computador do agente com o comando de login; a senha não fica aqui.',
      'Community server (Python, `uvx`). Sign in to Garmin once on the agent computer with the login command; your password is not stored here.',
    ],
  }),
  mcp({
    key: 'oura-mcp',
    label: 'Oura',
    category: 'health',
    pt: 'Sono, prontidão e atividade do anel Oura',
    en: 'Oura ring sleep, readiness and activity',
    docsUrl: 'https://pypi.org/project/oura-mcp',
    source: 'community',
    command: 'uvx',
    args: ['oura-mcp'],
    secretFields: [
      env(
        'OURA_ACCESS_TOKEN',
        'Token de acesso do Oura',
        'Oura access token',
        'https://cloud.ouraring.com/personal-access-tokens',
      ),
    ],
    note: [
      'Servidor da comunidade (Python, `uvx`). Precisa de um token de acesso do Oura.',
      'Community server (Python, `uvx`). Requires an Oura access token.',
    ],
  }),
  mcp({
    key: 'whoop-mcp',
    label: 'WHOOP',
    category: 'health',
    pt: 'Recuperação, esforço e sono do WHOOP',
    en: 'WHOOP recovery, strain and sleep',
    docsUrl: 'https://pypi.org/project/whoop-mcp',
    source: 'community',
    command: 'uvx',
    args: ['--from', 'whoop-mcp', 'whoop-mcp'],
    secretFields: [
      env(
        'WHOOP_CLIENT_ID',
        'Client ID do WHOOP',
        'WHOOP client ID',
        'https://developer.whoop.com/',
      ),
      env(
        'WHOOP_CLIENT_SECRET',
        'Client secret do WHOOP',
        'WHOOP client secret',
        'https://developer.whoop.com/',
      ),
    ],
    localLogin: 'uvx --from whoop-mcp whoop-mcp-oauth',
    note: [
      'Servidor da comunidade (Python, `uvx`). Crie um app no portal de desenvolvedor do WHOOP e rode o login uma vez no computador do agente.',
      'Community server (Python, `uvx`). Create an app in the WHOOP developer portal and run the login once on the agent computer.',
    ],
  }),
  mcp({
    key: 'apple-health-mcp',
    label: 'Apple Saúde',
    category: 'health',
    pt: 'Consultas sobre os dados exportados do app Saúde',
    en: 'Query data exported from Apple Health',
    docsUrl: 'https://github.com/neiltron/apple-health-mcp',
    source: 'community',
    command: 'npx',
    args: ['-y', '@neiltron/apple-health-mcp'],
    secretFields: [
      env(
        'HEALTH_DATA_DIR',
        'Pasta com a exportação (CSV)',
        'Folder with the export (CSV)',
        'https://github.com/neiltron/apple-health-mcp',
      ),
    ],
    note: [
      'Servidor da comunidade. Não há API: exporte os dados do app Saúde para uma pasta no computador do agente.',
      'Community server. There is no API: export Apple Health data to a folder on the agent computer.',
    ],
  }),
  // --------------------------------------------------------------- comunicação
  mcp({
    key: 'slack-mcp',
    label: 'Slack',
    category: 'communication',
    pt: 'Mensagens, canais e busca no Slack',
    en: 'Slack messages, channels and search',
    docsUrl: 'https://docs.slack.dev/ai/slack-mcp-server/',
    url: 'https://mcp.slack.com/mcp',
    oauthApp: true,
    note: [
      'O Slack só aceita apps registrados: crie um app no Slack (aprovado pelo admin do workspace) e informe o client ID e o secret.',
      'Slack only accepts registered apps: create a Slack app (approved by the workspace admin) and enter its client ID and secret.',
    ],
  }),
  mcp({
    key: 'gmail-mcp',
    label: 'Gmail',
    category: 'communication',
    pt: 'Ler, buscar e rascunhar e-mails do Gmail',
    en: 'Read, search and draft Gmail messages',
    docsUrl: GOOGLE_MCP_DOCS,
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    oauthApp: true,
    oauthScopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
    ],
    note: GOOGLE_NOTE,
  }),
  mcp({
    key: 'intercom-mcp',
    label: 'Intercom',
    category: 'communication',
    pt: 'Conversas, contatos e tickets do Intercom',
    en: 'Intercom conversations, contacts and tickets',
    docsUrl: 'https://developers.intercom.com/docs/guides/mcp',
    url: 'https://mcp.intercom.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'INTERCOM_TOKEN',
        'Token de acesso do Intercom',
        'Intercom access token',
        'https://developers.intercom.com/docs/build-an-integration/learn-more/authentication',
      ),
    ],
  }),
  mcp({
    key: 'discord-mcp',
    label: 'Discord',
    category: 'communication',
    pt: 'Mensagens e canais de um servidor do Discord, via bot',
    en: 'Messages and channels in a Discord server, through a bot',
    docsUrl: 'https://github.com/barryyip0625/mcp-discord',
    source: 'community',
    command: 'npx',
    args: ['-y', 'mcp-discord'],
    secretFields: [
      env(
        'DISCORD_TOKEN',
        'Token do bot',
        'Bot token',
        'https://discord.com/developers/applications',
      ),
    ],
    note: [
      'Servidor da comunidade. Crie um bot no portal do Discord, convide-o para o servidor e cole o token.',
      'Community server. Create a bot in the Discord developer portal, invite it to your server and paste its token.',
    ],
  }),
  // -------------------------------------------------------------------- design
  mcp({
    key: 'figma-mcp',
    label: 'Figma',
    category: 'design',
    pt: 'Arquivos, frames e variáveis de design do Figma',
    en: 'Figma files, frames and design variables',
    docsUrl:
      'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation',
    url: 'https://mcp.figma.com/mcp',
    restricted: true,
    note: [
      'Por enquanto o Figma só libera clientes aprovados no catálogo dele; sem essa aprovação a conexão é recusada.',
      'For now Figma only allows clients approved in its catalog; without that approval the connection is refused.',
    ],
  }),
  mcp({
    key: 'miro-mcp',
    label: 'Miro',
    category: 'design',
    pt: 'Quadros, notas e diagramas do Miro',
    en: 'Miro boards, sticky notes and diagrams',
    docsUrl: 'https://developers.miro.com/docs/connecting-to-miro-mcp',
    url: 'https://mcp.miro.com/',
  }),
  // ---------------------------------------------------------- pesquisa e dados
  mcp({
    key: 'exa-mcp',
    label: 'Exa',
    category: 'research',
    pt: 'Busca na web feita para agentes',
    en: 'Web search built for agents',
    docsUrl: 'https://exa.ai/docs/reference/exa-mcp',
    url: 'https://mcp.exa.ai/mcp',
    auth: 'header',
    secretFields: [
      field(
        'EXA_API_KEY',
        'Chave de API da Exa',
        'Exa API key',
        'Opcional; sem ela o servidor usa o plano gratuito.',
        'Optional; without it the server uses the free tier.',
        'https://dashboard.exa.ai/api-keys',
        true,
        'x-api-key',
      ),
    ],
  }),
  mcp({
    key: 'firecrawl-mcp',
    label: 'Firecrawl',
    category: 'research',
    pt: 'Ler, raspar e buscar páginas da web',
    en: 'Read, scrape and search web pages',
    docsUrl: 'https://docs.firecrawl.dev/mcp-server/keyless-api-key',
    url: 'https://mcp.firecrawl.dev/v2/mcp',
    auth: 'header',
    secretFields: [
      bearer(
        'FIRECRAWL_API_KEY',
        'Chave de API da Firecrawl',
        'Firecrawl API key',
        'https://www.firecrawl.dev/app/api-keys',
        true,
      ),
    ],
  }),
  mcp({
    key: 'perplexity-mcp',
    label: 'Perplexity',
    category: 'research',
    pt: 'Pesquisa com respostas e fontes do Perplexity',
    en: 'Research with Perplexity answers and sources',
    docsUrl:
      'https://docs.perplexity.ai/docs/getting-started/integrations/mcp-server',
    url: 'https://api.perplexity.ai/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'PERPLEXITY_API_KEY',
        'Chave de API do Perplexity',
        'Perplexity API key',
        'https://www.perplexity.ai/account/api',
      ),
    ],
  }),
  mcp({
    key: 'tavily-mcp',
    label: 'Tavily',
    category: 'research',
    pt: 'Busca e extração de páginas pela Tavily',
    en: 'Search and page extraction with Tavily',
    docsUrl: 'https://docs.tavily.com/documentation/mcp',
    command: 'npx',
    args: ['-y', 'tavily-mcp@latest'],
    secretFields: [
      env(
        'TAVILY_API_KEY',
        'Chave de API da Tavily',
        'Tavily API key',
        'https://app.tavily.com/home',
      ),
    ],
    note: NODE_NOTE,
  }),
  mcp({
    key: 'brave-search-mcp',
    label: 'Brave Search',
    category: 'research',
    pt: 'Busca na web, notícias e imagens pelo Brave',
    en: 'Web, news and image search with Brave',
    docsUrl: 'https://www.npmjs.com/package/@brave/brave-search-mcp-server',
    command: 'npx',
    args: ['-y', '@brave/brave-search-mcp-server', '--transport', 'stdio'],
    secretFields: [
      env(
        'BRAVE_API_KEY',
        'Chave da API do Brave Search',
        'Brave Search API key',
        'https://api-dashboard.search.brave.com/app/keys',
      ),
    ],
    note: NODE_NOTE,
  }),
  mcp({
    key: 'apify-mcp',
    label: 'Apify',
    category: 'research',
    pt: 'Atores da Apify para coletar dados de sites',
    en: 'Apify actors to collect data from websites',
    docsUrl: 'https://docs.apify.com/integrations/mcp',
    url: 'https://mcp.apify.com',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'APIFY_TOKEN',
        'Token da Apify',
        'Apify token',
        'https://console.apify.com/settings/integrations',
      ),
    ],
  }),
  mcp({
    key: 'posthog-mcp',
    label: 'PostHog',
    category: 'research',
    pt: 'Análises de produto, funis e feature flags do PostHog',
    en: 'PostHog product analytics, funnels and feature flags',
    docsUrl: 'https://posthog.com/docs/model-context-protocol/faq',
    url: 'https://mcp.posthog.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'POSTHOG_API_KEY',
        'Chave de API pessoal',
        'Personal API key',
        'https://app.posthog.com/settings/user-api-keys',
      ),
    ],
  }),
  // ------------------------------------------------------- finanças e vendas
  mcp({
    key: 'stripe-mcp',
    label: 'Stripe',
    category: 'finance',
    pt: 'Clientes, cobranças, assinaturas e reembolsos da Stripe',
    en: 'Stripe customers, charges, subscriptions and refunds',
    docsUrl: 'https://docs.stripe.com/mcp',
    url: 'https://mcp.stripe.com',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'STRIPE_AGENT_KEY',
        'Chave de agente da Stripe',
        'Stripe agent API key',
        'https://dashboard.stripe.com/apikeys',
      ),
    ],
  }),
  mcp({
    key: 'mercadopago-mcp',
    label: 'Mercado Pago',
    category: 'finance',
    pt: 'Pagamentos, preferências e documentação do Mercado Pago',
    en: 'Mercado Pago payments, preferences and docs',
    docsUrl:
      'https://www.mercadopago.com.br/developers/pt/docs/mcp-server/connection',
    url: 'https://mcp.mercadopago.com/mcp',
    authOptions: ['oauth', 'token'],
    secretFields: [
      bearer(
        'MERCADOPAGO_ACCESS_TOKEN',
        'Access token da aplicação',
        'Application access token',
        'https://www.mercadopago.com.br/developers/panel/app',
      ),
    ],
  }),
  mcp({
    key: 'paypal-mcp',
    label: 'PayPal',
    category: 'finance',
    pt: 'Faturas, pedidos e transações do PayPal',
    en: 'PayPal invoices, orders and transactions',
    docsUrl: 'https://developer.paypal.com/ai-tools/mcp-server',
    url: 'https://mcp.paypal.com/http',
  }),
  mcp({
    key: 'square-mcp',
    label: 'Square',
    category: 'finance',
    pt: 'Pagamentos, catálogo e clientes da Square',
    en: 'Square payments, catalog and customers',
    docsUrl: 'https://developer.squareup.com/docs/mcp',
    url: 'https://mcp.squareup.com/mcp',
  }),
  mcp({
    key: 'hubspot-mcp',
    label: 'HubSpot',
    category: 'finance',
    pt: 'Contatos, empresas e negócios do CRM HubSpot',
    en: 'HubSpot CRM contacts, companies and deals',
    docsUrl:
      'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server',
    url: 'https://mcp.hubspot.com',
    oauthApp: true,
    note: OAUTH_APP_NOTE,
  }),
  mcp({
    key: 'attio-mcp',
    label: 'Attio',
    category: 'finance',
    pt: 'Registros, listas e notas do CRM Attio',
    en: 'Attio CRM records, lists and notes',
    docsUrl: 'https://docs.attio.com/mcp/overview',
    url: 'https://mcp.attio.com/mcp',
  }),
  // ------------------------------------------------------------------ arquivos
  mcp({
    key: 'google-drive-mcp',
    label: 'Google Drive',
    category: 'storage',
    pt: 'Buscar e ler arquivos do Google Drive',
    en: 'Search and read Google Drive files',
    docsUrl: GOOGLE_MCP_DOCS,
    url: 'https://drivemcp.googleapis.com/mcp/v1',
    oauthApp: true,
    oauthScopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
    ],
    note: GOOGLE_NOTE,
  }),
  mcp({
    key: 'dropbox-mcp',
    label: 'Dropbox',
    category: 'storage',
    pt: 'Arquivos e pastas do Dropbox',
    en: 'Dropbox files and folders',
    docsUrl: 'https://help.dropbox.com/integrations/connect-dropbox-mcp-server',
    url: 'https://mcp.dropbox.com/mcp',
    oauthApp: true,
    note: OAUTH_APP_NOTE,
  }),
  mcp({
    key: 'box-mcp',
    label: 'Box',
    category: 'storage',
    pt: 'Arquivos, pastas e metadados do Box',
    en: 'Box files, folders and metadata',
    docsUrl: 'https://developer.box.com/guides/box-mcp/remote/',
    url: 'https://mcp.box.com',
    oauthApp: true,
    note: [
      'Um admin do Box precisa criar o client ID e o secret no Admin Console.',
      'A Box admin must create the client ID and secret in the Admin Console.',
    ],
  }),
];

/** Descrição de uso das CLIs (o helper só sabe o nome). */
const cliDescriptions: Record<string, [string, string]> = {
  gh: [
    'Issues, PRs e repositórios pelo terminal',
    'Issues, PRs and repos from the terminal',
  ],
  glab: [
    'Merge requests, pipelines e issues do GitLab',
    'GitLab merge requests, pipelines and issues',
  ],
  vercel: [
    'Deploys, domínios e variáveis da Vercel',
    'Vercel deploys, domains and variables',
  ],
  supabase: [
    'Projetos, migrações e funções do Supabase',
    'Supabase projects, migrations and functions',
  ],
  stripe: [
    'Webhooks, eventos e testes da Stripe',
    'Stripe webhooks, events and testing',
  ],
  fly: [
    'Apps, máquinas e deploys da Fly.io',
    'Fly.io apps, machines and deploys',
  ],
};

export const connectorCatalog: readonly ConnectorPreset[] = presets.map(
  (preset) => {
    const d = preset.kind === 'cli' ? cliDescriptions[preset.key] : undefined;
    return d ? { ...preset, description: text(d[0], d[1]) } : preset;
  },
);
