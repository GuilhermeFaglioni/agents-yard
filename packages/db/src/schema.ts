import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});
export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});
export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});
export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});
export const organizations = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    timezone: text('timezone').notNull().default('UTC'),
    /** Passo 12 · 20: orçamento mensal da org (USD, mês no fuso da org); `null` = sem limite. */
    monthlyBudgetUsd: numeric('monthly_budget_usd'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'organizations_monthly_budget_check',
      sql`${table.monthlyBudgetUsd} is null or (${table.monthlyBudgetUsd} > 0 and ${table.monthlyBudgetUsd} <= 1000000)`,
    ),
  ],
);

export const members = pgTable(
  'members',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    role: text('role').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('members_org_user_unique').on(table.orgId, table.userId),
    unique('members_id_org_unique').on(table.id, table.orgId),
    check('members_role_check', sql`${table.role} in ('owner', 'member')`),
  ],
);
export const channels = pgTable(
  'channels',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('channel'),
    dmKey: text('dm_key'),
    chiefAgentId: text('chief_agent_id').references(() => agents.id),
    agentsAlwaysReply: boolean('agents_always_reply').notNull().default(false),
    topic: text('topic').notNull().default(''),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('channels_org_name_active_unique')
      .on(table.orgId, table.name)
      .where(sql`${table.deletedAt} is null`),
    uniqueIndex('channels_org_dm_key_unique')
      .on(table.orgId, table.dmKey)
      .where(sql`${table.kind} = 'dm'`),
    check('channels_kind_check', sql`${table.kind} in ('channel', 'dm')`),
    check('channels_name_check', sql`${table.name} ~ '^[a-z0-9-]{1,80}$'`),
    check(
      'channels_topic_length_check',
      sql`char_length(${table.topic}) <= 280`,
    ),
  ],
);
export const channelMembers = pgTable(
  'channel_members',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id),
    memberId: text('member_id').references(() => members.id),
    agentId: text('agent_id').references(() => agents.id),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'channel_members_exactly_one_author_check',
      sql`num_nonnulls(${table.memberId}, ${table.agentId}) = 1`,
    ),
    unique('channel_members_channel_member_unique').on(
      table.channelId,
      table.memberId,
    ),
    unique('channel_members_channel_agent_unique').on(
      table.channelId,
      table.agentId,
    ),
  ],
);
export const channelReads = pgTable(
  'channel_reads',
  {
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id),
    lastReadMessageId: text('last_read_message_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.channelId, table.memberId] })],
);
export const machines = pgTable(
  'machines',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    online: boolean('online').notNull().default(false),
    protocolVersion: integer('protocol_version'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    capabilities: jsonb('capabilities'),
    createdAt: createdAt(),
  },
  (table) => [unique('machines_id_org_unique').on(table.id, table.orgId)],
);
export const gitWorktreeCleanups = pgTable(
  'git_worktree_cleanups',
  {
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    machineId: text('machine_id')
      .notNull()
      .references(() => machines.id),
    teamId: text('team_id').notNull(),
    rootTaskId: text('root_task_id').notNull(),
    attempts: integer('attempts').notNull().default(0),
    retryAt: timestamp('retry_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.teamId, table.rootTaskId] }),
  ],
);
export const agents = pgTable(
  'agents',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    handle: text('handle').notNull(),
    instructions: text('instructions').notNull(),
    tools: jsonb('tools')
      .$type<string[]>()
      .notNull()
      .default(['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash']),
    memory: text('memory').notNull().default(''),
    brain: text('brain').notNull(),
    model: text('model'),
    description: text('description').notNull().default(''),
    effort: text('effort'),
    defaultFollowUp: text('default_follow_up').notNull().default('live'),
    defaultFollowUpInterval: integer('default_follow_up_interval')
      .notNull()
      .default(15),
    role: text('role').notNull().default('agent'),
    yolo: boolean('yolo').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    machineId: text('machine_id').references(() => machines.id),
    ownerMemberId: text('owner_member_id'),
    avatar: jsonb('avatar'),
    browserEnabled: boolean('browser_enabled').notNull().default(false),
    desktopEnabled: boolean('desktop_enabled').notNull().default(false),
    browserProfileResetAt: timestamp('browser_profile_reset_at', {
      withTimezone: true,
    }),
    monthlyBudgetUsd: numeric('monthly_budget_usd'),
    budgetAlertPercent: integer('budget_alert_percent').notNull().default(80),
    /** Passo 12 · 20: o que o motor faz ao estourar (`warn` | `pause` | `switch_model`). */
    budgetMode: text('budget_mode').notNull().default('warn'),
    budgetFallbackModel: text('budget_fallback_model'),
    runBudgetUsd: numeric('run_budget_usd'),
    budgetPausedAt: timestamp('budget_paused_at', { withTimezone: true }),
    budgetPausedScope: text('budget_paused_scope'),
    /** Passo 15 · 02: `default` segue a org, `machine` usa o login do computador, `provider` usa o id. */
    modelProviderMode: text('model_provider_mode').notNull().default('default'),
    modelProviderId: text('model_provider_id'),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: 'agents_model_provider_org_fk',
      columns: [table.modelProviderId, table.orgId],
      foreignColumns: [modelProviders.id, modelProviders.orgId],
    }),
    check(
      'agents_model_provider_check',
      sql`${table.modelProviderMode} in ('default', 'machine', 'provider') and (${table.modelProviderMode} = 'provider') = (${table.modelProviderId} is not null)`,
    ),
    unique('agents_org_handle_unique').on(table.orgId, table.handle),
    foreignKey({
      name: 'agents_owner_member_org_fk',
      columns: [table.ownerMemberId, table.orgId],
      foreignColumns: [members.id, members.orgId],
    }),
    uniqueIndex('agents_org_workspace_bot_unique')
      .on(table.orgId)
      .where(sql`${table.role} = 'workspace_bot'`),
    check('agents_handle_check', sql`${table.handle} ~ '^[a-z0-9_]{2,32}$'`),
    check(
      'agents_monthly_budget_check',
      sql`${table.monthlyBudgetUsd} is null or (${table.monthlyBudgetUsd} > 0 and ${table.monthlyBudgetUsd} <= 1000000)`,
    ),
    check(
      'agents_budget_alert_percent_check',
      sql`${table.budgetAlertPercent} between 1 and 100`,
    ),
    check(
      'agents_budget_mode_check',
      sql`${table.budgetMode} in ('warn', 'pause', 'switch_model')`,
    ),
    check(
      'agents_run_budget_check',
      sql`${table.runBudgetUsd} is null or (${table.runBudgetUsd} > 0 and ${table.runBudgetUsd} <= 1000000)`,
    ),
    check(
      'agents_budget_paused_scope_check',
      sql`${table.budgetPausedScope} is null or ${table.budgetPausedScope} in ('agent', 'run', 'org')`,
    ),
    check(
      'agents_name_check',
      sql`char_length(${table.name}) between 1 and 80`,
    ),
    check('agents_brain_check', sql`${table.brain} = 'claude_code'`),
    check(
      'agents_tools_check',
      sql`jsonb_typeof(${table.tools}) = 'array' and jsonb_array_length(${table.tools}) <= 8 and ${table.tools} <@ '["Read","Glob","Grep","Write","Edit","Bash","WebFetch","WebSearch"]'::jsonb`,
    ),
    check(
      'agents_memory_length_check',
      sql`char_length(${table.memory}) <= 8000`,
    ),
    check(
      'agents_description_length_check',
      sql`char_length(${table.description}) <= 280`,
    ),
    check(
      'agents_effort_check',
      sql`${table.effort} is null or ${table.effort} in ('low', 'medium', 'high', 'xhigh', 'max')`,
    ),
    check(
      'agents_default_follow_up_check',
      sql`${table.defaultFollowUp} in ('live', 'checkups', 'result_only')`,
    ),
    check(
      'agents_default_follow_up_interval_check',
      sql`${table.defaultFollowUpInterval} in (5, 15, 30, 60)`,
    ),
    check(
      'agents_role_check',
      sql`${table.role} in ('agent', 'workspace_bot')`,
    ),
  ],
);
export const teams = pgTable(
  'teams',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    memory: text('memory').notNull().default(''),
    kind: text('kind').notNull().default('general'),
    envInstructions: text('env_instructions').notNull().default(''),
    repoUrl: text('repo_url'),
    baseBranch: text('base_branch'),
    gitCredentialCliId: text('git_credential_cli_id').references(
      () => cliTools.id,
      { onDelete: 'set null' },
    ),
    avatar: jsonb('avatar'),
    leaderAgentId: text('leader_agent_id')
      .notNull()
      .references(() => agents.id),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('teams_org_name_active_unique')
      .on(table.orgId, table.name)
      .where(sql`${table.deletedAt} is null`),
    check(
      'teams_name_length_check',
      sql`char_length(${table.name}) between 1 and 80`,
    ),
    check(
      'teams_description_length_check',
      sql`char_length(${table.description}) <= 280`,
    ),
    check(
      'teams_memory_length_check',
      sql`char_length(${table.memory}) <= 8000`,
    ),
    check('teams_kind_check', sql`${table.kind} in ('general', 'dev')`),
  ],
);
export const teamMembers = pgTable(
  'team_members',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.agentId] })],
);
/** Passo 15 · 02: provedores de IA da org (chave cifrada com `SECRETS_KEY`). */
export const modelProviders = pgTable(
  'model_providers',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    baseUrl: text('base_url'),
    model: text('model'),
    keyCiphertext: text('key_ciphertext'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('model_providers_org_name_unique').on(table.orgId, table.name),
    unique('model_providers_id_org_unique').on(table.id, table.orgId),
    check(
      'model_providers_kind_check',
      sql`${table.kind} in ('anthropic', 'claude_subscription', 'anthropic_compatible', 'openai_compatible', 'jev', 'chatgpt_subscription')`,
    ),
  ],
);

/** Passo 15 · 04: estado persistido do login da assinatura por provedor e computador. */
export const modelProviderLogins = pgTable(
  'model_provider_logins',
  {
    providerId: text('provider_id').notNull(),
    machineId: text('machine_id').notNull(),
    orgId: text('org_id').notNull(),
    status: text('status').notNull(),
    email: text('email'),
    plan: text('plan'),
    message: text('message'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.providerId, table.machineId] }),
    foreignKey({
      name: 'model_provider_logins_provider_org_fk',
      columns: [table.providerId, table.orgId],
      foreignColumns: [modelProviders.id, modelProviders.orgId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'model_provider_logins_machine_org_fk',
      columns: [table.machineId, table.orgId],
      foreignColumns: [machines.id, machines.orgId],
    }).onDelete('cascade'),
    check(
      'model_provider_logins_status_check',
      sql`${table.status} in ('connected', 'disconnected', 'failed')`,
    ),
  ],
);

/** Passo 15 · 02: quem usa cada provedor; sem linha, vale o padrão (computador e ambiente). */
export const modelSettings = pgTable(
  'model_settings',
  {
    orgId: text('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentProviderId: text('agent_provider_id'),
    decisionMode: text('decision_mode').notNull().default('env'),
    decisionProviderId: text('decision_provider_id'),
    decisionModel: text('decision_model'),
    decisionMinConfidence: doublePrecision('decision_min_confidence')
      .notNull()
      .default(0.6),
    decisionTimeoutMs: integer('decision_timeout_ms').notNull().default(4000),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'model_settings_agent_provider_org_fk',
      columns: [table.agentProviderId, table.orgId],
      foreignColumns: [modelProviders.id, modelProviders.orgId],
    }),
    foreignKey({
      name: 'model_settings_decision_provider_org_fk',
      columns: [table.decisionProviderId, table.orgId],
      foreignColumns: [modelProviders.id, modelProviders.orgId],
    }),
    check(
      'model_settings_decision_check',
      sql`${table.decisionMode} in ('env', 'rules', 'provider') and (${table.decisionMode} = 'provider') = (${table.decisionProviderId} is not null)`,
    ),
    check(
      'model_settings_confidence_check',
      sql`${table.decisionMinConfidence} between 0 and 1`,
    ),
    check(
      'model_settings_timeout_check',
      sql`${table.decisionTimeoutMs} between 500 and 60000`,
    ),
  ],
);

export const mcpServers = pgTable(
  'mcp_servers',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    presetKey: text('preset_key'),
    transport: text('transport').notNull(),
    trusted: boolean('trusted').notNull().default(false),
    auth: text('auth').notNull().default('none'),
    url: text('url'),
    headersCiphertext: text('headers_ciphertext'),
    command: text('command'),
    args: jsonb('args').$type<string[]>().notNull().default([]),
    envCiphertext: text('env_ciphertext'),
    oauthStatus: text('oauth_status').notNull().default('disconnected'),
    oauthClientId: text('oauth_client_id'),
    oauthClientSecretCiphertext: text('oauth_client_secret_ciphertext'),
    oauthAccessTokenCiphertext: text('oauth_access_token_ciphertext'),
    oauthRefreshTokenCiphertext: text('oauth_refresh_token_ciphertext'),
    oauthExpiresAt: timestamp('oauth_expires_at', { withTimezone: true }),
    oauthIssuer: text('oauth_issuer'),
    oauthResource: text('oauth_resource'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('mcp_servers_org_name_unique').on(table.orgId, table.name),
    uniqueIndex('mcp_servers_org_preset_key_unique')
      .on(table.orgId, table.presetKey)
      .where(sql`${table.presetKey} is not null`),
    check(
      'mcp_servers_transport_check',
      sql`${table.transport} in ('http', 'stdio')`,
    ),
    check(
      'mcp_servers_auth_check',
      sql`${table.auth} in ('none', 'header', 'oauth')`,
    ),
    check(
      'mcp_servers_oauth_status_check',
      sql`${table.oauthStatus} in ('disconnected', 'pending', 'connected', 'expired')`,
    ),
  ],
);
export const mcpOauthAttempts = pgTable(
  'mcp_oauth_attempts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    mcpServerId: text('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    stateHash: text('state_hash').notNull().unique(),
    pkceVerifierCiphertext: text('pkce_verifier_ciphertext').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [index('mcp_oauth_attempts_expires_at_idx').on(table.expiresAt)],
);
export const cliTools = pgTable(
  'cli_tools',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    presetKey: text('preset_key'),
    command: text('command').notNull(),
    description: text('description').notNull().default(''),
    envCiphertext: text('env_ciphertext'),
    trusted: boolean('trusted').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('cli_tools_org_name_unique').on(table.orgId, table.name),
    uniqueIndex('cli_tools_org_preset_key_unique')
      .on(table.orgId, table.presetKey)
      .where(sql`${table.presetKey} is not null`),
  ],
);
export const cliToolMachineStatus = pgTable(
  'cli_tool_machine_status',
  {
    cliToolId: text('cli_tool_id')
      .notNull()
      .references(() => cliTools.id, { onDelete: 'cascade' }),
    machineId: text('machine_id')
      .notNull()
      .references(() => machines.id, { onDelete: 'cascade' }),
    availability: text('availability').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.cliToolId, table.machineId] }),
    check(
      'cli_tool_machine_status_availability_check',
      sql`${table.availability} in ('installed', 'missing')`,
    ),
  ],
);
export const agentMcpServers = pgTable(
  'agent_mcp_servers',
  {
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    mcpServerId: text('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.mcpServerId] })],
);
export const agentCliTools = pgTable(
  'agent_cli_tools',
  {
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    cliToolId: text('cli_tool_id')
      .notNull()
      .references(() => cliTools.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.cliToolId] })],
);

export const skills = pgTable(
  'skills',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    whenToUse: text('when_to_use').notNull(),
    instructionsMarkdown: text('instructions_markdown').notNull().default(''),
    scope: text('scope').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'skills_scope_check',
      sql`${table.scope} in ('workspace', 'teams', 'agents')`,
    ),
  ],
);
export const skillTeams = pgTable(
  'skill_teams',
  {
    skillId: text('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.skillId, table.teamId] })],
);
export const skillAgents = pgTable(
  'skill_agents',
  {
    skillId: text('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.skillId, table.agentId] })],
);
export const skillFiles = pgTable(
  'skill_files',
  {
    id: text('id').primaryKey(),
    skillId: text('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    content: bytea('content').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('skill_files_skill_name_unique').on(table.skillId, table.name),
    check(
      'skill_files_content_size_check',
      sql`octet_length(${table.content}) <= 10485760`,
    ),
  ],
);
/** Registros estruturados por agente (docs/specs/registros-por-agente): coleção com campos declarados. */
export const agentCollections = pgTable(
  'agent_collections',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    fields: jsonb('fields').notNull(),
    sourceRunId: text('source_run_id'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('agent_collections_agent_name_unique').on(
      table.agentId,
      table.name,
    ),
    check(
      'agent_collections_name_check',
      sql`${table.name} ~ '^[a-z][a-z0-9_]{0,39}$'`,
    ),
  ],
);
export const agentRecords = pgTable(
  'agent_records',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    collectionId: text('collection_id')
      .notNull()
      .references(() => agentCollections.id, { onDelete: 'cascade' }),
    data: jsonb('data').notNull(),
    sourceRunId: text('source_run_id'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('agent_records_active_idx')
      .on(table.agentId, table.collectionId, table.createdAt)
      .where(sql`${table.deletedAt} is null`),
  ],
);
export const agentGoals = pgTable(
  'agent_goals',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    status: text('status').notNull().default('active'),
    progress: integer('progress').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('agent_goals_org_agent_created_idx').on(
      table.orgId,
      table.agentId,
      table.createdAt,
    ),
    check(
      'agent_goals_text_length_check',
      sql`length(trim(${table.text})) between 1 and 500`,
    ),
    check(
      'agent_goals_status_check',
      sql`${table.status} in ('active', 'done')`,
    ),
    check(
      'agent_goals_progress_check',
      sql`${table.progress} between 0 and 100`,
    ),
  ],
);
export const agentRules = pgTable(
  'agent_rules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    authorMemberId: text('author_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    source: text('source').notNull(),
    sourceId: text('source_id'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('agent_rules_org_agent_created_idx').on(
      table.orgId,
      table.agentId,
      table.createdAt,
    ),
    uniqueIndex('agent_rules_tool_grant_unique')
      .on(table.agentId, table.sourceId)
      .where(sql`${table.source} = 'tool' and ${table.sourceId} is not null`),
    check(
      'agent_rules_text_length_check',
      sql`length(trim(${table.text})) between 1 and 500`,
    ),
    check(
      'agent_rules_source_check',
      sql`${table.source} in ('approval_denial', 'human_message', 'tool', 'add_rule')`,
    ),
  ],
);
export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    channelId: text('channel_id').references(() => channels.id),
    authorKind: text('author_kind').notNull(),
    authorMemberId: text('author_member_id').references(() => members.id),
    authorAgentId: text('author_agent_id').references(() => agents.id),
    clientId: text('client_id'),
    body: text('body').notNull(),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    hop: integer('hop').notNull(),
    runId: text('run_id').references((): AnyPgColumn => agentRuns.id),
    taskId: text('task_id').references((): AnyPgColumn => tasks.id),
    taskRefStatus: text('task_ref_status'),
    sentByTaskId: text('sent_by_task_id').references(
      (): AnyPgColumn => tasks.id,
    ),
    rootMessageId: text('root_message_id').references(
      (): AnyPgColumn => messages.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'messages_author_check',
      sql`(
    (${table.authorKind} = 'member' and ${table.authorMemberId} is not null and ${table.authorAgentId} is null) or
    (${table.authorKind} = 'agent' and ${table.authorMemberId} is null and ${table.authorAgentId} is not null) or
    (${table.authorKind} = 'system' and ${table.authorMemberId} is null and ${table.authorAgentId} is null)
  )`,
    ),
    check(
      'messages_body_check',
      sql`char_length(${table.body}) <= 20000 and (length(btrim(${table.body})) > 0 or ${table.authorKind} = 'member')`,
    ),
    check('messages_hop_check', sql`${table.hop} >= 0`),
    check(
      'messages_task_ref_status_check',
      sql`${table.taskRefStatus} is null or (${table.authorKind} = 'system' and ${table.taskId} is not null and ${table.taskRefStatus} in ('done', 'blocked', 'canceled'))`,
    ),
    check(
      'messages_client_id_length_check',
      sql`${table.clientId} is null or char_length(${table.clientId}) <= 64`,
    ),
    check(
      'messages_channel_task_check',
      sql`${table.channelId} is not null or ${table.taskId} is not null`,
    ),
    index('messages_channel_created_id_index').on(
      table.channelId,
      table.createdAt,
      table.id,
    ),
    uniqueIndex('messages_channel_client_id_unique')
      .on(table.channelId, table.clientId)
      .where(sql`${table.clientId} is not null`),
  ],
);
/** Imagens e PDFs enviados na conversa (passo 15 · 03). `locked`: PDF com senha. */
export const messageAttachments = pgTable(
  'message_attachments',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    mediaType: text('media_type').notNull(),
    size: integer('size').notNull(),
    width: integer('width'),
    height: integer('height'),
    locked: boolean('locked').notNull().default(false),
    content: bytea('content').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('message_attachments_message_position_unique').on(
      table.messageId,
      table.position,
    ),
    check(
      'message_attachments_type_check',
      sql`${table.mediaType} in ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf')`,
    ),
    check(
      'message_attachments_size_check',
      sql`octet_length(${table.content}) = ${table.size} and ${table.size} <= 10485760`,
    ),
  ],
);
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    channelId: text('channel_id').references(() => channels.id),
    triggerMessageId: text('trigger_message_id')
      .notNull()
      .references((): AnyPgColumn => messages.id),
    status: text('status').notNull(),
    hop: integer('hop').notNull(),
    turnSeq: integer('turn_seq').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    transcript: jsonb('transcript').notNull(),
    brainSessionId: text('brain_session_id'),
    brainSessionPromptHash: text('brain_session_prompt_hash'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    reason: text('reason').notNull().default('mention'),
    taskId: text('task_id').references((): AnyPgColumn => tasks.id),
    parentRunId: text('parent_run_id').references(
      (): AnyPgColumn => agentRuns.id,
    ),
    eventDepth: integer('event_depth').notNull().default(0),
    task: text('task'),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index('agent_runs_parent_run_id_index').on(table.parentRunId),
    uniqueIndex('agent_runs_trigger_message_agent_unique')
      .on(table.triggerMessageId, table.agentId)
      .where(sql`${table.taskId} is null`),
    check(
      'agent_runs_status_check',
      sql`${table.status} in ('queued', 'running', 'waiting_approval', 'waiting_input', 'waiting_agents', 'waiting_human', 'done', 'failed', 'canceled')`,
    ),
    check('agent_runs_hop_check', sql`${table.hop} >= 0`),
    check(
      'agent_runs_event_depth_check',
      sql`${table.eventDepth} between 0 and 3`,
    ),
    check(
      'agent_runs_reason_check',
      sql`${table.reason} in ('mention', 'chief', 'handoff', 'task', 'verify', 'dm', 'message', 'conversation') or left(${table.reason}, 6) = 'child_'`,
    ),
  ],
);
export type TaskCriterion = { id: string; text: string };
export type TaskBlocker = {
  reason: string;
  needs: string;
  by: 'agent' | 'system';
  code?: string;
};
export const tasks = pgTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    channelId: text('channel_id').references(() => channels.id),
    originChannelId: text('origin_channel_id').references(() => channels.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    criteria: jsonb('criteria').$type<TaskCriterion[]>().notNull(),
    assigneeKind: text('assignee_kind').notNull().default('agent'),
    assigneeAgentId: text('assignee_agent_id').references(() => agents.id),
    assigneeTeamId: text('assignee_team_id').references(() => teams.id),
    assigneeMemberId: text('assignee_member_id').references(() => members.id),
    verifierAgentId: text('verifier_agent_id').references(() => agents.id),
    createdByMemberId: text('created_by_member_id').references(
      () => members.id,
    ),
    createdByAgentId: text('created_by_agent_id').references(() => agents.id),
    originMessageId: text('origin_message_id').references(
      (): AnyPgColumn => messages.id,
    ),
    parentTaskId: text('parent_task_id').references(
      (): AnyPgColumn => tasks.id,
    ),
    rootTaskId: text('root_task_id').references((): AnyPgColumn => tasks.id),
    status: text('status').notNull(),
    followUp: text('follow_up').notNull().default('live'),
    followUpInterval: integer('follow_up_interval').notNull().default(15),
    channelDisplay: text('channel_display').notNull().default('hidden'),
    blocker: jsonb('blocker').$type<TaskBlocker | null>(),
    attempts: integer('attempts').notNull().default(0),
    reminders: integer('reminders').notNull().default(0),
    hasBlockedChild: boolean('has_blocked_child').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    overdueAt: timestamp('overdue_at', { withTimezone: true }),
    reminderOffsetMinutes: integer('reminder_offset_minutes')
      .notNull()
      .default(60),
    originKind: text('origin_kind').notNull().default('manual'),
    originId: text('origin_id'),
    routineRunId: text('routine_run_id'),
    workflowStepId: text('workflow_step_id'),
    // GUI-53: tarefa em ensaio (escritas simuladas, ver rehearsalWrites).
    rehearsal: boolean('rehearsal').notNull().default(false),
    eventDepth: integer('event_depth').notNull().default(0),
    eventContext: text('event_context'),
  },
  (table) => [
    check(
      'tasks_title_length_check',
      sql`char_length(${table.title}) between 1 and 200`,
    ),
    check(
      'tasks_description_length_check',
      sql`char_length(${table.description}) <= 20000`,
    ),
    check(
      'tasks_created_by_check',
      sql`num_nonnulls(${table.createdByMemberId}, ${table.createdByAgentId}) = 1`,
    ),
    check(
      'tasks_assignee_check',
      sql`(
        (${table.assigneeKind} = 'agent' and num_nonnulls(${table.assigneeAgentId}, ${table.assigneeTeamId}, ${table.assigneeMemberId}) = 1 and ${table.assigneeAgentId} is not null) or
        (${table.assigneeKind} = 'team' and num_nonnulls(${table.assigneeAgentId}, ${table.assigneeTeamId}, ${table.assigneeMemberId}) = 1 and ${table.assigneeTeamId} is not null) or
        (${table.assigneeKind} = 'member' and num_nonnulls(${table.assigneeAgentId}, ${table.assigneeTeamId}, ${table.assigneeMemberId}) = 1 and ${table.assigneeMemberId} is not null)
      )`,
    ),
    check(
      'tasks_status_check',
      sql`${table.status} in ('open', 'in_progress', 'in_review', 'done', 'blocked', 'canceled')`,
    ),
    check(
      'tasks_follow_up_check',
      sql`${table.followUp} in ('live', 'checkups', 'result_only')`,
    ),
    check(
      'tasks_follow_up_interval_check',
      sql`${table.followUpInterval} in (5, 15, 30, 60)`,
    ),
    check(
      'tasks_channel_display_check',
      sql`${table.channelDisplay} in ('running', 'done', 'message', 'hidden')`,
    ),
    index('tasks_org_status_index').on(table.orgId, table.status),
    index('tasks_origin_channel_created_at_index').on(
      table.originChannelId,
      table.createdAt,
    ),
    index('tasks_assignee_status_index').on(
      table.assigneeAgentId,
      table.status,
    ),
    index('tasks_assignee_team_status_index').on(
      table.assigneeTeamId,
      table.status,
    ),
    index('tasks_assignee_member_status_index').on(
      table.assigneeMemberId,
      table.status,
    ),
    index('tasks_due_at_index')
      .on(table.orgId, table.dueAt)
      .where(
        sql`${table.dueAt} is not null and ${table.status} in ('open', 'in_progress', 'blocked', 'in_review')`,
      ),
    index('tasks_overdue_at_index')
      .on(table.orgId, table.overdueAt.desc())
      .where(sql`${table.overdueAt} is not null`),
    uniqueIndex('tasks_routine_run_unique')
      .on(table.routineRunId)
      .where(sql`${table.routineRunId} is not null`),
    uniqueIndex('tasks_workflow_step_unique')
      .on(table.workflowStepId)
      .where(sql`${table.workflowStepId} is not null`),
    check(
      'tasks_origin_kind_check',
      sql`${table.originKind} in ('manual', 'routine', 'webhook', 'app_event', 'agent', 'workflow')`,
    ),
    check('tasks_event_depth_check', sql`${table.eventDepth} between 0 and 3`),
    check(
      'tasks_event_context_size_check',
      sql`${table.eventContext} is null or octet_length(${table.eventContext}) <= 262144`,
    ),
    check(
      'tasks_reminder_offset_check',
      sql`${table.reminderOffsetMinutes} between 1 and 10080`,
    ),
  ],
);

export const routines = pgTable(
  'routines',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    ownerKind: text('owner_kind').notNull(),
    ownerAgentId: text('owner_agent_id').references(() => agents.id),
    ownerTeamId: text('owner_team_id').references(() => teams.id),
    createdByMemberId: text('created_by_member_id')
      .notNull()
      .references(() => members.id),
    enabled: boolean('enabled').notNull().default(true),
    timezone: text('timezone').notNull(),
    scheduleKind: text('schedule_kind').notNull(),
    cronExpression: text('cron_expression'),
    destinationChannelId: text('destination_channel_id').references(
      () => channels.id,
    ),
    taskTitle: text('task_title').notNull(),
    taskDescription: text('task_description').notNull().default(''),
    taskCriteria: jsonb('task_criteria').$type<string[]>().notNull(),
    secretCiphertext: text('secret_ciphertext'),
    eventFilter: jsonb('event_filter')
      .$type<{
        events?: string[];
        teamId?: string;
        agentId?: string;
        assigneeId?: string;
        channelId?: string;
        keyword?: string;
      }>()
      .notNull()
      .default({}),
    assigneeKind: text('assignee_kind').notNull(),
    assigneeAgentId: text('assignee_agent_id').references(() => agents.id),
    assigneeTeamId: text('assignee_team_id').references(() => teams.id),
    followUp: text('follow_up').notNull().default('live'),
    followUpInterval: integer('follow_up_interval').notNull().default(15),
    channelDisplay: text('channel_display').notNull().default('hidden'),
    dailyLimit: integer('daily_limit').notNull().default(24),
    lastScheduledAt: timestamp('last_scheduled_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'routines_owner_check',
      sql`(${table.ownerKind} = 'agent' and ${table.ownerAgentId} is not null and ${table.ownerTeamId} is null) or (${table.ownerKind} = 'team' and ${table.ownerAgentId} is null and ${table.ownerTeamId} is not null)`,
    ),
    check(
      'routines_schedule_check',
      sql`(${table.scheduleKind} = 'cron' and ${table.cronExpression} is not null) or (${table.scheduleKind} in ('webhook', 'app_event') and ${table.cronExpression} is null)`,
    ),
    check(
      'routines_daily_limit_check',
      sql`${table.dailyLimit} between 1 and 1000`,
    ),
    check(
      'routines_assignee_check',
      sql`(${table.assigneeKind} = 'agent' and ${table.assigneeAgentId} is not null and ${table.assigneeTeamId} is null) or (${table.assigneeKind} = 'team' and ${table.assigneeAgentId} is null and ${table.assigneeTeamId} is not null)`,
    ),
    check(
      'routines_follow_up_check',
      sql`${table.followUp} in ('live', 'checkups', 'result_only')`,
    ),
    check(
      'routines_follow_up_interval_check',
      sql`${table.followUpInterval} in (5, 15, 30, 60)`,
    ),
    check(
      'routines_channel_display_check',
      sql`${table.channelDisplay} in ('running', 'done', 'message', 'hidden')`,
    ),
    index('routines_org_enabled_next_run_index').on(
      table.orgId,
      table.enabled,
      table.nextRunAt,
    ),
    index('routines_org_owner_agent_index').on(table.orgId, table.ownerAgentId),
    index('routines_org_owner_team_index').on(table.orgId, table.ownerTeamId),
  ],
);

export const routineRuns = pgTable(
  'routine_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    routineId: text('routine_id')
      .notNull()
      .references(() => routines.id),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    status: text('status').notNull(),
    taskId: text('task_id').references(() => tasks.id),
    errorCode: text('error_code'),
    attempts: integer('attempts').notNull().default(0),
    triggerKind: text('trigger_kind').notNull(),
    eventDepth: integer('event_depth').notNull().default(0),
    sourceEventId: text('source_event_id'),
    payloadSha256: text('payload_sha256'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('routine_runs_schedule_dedupe_unique')
      .on(table.routineId, table.scheduledFor, table.triggerKind)
      .where(sql`${table.triggerKind} = 'schedule'`),
    uniqueIndex('routine_runs_source_event_unique')
      .on(table.routineId, table.sourceEventId)
      .where(sql`${table.sourceEventId} is not null`),
    check(
      'routine_runs_status_check',
      sql`${table.status} in ('queued', 'running', 'created', 'failed', 'skipped')`,
    ),
    check(
      'routine_runs_trigger_kind_check',
      sql`${table.triggerKind} in ('schedule', 'manual', 'webhook', 'app_event')`,
    ),
    check(
      'routine_runs_event_depth_check',
      sql`${table.eventDepth} between 0 and 3`,
    ),
    index('routine_runs_org_routine_created_index').on(
      table.orgId,
      table.routineId,
      table.createdAt.desc(),
    ),
    index('routine_runs_webhook_payload_window_index')
      .on(table.routineId, table.payloadSha256, table.scheduledFor.desc())
      .where(sql`${table.payloadSha256} is not null`),
    index('routine_runs_status_scheduled_index').on(
      table.status,
      table.scheduledFor,
    ),
  ],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    routineId: text('routine_id')
      .notNull()
      .references(() => routines.id),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    eventName: text('event_name'),
    status: text('status').notNull(),
    httpStatus: integer('http_status').notNull(),
    payloadSha256: text('payload_sha256'),
    taskId: text('task_id').references(() => tasks.id),
    errorCode: text('error_code'),
  },
  (table) => [
    check(
      'webhook_deliveries_status_check',
      sql`${table.status} in ('accepted', 'rejected', 'queued', 'created', 'failed')`,
    ),
    index('webhook_deliveries_org_routine_received_index').on(
      table.orgId,
      table.routineId,
      table.receivedAt.desc(),
    ),
  ],
);

export const webhookRateLimits = pgTable(
  'webhook_rate_limits',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    routineId: text('routine_id').references(() => routines.id),
    limiterKind: text('limiter_kind').notNull(),
    bucketKey: text('bucket_key').notNull(),
    windowStartedAt: timestamp('window_started_at', {
      withTimezone: true,
    }).notNull(),
    requestCount: integer('request_count').notNull().default(0),
    blockedUntil: timestamp('blocked_until', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'webhook_rate_limits_kind_check',
      sql`${table.limiterKind} in ('routine_requests', 'ip_rejections')`,
    ),
    check('webhook_rate_limits_count_check', sql`${table.requestCount} >= 0`),
    check(
      'webhook_rate_limits_scope_check',
      sql`(${table.limiterKind} = 'routine_requests' and ${table.routineId} is not null) or ${table.limiterKind} = 'ip_rejections'`,
    ),
    uniqueIndex('webhook_rate_limits_bucket_unique').on(
      table.limiterKind,
      table.bucketKey,
      table.windowStartedAt,
    ),
    index('webhook_rate_limits_blocked_index')
      .on(table.limiterKind, table.bucketKey, table.blockedUntil)
      .where(sql`${table.blockedUntil} is not null`),
  ],
);

export const routineEventOutbox = pgTable(
  'routine_event_outbox',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    eventType: text('event_type').notNull(),
    eventDepth: integer('event_depth').notNull().default(0),
    eventData: jsonb('event_data').$type<Record<string, unknown>>().notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    errorCode: text('error_code'),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'routine_event_outbox_depth_check',
      sql`${table.eventDepth} between 0 and 3`,
    ),
    index('routine_event_outbox_pending_index')
      .on(table.occurredAt, table.id)
      .where(sql`${table.processedAt} is null`),
  ],
);
export const taskEvents = pgTable(
  'task_events',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    actorMemberId: text('actor_member_id').references(() => members.id),
    actorAgentId: text('actor_agent_id').references(() => agents.id),
    data: jsonb('data').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('task_events_task_seq_unique').on(table.taskId, table.seq),
    check(
      'task_events_kind_check',
      sql`${table.kind} in ('created', 'started', 'submitted', 'approved', 'rejected', 'blocked', 'unblocked', 'child_blocked', 'commented', 'canceled', 'reminded', 'overdue', 'edited', 'waiting_children', 'message_sent', 'run_summary', 'review_verdict', 'fix_round')`,
    ),
  ],
);
export const agentRunSteps = pgTable(
  'agent_run_steps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    data: jsonb('data').notNull(),
    evidenceId: text('evidence_id').references(
      (): AnyPgColumn => runEvidence.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    unique('agent_run_steps_run_seq_unique').on(table.runId, table.seq),
    check('agent_run_steps_seq_check', sql`${table.seq} >= 1`),
    check(
      'agent_run_steps_kind_check',
      sql`${table.kind} in ('context', 'model_call', 'message', 'error', 'tool_call', 'tool_result', 'approval', 'question', 'silent', 'delegate', 'task', 'message_sent', 'memory_updated', 'team_memory_updated', 'skill_used', 'screenshot', 'conversation_control')`,
    ),
  ],
);
export const approvals = pgTable(
  'approvals',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    channelId: text('channel_id').references(() => channels.id),
    toolName: text('tool_name').notNull(),
    input: jsonb('input').notNull(),
    actionHash: text('action_hash').notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    status: text('status').notNull().default('pending'),
    decidedByMemberId: text('decided_by_member_id').references(
      () => members.id,
    ),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deciderScope: text('decider_scope').notNull().default('channel'),
    validity: text('validity'),
    systemReason: text('system_reason'),
    directory: text('directory'),
    reason: text('reason'),
    risk: text('risk'),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'approvals_decider_scope_check',
      sql`${table.deciderScope} in ('channel', 'owner')`,
    ),
    check(
      'approvals_validity_check',
      sql`${table.validity} is null or ${table.validity} in ('15m', '1h', 'run')`,
    ),
    check(
      'approvals_status_check',
      sql`${table.status} in ('pending', 'approved', 'denied', 'expired')`,
    ),
    check(
      'approvals_risk_check',
      sql`${table.risk} is null or ${table.risk} in ('low', 'medium', 'high')`,
    ),
    index('approvals_run_id_index').on(table.runId),
    index('approvals_status_expires_at_index').on(
      table.status,
      table.expiresAt,
    ),
  ],
);
export const agentQuestions = pgTable(
  'agent_questions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    channelId: text('channel_id').references(() => channels.id),
    askedMemberId: text('asked_member_id')
      .notNull()
      .references(() => members.id),
    question: text('question').notNull(),
    options: jsonb('options').notNull().default([]),
    status: text('status').notNull().default('pending'),
    answer: text('answer'),
    answeredByMemberId: text('answered_by_member_id').references(
      () => members.id,
    ),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'agent_questions_status_check',
      sql`${table.status} in ('pending', 'answered', 'expired')`,
    ),
    check(
      'agent_questions_question_length_check',
      sql`char_length(${table.question}) between 1 and 4000`,
    ),
    index('agent_questions_run_id_index').on(table.runId),
    index('agent_questions_status_expires_at_index').on(
      table.status,
      table.expiresAt,
    ),
  ],
);
export const usageRecords = pgTable(
  'usage_records',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    agentId: text('agent_id').references(() => agents.id),
    runId: text('run_id').references(() => agentRuns.id),
    kind: text('kind').notNull(),
    source: text('source').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    cacheReadTokens: integer('cache_read_tokens').notNull(),
    cacheWriteTokens: integer('cache_write_tokens').notNull(),
    costUsd: numeric('cost_usd').notNull(),
    partial: boolean('partial').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    check('usage_records_kind_check', sql`${table.kind} = 'agent'`),
    check(
      'usage_records_source_check',
      sql`${table.source} in ('plan', 'api')`,
    ),
  ],
);

/** Passo 12 · 20: reserva de orçamento da run enquanto o turno roda; some no acerto. */
export const budgetReservations = pgTable(
  'budget_reservations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    amountUsd: numeric('amount_usd').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('budget_reservations_run_unique').on(table.runId),
    index('budget_reservations_org_created_index').on(
      table.orgId,
      table.createdAt,
    ),
    check('budget_reservations_amount_check', sql`${table.amountUsd} >= 0`),
  ],
);

export const agentBrowserDomains = pgTable(
  'agent_browser_domains',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull(),
    freeActions: boolean('free_actions').notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    unique('agent_browser_domains_agent_domain_unique').on(
      table.agentId,
      table.domain,
    ),
  ],
);
export const agentDesktopApps = pgTable(
  'agent_desktop_apps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    bundleId: text('bundle_id').notNull(),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('agent_desktop_apps_agent_bundle_unique').on(
      table.agentId,
      table.bundleId,
    ),
  ],
);
export const screenSessions = pgTable(
  'screen_sessions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    taskId: text('task_id'),
    kind: text('kind').notNull(),
    machineId: text('machine_id')
      .notNull()
      .references(() => machines.id),
    approvalId: text('approval_id'),
    validity: text('validity'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: text('end_reason'),
    stoppedByMemberId: text('stopped_by_member_id'),
  },
  (table) => [
    index('screen_sessions_org_agent_ended_index').on(
      table.orgId,
      table.agentId,
      table.endedAt,
    ),
    uniqueIndex('screen_sessions_agent_kind_active_unique')
      .on(table.agentId, table.kind)
      .where(sql`${table.endedAt} is null`),
    uniqueIndex('screen_sessions_machine_desktop_active_unique')
      .on(table.machineId)
      .where(sql`${table.kind} = 'desktop' and ${table.endedAt} is null`),
    check(
      'screen_sessions_kind_check',
      sql`${table.kind} in ('browser', 'desktop')`,
    ),
    check(
      'screen_sessions_validity_check',
      sql`${table.validity} is null or ${table.validity} in ('15m', '1h', 'run')`,
    ),
    check(
      'screen_sessions_end_reason_check',
      sql`${table.endReason} is null or ${table.endReason} in ('expired', 'run_ended', 'stopped_by_user', 'disabled', 'permissions_revoked', 'idle', 'closed_by_agent', 'error', 'runner_lost')`,
    ),
  ],
);
export const profileDeletions = pgTable('profile_deletions', {
  id: text('id').primaryKey(),
  orgId: text('org_id')
    .notNull()
    .references(() => organizations.id),
  machineId: text('machine_id')
    .notNull()
    .references(() => machines.id),
  agentId: text('agent_id').notNull(),
  attempts: integer('attempts').notNull().default(0),
  createdAt: createdAt(),
});
export const runEvidence = pgTable(
  'run_evidence',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    kind: text('kind').notNull(),
    seq: integer('seq').notNull().default(0),
    path: text('path').notNull(),
    bytes: integer('bytes').notNull(),
    sha256: text('sha256').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('run_evidence_run_kind_seq_unique').on(
      table.runId,
      table.kind,
      table.seq,
    ),
    index('run_evidence_org_index').on(table.orgId),
    check(
      'run_evidence_kind_check',
      sql`${table.kind} in ('browser', 'desktop')`,
    ),
  ],
);
export const runHumanHelp = pgTable(
  'run_human_help',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id),
    motivo: text('motivo').notNull(),
    status: text('status').notNull().default('pending'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('run_human_help_run_pending_unique')
      .on(table.runId)
      .where(sql`${table.status} = 'pending'`),
    check(
      'run_human_help_status_check',
      sql`${table.status} in ('pending', 'resolved', 'cancelled', 'timeout')`,
    ),
  ],
);

/** Dimensão dos vetores da busca semântica (GUI-31, migração 0046). */
export const SEMANTIC_DIMENSIONS = 256;
export const SEMANTIC_SOURCE_KINDS = [
  'message',
  'run_summary',
  'rule',
  'agent_memory',
  'team_memory',
  /** GUI-56: mensagens de WhatsApp (texto e transcrição), nunca de conversa privada. */
  'whatsapp_message',
] as const;
export type SemanticSourceKind = (typeof SEMANTIC_SOURCE_KINDS)[number];
/** Trechos indexados por significado (docs/specs/passo-12/15-busca-semantica.md). */
export const semanticChunks = pgTable(
  'semantic_chunks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind').$type<SemanticSourceKind>().notNull(),
    sourceId: text('source_id').notNull(),
    chunk: integer('chunk').notNull().default(0),
    channelId: text('channel_id').references(() => channels.id, {
      onDelete: 'cascade',
    }),
    agentId: text('agent_id').references(() => agents.id, {
      onDelete: 'cascade',
    }),
    teamId: text('team_id').references(() => teams.id, {
      onDelete: 'cascade',
    }),
    content: text('content').notNull(),
    contentHash: text('content_hash').notNull(),
    embedder: text('embedder').notNull(),
    embedding: vector('embedding', {
      dimensions: SEMANTIC_DIMENSIONS,
    }).notNull(),
    sourceCreatedAt: timestamp('source_created_at', {
      withTimezone: true,
    }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique('semantic_chunks_source_unique').on(
      table.embedder,
      table.sourceKind,
      table.sourceId,
      table.chunk,
    ),
    index('semantic_chunks_embedding_hnsw').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops'),
    ),
    index('semantic_chunks_org_kind_idx').on(table.orgId, table.sourceKind),
    index('semantic_chunks_channel_idx').on(table.channelId),
    check(
      'semantic_chunks_kind_check',
      sql`${table.sourceKind} in ('message', 'run_summary', 'rule', 'agent_memory', 'team_memory', 'whatsapp_message')`,
    ),
    check('semantic_chunks_chunk_check', sql`${table.chunk} >= 0`),
    check(
      'semantic_chunks_content_length_check',
      sql`char_length(${table.content}) between 1 and 1000`,
    ),
  ],
);
/** Passo 12 · fatia 16: inscrição de Web Push por dispositivo, com as escolhas do que notificar. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    locale: text('locale').notNull().default('pt-BR'),
    notifyApproval: boolean('notify_approval').notNull().default(true),
    notifyBlocked: boolean('notify_blocked').notNull().default(true),
    notifyDone: boolean('notify_done').notNull().default(true),
    /** GUI-55 (R5): avisos de mensagens do WhatsApp que precisam do dono. */
    notifyWhatsapp: boolean('notify_whatsapp').notNull().default(true),
    showPreview: boolean('show_preview').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('push_subscriptions_endpoint_unique').on(table.endpoint),
    foreignKey({
      name: 'push_subscriptions_member_org_fk',
      columns: [table.memberId, table.orgId],
      foreignColumns: [members.id, members.orgId],
    }).onDelete('cascade'),
    index('push_subscriptions_member_index').on(table.memberId),
    check(
      'push_subscriptions_locale_check',
      sql`${table.locale} in ('pt-BR', 'en-US')`,
    ),
  ],
);
/** Uma linha por item já notificado (aprovação, pergunta…): evita repetir o push. */
export const pushDispatches = pgTable(
  'push_dispatches',
  {
    key: text('key').primaryKey(),
    createdAt: createdAt(),
  },
  (table) => [index('push_dispatches_created_at_index').on(table.createdAt)],
);

// Workflows (GUI-49): versões imutáveis, execuções e passos duráveis.
export const workflows = pgTable(
  'workflows',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    createdByMemberId: text('created_by_member_id')
      .notNull()
      .references(() => members.id),
    publishedVersionId: text('published_version_id'),
    triggerKind: text('trigger_kind').notNull().default('manual'),
    cronExpression: text('cron_expression'),
    timezone: text('timezone').notNull().default('UTC'),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('workflows_org_index').on(table.orgId),
    index('workflows_next_run_index')
      .on(table.nextRunAt)
      .where(sql`${table.nextRunAt} is not null`),
    check(
      'workflows_trigger_kind_check',
      sql`${table.triggerKind} in ('manual', 'cron')`,
    ),
    check(
      'workflows_name_length_check',
      sql`char_length(${table.name}) between 1 and 120`,
    ),
  ],
);

export const workflowVersions = pgTable(
  'workflow_versions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id),
    version: integer('version').notNull(),
    definition: jsonb('definition').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('workflow_versions_workflow_version_unique').on(
      table.workflowId,
      table.version,
    ),
  ],
);

/** Rascunho de workflow proposto pelo bot do workspace; publicar é sempre um clique de pessoa (GUI-61). */
export const workflowDrafts = pgTable(
  'workflow_drafts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    workflowId: text('workflow_id').references(() => workflows.id),
    baseVersionId: text('base_version_id').references(
      () => workflowVersions.id,
    ),
    name: text('name').notNull(),
    request: text('request').notNull(),
    definition: jsonb('definition').notNull(),
    status: text('status').notNull().default('pending'),
    proposedByAgentId: text('proposed_by_agent_id').references(
      () => agents.id,
      { onDelete: 'set null' },
    ),
    channelId: text('channel_id'),
    publishedVersionId: text('published_version_id'),
    decidedByMemberId: text('decided_by_member_id'),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    index('workflow_drafts_org_status_idx').on(
      table.orgId,
      table.status,
      table.createdAt,
    ),
    check(
      'workflow_drafts_status_check',
      sql`${table.status} in ('pending', 'published', 'discarded')`,
    ),
    check(
      'workflow_drafts_name_length_check',
      sql`char_length(${table.name}) between 1 and 120`,
    ),
    check(
      'workflow_drafts_request_length_check',
      sql`char_length(${table.request}) between 1 and 4000`,
    ),
  ],
);

export const workflowRuns = pgTable(
  'workflow_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id),
    versionId: text('version_id')
      .notNull()
      .references(() => workflowVersions.id),
    status: text('status').notNull(),
    triggerKind: text('trigger_kind').notNull(),
    triggerKey: text('trigger_key'),
    input: jsonb('input').notNull().default({}),
    stepCount: integer('step_count').notNull().default(0),
    errorCode: text('error_code'),
    // GUI-52: execução filha de um passo Subworkflow ou Para cada.
    parentStepId: text('parent_step_id'),
    depth: integer('depth').notNull().default(0),
    itemIndex: integer('item_index'),
    // GUI-53: execução em ensaio.
    rehearsal: boolean('rehearsal').notNull().default(false),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('workflow_runs_parent_item_unique')
      .on(table.parentStepId, table.itemIndex)
      .where(sql`${table.parentStepId} is not null`),
    uniqueIndex('workflow_runs_trigger_key_unique')
      .on(table.workflowId, table.triggerKey)
      .where(sql`${table.triggerKey} is not null`),
    index('workflow_runs_org_workflow_created_index').on(
      table.orgId,
      table.workflowId,
      table.createdAt.desc(),
    ),
    check(
      'workflow_runs_status_check',
      sql`${table.status} in ('running', 'succeeded', 'failed', 'skipped', 'canceled')`,
    ),
    check(
      'workflow_runs_trigger_kind_check',
      sql`${table.triggerKind} in ('manual', 'schedule', 'subworkflow', 'error')`,
    ),
  ],
);

export const workflowRunSteps = pgTable(
  'workflow_run_steps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    runId: text('run_id')
      .notNull()
      .references(() => workflowRuns.id),
    nodeId: text('node_id').notNull(),
    seq: integer('seq').notNull(),
    status: text('status').notNull().default('pending'),
    dedupeKey: text('dedupe_key').notNull(),
    taskId: text('task_id').references(() => tasks.id),
    waitUntil: timestamp('wait_until', { withTimezone: true }),
    waitEvent: text('wait_event'),
    input: jsonb('input'),
    output: jsonb('output'),
    errorCode: text('error_code'),
    attempt: integer('attempt').notNull().default(1),
    createdAt: createdAt(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('workflow_run_steps_dedupe_unique').on(table.dedupeKey),
    uniqueIndex('workflow_run_steps_run_seq_unique').on(table.runId, table.seq),
    index('workflow_run_steps_open_index')
      .on(table.status, table.waitUntil)
      .where(sql`${table.status} in ('pending', 'waiting')`),
    check(
      'workflow_run_steps_status_check',
      sql`${table.status} in ('pending', 'waiting', 'succeeded', 'failed', 'skipped')`,
    ),
  ],
);
/** GUI-46 (spec mcp/01): token pessoal do servidor MCP, por membro, com escopos. Guarda só o hash. */
export const mcpAccessTokens = pgTable(
  'mcp_access_tokens',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopes: text('scopes').array().notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    unique('mcp_access_tokens_hash_unique').on(table.tokenHash),
    foreignKey({
      name: 'mcp_access_tokens_member_org_fk',
      columns: [table.memberId, table.orgId],
      foreignColumns: [members.id, members.orgId],
    }).onDelete('cascade'),
    index('mcp_access_tokens_member_index').on(table.memberId),
  ],
);

/** WhatsApp · fatia 1 (GUI-50): uma instância do provedor (whatsmiau) por org. */
export const whatsappInstances = pgTable(
  'whatsapp_instances',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    instanceName: text('instance_name').notNull(),
    /** Token do webhook, cifrado com `encryptSecret`. */
    webhookSecret: text('webhook_secret').notNull(),
    status: text('status').notNull().default('disconnected'),
    phoneJid: text('phone_jid'),
    profileName: text('profile_name'),
    /** GUI-55 (R6): hora do resumo diário, no fuso da org. */
    digestHour: integer('digest_hour').notNull().default(20),
    /** GUI-62 (R4): prazo de resposta da caixa de atendimento, em minutos. */
    responseSlaMinutes: integer('response_sla_minutes').notNull().default(30),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('whatsapp_instances_org_unique').on(table.orgId),
    unique('whatsapp_instances_name_unique').on(table.instanceName),
    check(
      'whatsapp_instances_digest_hour_check',
      sql`${table.digestHour} between 0 and 23`,
    ),
    check(
      'whatsapp_instances_response_sla_check',
      sql`${table.responseSlaMinutes} between 1 and 10080`,
    ),
    check(
      'whatsapp_instances_provider_check',
      sql`${table.provider} in ('whatsmiau', 'fake')`,
    ),
    check(
      'whatsapp_instances_status_check',
      sql`${table.status} in ('disconnected', 'connecting', 'connected')`,
    ),
  ],
);
export const whatsappContacts = pgTable(
  'whatsapp_contacts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    jid: text('jid').notNull(),
    name: text('name'),
    pushName: text('push_name'),
    /** Memória do contato (GUI-54), editada pelo dono e lida pelo agente. */
    notes: text('notes'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('whatsapp_contacts_org_jid_unique').on(table.orgId, table.jid),
    check(
      'whatsapp_contacts_notes_check',
      sql`${table.notes} is null or char_length(${table.notes}) <= 2000`,
    ),
  ],
);
export const whatsappConversations = pgTable(
  'whatsapp_conversations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    jid: text('jid').notNull(),
    title: text('title'),
    isGroup: boolean('is_group').notNull().default(false),
    unreadCount: integer('unread_count').notNull().default(0),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    lastMessagePreview: text('last_message_preview'),
    /** GUI-54: quem responde a conversa e até onde os agentes chegam. */
    ownerKind: text('owner_kind').notNull().default('none'),
    ownerAgentId: text('owner_agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    agentAccess: text('agent_access').notNull().default('none'),
    replyDueAt: timestamp('reply_due_at', { withTimezone: true }),
    /** GUI-55 (R2): conversa privada nunca vai ao modelo. */
    isPrivate: boolean('is_private').notNull().default(false),
    repliedThrough: timestamp('replied_through', { withTimezone: true }),
    /** GUI-62: caixa de atendimento. Nulo = a conversa nunca entrou na fila. */
    inboxStatus: text('inbox_status'),
    /** GUI-62: ciclo em andamento (`whatsapp_inbox_cycles`), sem FK para não criar ciclo de referências. */
    inboxCycleId: text('inbox_cycle_id'),
    assigneeMemberId: text('assignee_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    responseDueAt: timestamp('response_due_at', { withTimezone: true }),
    slaAlertedAt: timestamp('sla_alerted_at', { withTimezone: true }),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (table) => [
    unique('whatsapp_conversations_org_jid_unique').on(table.orgId, table.jid),
    check(
      'whatsapp_conversations_inbox_status_check',
      sql`${table.inboxStatus} is null or ${table.inboxStatus} in ('open', 'waiting', 'resolved')`,
    ),
    index('whatsapp_conversations_response_due_index')
      .on(table.responseDueAt)
      .where(sql`${table.responseDueAt} is not null`),
    check(
      'whatsapp_conversations_owner_check',
      sql`${table.ownerKind} in ('none', 'me', 'agent') and (${table.ownerKind} = 'agent') = (${table.ownerAgentId} is not null)`,
    ),
    check(
      'whatsapp_conversations_access_check',
      sql`${table.agentAccess} in ('none', 'approval', 'auto')`,
    ),
    index('whatsapp_conversations_reply_due_index').on(table.replyDueAt),
    index('whatsapp_conversations_recent_index').on(
      table.orgId,
      table.lastMessageAt,
    ),
    check(
      'whatsapp_conversations_unread_check',
      sql`${table.unreadCount} >= 0`,
    ),
    check(
      'whatsapp_conversations_preview_check',
      sql`char_length(${table.lastMessagePreview}) <= 200`,
    ),
  ],
);
export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: 'cascade' }),
    providerMessageId: text('provider_message_id').notNull(),
    fromMe: boolean('from_me').notNull(),
    senderJid: text('sender_jid'),
    senderName: text('sender_name'),
    kind: text('kind').notNull(),
    body: text('body').notNull().default(''),
    status: text('status'),
    /** GUI-55 (R4): motivos do classificador (`question`, `complaint`, `deadline`, `quote`). */
    attention: jsonb('attention').$type<string[]>().notNull().default([]),
    /** GUI-56: arquivo da mídia no disco do servidor (`media_key`), baixado pelo provedor. */
    mediaStatus: text('media_status').notNull().default('none'),
    mediaMime: text('media_mime'),
    mediaFileName: text('media_file_name'),
    mediaSize: integer('media_size'),
    mediaKey: text('media_key'),
    mediaAttempts: integer('media_attempts').notNull().default(0),
    /** GUI-56: transcrição local da nota de voz (whisper.cpp). */
    transcript: text('transcript'),
    transcriptStatus: text('transcript_status'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    unique('whatsapp_messages_provider_unique').on(
      table.orgId,
      table.conversationId,
      table.providerMessageId,
    ),
    index('whatsapp_messages_conversation_sent_index').on(
      table.conversationId,
      table.sentAt,
    ),
    check(
      'whatsapp_messages_kind_check',
      sql`${table.kind} in ('text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contact', 'poll', 'reaction', 'other')`,
    ),
    check(
      'whatsapp_messages_status_check',
      sql`${table.status} is null or ${table.status} in ('pending', 'sent', 'delivered', 'read', 'failed')`,
    ),
    check(
      'whatsapp_messages_body_check',
      sql`char_length(${table.body}) <= 8000`,
    ),
    check(
      'whatsapp_messages_media_status_check',
      sql`${table.mediaStatus} in ('none', 'pending', 'stored', 'failed', 'too_large')`,
    ),
    check(
      'whatsapp_messages_transcript_status_check',
      sql`${table.transcriptStatus} is null or ${table.transcriptStatus} in ('pending', 'done', 'failed', 'unavailable')`,
    ),
    check(
      'whatsapp_messages_transcript_check',
      sql`${table.transcript} is null or char_length(${table.transcript}) <= 8000`,
    ),
    index('whatsapp_messages_media_pending_index')
      .on(table.mediaStatus, table.createdAt)
      .where(
        sql`${table.mediaStatus} = 'pending' or ${table.transcriptStatus} = 'pending'`,
      ),
  ],
);

/** GUI-62 (R1): um atendimento, da primeira mensagem do contato até resolver. */
export const whatsappInboxCycles = pgTable(
  'whatsapp_inbox_cycles',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: 'cascade' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    firstResponseAt: timestamp('first_response_at', { withTimezone: true }),
    firstResponseBy: text('first_response_by'),
    memberReplied: boolean('member_replied').notNull().default(false),
    agentReplied: boolean('agent_replied').notNull().default(false),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByMemberId: text('resolved_by_member_id').references(
      () => members.id,
      { onDelete: 'set null' },
    ),
    resolvedByAgentOnly: boolean('resolved_by_agent_only'),
    summary: text('summary'),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'whatsapp_inbox_cycles_first_by_check',
      sql`${table.firstResponseBy} is null or ${table.firstResponseBy} in ('member', 'agent')`,
    ),
    check(
      'whatsapp_inbox_cycles_summary_check',
      sql`${table.summary} is null or char_length(${table.summary}) <= 2000`,
    ),
    index('whatsapp_inbox_cycles_org_resolved_index').on(
      table.orgId,
      table.resolvedAt,
    ),
    index('whatsapp_inbox_cycles_org_opened_index').on(
      table.orgId,
      table.openedAt,
    ),
  ],
);

/** GUI-62 (R5): notas internas; nunca vão ao contato nem ao agente. */
export const whatsappInboxNotes = pgTable(
  'whatsapp_inbox_notes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: 'cascade' }),
    memberId: text('member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      'whatsapp_inbox_notes_body_check',
      sql`char_length(${table.body}) between 1 and 2000`,
    ),
    index('whatsapp_inbox_notes_conversation_index').on(
      table.conversationId,
      table.createdAt,
    ),
  ],
);

/** GUI-54: fila de envios do WhatsApp (dono e agentes), com aprovação e agendamento. */
export const whatsappOutbox = pgTable(
  'whatsapp_outbox',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('text'),
    body: text('body').notNull().default(''),
    status: text('status').notNull(),
    origin: text('origin').notNull(),
    memberId: text('member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    agentId: text('agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    runId: text('run_id').references(() => agentRuns.id, {
      onDelete: 'set null',
    }),
    approvalId: text('approval_id').references(() => approvals.id, {
      onDelete: 'set null',
    }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    providerMessageId: text('provider_message_id'),
    errorCode: text('error_code'),
    /** GUI-56: envio de mídia guardada no disco do servidor. */
    mediaKind: text('media_kind'),
    mediaMime: text('media_mime'),
    mediaFileName: text('media_file_name'),
    mediaSize: integer('media_size'),
    mediaKey: text('media_key'),
    createdAt: createdAt(),
  },
  (table) => [
    index('whatsapp_outbox_due_index').on(table.status, table.scheduledAt),
    index('whatsapp_outbox_sent_index').on(table.orgId, table.sentAt),
    check(
      'whatsapp_outbox_kind_check',
      sql`${table.kind} in ('text', 'read', 'media')`,
    ),
    check(
      'whatsapp_outbox_media_check',
      sql`(${table.kind} = 'media') = (${table.mediaKey} is not null) and (${table.mediaKind} is null or ${table.mediaKind} in ('image', 'video', 'audio', 'document'))`,
    ),
    check(
      'whatsapp_outbox_status_check',
      sql`${table.status} in ('pending_approval', 'scheduled', 'sending', 'sent', 'failed', 'canceled')`,
    ),
    check(
      'whatsapp_outbox_origin_check',
      sql`${table.origin} in ('member', 'agent')`,
    ),
    check(
      'whatsapp_outbox_body_check',
      sql`char_length(${table.body}) <= 4096`,
    ),
  ],
);

/** Conversa entre agentes (passo 12 · 20): tema, participantes na ordem de fala, vez e teto de rodadas. */
export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    startedByAgentId: text('started_by_agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
    startedByRunId: text('started_by_run_id'),
    topic: text('topic').notNull(),
    objective: text('objective'),
    participantAgentIds: jsonb('participant_agent_ids')
      .$type<string[]>()
      .notNull(),
    status: text('status').notNull().default('active'),
    round: integer('round').notNull().default(0),
    maxRounds: integer('max_rounds').notNull().default(10),
    nextAgentId: text('next_agent_id'),
    endedReason: text('ended_reason'),
    /** Mensagem de abertura (âncora da conversa na linha do canal). */
    openingMessageId: text('opening_message_id').references(
      (): AnyPgColumn => messages.id,
      { onDelete: 'set null' },
    ),
    summary: jsonb('summary')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('conversations_channel_status_idx').on(table.channelId, table.status),
    check(
      'conversations_status_check',
      sql`${table.status} in ('active', 'done', 'stopped')`,
    ),
    check(
      'conversations_rounds_check',
      sql`${table.maxRounds} between 2 and 20 and ${table.round} >= 0`,
    ),
  ],
);
/** Nó do grafo da conversa: um turno (fala) de um participante. */
export const conversationTurns = pgTable(
  'conversation_turns',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    agentId: text('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    messageId: text('message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    decision: jsonb('decision')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('conversation_turns_seq_unique').on(
      table.conversationId,
      table.seq,
    ),
    uniqueIndex('conversation_turns_run_unique').on(table.runId),
  ],
);
/** Aresta do grafo da conversa: responde a, passa a vez para, gera tarefa, cita. */
export const conversationEdges = pgTable(
  'conversation_edges',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    fromTurnId: text('from_turn_id')
      .notNull()
      .references(() => conversationTurns.id, { onDelete: 'cascade' }),
    toTurnId: text('to_turn_id').references(() => conversationTurns.id, {
      onDelete: 'cascade',
    }),
    toAgentId: text('to_agent_id'),
    kind: text('kind').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index('conversation_edges_conversation_idx').on(table.conversationId),
    check(
      'conversation_edges_kind_check',
      sql`${table.kind} in ('responds_to', 'passes_turn_to', 'spawns_task', 'cites')`,
    ),
  ],
);

/** Escritas que uma tarefa ou workflow em ensaio teria feito (GUI-53). */
export const rehearsalWrites = pgTable(
  'rehearsal_writes',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    taskId: text('task_id').references(() => tasks.id),
    workflowRunId: text('workflow_run_id').references(() => workflowRuns.id),
    agentRunId: text('agent_run_id'),
    agentId: text('agent_id'),
    source: text('source').notNull(),
    tool: text('tool').notNull(),
    summary: text('summary').notNull(),
    input: jsonb('input').notNull().default({}),
    createdAt: createdAt(),
  },
  (table) => [
    index('rehearsal_writes_task_index').on(table.taskId, table.createdAt),
    index('rehearsal_writes_workflow_run_index').on(
      table.workflowRunId,
      table.createdAt,
    ),
    check(
      'rehearsal_writes_source_check',
      sql`${table.source} in ('tool', 'workflow_node')`,
    ),
  ],
);
