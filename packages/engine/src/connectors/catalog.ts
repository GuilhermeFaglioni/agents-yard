export type LocalizedText = { 'pt-BR': string; 'en-US': string };
type BasePreset = {
  key: string;
  kind: 'mcp' | 'cli';
  name: LocalizedText;
  description: LocalizedText;
  iconKey: string;
  homepage: string;
  docsUrl: string;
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
): CliPreset => ({
  key,
  kind: 'cli',
  name: text(label, label),
  description: text(`CLI do ${label}`, `${label} CLI`),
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
const mcp = (
  key: string,
  label: string,
  docsUrl: string,
  url: string,
  auth: McpPreset['auth'],
  secretFields: SecretField[] = [],
  authOptions?: McpPreset['authOptions'],
): McpPreset => ({
  key,
  kind: 'mcp',
  name: text(label, label),
  description: text(
    `Conecte ${label} ao agente`,
    `Connect ${label} to your agent`,
  ),
  iconKey: key,
  homepage: docsUrl,
  docsUrl,
  transport: 'http',
  url,
  auth,
  secretFields,
  ...(authOptions ? { authOptions } : {}),
  trustedDefault: false,
});

/** Fonte estática: apenas endpoints e instruções confirmados em documentação oficial. */
export const connectorCatalog: readonly ConnectorPreset[] = [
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
  mcp(
    'github-mcp',
    'GitHub',
    'https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server',
    'https://api.githubcopilot.com/mcp/',
    'oauth',
    [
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
    ['oauth', 'token'],
  ),
  mcp(
    'linear-mcp',
    'Linear',
    'https://linear.app/docs/mcp',
    'https://mcp.linear.app/mcp',
    'oauth',
  ),
  mcp(
    'context7-mcp',
    'Context7',
    'https://context7.com/docs/installation',
    'https://mcp.context7.com/mcp',
    'header',
    [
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
  ),
  {
    key: 'playwright-mcp',
    kind: 'mcp',
    name: text('Playwright', 'Playwright'),
    description: text('Automação de navegador', 'Browser automation'),
    iconKey: 'playwright',
    homepage: 'https://playwright.dev/',
    docsUrl: 'https://github.com/microsoft/playwright-mcp',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    auth: 'none',
    secretFields: [],
    trustedDefault: false,
  },
];
