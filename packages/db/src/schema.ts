import { boolean, check, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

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
export const organizations = pgTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const members = pgTable('members', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => user.id),
  role: text('role').notNull(),
  createdAt: createdAt(),
});
export const channels = pgTable('channels', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  createdAt: createdAt(),
});
export const channelMembers = pgTable('channel_members', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  channelId: text('channel_id').notNull().references(() => channels.id),
  memberId: text('member_id').references(() => members.id),
  agentId: text('agent_id'),
  createdAt: createdAt(),
}, (table) => [
  check('channel_members_exactly_one_author_check', sql`num_nonnulls(${table.memberId}, ${table.agentId}) = 1`),
]);
export const machines = pgTable('machines', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  online: boolean('online').notNull().default(false),
  protocolVersion: integer('protocol_version'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  createdAt: createdAt(),
});
export const agents = pgTable('agents', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  handle: text('handle').notNull(),
  instructions: text('instructions').notNull(),
  brain: text('brain').notNull(),
  model: text('model'),
  machineId: text('machine_id').references(() => machines.id),
  avatar: jsonb('avatar'),
  createdAt: createdAt(),
});
export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  channelId: text('channel_id').notNull().references(() => channels.id),
  authorKind: text('author_kind').notNull(),
  authorMemberId: text('author_member_id').references(() => members.id),
  authorAgentId: text('author_agent_id').references(() => agents.id),
  clientId: text('client_id'),
  body: text('body').notNull(),
  hop: integer('hop').notNull(),
  runId: text('run_id'),
  createdAt: createdAt(),
}, (table) => [
  check('messages_author_check', sql`(
    (${table.authorKind} = 'member' and ${table.authorMemberId} is not null and ${table.authorAgentId} is null) or
    (${table.authorKind} = 'agent' and ${table.authorMemberId} is null and ${table.authorAgentId} is not null) or
    (${table.authorKind} = 'system' and ${table.authorMemberId} is null and ${table.authorAgentId} is null)
  )`),
  check('messages_body_check', sql`char_length(${table.body}) between 1 and 20000 and length(btrim(${table.body})) > 0`),
  check('messages_hop_check', sql`${table.hop} >= 0`),
  check('messages_client_id_length_check', sql`${table.clientId} is null or char_length(${table.clientId}) <= 64`),
  index('messages_channel_created_id_index').on(table.channelId, table.createdAt, table.id),
  uniqueIndex('messages_channel_client_id_unique').on(table.channelId, table.clientId).where(sql`${table.clientId} is not null`),
]);
export const agentRuns = pgTable('agent_runs', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  agentId: text('agent_id').notNull().references(() => agents.id),
  channelId: text('channel_id').notNull().references(() => channels.id),
  triggerMessageId: text('trigger_message_id').notNull().references(() => messages.id),
  status: text('status').notNull(),
  hop: integer('hop').notNull(),
  attempts: integer('attempts').notNull().default(0),
  transcript: jsonb('transcript').notNull(),
  brainSessionId: text('brain_session_id'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  unique('agent_runs_trigger_message_agent_unique').on(table.triggerMessageId, table.agentId),
  check('agent_runs_status_check', sql`${table.status} in ('queued', 'running', 'done', 'failed', 'canceled')`),
]);
export const agentRunSteps = pgTable('agent_run_steps', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
  runId: text('run_id').notNull().references(() => agentRuns.id),
  seq: integer('seq').notNull(),
  kind: text('kind').notNull(),
  data: jsonb('data').notNull(),
  createdAt: createdAt(),
}, (table) => [unique('agent_run_steps_run_seq_unique').on(table.runId, table.seq)]);
export const usageRecords = pgTable('usage_records', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull().references(() => organizations.id),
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
});
