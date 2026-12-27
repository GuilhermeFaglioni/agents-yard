import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { isIP } from 'node:net';
import type { Db } from '@agents-yard/db';
import {
  isValidTimeZone,
  newId,
  resolveTimeZone,
  schema,
} from '@agents-yard/db';
import {
  type AgentDmDTO,
  type AgentDTO,
  AttachmentError,
  type AttachmentUpload,
  addAgentGoal,
  approvalToolFields,
  type ChannelDTO,
  connectorCatalog,
  createAuthorizationUrl,
  discoverOAuth,
  EngineError,
  equalOAuthState,
  exchangeAuthorizationCode,
  formatStepSummary,
  GatewayError,
  hashOAuthState,
  listAgentGoals,
  loadAttachment,
  loadCostReport,
  MAX_ATTACHMENTS_BYTES,
  type MemberRef,
  type MessageDTO,
  newOAuthState,
  presetSetup,
  type RunDTO,
  redactActivity,
  removeAgentGoal,
  resumeAgentBudget,
  SEMANTIC_KINDS,
  SemanticEmbedderError,
  type SemanticSourceKind,
  type StepDTO,
  semanticSearch,
  setAgentBudget,
  setOrgBudget,
  type TaskDTO,
  type TaskEdit,
  type TaskEventDTO,
  type TaskRunDTO,
  type TaskRunsDTO,
  type TaskStatus,
  type TeamDTO,
  TeamError,
  TOOL_NAMES,
  updateAgentGoal,
  type WebhookDispatchPayload,
} from '@agents-yard/engine';
import type { FsResult, FsRoot } from '@agents-yard/protocol';
import { parseSkillMarkdown } from '@agents-yard/protocol';
import { createHashEmbedder, type Embedder } from '@agents-yard/providers';
import { parseAvatarConfig } from '@agents-yard/ui/avatar-config';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { canManageAgent } from './agent-permissions';
import type { createAuth } from './auth';
import { healthPayload } from './health';
import type { FileOperation } from './machines/hub';
import { MachineFileError } from './machines/hub';
import {
  mcpPrincipalFrom,
  mcpSessionFor,
  registerMcpRoutes,
} from './mcp-server';
import {
  type ModelRouteDeps,
  registerModelProviderRoutes,
} from './model-provider-routes';
import { loadDecisions, loadMyDay } from './my-day';
import { type PushRouteDeps, registerPushRoutes } from './push/routes';
import type { EventBus, EventReference } from './realtime/events';
import { registerScreenRoutes, type ScreenRouteDeps } from './screen-routes';
import {
  pendingApprovalsFor,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  searchOrg,
} from './search';
import { decryptSecret, encryptSecret, secretNames } from './secrets';
import { createSetupRoutes, type SetupRouteDeps } from './setup-routes';
import { importSkillDirectory, importSkillZip } from './skills/import';
import {
  registerWhatsappRoutes,
  type WhatsappRouteDeps,
} from './whatsapp/routes';
import { registerWorkflowRoutes, type WorkflowEngine } from './workflow-routes';

type Auth = ReturnType<typeof createAuth>;
type Session = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Engine = {
  postMessage: (input: {
    orgId: string;
    channelId: string;
    author: { kind: 'member'; memberId: string };
    body: string;
    clientId?: string;
    attachments?: AttachmentUpload[];
  }) => Promise<{ message: MessageDTO; runs: RunDTO[]; created: boolean }>;
  listAgents: (
    orgId: string,
  ) => Promise<import('@agents-yard/engine').AgentDTO[]>;
  createAgent: (
    orgId: string,
    input: {
      handle: string;
      name: string;
      description?: string;
      instructions: string;
      model?: string | null;
      effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
      tools?: AgentDTO['tools'];
      channelIds?: string[];
    },
  ) => Promise<AgentDTO>;
  updateAgent: (
    orgId: string,
    agentId: string,
    patch: Partial<{
      handle: string;
      name: string;
      description: string;
      instructions: string;
      model: string | null;
      effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
      avatar: unknown | null;
      tools: AgentDTO['tools'];
    }>,
  ) => Promise<AgentDTO>;
  deleteAgent: (
    orgId: string,
    agentId: string,
  ) => Promise<{ affectedChannelIds: string[] }>;
  listTeams: (orgId: string) => Promise<TeamDTO[]>;
  loadTeam: (orgId: string, teamId: string) => Promise<TeamDTO>;
  createTeam: (
    orgId: string,
    input: {
      name: string;
      description?: string;
      avatar?: unknown | null;
      leaderAgentId: string;
      kind?: 'general' | 'dev';
      envInstructions?: string;
      repoUrl?: string | null;
      baseBranch?: string | null;
      gitCredentialCliId?: string | null;
    },
  ) => Promise<TeamDTO>;
  updateTeam: (
    orgId: string,
    teamId: string,
    patch: Partial<{
      name: string;
      description: string;
      avatar: unknown | null;
      leaderAgentId: string;
      envInstructions?: string;
      repoUrl?: string | null;
      baseBranch?: string | null;
      gitCredentialCliId?: string | null;
    }>,
  ) => Promise<TeamDTO>;
  deleteTeam: (orgId: string, teamId: string) => Promise<void>;
  addTeamMember: (
    orgId: string,
    teamId: string,
    agentId: string,
  ) => Promise<TeamDTO>;
  removeTeamMember: (
    orgId: string,
    teamId: string,
    agentId: string,
  ) => Promise<TeamDTO>;
  listChannels: (orgId: string, memberId: string) => Promise<ChannelDTO[]>;
  listAgentDms: (orgId: string, agentId: string) => Promise<AgentDmDTO[]>;
  openDm: (
    orgId: string,
    memberId: string,
    ref: { kind: 'agent' | 'member'; id: string },
  ) => Promise<{ channel: ChannelDTO; created: boolean }>;
  markChannelRead: (
    orgId: string,
    channelId: string,
    memberId: string,
    messageId: string,
  ) => Promise<number>;
  loadChannel: (orgId: string, channelId: string) => Promise<ChannelDTO>;
  createChannel: (
    orgId: string,
    memberId: string,
    input: { name: string; topic?: string },
  ) => Promise<ChannelDTO>;
  deleteChannel: (orgId: string, channelId: string) => Promise<void>;
  listAgentCollections: (
    orgId: string,
    agentId: string,
  ) => Promise<{ id: string; name: string; fields: unknown[] }[]>;
  listAgentRecords: (
    orgId: string,
    agentId: string,
    collection: string,
    limit: number,
  ) => Promise<unknown[]>;
  deleteAgentRecord: (
    orgId: string,
    agentId: string,
    recordId: string,
  ) => Promise<{ id: string }>;
  updateChannel: (
    orgId: string,
    channelId: string,
    patch: {
      topic?: string;
      chiefAgentId?: string | null;
      agentsAlwaysReply?: boolean;
    },
  ) => Promise<ChannelDTO>;
  listChannelMembers: (channelId: string) => Promise<MemberRef[]>;
  addChannelMember: (
    orgId: string,
    channelId: string,
    ref: { kind: 'agent' | 'member'; id: string },
  ) => Promise<void>;
  removeChannelMember: (
    channelId: string,
    kind: 'agent' | 'member',
    id: string,
  ) => Promise<{ chiefCleared: boolean }>;
  loadMessage: (id: string) => Promise<MessageDTO>;
  loadRun: (id: string) => Promise<RunDTO>;
  createTask: (input: {
    orgId: string;
    channelId?: string;
    originChannelId?: string;
    originMessageId?: string;
    author:
      | { kind: 'member'; memberId: string }
      | { kind: 'agent'; agentId: string };
    title: string;
    description?: string;
    criteria: string[];
    assignee?: { kind: 'agent' | 'team' | 'member'; id: string };
    assigneeAgentId?: string;
    verifierAgentId?: string;
    sourceMessageId?: string;
    parentTaskId?: string;
    subtasks?: {
      title: string;
      assignee: { kind: 'agent' | 'team' | 'member'; id: string };
      criteria?: string[];
    }[];
    dueAt?: Date | null;
    reminderOffsetMinutes?: number;
    followUp?: 'live' | 'checkups' | 'result_only';
    followUpInterval?: 5 | 15 | 30 | 60;
    channelDisplay?: 'running' | 'done' | 'message' | 'hidden';
    originKind?: 'manual' | 'routine' | 'webhook' | 'app_event' | 'agent';
    originId?: string | null;
    routineRunId?: string;
    eventDepth?: number;
    eventContext?: string;
  }) => Promise<TaskDTO>;
  createRoutine: (
    input: import('@agents-yard/engine').RoutineCreate,
  ) => Promise<typeof schema.routines.$inferSelect>;
  enqueueWebhookDispatch: (
    tx: Tx,
    payload: WebhookDispatchPayload,
  ) => Promise<void>;
  dispatchWebhookDelivery: (payload: WebhookDispatchPayload) => Promise<void>;
  listRoutines: (
    orgId: string,
  ) => Promise<(typeof schema.routines.$inferSelect)[]>;
  updateRoutine: (
    orgId: string,
    routineId: string,
    patch: Partial<
      Pick<
        import('@agents-yard/engine').RoutineCreate,
        | 'name'
        | 'cronExpression'
        | 'destinationChannelId'
        | 'taskTitle'
        | 'taskDescription'
        | 'taskCriteria'
        | 'assignee'
        | 'followUp'
        | 'followUpInterval'
        | 'dailyLimit'
        | 'eventFilter'
      >
    >,
  ) => Promise<typeof schema.routines.$inferSelect | undefined>;
  pauseRoutine: (
    orgId: string,
    routineId: string,
  ) => Promise<typeof schema.routines.$inferSelect>;
  resumeRoutine: (
    orgId: string,
    routineId: string,
  ) => Promise<typeof schema.routines.$inferSelect>;
  deleteRoutine: (
    orgId: string,
    routineId: string,
  ) => Promise<typeof schema.routines.$inferSelect>;
  runRoutineNow: (orgId: string, routineId: string) => Promise<unknown>;
  listTasks: (input: {
    orgId: string;
    channelId?: string;
    memberId?: string;
    status?: TaskStatus;
    mineMemberId?: string;
    assigneeKind?: 'agent' | 'team' | 'member';
    assigneeId?: string;
    parentTaskId?: string;
    includeSubtasks?: boolean;
  }) => Promise<TaskDTO[]>;
  loadTask: (orgId: string, taskId: string) => Promise<TaskDTO>;
  loadTaskActivity: (
    orgId: string,
    taskId: string,
  ) => Promise<{ messages: MessageDTO[]; runs: RunDTO[] }>;
  loadTaskTreeRuns: (
    orgId: string,
    taskId: string,
  ) => Promise<{ rootTaskId: string; runs: RunDTO[] }>;
  loadTaskEvents: (orgId: string, taskId: string) => Promise<TaskEventDTO[]>;
  loadTaskEvent: (
    orgId: string,
    taskId: string,
    eventId: string,
  ) => Promise<TaskEventDTO>;
  commentOnTask: (input: {
    orgId: string;
    taskId: string;
    memberId: string;
    body: string;
  }) => Promise<TaskDTO>;
  retryRun: (
    runId: string,
    actor?: { memberId: string | null },
  ) => Promise<
    | { ok: true }
    | {
        ok: false;
        code:
          | 'not_found'
          | 'not_failed'
          | 'task_run'
          | 'task_not_blocked'
          | 'parent_not_waiting';
      }
  >;
  resumeTask: (input: {
    orgId: string;
    taskId: string;
    actor: { kind: 'member'; id: string };
    note: string;
  }) => Promise<TaskDTO>;
  listConversations: (
    orgId: string,
    channelId: string,
    limit?: number,
  ) => Promise<import('@agents-yard/engine').ConversationDTO[]>;
  stopConversation: (input: {
    orgId: string;
    conversationId: string;
  }) => Promise<
    | {
        ok: true;
        conversation: import('@agents-yard/engine').ConversationDTO;
      }
    | { ok: false; code: 'not_found' | 'not_active' }
  >;
  cancelTask: (input: {
    orgId: string;
    taskId: string;
    memberId: string;
  }) => Promise<TaskDTO>;
  completeHumanTask?: (input: {
    orgId: string;
    taskId: string;
    memberId: string;
    summary: string;
    evidence: { criterionId: string; text: string }[];
  }) => Promise<TaskDTO>;
  reviewTask?: (input: {
    orgId: string;
    taskId: string;
    memberId: string;
    summary: string;
    evidence: { criterionId: string; text: string }[];
  }) => Promise<TaskDTO>;
  editTask: (input: {
    orgId: string;
    taskId: string;
    memberId: string;
    patch: TaskEdit;
  }) => Promise<TaskDTO>;
  gateway?: {
    decideApproval(input: {
      orgId: string;
      approvalId: string;
      memberId: string;
      decision: 'approve' | 'deny';
      rememberRule?: string;
    }): Promise<unknown>;
    answerQuestion(input: {
      orgId: string;
      questionId: string;
      memberId: string;
      answer: string;
    }): Promise<unknown>;
  };
} & WorkflowEngine;

const messageInput = z.object({
  body: z.string().trim().min(1).max(20_000),
  clientId: z.string().min(1).max(64).optional(),
});
/** Passo 15 · 03: com anexos, o texto pode ser vazio. */
const messageFormInput = messageInput.extend({
  body: z.string().trim().max(20_000).default(''),
});
const effortInput = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
const toolsInput = z
  .array(z.enum(TOOL_NAMES))
  .max(8)
  .refine((items) => new Set(items).size === items.length);
const goalInput = z.object({ text: z.string() }).strict();
/** Passo 12 · 14: orçamento mensal do agente (`null` remove; limites validados no engine). */
const budgetInput = z
  .object({
    monthlyBudgetUsd: z.number().nullable(),
    alertPercent: z.number().optional(),
    // Passo 12 · 20: modo, modelo de reserva e limite por execução (validados no engine → invalid_budget).
    mode: z.string().optional(),
    fallbackModel: z.string().nullable().optional(),
    runBudgetUsd: z.number().nullable().optional(),
  })
  .strict();
const orgBudgetInput = z
  .object({ monthlyBudgetUsd: z.number().nullable() })
  .strict();
const COST_PERIODS = ['month', 'last_month', '7d', '30d'] as const;
const goalPatchInput = z
  .object({
    text: z.string().optional(),
    status: z.enum(['active', 'done']).optional(),
    progress: z.number().int().min(0).max(100).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.text !== undefined ||
      value.status !== undefined ||
      value.progress !== undefined,
  );
const memoryInput = z
  .object({ memory: z.string() })
  .strict()
  .refine(({ memory }) => Array.from(memory).length <= 8000);
const agentCreateInput = z
  .object({
    handle: z.string().regex(/^[a-z0-9_]{2,32}$/),
    name: z.string().trim().min(1).max(80),
    description: z.string().max(280).optional(),
    instructions: z.string().max(20_000),
    model: z.string().max(200).nullable().optional(),
    modelProviderMode: z.enum(['default', 'machine', 'provider']).optional(),
    modelProviderId: z.string().min(1).nullable().optional(),
    effort: effortInput.nullable().optional(),
    tools: toolsInput.optional(),
    defaultFollowUp: z.enum(['live', 'checkups', 'result_only']).optional(),
    defaultFollowUpInterval: z
      .union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
      .optional(),
    channelIds: z.array(z.string().min(1)).optional(),
  })
  .strict();
const agentPatchInput = z
  .object({
    handle: z
      .string()
      .regex(/^[a-z0-9_]{2,32}$/)
      .optional(),
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(280).optional(),
    instructions: z.string().max(20_000).optional(),
    model: z.string().max(200).nullable().optional(),
    modelProviderMode: z.enum(['default', 'machine', 'provider']).optional(),
    modelProviderId: z.string().min(1).nullable().optional(),
    effort: effortInput.nullable().optional(),
    avatar: z.unknown().nullable().optional(),
    tools: toolsInput.optional(),
    defaultFollowUp: z.enum(['live', 'checkups', 'result_only']).optional(),
    defaultFollowUpInterval: z
      .union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
      .optional(),
    yolo: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);
const channelCreateInput = z
  .object({
    name: z.string().regex(/^[a-z0-9-]{1,80}$/),
    topic: z.string().max(280).optional(),
  })
  .strict();
const channelPatchInput = z
  .object({
    topic: z.string().max(280).optional(),
    chiefAgentId: z.string().min(1).nullable().optional(),
    agentsAlwaysReply: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);
const channelMemberInput = z
  .object({ kind: z.enum(['agent', 'member']), id: z.string().min(1) })
  .strict();
const dmInput = z
  .object({ kind: z.enum(['agent', 'member']), id: z.string().min(1) })
  .strict();
const channelReadInput = z.object({ messageId: z.string().min(1) }).strict();
const gitBranchInput = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (ref) =>
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) &&
      !ref.includes('..') &&
      !ref.includes('//') &&
      !ref.includes('@{') &&
      !ref.endsWith('/') &&
      !ref.endsWith('.') &&
      !ref.endsWith('.lock') &&
      !ref
        .split('/')
        .some((part) => part.startsWith('.') || part.endsWith('.lock')),
  );
const gitRepoUrlInput = z
  .string()
  .url()
  .refine((raw) => {
    try {
      const parsed = new URL(raw);
      return (
        ['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol) &&
        !!parsed.hostname &&
        !parsed.hostname.startsWith('-') &&
        !parsed.password &&
        (!parsed.username ||
          (parsed.protocol === 'ssh:' && parsed.username === 'git'))
      );
    } catch {
      return false;
    }
  });
const teamCreateInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().max(280).optional(),
    avatar: z.unknown().nullable().optional(),
    leaderAgentId: z.string().min(1),
    kind: z.enum(['general', 'dev']).optional(),
    envInstructions: z.string().max(8000).optional(),
    repoUrl: gitRepoUrlInput.nullable().optional(),
    baseBranch: gitBranchInput.nullable().optional(),
    gitCredentialCliId: z.string().min(1).nullable().optional(),
  })
  .strict();
const teamPatchInput = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(280).optional(),
    avatar: z.unknown().nullable().optional(),
    leaderAgentId: z.string().min(1).optional(),
    envInstructions: z.string().max(8000).optional(),
    repoUrl: gitRepoUrlInput.nullable().optional(),
    baseBranch: gitBranchInput.nullable().optional(),
    gitCredentialCliId: z.string().min(1).nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);
const taskStatusInput = z.enum([
  'open',
  'in_progress',
  'in_review',
  'done',
  'blocked',
  'canceled',
]);
const taskCreateInput = z
  .object({
    title: z.string(),
    dueAt: z.string().datetime().nullable().optional(),
    reminderOffsetMinutes: z.number().int().min(1).max(10080).optional(),
    followUp: z.enum(['live', 'checkups', 'result_only']).optional(),
    followUpInterval: z
      .union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
      .optional(),
    channelDisplay: z.enum(['running', 'done', 'message', 'hidden']).optional(),
    description: z.string().optional(),
    criteria: z.array(z.string()),
    assignee: z
      .object({
        kind: z.enum(['agent', 'team', 'member']),
        id: z.string().min(1),
      })
      .strict(),
    verifierAgentId: z.string().min(1).optional(),
    originChannelId: z.string().min(1).optional(),
    originMessageId: z.string().min(1).optional(),
    parentTaskId: z.string().min(1).optional(),
    rehearsal: z.boolean().optional(),
    subtasks: z
      .array(
        z
          .object({
            title: z.string(),
            assignee: z
              .object({
                kind: z.enum(['agent', 'team', 'member']),
                id: z.string().min(1),
              })
              .strict(),
            criteria: z.array(z.string()).optional(),
          })
          .strict(),
      )
      .max(9)
      .optional(),
  })
  .strict();
const taskCommentInput = z.object({ body: z.string() }).strict();
const taskResumeInput = z.object({ note: z.string().max(4000) }).strict();
const taskSubmissionInput = z
  .object({
    summary: z.string(),
    evidence: z.array(
      z.object({ criterionId: z.string().min(1), text: z.string() }).strict(),
    ),
  })
  .strict();
const taskEditInput = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    dueAt: z.string().datetime().nullable().optional(),
    reminderOffsetMinutes: z.number().int().min(1).max(10080).optional(),
    description: z.string().max(20_000).optional(),
    criteria: z
      .array(
        z
          .object({ id: z.string().min(1).optional(), text: z.string() })
          .strict(),
      )
      .min(1)
      .max(20)
      .optional(),
    followUp: z.enum(['live', 'checkups', 'result_only']).optional(),
    followUpInterval: z
      .union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
      .optional(),
    channelDisplay: z.enum(['running', 'done', 'message', 'hidden']).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);
const routineEventFilterInput = z
  .object({
    events: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
    teamId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
    assigneeId: z.string().min(1).optional(),
    channelId: z.string().min(1).optional(),
    keyword: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
const orgSettingsPatchInput = z
  .object({ timezone: z.string().refine(isValidTimeZone) })
  .strict();
const routineCreateInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    owner: z
      .object({ kind: z.enum(['agent', 'team']), id: z.string().min(1) })
      .strict(),
    scheduleKind: z.enum(['cron', 'webhook', 'app_event']),
    cronExpression: z.string().max(120).nullable().optional(),
    destinationChannelId: z.string().min(1).nullable().optional(),
    taskTitle: z.string().trim().min(1).max(200),
    taskDescription: z.string().max(20_000).optional(),
    taskCriteria: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
    assignee: z
      .object({ kind: z.enum(['agent', 'team']), id: z.string().min(1) })
      .strict(),
    followUp: z.enum(['live', 'checkups', 'result_only']).optional(),
    followUpInterval: z
      .union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
      .optional(),
    channelDisplay: z.enum(['running', 'done', 'message', 'hidden']).optional(),
    dailyLimit: z.number().int().min(1).max(1000).optional(),
    eventFilter: routineEventFilterInput.optional(),
  })
  .strict();
const routinePatchInput = routineCreateInput
  .partial()
  .omit({ owner: true, scheduleKind: true })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0);
const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];
type WebhookBodyRead =
  | { bytes: Uint8Array; tooLarge: false }
  | { bytes: null; tooLarge: true };
async function readWebhookBody(request: Request): Promise<WebhookBodyRead> {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BODY_BYTES)
    return { bytes: null, tooLarge: true };
  const reader = request.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), tooLarge: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_WEBHOOK_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return { bytes: null, tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, tooLarge: false };
}
function equalSecret(candidate: string, expected: string) {
  return timingSafeEqual(
    createHash('sha256').update(candidate, 'utf8').digest(),
    createHash('sha256').update(expected, 'utf8').digest(),
  );
}
function validWebhookHmac(
  header: string | undefined,
  rawBody: Uint8Array,
  secret: string,
) {
  const match = header?.match(/^sha256=([a-f\d]{64})$/i);
  if (!match?.[1]) return false;
  const provided = Buffer.from(match[1], 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}
function eventNameFromWebhook(headers: Headers, payload: unknown) {
  const githubEvent = headers.get('x-github-event')?.trim();
  const yardEvent = headers.get('x-yard-event')?.trim();
  const base = githubEvent || yardEvent;
  if (!base) return null;
  const action =
    payload &&
    typeof payload === 'object' &&
    'action' in payload &&
    typeof payload.action === 'string'
      ? payload.action.trim()
      : '';
  return action ? `${base}.${action}` : base;
}
function webhookClientIp(socketIp: string | undefined, headers: Headers) {
  const peerIp = socketIp?.trim() || 'unknown';
  const trustedProxies = (process.env.TRUSTED_PROXY ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  let ip = peerIp;
  if (trustedProxies.includes(peerIp)) {
    const forwarded = headers.get('x-forwarded-for')?.split(',') ?? [];
    for (const value of forwarded.reverse()) {
      const candidate = value.trim();
      if (
        !candidate ||
        isIP(candidate) === 0 ||
        trustedProxies.includes(candidate)
      )
        continue;
      ip = candidate;
      break;
    }
  }
  return createHash('sha256').update(ip.slice(0, 255), 'utf8').digest('hex');
}
async function insertWebhookDelivery(
  tx: DbTx,
  delivery: typeof schema.webhookDeliveries.$inferInsert,
) {
  await tx.insert(schema.webhookDeliveries).values(delivery);
  // Retention: at most 50 finished rows per routine; queued (not yet processed) deliveries are never deleted.
  await tx.execute(sql`delete from webhook_deliveries
    where routine_id = ${delivery.routineId} and status <> 'queued' and id not in (
      select id from webhook_deliveries where routine_id = ${delivery.routineId} and status <> 'queued'
      order by received_at desc, id desc limit 50
    )`);
}
function safeRoutineDto(routine: typeof schema.routines.$inferSelect) {
  const { secretCiphertext, ...dto } = routine;
  void secretCiphertext;
  return dto;
}
async function consumeWebhookRequest(
  db: Db,
  routine: typeof schema.routines.$inferSelect,
  ipHash: string,
  now: Date,
) {
  const windowStartedAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  return db.transaction(async (tx) => {
    const [blocked] = await tx
      .select({ blockedUntil: schema.webhookRateLimits.blockedUntil })
      .from(schema.webhookRateLimits)
      .where(
        and(
          eq(schema.webhookRateLimits.limiterKind, 'ip_rejections'),
          eq(schema.webhookRateLimits.bucketKey, `${routine.id}:${ipHash}`),
          sql`${schema.webhookRateLimits.blockedUntil} > ${now}`,
        ),
      )
      .orderBy(desc(schema.webhookRateLimits.windowStartedAt))
      .limit(1);
    if (blocked?.blockedUntil)
      return { blockedUntil: blocked.blockedUntil, count: 0 };
    const [bucket] = await tx
      .insert(schema.webhookRateLimits)
      .values({
        id: newId(),
        orgId: routine.orgId,
        routineId: routine.id,
        limiterKind: 'routine_requests',
        bucketKey: routine.id,
        windowStartedAt,
        requestCount: 1,
      })
      .onConflictDoUpdate({
        target: [
          schema.webhookRateLimits.limiterKind,
          schema.webhookRateLimits.bucketKey,
          schema.webhookRateLimits.windowStartedAt,
        ],
        set: {
          requestCount: sql`${schema.webhookRateLimits.requestCount} + 1`,
        },
      })
      .returning({ requestCount: schema.webhookRateLimits.requestCount });
    return { blockedUntil: null, count: bucket?.requestCount ?? 0 };
  });
}
async function incrementWebhookIpRejections(
  tx: DbTx,
  orgId: string,
  routineId: string,
  ipHash: string,
  now: Date,
) {
  const windowStartedAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  await tx
    .insert(schema.webhookRateLimits)
    .values({
      id: newId(),
      orgId,
      routineId,
      limiterKind: 'ip_rejections',
      bucketKey: `${routineId}:${ipHash}`,
      windowStartedAt,
      requestCount: 1,
    })
    .onConflictDoUpdate({
      target: [
        schema.webhookRateLimits.limiterKind,
        schema.webhookRateLimits.bucketKey,
        schema.webhookRateLimits.windowStartedAt,
      ],
      set: {
        requestCount: sql`${schema.webhookRateLimits.requestCount} + 1`,
        blockedUntil: sql`case when ${schema.webhookRateLimits.requestCount} + 1 >= 10 then coalesce(${schema.webhookRateLimits.blockedUntil}, ${now}::timestamptz + interval '15 minutes') else ${schema.webhookRateLimits.blockedUntil} end`,
      },
    });
}
const skillScope = z.enum(['workspace', 'teams', 'agents']);
const skillSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const skillCreateInput = z
  .object({
    name: z.string().trim().min(1).max(200).regex(skillSlug).optional(),
    whenToUse: z.string().trim().min(1).max(2000).optional(),
    instructionsMarkdown: z.string().max(100_000).optional(),
    scope: skillScope,
    teamIds: z.array(z.string().min(1)).optional(),
    agentIds: z.array(z.string().min(1)).optional(),
    skillMarkdown: z.string().max(100_000).optional(),
  })
  .strict();
const skillPatchInput = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    whenToUse: z.string().trim().min(1).max(2000).optional(),
    instructionsMarkdown: z.string().max(100_000).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const skillTargetsInput = z
  .object({
    scope: skillScope,
    teamIds: z.array(z.string().min(1)),
    agentIds: z.array(z.string().min(1)),
  })
  .strict();
const skillFileInput = z
  .object({
    name: z.string().min(1).max(1024),
    contentBase64: z.string().max(13_981_016),
  })
  .strict();
const ruleTextInput = z
  .string()
  .refine((text) => !/[\p{Cc}\p{Cf}]/u.test(text), {
    message: 'Rule text cannot contain control or format characters',
  })
  .trim()
  .min(1)
  .refine((text) => Array.from(text).length <= 500, {
    message: 'Rule text must be at most 500 characters',
  });

async function cleanupDeletedAgentScreens(
  screen: ScreenRouteDeps,
  db: Db,
  orgId: string,
  agentId: string,
  machineId: string | null,
) {
  const { service, hub, gateway } = screen;
  // `screen.stop` e o relay saem do `onEnded` do serviço.
  await service.endAgentSessions(
    orgId,
    agentId,
    ['browser', 'desktop'],
    'disabled',
  );
  const pending = await db
    .select({ runId: schema.approvals.runId })
    .from(schema.approvals)
    .where(
      and(
        eq(schema.approvals.orgId, orgId),
        eq(schema.approvals.agentId, agentId),
        eq(schema.approvals.status, 'pending'),
        inArray(schema.approvals.toolName, [
          'desktop_session',
          'desktop_dangerous',
        ]),
      ),
    );
  for (const runId of new Set(pending.map((p) => p.runId)))
    await gateway.denyScreenApprovals(orgId, runId, 'disabled');
  if (!machineId) return;
  const result = await hub.deleteBrowserProfile(machineId, agentId);
  if (!result.ok && screen.rememberProfileDeletion)
    await screen.rememberProfileDeletion(orgId, machineId, agentId);
}

/** Passo 12 · 05: turnos da run para "Ver log", sem o prompt (instruções e memória do agente). */
const RUN_LOG_MAX = 2000;
const cutLog = (value: string) =>
  value.length > RUN_LOG_MAX ? `${value.slice(0, RUN_LOG_MAX)}…` : value;
function runLogTranscript(raw: unknown) {
  const turns = (raw as { turns?: unknown } | null)?.turns;
  if (!Array.isArray(turns)) return [];
  return turns.map((turn: Record<string, unknown>) => {
    const events = Array.isArray(turn.events)
      ? (turn.events as Record<string, unknown>[])
      : [];
    const results = new Map<string, Record<string, unknown>>();
    for (const event of events)
      if (event.type === 'tool_result' && typeof event.toolUseId === 'string')
        results.set(event.toolUseId, event);
    return {
      attempt: typeof turn.attempt === 'number' ? turn.attempt : 0,
      endedAt: typeof turn.endedAt === 'string' ? turn.endedAt : null,
      text: events
        .filter((event) => event.type === 'text_delta')
        .map((event) => String(event.text ?? ''))
        .join(''),
      tools: events
        .filter((event) => event.type === 'tool_call')
        .map((event) => {
          const result = results.get(String(event.toolUseId));
          return {
            name: String(event.name ?? ''),
            input: cutLog(JSON.stringify(event.input ?? null)),
            ok: result ? result.ok === true : null,
            output: result ? cutLog(String(result.output ?? '')) : null,
          };
        }),
    };
  });
}

export function createApp({
  db,
  auth,
  engine,
  eventBus,
  fileOperation,
  cliCheck,
  screen,
  push,
  whatsapp,
  setup,
  trustedOrigins,
  embedder,
  models,
}: {
  screen?: ScreenRouteDeps;
  /** Notificações push (spec passo-12/16); sem isso as rotas não existem. */
  push?: PushRouteDeps;
  /** WhatsApp local (GUI-50); sem isso as rotas respondem `unconfigured`. */
  whatsapp?: WhatsappRouteDeps;
  /** Primeiro acesso (passo 15 · 05). */
  setup?: Omit<SetupRouteDeps, 'db' | 'trustedOrigins'>;
  db: Db;
  auth: Auth;
  engine: Engine;
  eventBus?: Pick<EventBus, 'publish'>;
  fileOperation?: (
    orgId: string,
    operation: FileOperation,
  ) => Promise<FsResult>;
  cliCheck?: (
    machineId: string,
    command: string,
  ) => Promise<'installed' | 'missing' | null>;
  trustedOrigins: string[];
  /** Embedder da busca semântica (GUI-31); padrão: hash local. */
  embedder?: Embedder;
  /** Provedores de IA (passo 15 · 02). */
  models?: ModelRouteDeps;
}) {
  const semanticEmbedder = embedder ?? createHashEmbedder();
  const app = new Hono<{
    Bindings: { requestIP?: string };
    Variables: { session: Session };
  }>();
  const publishTeamEvent = async (event: EventReference) => {
    try {
      await eventBus?.publish(event);
    } catch (error) {
      console.error('post-commit realtime publish failed', {
        eventType: event.type,
        error,
      });
    }
  };
  const publishWebhookDelivery = (
    orgId: string,
    routineId: string,
    deliveryId: string,
    status: string,
  ) =>
    publishTeamEvent({
      type: 'webhook.delivery',
      orgId,
      routineId,
      deliveryId,
      status,
    });
  const publishRoutineUpdated = (orgId: string, routineId: string) =>
    publishTeamEvent({ type: 'routine.updated', orgId, routineId });
  app.post('/hooks/:routineId', async (c) => {
    const routineId = c.req.param('routineId');
    const [routine] = await db
      .select()
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.enabled, true),
          eq(schema.routines.scheduleKind, 'webhook'),
          isNull(schema.routines.deletedAt),
        ),
      );
    if (!routine)
      return c.json(
        { error: { code: 'not_found', message: 'Webhook not found' } },
        404,
      );
    const now = new Date();
    const ipHash = webhookClientIp(c.env?.requestIP, c.req.raw.headers);
    const requestSlot = await consumeWebhookRequest(db, routine, ipHash, now);
    const recordRejected = async (
      status: number,
      errorCode: string,
      payloadSha256: string | null,
      eventName: string | null,
      countIpRejection = true,
    ) => {
      const deliveryId = newId();
      await db.transaction(async (tx) => {
        await insertWebhookDelivery(tx, {
          id: deliveryId,
          orgId: routine.orgId,
          routineId,
          receivedAt: now,
          eventName,
          status: 'rejected',
          httpStatus: status,
          payloadSha256,
          errorCode,
        });
        if (countIpRejection)
          await incrementWebhookIpRejections(
            tx,
            routine.orgId,
            routine.id,
            ipHash,
            now,
          );
      });
      await publishWebhookDelivery(
        routine.orgId,
        routineId,
        deliveryId,
        'rejected',
      );
    };
    if (requestSlot.blockedUntil) {
      const retryAfter = Math.max(
        1,
        Math.ceil((requestSlot.blockedUntil.getTime() - now.getTime()) / 1000),
      );
      c.header('Retry-After', String(retryAfter));
      return c.json(
        {
          error: {
            code: 'rate_limited',
            message: 'Webhook requests are temporarily blocked',
          },
        },
        429,
      );
    }
    if (requestSlot.count > 60) {
      const retryAfter = Math.max(
        1,
        60 - Math.floor((now.getTime() % 60_000) / 1000),
      );
      await recordRejected(429, 'webhook_rate_limit', null, null);
      c.header('Retry-After', String(retryAfter));
      return c.json(
        {
          error: {
            code: 'rate_limited',
            message: 'Webhook request limit exceeded',
          },
        },
        429,
      );
    }
    const contentType = c.req
      .header('content-type')
      ?.split(';', 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      await recordRejected(415, 'unsupported_media_type', null, null);
      return c.json(
        {
          error: {
            code: 'unsupported_media_type',
            message: 'Expected application/json',
          },
        },
        415,
      );
    }
    const bodyRead = await readWebhookBody(c.req.raw);
    if (bodyRead.tooLarge) {
      await recordRejected(413, 'payload_too_large', null, null);
      return c.json(
        {
          error: {
            code: 'payload_too_large',
            message: 'Webhook body exceeds 256 KiB',
          },
        },
        413,
      );
    }
    const rawBody = bodyRead.bytes;
    const payloadSha256 = createHash('sha256').update(rawBody).digest('hex');
    if (!routine.secretCiphertext) {
      await recordRejected(401, 'invalid_signature', payloadSha256, null);
      return c.json(
        {
          error: {
            code: 'unauthorized',
            message: 'Webhook authentication failed',
          },
        },
        401,
      );
    }
    let secret: string;
    try {
      secret = decryptSecret<string>(
        routine.secretCiphertext,
        process.env.SECRETS_KEY,
        {
          orgId: routine.orgId,
          table: 'routines',
          recordId: routine.id,
          field: 'secret_ciphertext',
        },
      );
    } catch {
      await recordRejected(
        503,
        'secret_unavailable',
        payloadSha256,
        null,
        false,
      );
      return c.json(
        {
          error: {
            code: 'webhook_unavailable',
            message: 'Webhook authentication is temporarily unavailable',
          },
        },
        503,
      );
    }
    const authorization = c.req.header('authorization') ?? '';
    const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
    const authenticated =
      validWebhookHmac(c.req.header('x-hub-signature-256'), rawBody, secret) ||
      validWebhookHmac(c.req.header('x-yard-signature'), rawBody, secret) ||
      (bearer !== undefined && equalSecret(bearer, secret));
    if (!authenticated) {
      await recordRejected(401, 'invalid_signature', payloadSha256, null);
      return c.json(
        {
          error: {
            code: 'unauthorized',
            message: 'Webhook authentication failed',
          },
        },
        401,
      );
    }
    let payload: unknown;
    let bodyText: string;
    try {
      bodyText = new TextDecoder('utf-8', { fatal: true }).decode(rawBody);
      payload = JSON.parse(bodyText);
    } catch {
      await recordRejected(400, 'invalid_json', payloadSha256, null);
      return c.json(
        {
          error: {
            code: 'invalid_json',
            message: 'Webhook body must be valid JSON',
          },
        },
        400,
      );
    }
    if (c.req.header('x-github-event')?.trim().toLowerCase() === 'ping')
      return c.json({ ok: true }, 200);
    const eventName = eventNameFromWebhook(c.req.raw.headers, payload);
    const providerDeliveryId = c.req.header('x-github-delivery')?.trim();
    if (providerDeliveryId && providerDeliveryId.length > 200) {
      await recordRejected(
        400,
        'invalid_delivery_id',
        payloadSha256,
        eventName,
      );
      return c.json(
        {
          error: {
            code: 'invalid_delivery_id',
            message: 'X-GitHub-Delivery must be at most 200 characters',
          },
        },
        400,
      );
    }
    const eventFilter = routine.eventFilter ?? {};
    if (
      eventFilter.events?.length &&
      (!eventName || !eventFilter.events.includes(eventName))
    ) {
      const filteredId = newId();
      await db.transaction((tx) =>
        insertWebhookDelivery(tx, {
          id: filteredId,
          orgId: routine.orgId,
          routineId,
          receivedAt: now,
          eventName,
          status: 'rejected',
          httpStatus: 202,
          payloadSha256,
          errorCode: 'event_filter',
        }),
      );
      await publishWebhookDelivery(
        routine.orgId,
        routineId,
        filteredId,
        'rejected',
      );
      return c.json({ accepted: true, filtered: true }, 202);
    }

    const deliveryId = providerDeliveryId
      ? createHash('sha256')
          .update(`${routineId}:${providerDeliveryId}`)
          .digest('hex')
      : newId();
    const reservation = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(schema.routines)
        .where(
          and(
            eq(schema.routines.id, routineId),
            eq(schema.routines.orgId, routine.orgId),
            eq(schema.routines.enabled, true),
            eq(schema.routines.scheduleKind, 'webhook'),
            isNull(schema.routines.deletedAt),
          ),
        )
        .for('update');
      if (!locked) return null;
      const [existingDelivery] = await tx
        .select()
        .from(schema.webhookDeliveries)
        .where(
          and(
            eq(schema.webhookDeliveries.id, deliveryId),
            eq(schema.webhookDeliveries.routineId, routineId),
          ),
        );
      if (existingDelivery && existingDelivery.payloadSha256 !== payloadSha256)
        return { kind: 'conflict' as const };
      const [existingRun] = await tx
        .select()
        .from(schema.routineRuns)
        .where(
          and(
            eq(schema.routineRuns.routineId, routineId),
            eq(schema.routineRuns.sourceEventId, deliveryId),
          ),
        );
      if (existingRun && existingRun.payloadSha256 !== payloadSha256)
        return { kind: 'conflict' as const };
      const duplicateSince = new Date(now.getTime() - 24 * 60 * 60_000);
      const [duplicateRun] = await tx
        .select()
        .from(schema.routineRuns)
        .where(
          and(
            eq(schema.routineRuns.routineId, routineId),
            eq(schema.routineRuns.triggerKind, 'webhook'),
            eq(schema.routineRuns.payloadSha256, payloadSha256),
            gte(schema.routineRuns.scheduledFor, duplicateSince),
          ),
        )
        .limit(1);
      if (existingRun || duplicateRun) {
        const duplicateDeliveryId = newId();
        await insertWebhookDelivery(tx, {
          id: duplicateDeliveryId,
          orgId: locked.orgId,
          routineId,
          receivedAt: now,
          eventName,
          status: 'rejected',
          httpStatus: 409,
          payloadSha256,
          errorCode: 'duplicate_delivery',
        });
        return { kind: 'duplicate' as const, deliveryId: duplicateDeliveryId };
      }
      const localDay = new Intl.DateTimeFormat('en-CA', {
        timeZone: locked.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(now);
      const dayRuns = await tx.execute(
        sql`select id from routine_runs where routine_id = ${routineId} and status <> 'skipped' and (scheduled_for at time zone ${locked.timezone})::date = ${localDay}::date`,
      );
      const overLimit =
        ((dayRuns as { rows?: unknown[] }).rows?.length ?? 0) >=
        locked.dailyLimit;
      const [run] = await tx
        .insert(schema.routineRuns)
        .values({
          id: newId(),
          orgId: locked.orgId,
          routineId,
          scheduledFor: now,
          status: overLimit ? 'skipped' : 'queued',
          ...(overLimit ? { errorCode: 'daily_limit' } : {}),
          triggerKind: 'webhook',
          eventDepth: 1,
          sourceEventId: deliveryId,
          payloadSha256,
        })
        .onConflictDoNothing()
        .returning();
      const persistedRun =
        run ??
        (
          await tx
            .select()
            .from(schema.routineRuns)
            .where(
              and(
                eq(schema.routineRuns.routineId, routineId),
                eq(schema.routineRuns.sourceEventId, deliveryId),
              ),
            )
        )[0];
      if (!persistedRun)
        throw new Error('Webhook routine run was not reserved');
      const delivery = existingDelivery ?? {
        id: deliveryId,
        orgId: locked.orgId,
        routineId,
        receivedAt: now,
        eventName,
        status: persistedRun.status === 'skipped' ? 'rejected' : 'queued',
        httpStatus: 202,
        payloadSha256,
        taskId: null,
        errorCode: persistedRun.status === 'skipped' ? 'daily_limit' : null,
      };
      if (!existingDelivery) await insertWebhookDelivery(tx, delivery);
      if (!overLimit)
        await engine.enqueueWebhookDispatch(tx, {
          deliveryId,
          routineId,
          runId: persistedRun.id,
          payloadSha256,
          eventContext: bodyText,
        });
      return {
        kind: 'reserved' as const,
        existed: !!existingDelivery,
        delivery,
        run: persistedRun,
        overLimit: persistedRun.status === 'skipped',
      };
    });
    if (!reservation)
      return c.json(
        { error: { code: 'not_found', message: 'Webhook not found' } },
        404,
      );
    if (reservation.kind === 'conflict') {
      await recordRejected(409, 'delivery_conflict', payloadSha256, eventName);
      return c.json(
        {
          error: {
            code: 'delivery_conflict',
            message: 'Webhook delivery identifier was reused with another body',
          },
        },
        409,
      );
    }
    if (reservation.kind === 'duplicate') {
      await db.transaction((tx) =>
        incrementWebhookIpRejections(
          tx,
          routine.orgId,
          routine.id,
          ipHash,
          now,
        ),
      );
      await publishWebhookDelivery(
        routine.orgId,
        routineId,
        reservation.deliveryId,
        'rejected',
      );
      return c.json(
        {
          error: {
            code: 'duplicate_delivery',
            message: 'Webhook delivery was already received',
          },
        },
        409,
      );
    }
    if (!reservation.existed)
      await publishWebhookDelivery(
        routine.orgId,
        routineId,
        reservation.delivery.id,
        reservation.delivery.status,
      );
    if (reservation.overLimit)
      return c.json(
        { accepted: true, skipped: 'daily_limit', deliveryId },
        202,
      );
    return c.json({ accepted: true, deliveryId }, 202);
  });
  app.get('/api/health', async (c) =>
    c.json(
      await healthPayload({
        APP_VERSION: process.env.APP_VERSION,
        DEPLOY_STATE_FILE: process.env.DEPLOY_STATE_FILE,
      }),
    ),
  );
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  app.route('/api/setup', createSetupRoutes({ db, trustedOrigins, ...setup }));
  app.use('/api/*', async (c, next) => {
    if (
      c.req.path === '/api/health' ||
      c.req.path === '/api/mcp-oauth/callback' ||
      c.req.path.startsWith('/api/auth/')
    )
      return next();
    const mcpPrincipal = mcpPrincipalFrom(c.env);
    if (
      mcpPrincipal &&
      !c.req.path.startsWith(`/api/orgs/${mcpPrincipal.orgId}/`)
    )
      return c.json(
        {
          error: {
            code: 'forbidden',
            message: 'Token is limited to its organization',
          },
        },
        403,
      );
    const session = mcpPrincipal
      ? ((await mcpSessionFor(db, mcpPrincipal)) as unknown as Session | null)
      : await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session)
      return c.json(
        { error: { code: 'unauthorized', message: 'Authentication required' } },
        401,
      );
    c.set('session', session);
    if (
      !mcpPrincipal &&
      c.req.path.startsWith('/api/orgs/') &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)
    ) {
      const origin = c.req.header('origin');
      if (!origin || !trustedOrigins.includes(origin))
        return c.json(
          {
            error: {
              code: 'forbidden_origin',
              message: 'Origin is not trusted',
            },
          },
          403,
        );
      const contentType = c.req
        .header('content-type')
        ?.split(';', 1)[0]
        ?.trim()
        .toLowerCase();
      const bodylessTaskCancel =
        c.req.method === 'POST' && /\/tasks\/[^/]+\/cancel$/.test(c.req.path);
      const bodylessConversationStop =
        c.req.method === 'POST' &&
        /^\/api\/orgs\/[^/]+\/conversations\/[^/]+\/stop$/.test(c.req.path);
      const bodylessRoutineAction =
        c.req.method === 'POST' &&
        /\/routines\/[^/]+\/(pause|resume|run)$/.test(c.req.path);
      const bodylessRoutineDelete =
        c.req.method === 'DELETE' && /\/routines\/[^/]+$/.test(c.req.path);
      const bodylessTeamMember =
        /\/teams\/[^/]+\/members\/[^/]+$/.test(c.req.path) &&
        (c.req.method === 'POST' || c.req.method === 'DELETE');
      const bodylessTeamDelete =
        c.req.method === 'DELETE' && /\/teams\/[^/]+$/.test(c.req.path);
      const bodylessChannelMemberDelete =
        c.req.method === 'DELETE' &&
        /\/channels\/[^/]+\/members\/[^/]+\/[^/]+$/.test(c.req.path);
      const bodylessAgentDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/agents\/[^/]+$/.test(c.req.path);
      const bodylessRecordDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/agents\/[^/]+\/records\/[^/]+$/.test(c.req.path);
      const bodylessAgentItemDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/agents\/[^/]+\/(?:goals|rules)\/[^/]+$/.test(
          c.req.path,
        );
      const bodylessChannelDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/channels\/[^/]+$/.test(c.req.path);
      const bodylessFileDelete =
        c.req.method === 'DELETE' && /\/files$/.test(c.req.path);
      const bodylessMcpConnect =
        c.req.method === 'POST' &&
        /\/mcp-servers\/[^/]+\/connect$/.test(c.req.path);
      const bodylessMcpDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/mcp-servers\/[^/]+$/.test(c.req.path);
      // Ações sem corpo do WhatsApp (o web chama sem content-type): connect, logout, marcar lida e cancelar envio.
      const bodylessWhatsappAction =
        (c.req.method === 'POST' &&
          /^\/api\/orgs\/[^/]+\/whatsapp\/(?:connect|logout|conversations\/[^/]+\/read)$/.test(
            c.req.path,
          )) ||
        (c.req.method === 'DELETE' &&
          /^\/api\/orgs\/[^/]+\/whatsapp\/outbox\/[^/]+$/.test(c.req.path));
      // Publicar ou descartar um rascunho de workflow do bot (GUI-61): sem corpo.
      const bodylessWorkflowDraftAction =
        c.req.method === 'POST' &&
        /^\/api\/orgs\/[^/]+\/workflow-drafts\/[^/]+\/(?:publish|discard)$/.test(
          c.req.path,
        );
      const bodylessMcpTokenDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/mcp-tokens\/[^/]+$/.test(c.req.path);
      const bodylessSkillDelete =
        c.req.method === 'DELETE' &&
        /^\/api\/orgs\/[^/]+\/skills\/[^/]+(?:\/files\/[^/]+)?$/.test(
          c.req.path,
        );
      const multipartSkillImport =
        c.req.method === 'POST' &&
        /^\/api\/orgs\/[^/]+\/skills\/import-(?:zip|directory)$/.test(
          c.req.path,
        ) &&
        contentType === 'multipart/form-data';
      // Passo 15 · 03: mensagem com anexos.
      const multipartMessage =
        c.req.method === 'POST' &&
        /^\/api\/orgs\/[^/]+\/channels\/[^/]+\/messages$/.test(c.req.path) &&
        contentType === 'multipart/form-data';
      if (
        contentType !== 'application/json' &&
        !bodylessTaskCancel &&
        !bodylessConversationStop &&
        !bodylessRoutineAction &&
        !bodylessRoutineDelete &&
        !bodylessTeamMember &&
        !bodylessTeamDelete &&
        !bodylessChannelMemberDelete &&
        !bodylessFileDelete &&
        !bodylessAgentDelete &&
        !bodylessAgentItemDelete &&
        !bodylessChannelDelete &&
        !bodylessRecordDelete &&
        !bodylessMcpConnect &&
        !bodylessMcpDelete &&
        !bodylessSkillDelete &&
        !bodylessMcpTokenDelete &&
        !bodylessWhatsappAction &&
        !bodylessWorkflowDraftAction &&
        !multipartSkillImport &&
        !multipartMessage
      )
        return c.json(
          {
            error: {
              code: 'unsupported_media_type',
              message: 'Expected application/json',
            },
          },
          415,
        );
    }
    return next();
  });
  registerMcpRoutes(app, { db, trustedOrigins });
  const memberFor = async (orgId: string, userId: string) => {
    const [member] = await db
      .select()
      .from(schema.members)
      .where(
        and(eq(schema.members.orgId, orgId), eq(schema.members.userId, userId)),
      );
    return member;
  };
  const requireOrg = async (orgId: string, userId: string) => {
    const member = await memberFor(orgId, userId);
    if (!member)
      throw new HttpError(
        403,
        'not_member',
        'Not a member of this organization',
      );
    return member;
  };
  const requireOwner = async (orgId: string, userId: string) => {
    const member = await requireOrg(orgId, userId);
    if (member.role !== 'owner')
      throw new HttpError(
        403,
        'not_owner',
        'Only organization owners can manage agents',
      );
    return member;
  };
  registerModelProviderRoutes(app, {
    db,
    requireOrg,
    requireOwner,
    publish: publishTeamEvent,
    ...models,
  });
  const requireAgentManager = async (
    orgId: string,
    userId: string,
    agentId: string,
  ) => {
    const member = await requireOrg(orgId, userId);
    const [agent] = await db
      .select({ ownerMemberId: schema.agents.ownerMemberId })
      .from(schema.agents)
      .where(
        and(eq(schema.agents.id, agentId), eq(schema.agents.orgId, orgId)),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    if (
      !canManageAgent(member, orgId, {
        orgId,
        ownerMemberId: agent.ownerMemberId,
      })
    )
      throw new HttpError(
        403,
        'not_agent_owner',
        'Only the agent owner or an organization owner can manage this agent',
      );
    return member;
  };
  const requireFileMember = async (orgId: string, userId: string) => {
    const member = await memberFor(orgId, userId);
    if (!member)
      throw new HttpError(
        404,
        'not_found',
        'Organization or file root not found',
      );
    return member;
  };
  const resolveFileRoot = async (
    orgId: string,
    rawRoot: string | undefined,
  ): Promise<FsRoot> => {
    if (rawRoot === 'workspace') return { kind: 'workspace' };
    const scoped = /^(team|agent):([A-Za-z0-9_-]{1,128})$/.exec(rawRoot ?? '');
    if (!scoped) throw new HttpError(400, 'invalid_path', 'Invalid file root');
    const kind = scoped[1];
    const id = scoped[2];
    if (!kind || !id)
      throw new HttpError(400, 'invalid_path', 'Invalid file root');
    if (kind === 'team') {
      const [team] = await db
        .select({ id: schema.teams.id })
        .from(schema.teams)
        .where(
          and(
            eq(schema.teams.id, id),
            eq(schema.teams.orgId, orgId),
            isNull(schema.teams.deletedAt),
          ),
        );
      if (!team) throw new HttpError(404, 'not_found', 'File root not found');
      return { kind: 'team', id: team.id };
    }
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, id),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'File root not found');
    return { kind: 'agent', id: agent.id };
  };
  const performFileOperation = async (
    orgId: string,
    operation: FileOperation,
  ) => {
    if (!fileOperation)
      throw new HttpError(503, 'machine_offline', 'Runner machine is offline');
    let result: FsResult;
    try {
      result = await fileOperation(orgId, operation);
    } catch (error) {
      if (error instanceof MachineFileError)
        throw new HttpError(503, 'machine_offline', error.message);
      throw error;
    }
    if (!result.ok) {
      const fileError = result.error;
      const code = fileError?.code ?? 'internal';
      const status =
        code === 'machine_offline'
          ? 503
          : code === 'not_found'
            ? 404
            : code === 'already_exists'
              ? 409
              : code === 'too_large'
                ? 413
                : code === 'permission_denied' || code === 'read_only'
                  ? 403
                  : code === 'invalid_path'
                    ? 400
                    : 500;
      throw new HttpError(
        status,
        code,
        fileError?.message ?? 'File operation failed',
      );
    }
    return result.result;
  };
  const requireChannel = async (
    orgId: string,
    channelId: string,
    userId: string,
  ) => {
    const member = await requireOrg(orgId, userId);
    const [channel] = await db
      .select()
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.orgId, orgId),
          eq(schema.channels.id, channelId),
        ),
      );
    if (!channel) throw new HttpError(404, 'not_found', 'Channel not found');
    const [channelMember] = await db
      .select()
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.channelId, channelId),
          eq(schema.channelMembers.memberId, member.id),
        ),
      );
    if (!channelMember && channel.kind === 'dm') {
      const [personParticipant] = await db
        .select({ id: schema.channelMembers.id })
        .from(schema.channelMembers)
        .where(
          and(
            eq(schema.channelMembers.channelId, channelId),
            isNotNull(schema.channelMembers.memberId),
          ),
        );
      if (personParticipant)
        throw new HttpError(404, 'not_found', 'Channel not found');
      return { channel, member, channelMember: undefined };
    }
    if (!channelMember)
      throw new HttpError(403, 'not_member', 'Not a member of this channel');
    return { channel, member, channelMember };
  };
  const requireVisibleTask = async (
    orgId: string,
    task: TaskDTO,
    memberId: string,
  ) => {
    if (!task.origin) return;
    if (task.createdBy.kind === 'member' && task.createdBy.id === memberId)
      return;
    if (task.assignee.kind === 'member' && task.assignee.id === memberId)
      return;
    const [membership] = await db
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.orgId, orgId),
          eq(schema.channelMembers.channelId, task.origin.channelId),
          eq(schema.channelMembers.memberId, memberId),
        ),
      );
    if (!membership)
      throw new HttpError(
        403,
        'forbidden',
        'Task is not visible to this member',
      );
  };
  const canMemberSeeTask = async (
    orgId: string,
    taskId: string,
    memberId: string,
  ) => {
    const [task] = await db
      .select({
        originChannelId: schema.tasks.originChannelId,
        createdByMemberId: schema.tasks.createdByMemberId,
        assigneeMemberId: schema.tasks.assigneeMemberId,
      })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId)));
    if (!task) return false;
    if (
      !task.originChannelId ||
      task.createdByMemberId === memberId ||
      task.assigneeMemberId === memberId
    )
      return true;
    const [membership] = await db
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.orgId, orgId),
          eq(schema.channelMembers.channelId, task.originChannelId),
          eq(schema.channelMembers.memberId, memberId),
        ),
      );
    return Boolean(membership);
  };
  app.onError((error, c) => {
    if (error instanceof HttpError)
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.status as 400,
      );
    const databaseError = error as {
      code?: unknown;
      constraint?: unknown;
      cause?: { code?: unknown; constraint?: unknown };
    };
    if (
      (databaseError.code === '23505' ||
        databaseError.cause?.code === '23505') &&
      ['mcp_servers_org_name_unique', 'cli_tools_org_name_unique'].includes(
        String(
          databaseError.constraint ?? databaseError.cause?.constraint ?? '',
        ),
      )
    )
      return c.json(
        { error: { code: 'name_taken', message: 'Name is already taken' } },
        409,
      );
    if (
      (databaseError.code === '23505' ||
        databaseError.cause?.code === '23505') &&
      [
        'mcp_servers_org_preset_key_unique',
        'cli_tools_org_preset_key_unique',
      ].includes(
        String(
          databaseError.constraint ?? databaseError.cause?.constraint ?? '',
        ),
      )
    )
      return c.json(
        {
          error: {
            code: 'preset_already_installed',
            message: 'Connector preset is already installed',
          },
        },
        409,
      );
    if (error instanceof AttachmentError)
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.code === 'attachment_too_large' ||
          error.code === 'attachment_total'
          ? 413
          : 400,
      );
    if (error instanceof EngineError) {
      const status =
        error.code === 'ValidationError'
          ? 400
          : error.code === 'NotFound'
            ? 404
            : error.code === 'Conflict'
              ? 409
              : 403;
      const code =
        error.code === 'ValidationError'
          ? 'invalid_body'
          : error.code === 'NotFound'
            ? 'not_found'
            : error.code === 'Conflict'
              ? 'conflict'
              : 'not_member';
      return c.json(
        { error: { code, message: error.message } },
        status as 400 | 403 | 404 | 409,
      );
    }
    if (error instanceof GatewayError) {
      const code =
        error.code === 'Forbidden'
          ? error.message === 'not_owner'
            ? 'not_owner'
            : 'not_allowed'
          : error.code === 'NotFound'
            ? 'not_found'
            : error.code === 'ValidationError'
              ? 'invalid_body'
              : error.code === 'RuleLimit'
                ? 'rule_limit'
                : error.message;
      const status =
        error.code === 'Forbidden'
          ? 403
          : error.code === 'NotFound'
            ? 404
            : error.code === 'ValidationError'
              ? 400
              : 409;
      return c.json({ error: { code, message: error.message } }, status as 400);
    }
    if (error instanceof TeamError)
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.status,
      );
    return c.json(
      { error: { code: 'internal_error', message: 'Internal server error' } },
      500,
    );
  });
  app.get('/api/me', async (c) => {
    const session = c.get('session');
    const orgs = await db
      .select({
        id: schema.organizations.id,
        name: schema.organizations.name,
        slug: schema.organizations.slug,
        role: schema.members.role,
        memberId: schema.members.id,
      })
      .from(schema.organizations)
      .innerJoin(
        schema.members,
        eq(schema.members.orgId, schema.organizations.id),
      )
      .where(eq(schema.members.userId, session.user.id));
    return c.json({
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      },
      orgs,
    });
  });
  app.get('/api/orgs/:orgId/members', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const members = await db
      .select({ id: schema.members.id, name: schema.user.name })
      .from(schema.members)
      .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
      .where(eq(schema.members.orgId, orgId));
    return c.json({ members });
  });
  app.get('/api/orgs/:orgId/channels', async (c) => {
    const orgId = c.req.param('orgId');
    const session = c.get('session');
    const member = await requireOrg(orgId, session.user.id);
    const channels = await engine.listChannels(orgId, member.id);
    return c.json({ channels });
  });
  // Busca global da paleta ⌘K (docs/specs/passo-12/11-paleta-de-comandos.md, R1–R3).
  app.get('/api/orgs/:orgId/search', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const requested = Number(c.req.query('limit') ?? SEARCH_DEFAULT_LIMIT);
    const limit = Number.isInteger(requested)
      ? Math.min(SEARCH_MAX_LIMIT, Math.max(1, requested))
      : SEARCH_DEFAULT_LIMIT;
    return c.json(
      await searchOrg(db, {
        orgId,
        memberId: member.id,
        query: c.req.query('q') ?? '',
        limit,
      }),
    );
  });
  app.post('/api/orgs/:orgId/dms', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const input = dmInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success) throw new HttpError(400, 'invalid_body', 'Invalid DM');
    const result = await engine.openDm(orgId, member.id, input.data);
    if (result.created)
      await publishTeamEvent({
        type: 'channel.created',
        orgId,
        channelId: result.channel.id,
      });
    return c.json({ channel: result.channel }, result.created ? 201 : 200);
  });
  app.get('/api/orgs/:orgId/agents', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const agents = await engine.listAgents(orgId);
    const userId = c.get('session').user.id;
    const visibleAgents = await Promise.all(
      agents.map(async (agent) => {
        const { taskId, channelId } = agent.activity;
        const task =
          !taskId || (await canMemberSeeTask(orgId, taskId, member.id));
        const channel =
          !channelId ||
          (await requireChannel(orgId, channelId, userId).then(
            () => true,
            () => false,
          ));
        if (task && channel) return agent;
        return {
          ...agent,
          activity: redactActivity(agent.activity, { task, channel }),
        };
      }),
    );
    return c.json({
      agents: visibleAgents.map((agent) => ({
        ...agent,
        canManage: canManageAgent(member, orgId, {
          orgId,
          ownerMemberId: agent.ownerMemberId,
        }),
      })),
    });
  });
  app.patch('/api/orgs/:orgId/agents/:agentId/owner', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const body = (await c.req.json().catch(() => null)) as {
      ownerMemberId?: unknown;
    } | null;
    const ownerMemberId = body?.ownerMemberId;
    if (ownerMemberId !== null && typeof ownerMemberId !== 'string')
      throw new HttpError(
        400,
        'invalid_body',
        'ownerMemberId must be a member id or null',
      );
    if (typeof ownerMemberId === 'string') {
      const [member] = await db
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            eq(schema.members.id, ownerMemberId),
            eq(schema.members.orgId, orgId),
          ),
        );
      if (!member)
        throw new HttpError(
          400,
          'invalid_owner',
          'Owner must be a member of this organization',
        );
    }
    const [updated] = await db
      .update(schema.agents)
      .set({ ownerMemberId })
      .where(and(eq(schema.agents.id, agentId), eq(schema.agents.orgId, orgId)))
      .returning({
        id: schema.agents.id,
        ownerMemberId: schema.agents.ownerMemberId,
      });
    if (!updated) throw new HttpError(404, 'not_found', 'Agent not found');
    return c.json({ agent: updated });
  });
  app.get('/api/orgs/:orgId/agents/:agentId/dms', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    return c.json({ dms: await engine.listAgentDms(orgId, agentId) });
  });
  app.post('/api/orgs/:orgId/agents', async (c) => {
    const orgId = c.req.param('orgId');
    const creator = await requireOwner(orgId, c.get('session').user.id);
    const input = agentCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      throw new HttpError(400, 'invalid_body', 'Invalid agent');
    const agent = await engine.createAgent(
      orgId,
      input.data as Parameters<Engine['createAgent']>[1],
    );
    await publishTeamEvent({
      type: 'agent.updated',
      orgId,
      agentId: agent.id,
    });
    for (const channelId of new Set(input.data.channelIds ?? []))
      await publishTeamEvent({ type: 'channel.members', orgId, channelId });
    await db
      .update(schema.agents)
      .set({ ownerMemberId: creator.id })
      .where(eq(schema.agents.id, agent.id));
    return c.json(
      { agent: { ...agent, ownerMemberId: creator.id, canManage: true } },
      201,
    );
  });
  app.patch('/api/orgs/:orgId/agents/:agentId', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const patch = agentPatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!patch.success)
      throw new HttpError(400, 'invalid_body', 'Invalid agent');
    const agentPatch = { ...patch.data };
    if (agentPatch.avatar !== undefined && agentPatch.avatar !== null) {
      try {
        agentPatch.avatar = parseAvatarConfig(agentPatch.avatar);
      } catch {
        throw new HttpError(
          400,
          'invalid_body',
          'Invalid avatar configuration',
        );
      }
    }
    const agent = await engine.updateAgent(
      orgId,
      c.req.param('agentId'),
      agentPatch as Parameters<Engine['updateAgent']>[2],
    );
    await publishTeamEvent({
      type: 'agent.updated',
      orgId,
      agentId: agent.id,
    });
    return c.json({ agent });
  });
  app.get('/api/orgs/:orgId/agents/:agentId/memory', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    const [agent] = await db
      .select({ id: schema.agents.id, memory: schema.agents.memory })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.id, agentId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    return c.json({ agentId: agent.id, memory: agent.memory });
  });
  app.patch('/api/orgs/:orgId/agents/:agentId/memory', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const parsed = memoryInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid memory');
    const [agent] = await db
      .update(schema.agents)
      .set({ memory: parsed.data.memory })
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.id, agentId),
          isNull(schema.agents.deletedAt),
        ),
      )
      .returning({ id: schema.agents.id, memory: schema.agents.memory });
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    await publishTeamEvent({ type: 'agent.updated', orgId, agentId: agent.id });
    return c.json({ agentId: agent.id, memory: agent.memory });
  });
  app.delete('/api/orgs/:orgId/agents/:agentId', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const doomed = screen
      ? (
          await db
            .select({ machineId: schema.agents.machineId })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.id, c.req.param('agentId')),
                eq(schema.agents.orgId, orgId),
              ),
            )
        )[0]
      : undefined;
    const result = await engine.deleteAgent(orgId, c.req.param('agentId'));
    if (screen)
      await cleanupDeletedAgentScreens(
        screen,
        db,
        orgId,
        c.req.param('agentId'),
        doomed?.machineId ?? null,
      );
    await publishTeamEvent({
      type: 'agent.deleted',
      orgId,
      agentId: c.req.param('agentId'),
    });
    for (const channelId of result.affectedChannelIds) {
      await publishTeamEvent({ type: 'channel.members', orgId, channelId });
      await publishTeamEvent({ type: 'channel.updated', orgId, channelId });
    }
    return c.body(null, 204);
  });
  app.get('/api/orgs/:orgId/teams', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    return c.json({ teams: await engine.listTeams(orgId) });
  });
  app.get('/api/orgs/:orgId/teams/:teamId/memory', async (c) => {
    const { orgId, teamId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    const [team] = await db
      .select({ id: schema.teams.id, memory: schema.teams.memory })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.orgId, orgId),
          eq(schema.teams.id, teamId),
          isNull(schema.teams.deletedAt),
        ),
      );
    if (!team) throw new HttpError(404, 'not_found', 'Team not found');
    return c.json({ teamId: team.id, memory: team.memory });
  });
  app.patch('/api/orgs/:orgId/teams/:teamId/memory', async (c) => {
    const { orgId, teamId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    const parsed = memoryInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid memory');
    const [team] = await db
      .update(schema.teams)
      .set({ memory: parsed.data.memory })
      .where(
        and(
          eq(schema.teams.orgId, orgId),
          eq(schema.teams.id, teamId),
          isNull(schema.teams.deletedAt),
        ),
      )
      .returning({ id: schema.teams.id, memory: schema.teams.memory });
    if (!team) throw new HttpError(404, 'not_found', 'Team not found');
    await publishTeamEvent({ type: 'team.updated', orgId, teamId });
    return c.json({ teamId: team.id, memory: team.memory });
  });
  app.post('/api/orgs/:orgId/teams', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = teamCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid team');
    const team = await engine.createTeam(orgId, {
      name: body.data.name,
      leaderAgentId: body.data.leaderAgentId,
      ...(body.data.description !== undefined
        ? { description: body.data.description }
        : {}),
      ...(body.data.avatar !== undefined ? { avatar: body.data.avatar } : {}),
      ...(body.data.kind !== undefined ? { kind: body.data.kind } : {}),
      ...(body.data.envInstructions !== undefined
        ? { envInstructions: body.data.envInstructions }
        : {}),
      ...(body.data.repoUrl !== undefined
        ? { repoUrl: body.data.repoUrl }
        : {}),
      ...(body.data.baseBranch !== undefined
        ? { baseBranch: body.data.baseBranch }
        : {}),
      ...(body.data.gitCredentialCliId !== undefined
        ? { gitCredentialCliId: body.data.gitCredentialCliId }
        : {}),
    });
    await publishTeamEvent({ type: 'team.updated', orgId, teamId: team.id });
    return c.json({ team }, 201);
  });
  app.patch('/api/orgs/:orgId/teams/:teamId', async (c) => {
    const { orgId, teamId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const body = teamPatchInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid team');
    const team = await engine.updateTeam(orgId, teamId, {
      ...(body.data.name !== undefined ? { name: body.data.name } : {}),
      ...(body.data.description !== undefined
        ? { description: body.data.description }
        : {}),
      ...(body.data.avatar !== undefined ? { avatar: body.data.avatar } : {}),
      ...(body.data.leaderAgentId !== undefined
        ? { leaderAgentId: body.data.leaderAgentId }
        : {}),
      ...(body.data.envInstructions !== undefined
        ? { envInstructions: body.data.envInstructions }
        : {}),
      ...(body.data.repoUrl !== undefined
        ? { repoUrl: body.data.repoUrl }
        : {}),
      ...(body.data.baseBranch !== undefined
        ? { baseBranch: body.data.baseBranch }
        : {}),
      ...(body.data.gitCredentialCliId !== undefined
        ? { gitCredentialCliId: body.data.gitCredentialCliId }
        : {}),
    });
    await publishTeamEvent({ type: 'team.updated', orgId, teamId });
    return c.json({ team });
  });
  app.delete('/api/orgs/:orgId/teams/:teamId', async (c) => {
    const { orgId, teamId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    await engine.deleteTeam(orgId, teamId);
    await publishTeamEvent({ type: 'team.deleted', orgId, teamId });
    return c.body(null, 204);
  });
  app.post('/api/orgs/:orgId/teams/:teamId/members/:agentId', async (c) => {
    const { orgId, teamId, agentId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const team = await engine.addTeamMember(orgId, teamId, agentId);
    await publishTeamEvent({ type: 'team.updated', orgId, teamId });
    return c.json({ team });
  });
  app.delete('/api/orgs/:orgId/teams/:teamId/members/:agentId', async (c) => {
    const { orgId, teamId, agentId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const team = await engine.removeTeamMember(orgId, teamId, agentId);
    await publishTeamEvent({ type: 'team.updated', orgId, teamId });
    return c.json({ team });
  });
  app.post('/api/orgs/:orgId/channels', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const input = channelCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      throw new HttpError(400, 'invalid_body', 'Invalid channel');
    const channel = await engine.createChannel(
      orgId,
      member.id,
      input.data as Parameters<Engine['createChannel']>[2],
    );
    await publishTeamEvent({
      type: 'channel.created',
      orgId,
      channelId: channel.id,
    });
    return c.json({ channel }, 201);
  });
  app.patch('/api/orgs/:orgId/channels/:channelId', async (c) => {
    const { orgId, channelId } = c.req.param();
    await requireChannel(orgId, channelId, c.get('session').user.id);
    const patch = channelPatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!patch.success)
      throw new HttpError(400, 'invalid_body', 'Invalid channel');
    const channel = await engine.updateChannel(
      orgId,
      channelId,
      patch.data as Parameters<Engine['updateChannel']>[2],
    );
    await publishTeamEvent({
      type: 'channel.updated',
      orgId,
      channelId,
    });
    return c.json({ channel });
  });
  app.delete('/api/orgs/:orgId/channels/:channelId', async (c) => {
    const { orgId, channelId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    await engine.deleteChannel(orgId, channelId);
    await publishTeamEvent({ type: 'channel.updated', orgId, channelId });
    return c.body(null, 204);
  });
  app.post('/api/orgs/:orgId/channels/:channelId/members', async (c) => {
    const { orgId, channelId } = c.req.param();
    await requireChannel(orgId, channelId, c.get('session').user.id);
    const input = channelMemberInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      throw new HttpError(400, 'invalid_body', 'Invalid channel member');
    await engine.addChannelMember(orgId, channelId, input.data);
    await publishTeamEvent({ type: 'channel.members', orgId, channelId });
    if (input.data.kind === 'member')
      await publishTeamEvent({ type: 'channel.created', orgId, channelId });
    return c.json({ members: await engine.listChannelMembers(channelId) });
  });
  app.delete(
    '/api/orgs/:orgId/channels/:channelId/members/:kind/:id',
    async (c) => {
      const { orgId, channelId, kind, id } = c.req.param();
      await requireChannel(orgId, channelId, c.get('session').user.id);
      if (kind !== 'agent' && kind !== 'member')
        throw new HttpError(400, 'invalid_body', 'Invalid channel member kind');
      const result = await engine.removeChannelMember(channelId, kind, id);
      await publishTeamEvent({ type: 'channel.members', orgId, channelId });
      if (result.chiefCleared)
        await publishTeamEvent({ type: 'channel.updated', orgId, channelId });
      return c.body(null, 204);
    },
  );
  app.get('/api/orgs/:orgId/channels/:channelId/members', async (c) => {
    const { channelId } = c.req.param();
    const orgId = c.req.param('orgId');
    const session = c.get('session');
    await requireChannel(orgId, channelId, session.user.id);
    const members = await engine.listChannelMembers(channelId);
    return c.json({ members });
  });
  app.post('/api/orgs/:orgId/channels/:channelId/read', async (c) => {
    const { orgId, channelId } = c.req.param();
    const { member, channel, channelMember } = await requireChannel(
      orgId,
      channelId,
      c.get('session').user.id,
    );
    if (channel.kind === 'dm' && !channelMember)
      throw new HttpError(
        403,
        'agent_dm_readonly',
        'Agent-to-agent conversations are read-only',
      );
    const input = channelReadInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      throw new HttpError(400, 'invalid_body', 'Invalid read position');
    const unread = await engine.markChannelRead(
      orgId,
      channelId,
      member.id,
      input.data.messageId,
    );
    await publishTeamEvent({
      type: 'channel.unread',
      orgId,
      channelId,
      memberId: member.id,
      unread,
    });
    return c.body(null, 204);
  });
  app.get('/api/orgs/:orgId/settings', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const [org] = await db
      .select({ timezone: schema.organizations.timezone })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId));
    return c.json({ settings: { timezone: org?.timezone ?? 'UTC' } });
  });
  // Só vale para rotinas criadas depois; cada rotina guarda o fuso do momento da criação.
  app.patch('/api/orgs/:orgId/settings', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = orgSettingsPatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid time zone');
    const timezone = resolveTimeZone(body.data.timezone);
    await db
      .update(schema.organizations)
      .set({ timezone })
      .where(eq(schema.organizations.id, orgId));
    return c.json({ settings: { timezone } });
  });
  app.get('/api/orgs/:orgId/routines', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    return c.json({
      routines: (await engine.listRoutines(orgId)).map(safeRoutineDto),
    });
  });
  app.post('/api/orgs/:orgId/routines', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOwner(orgId, c.get('session').user.id);
    const body = routineCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid routine');
    const input = Object.fromEntries(
      Object.entries(body.data).filter(([, value]) => value !== undefined),
    ) as Omit<import('@agents-yard/engine').RoutineCreate, 'createdByMemberId'>;
    const id = newId();
    const webhookSecret =
      input.scheduleKind === 'webhook'
        ? randomBytes(32).toString('base64url')
        : undefined;
    const secretCiphertext = webhookSecret
      ? encryptSecret(webhookSecret, process.env.SECRETS_KEY, {
          orgId,
          table: 'routines',
          recordId: id,
          field: 'secret_ciphertext',
        })
      : undefined;
    const routine = await engine.createRoutine({
      ...input,
      id,
      createdByMemberId: member.id,
      ...(secretCiphertext ? { secretCiphertext } : {}),
    });
    await publishRoutineUpdated(orgId, routine.id);
    return c.json(
      {
        routine: safeRoutineDto(routine),
        ...(webhookSecret ? { webhookSecret } : {}),
      },
      201,
    );
  });
  app.get('/api/orgs/:orgId/routines/:routineId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const routine = (await engine.listRoutines(orgId)).find(
      ({ id }) => id === c.req.param('routineId'),
    );
    if (!routine) throw new HttpError(404, 'not_found', 'Routine not found');
    return c.json({ routine: safeRoutineDto(routine) });
  });
  app.patch('/api/orgs/:orgId/routines/:routineId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = routinePatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid routine');
    const patch = Object.fromEntries(
      Object.entries(body.data).filter(([, value]) => value !== undefined),
    ) as Parameters<typeof engine.updateRoutine>[2];
    const routine = await engine.updateRoutine(
      orgId,
      c.req.param('routineId'),
      patch,
    );
    if (!routine) throw new HttpError(404, 'not_found', 'Routine not found');
    await publishRoutineUpdated(orgId, routine.id);
    return c.json({ routine: safeRoutineDto(routine) });
  });
  app.delete('/api/orgs/:orgId/routines/:routineId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const routine = await engine.deleteRoutine(orgId, c.req.param('routineId'));
    await publishRoutineUpdated(orgId, routine.id);
    return c.json({ routine: safeRoutineDto(routine) });
  });
  app.post('/api/orgs/:orgId/routines/:routineId/pause', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const routine = await engine.pauseRoutine(orgId, c.req.param('routineId'));
    await publishRoutineUpdated(orgId, routine.id);
    return c.json({ routine: safeRoutineDto(routine) });
  });
  app.post('/api/orgs/:orgId/routines/:routineId/resume', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const routine = await engine.resumeRoutine(orgId, c.req.param('routineId'));
    await publishRoutineUpdated(orgId, routine.id);
    return c.json({ routine: safeRoutineDto(routine) });
  });
  app.post('/api/orgs/:orgId/routines/:routineId/run', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    return c.json(
      { run: await engine.runRoutineNow(orgId, c.req.param('routineId')) },
      202,
    );
  });
  app.get('/api/orgs/:orgId/routines/:routineId/runs', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const routineId = c.req.param('routineId');
    const [routine] = await db
      .select({ id: schema.routines.id })
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      );
    if (!routine) throw new HttpError(404, 'not_found', 'Routine not found');
    const runs = await db
      .select()
      .from(schema.routineRuns)
      .where(
        and(
          eq(schema.routineRuns.orgId, orgId),
          eq(schema.routineRuns.routineId, routineId),
        ),
      )
      .orderBy(desc(schema.routineRuns.createdAt))
      .limit(100);
    return c.json({ runs });
  });
  app.post(
    '/api/orgs/:orgId/routines/:routineId/webhook-secret/rotate',
    async (c) => {
      const orgId = c.req.param('orgId');
      await requireOwner(orgId, c.get('session').user.id);
      const routineId = c.req.param('routineId');
      const [routine] = await db
        .select()
        .from(schema.routines)
        .where(
          and(
            eq(schema.routines.id, routineId),
            eq(schema.routines.orgId, orgId),
            isNull(schema.routines.deletedAt),
          ),
        );
      if (!routine) throw new HttpError(404, 'not_found', 'Routine not found');
      if (routine.scheduleKind !== 'webhook')
        throw new HttpError(
          400,
          'invalid_routine_kind',
          'Only webhook routines have a secret',
        );
      const webhookSecret = randomBytes(32).toString('base64url');
      const secretCiphertext = encryptSecret(
        webhookSecret,
        process.env.SECRETS_KEY,
        {
          orgId,
          table: 'routines',
          recordId: routineId,
          field: 'secret_ciphertext',
        },
      );
      await db
        .update(schema.routines)
        .set({ secretCiphertext, updatedAt: new Date() })
        .where(
          and(
            eq(schema.routines.id, routineId),
            eq(schema.routines.orgId, orgId),
          ),
        );
      await publishRoutineUpdated(orgId, routineId);
      return c.json({ webhookSecret });
    },
  );
  app.get('/api/orgs/:orgId/routines/:routineId/deliveries', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const routineId = c.req.param('routineId');
    const [routine] = await db
      .select({ id: schema.routines.id })
      .from(schema.routines)
      .where(
        and(
          eq(schema.routines.id, routineId),
          eq(schema.routines.orgId, orgId),
          isNull(schema.routines.deletedAt),
        ),
      );
    if (!routine) throw new HttpError(404, 'not_found', 'Routine not found');
    const deliveries = await db
      .select()
      .from(schema.webhookDeliveries)
      .where(
        and(
          eq(schema.webhookDeliveries.orgId, orgId),
          eq(schema.webhookDeliveries.routineId, routineId),
        ),
      )
      .orderBy(
        desc(schema.webhookDeliveries.receivedAt),
        desc(schema.webhookDeliveries.id),
      )
      .limit(50);
    return c.json({ deliveries });
  });
  app.get('/api/orgs/:orgId/tasks', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const query = z
      .object({
        channelId: z.string().min(1).optional(),
        status: taskStatusInput.optional(),
        mine: z.literal('1').optional(),
        assigneeKind: z.enum(['agent', 'team', 'member']).optional(),
        assigneeId: z.string().min(1).optional(),
        includeSubtasks: z.literal('1').optional(),
        parentTaskId: z.string().min(1).optional(),
      })
      .strict()
      .refine(
        (query) => Boolean(query.assigneeKind) === Boolean(query.assigneeId),
      )
      .safeParse(c.req.query());
    if (!query.success)
      throw new HttpError(400, 'invalid_query', 'Invalid task query');
    if (query.data.channelId)
      await requireChannel(
        orgId,
        query.data.channelId,
        c.get('session').user.id,
      );
    const tasks = await engine.listTasks({
      orgId,
      ...(query.data.channelId ? { channelId: query.data.channelId } : {}),
      memberId: member.id,
      ...(query.data.status ? { status: query.data.status } : {}),
      ...(query.data.mine === '1' ? { mineMemberId: member.id } : {}),
      ...(query.data.assigneeKind
        ? { assigneeKind: query.data.assigneeKind }
        : {}),
      ...(query.data.assigneeId ? { assigneeId: query.data.assigneeId } : {}),
      ...(query.data.includeSubtasks ? { includeSubtasks: true } : {}),
      ...(query.data.parentTaskId
        ? { parentTaskId: query.data.parentTaskId }
        : {}),
    });
    return c.json({ tasks });
  });
  app.get('/api/orgs/:orgId/tasks/:taskId/rehearsal', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const task = await engine.loadTask(orgId, c.req.param('taskId'));
    await requireVisibleTask(orgId, task, member.id);
    return c.json({
      writes: await engine.getRehearsalReport(orgId, { taskId: task.id }),
    });
  });
  app.get('/api/orgs/:orgId/tasks/:taskId', async (c) => {
    const orgId = c.req.param('orgId');
    const taskId = c.req.param('taskId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const task = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, task, member.id);
    const [events, activity] = await Promise.all([
      engine.loadTaskEvents(orgId, taskId),
      engine.loadTaskActivity(orgId, taskId),
    ]);
    return c.json({ task, events, ...activity });
  });
  const VISIBLE_STEP_KINDS = [
    'tool_call',
    'tool_result',
    'delegate',
    'message_sent',
    'message',
    'memory_updated',
    'team_memory_updated',
    'skill_used',
    'screenshot',
  ] as const;
  const VISIBLE_STEP_KIND_SET = new Set<string>(VISIBLE_STEP_KINDS);

  const resolveControlledDesktopRuns = async (
    orgId: string,
    member: { id: string; role: string },
    runById: Map<string, { startedByMemberId: string | null }>,
    rows: Array<typeof schema.agentRunSteps.$inferSelect>,
  ): Promise<Set<string>> => {
    const controlled = new Set<string>();
    if (member.role === 'owner' || !screen) return controlled;
    const candidateRunIds = new Set<string>();
    for (const row of rows) {
      if (row.kind !== 'screenshot') continue;
      const data =
        row.data && typeof row.data === 'object'
          ? (row.data as Record<string, unknown>)
          : {};
      if (data.kind !== 'desktop') continue;
      if (runById.get(row.runId)?.startedByMemberId === member.id) continue;
      candidateRunIds.add(row.runId);
    }
    for (const runId of candidateRunIds) {
      const desktop = (await screen.service.listActive(orgId, runId)).find(
        (s) => s.kind === 'desktop',
      );
      if (desktop && screen.relay.controllerOf(desktop.id) === member.id)
        controlled.add(runId);
    }
    return controlled;
  };

  const formatVisibleStep = (
    row: typeof schema.agentRunSteps.$inferSelect,
    ids: { channelId: string | null; taskId?: string | null },
    run: { startedByMemberId: string | null } | undefined,
    member: { id: string; role: string },
    controlledDesktopRuns: Set<string>,
  ) => {
    const data =
      row.data && typeof row.data === 'object'
        ? (row.data as Record<string, unknown>)
        : {};
    const isFinalMessage =
      row.kind === 'message' && typeof data.text === 'string';
    if (row.kind === 'message' && !isFinalMessage) return null;
    const isMessageSent = row.kind === 'message_sent';
    const isScreenshot = row.kind === 'screenshot';
    const name = typeof data.name === 'string' ? data.name : null;
    const to = typeof data.to === 'string' ? data.to : null;
    const summary =
      row.kind === 'memory_updated'
        ? 'Atualizou a memória do agente'
        : row.kind === 'team_memory_updated'
          ? 'Atualizou a memória do time'
          : row.kind === 'skill_used'
            ? `Usou a skill ${String(data.name ?? '')}`
            : row.kind === 'delegate'
              ? `Delegou a @${String(data.agent ?? 'agente')}: ${String(data.task ?? '')}`
              : isMessageSent
                ? `Enviou para ${to ?? 'destino'}`
                : isFinalMessage
                  ? String(data.text)
                  : isScreenshot
                    ? data.kind === 'desktop'
                      ? 'Captura do desktop'
                      : 'Captura do navegador'
                    : formatStepSummary({
                        kind: row.kind as 'tool_call' | 'tool_result',
                        name,
                        input: data.input,
                        output: data.output,
                      });
    const isDesktopScreenshot = isScreenshot && data.kind === 'desktop';
    const canSeeDesktop =
      !isDesktopScreenshot ||
      member.role === 'owner' ||
      run?.startedByMemberId === member.id ||
      controlledDesktopRuns.has(row.runId);
    const hidden = isDesktopScreenshot && !canSeeDesktop;
    return {
      runId: row.runId,
      channelId: ids.channelId,
      ...(ids.taskId !== undefined ? { taskId: ids.taskId } : {}),
      seq: row.seq,
      kind: isFinalMessage ? 'final' : (row.kind as StepDTO['kind']),
      ...(['memory_updated', 'team_memory_updated', 'skill_used'].includes(
        row.kind,
      ) || isScreenshot
        ? { data }
        : {}),
      ...(isScreenshot
        ? {
            evidenceId: hidden ? null : (row.evidenceId ?? null),
            ...(hidden ? { hidden: true } : {}),
          }
        : {}),
      toolUseId:
        [
          'delegate',
          'memory_updated',
          'team_memory_updated',
          'skill_used',
          'screenshot',
        ].includes(row.kind) ||
        isMessageSent ||
        isFinalMessage
          ? null
          : String(data.toolUseId ?? ''),
      name: isScreenshot
        ? 'screenshot'
        : isMessageSent
          ? null
          : isFinalMessage
            ? 'final'
            : name,
      agent:
        row.kind === 'delegate' && typeof data.agent === 'string'
          ? data.agent
          : null,
      task:
        row.kind === 'delegate' && typeof data.task === 'string'
          ? data.task
          : null,
      ...(isMessageSent && to ? { to } : {}),
      ...(isMessageSent && typeof data.channelId === 'string'
        ? { targetChannelId: data.channelId }
        : {}),
      ...(isMessageSent && typeof data.messageId === 'string'
        ? { messageId: data.messageId }
        : {}),
      summary,
      ok:
        isFinalMessage || isScreenshot
          ? true
          : typeof data.ok === 'boolean'
            ? data.ok
            : null,
      createdAt: row.createdAt.toISOString(),
    };
  };

  app.get('/api/orgs/:orgId/tasks/:taskId/runs', async (c) => {
    const orgId = c.req.param('orgId');
    const taskId = c.req.param('taskId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const requestedTask = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, requestedTask, member.id);
    const rootTaskId = requestedTask.rootTaskId ?? requestedTask.id;
    const rootTask =
      rootTaskId === requestedTask.id
        ? requestedTask
        : await engine.loadTask(orgId, rootTaskId);
    await requireVisibleTask(orgId, rootTask, member.id);
    const { runs } = await engine.loadTaskTreeRuns(orgId, rootTaskId);
    const runIds = runs.map(({ id }) => id);
    const rows = runIds.length
      ? await db
          .select()
          .from(schema.agentRunSteps)
          .where(inArray(schema.agentRunSteps.runId, runIds))
          .orderBy(
            asc(schema.agentRunSteps.runId),
            asc(schema.agentRunSteps.seq),
          )
      : [];
    const stepsByRun = new Map<string, StepDTO[]>();
    const runById = new Map(runs.map((run) => [run.id, run]));
    const controlledDesktopRuns = await resolveControlledDesktopRuns(
      orgId,
      member,
      runById,
      rows,
    );
    for (const row of rows) {
      if (!VISIBLE_STEP_KIND_SET.has(row.kind)) continue;
      const steps = stepsByRun.get(row.runId) ?? [];
      if (steps.length >= 50) continue;
      const run = runById.get(row.runId);
      if (!run) continue;
      const step = formatVisibleStep(
        row,
        { channelId: run.channelId, taskId: run.taskId },
        run,
        member,
        controlledDesktopRuns,
      );
      if (!step) continue;
      steps.push(step as StepDTO);
      stepsByRun.set(row.runId, steps);
    }
    const response: TaskRunsDTO = {
      rootTaskId,
      runs: runs.map(
        (run): TaskRunDTO => ({
          ...run,
          steps: stepsByRun.get(run.id) ?? [],
        }),
      ),
    };
    return c.json(response);
  });
  app.post('/api/orgs/:orgId/tasks', async (c) => {
    const orgId = c.req.param('orgId');
    const body = taskCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid task');
    const member = body.data.originChannelId
      ? (
          await requireChannel(
            orgId,
            body.data.originChannelId,
            c.get('session').user.id,
          )
        ).member
      : await requireOrg(orgId, c.get('session').user.id);
    if (body.data.parentTaskId) {
      const parent = await engine.loadTask(orgId, body.data.parentTaskId);
      await requireVisibleTask(orgId, parent, member.id);
    }
    const task = await engine.createTask({
      orgId,
      author: { kind: 'member', memberId: member.id },
      title: body.data.title,
      criteria: body.data.criteria,
      assignee: body.data.assignee,
      ...(body.data.dueAt !== undefined
        ? { dueAt: body.data.dueAt ? new Date(body.data.dueAt) : null }
        : {}),
      ...(body.data.reminderOffsetMinutes !== undefined
        ? { reminderOffsetMinutes: body.data.reminderOffsetMinutes }
        : {}),
      ...(body.data.followUp ? { followUp: body.data.followUp } : {}),
      ...(body.data.followUpInterval
        ? { followUpInterval: body.data.followUpInterval }
        : {}),
      ...(body.data.channelDisplay
        ? { channelDisplay: body.data.channelDisplay }
        : {}),
      ...(body.data.originChannelId
        ? { originChannelId: body.data.originChannelId }
        : {}),
      ...(body.data.originMessageId
        ? { originMessageId: body.data.originMessageId }
        : {}),
      ...(body.data.parentTaskId
        ? { parentTaskId: body.data.parentTaskId }
        : {}),
      ...(body.data.rehearsal ? { rehearsal: true } : {}),
      ...(body.data.subtasks
        ? {
            subtasks: body.data.subtasks.map((subtask) => ({
              title: subtask.title,
              assignee: subtask.assignee,
              ...(subtask.criteria !== undefined
                ? { criteria: subtask.criteria }
                : {}),
            })),
          }
        : {}),
      ...(body.data.description !== undefined
        ? { description: body.data.description }
        : {}),
      ...(body.data.verifierAgentId
        ? { verifierAgentId: body.data.verifierAgentId }
        : {}),
      ...(body.data.followUp !== undefined
        ? { followUp: body.data.followUp }
        : {}),
      ...(body.data.followUpInterval !== undefined
        ? { followUpInterval: body.data.followUpInterval }
        : {}),
      ...(body.data.channelDisplay !== undefined
        ? { channelDisplay: body.data.channelDisplay }
        : {}),
    });
    return c.json({ task }, 201);
  });
  app.post('/api/orgs/:orgId/tasks/:taskId/complete', async (c) => {
    const orgId = c.req.param('orgId');
    const taskId = c.req.param('taskId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const current = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, current, member.id);
    const body = taskSubmissionInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid task completion');
    if (!engine.completeHumanTask)
      throw new HttpError(
        501,
        'not_implemented',
        'Human task completion is unavailable',
      );
    const task = await engine.completeHumanTask({
      orgId,
      taskId,
      memberId: member.id,
      ...body.data,
    });
    return c.json({ task });
  });
  app.post('/api/orgs/:orgId/tasks/:taskId/review', async (c) => {
    const orgId = c.req.param('orgId');
    const taskId = c.req.param('taskId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const current = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, current, member.id);
    const body = taskSubmissionInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid task review');
    if (!engine.reviewTask)
      throw new HttpError(501, 'not_implemented', 'Task review is unavailable');
    const task = await engine.reviewTask({
      orgId,
      taskId,
      memberId: member.id,
      ...body.data,
    });
    return c.json({ task });
  });
  app.post('/api/orgs/:orgId/tasks/:taskId/comments', async (c) => {
    const orgId = c.req.param('orgId');
    const taskId = c.req.param('taskId');
    await requireOrg(orgId, c.get('session').user.id);
    const member = await requireOrg(orgId, c.get('session').user.id);
    const task = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, task, member.id);
    const body = taskCommentInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid task comment');
    return c.json({
      task: await engine.commentOnTask({
        orgId,
        taskId,
        memberId: member.id,
        body: body.data.body,
      }),
    });
  });
  app.patch('/api/orgs/:orgId/tasks/:taskId', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const current = await engine.loadTask(orgId, c.req.param('taskId'));
    await requireVisibleTask(orgId, current, member.id);
    const body = taskEditInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid task');
    const task = await engine.editTask({
      orgId,
      taskId: c.req.param('taskId'),
      memberId: member.id,
      patch: {
        ...(body.data.dueAt !== undefined
          ? { dueAt: body.data.dueAt ? new Date(body.data.dueAt) : null }
          : {}),
        ...(body.data.reminderOffsetMinutes !== undefined
          ? { reminderOffsetMinutes: body.data.reminderOffsetMinutes }
          : {}),
        ...(body.data.title !== undefined ? { title: body.data.title } : {}),
        ...(body.data.description !== undefined
          ? { description: body.data.description }
          : {}),
        ...(body.data.criteria !== undefined
          ? {
              criteria: body.data.criteria.map(({ id, text }) =>
                id === undefined ? { text } : { id, text },
              ),
            }
          : {}),
        ...(body.data.followUp !== undefined
          ? { followUp: body.data.followUp }
          : {}),
        ...(body.data.followUpInterval !== undefined
          ? { followUpInterval: body.data.followUpInterval }
          : {}),
        ...(body.data.channelDisplay !== undefined
          ? { channelDisplay: body.data.channelDisplay }
          : {}),
      },
    });
    return c.json({ task });
  });
  app.post('/api/orgs/:orgId/tasks/:taskId/resume', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const taskId = c.req.param('taskId');
    const current = await engine.loadTask(orgId, taskId);
    await requireVisibleTask(orgId, current, member.id);
    const body = taskResumeInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid task resume');
    return c.json({
      task: await engine.resumeTask({
        orgId,
        taskId,
        actor: { kind: 'member', id: member.id },
        note: body.data.note,
      }),
    });
  });
  app.post('/api/orgs/:orgId/tasks/:taskId/cancel', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const current = await engine.loadTask(orgId, c.req.param('taskId'));
    await requireVisibleTask(orgId, current, member.id);
    const task = await engine.cancelTask({
      orgId,
      taskId: c.req.param('taskId'),
      memberId: member.id,
    });
    return c.json({ task });
  });
  // Passo 12 · 24: conversas entre agentes do canal.
  app.get('/api/orgs/:orgId/channels/:channelId/conversations', async (c) => {
    const orgId = c.req.param('orgId');
    const channelId = c.req.param('channelId');
    await requireChannel(orgId, channelId, c.get('session').user.id);
    return c.json({
      conversations: await engine.listConversations(orgId, channelId, 50),
    });
  });
  app.post('/api/orgs/:orgId/conversations/:conversationId/stop', async (c) => {
    const orgId = c.req.param('orgId');
    const conversationId = c.req.param('conversationId');
    await requireOrg(orgId, c.get('session').user.id);
    const [row] = await db
      .select({ channelId: schema.conversations.channelId })
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.orgId, orgId),
          eq(schema.conversations.id, conversationId),
        ),
      );
    if (!row) throw new HttpError(404, 'not_found', 'Conversation not found');
    await requireChannel(orgId, row.channelId, c.get('session').user.id);
    const result = await engine.stopConversation({ orgId, conversationId });
    if (!result.ok) {
      if (result.code === 'not_found')
        throw new HttpError(404, 'not_found', 'Conversation not found');
      throw new HttpError(
        409,
        'conversation_not_active',
        'Conversation is not active',
      );
    }
    return c.json({ conversation: result.conversation });
  });
  // Passo 12 · 04: a falha de run do canal pode ser reexecutada e tem log (erro e passos de erro).
  const requireRunInChannel = async (
    orgId: string,
    runId: string,
    userId: string,
  ) => {
    const [run] = await db
      .select({
        id: schema.agentRuns.id,
        status: schema.agentRuns.status,
        channelId: schema.agentRuns.channelId,
      })
      .from(schema.agentRuns)
      .where(
        and(eq(schema.agentRuns.orgId, orgId), eq(schema.agentRuns.id, runId)),
      );
    if (!run?.channelId) throw new HttpError(404, 'not_found', 'Run not found');
    const { member } = await requireChannel(orgId, run.channelId, userId);
    return { run, member };
  };

  app.post('/api/orgs/:orgId/runs/:runId/retry', async (c) => {
    const orgId = c.req.param('orgId');
    const runId = c.req.param('runId');
    const { member } = await requireRunInChannel(
      orgId,
      runId,
      c.get('session').user.id,
    );
    const result = await engine.retryRun(runId, { memberId: member.id });
    if (!result.ok) {
      if (result.code === 'not_found')
        throw new HttpError(404, 'not_found', 'Run not found');
      if (result.code === 'not_failed')
        throw new HttpError(409, 'run_not_failed', 'Run did not fail');
      if (result.code === 'task_not_blocked')
        throw new HttpError(
          409,
          'task_not_blocked',
          'The task is no longer blocked by this run',
        );
      if (result.code === 'parent_not_waiting')
        throw new HttpError(
          409,
          'parent_not_waiting',
          'The parent run is no longer waiting for this delegation',
        );
      throw new HttpError(409, 'task_run', 'Task runs cannot be retried here');
    }
    return c.json({ run: { id: runId, status: 'queued' } });
  });

  app.get('/api/orgs/:orgId/runs/:runId/log', async (c) => {
    const orgId = c.req.param('orgId');
    const runId = c.req.param('runId');
    await requireRunInChannel(orgId, runId, c.get('session').user.id);
    const [run] = await db
      .select({
        errorCode: schema.agentRuns.errorCode,
        errorMessage: schema.agentRuns.errorMessage,
        transcript: schema.agentRuns.transcript,
      })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    const errorSteps = await db
      .select({
        seq: schema.agentRunSteps.seq,
        data: schema.agentRunSteps.data,
      })
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, runId),
          eq(schema.agentRunSteps.kind, 'error'),
        ),
      )
      .orderBy(asc(schema.agentRunSteps.seq));
    return c.json({
      errorCode: run?.errorCode ?? null,
      errorMessage: run?.errorMessage ?? null,
      steps: errorSteps.map(({ seq, data }) => {
        const failure = (data ?? {}) as Record<string, unknown>;
        return {
          seq,
          code: typeof failure.code === 'string' ? failure.code : null,
          message: typeof failure.message === 'string' ? failure.message : null,
          retryable: failure.retryable === true,
        };
      }),
      transcript: runLogTranscript(run?.transcript),
    });
  });

  app.get('/api/orgs/:orgId/channels/:channelId/messages', async (c) => {
    const orgId = c.req.param('orgId');
    const channelId = c.req.param('channelId');
    const session = c.get('session');
    const { member } = await requireChannel(orgId, channelId, session.user.id);
    const query = z
      .object({
        before: z.string().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .safeParse(c.req.query());
    if (!query.success)
      throw new HttpError(400, 'invalid_query', 'Invalid query');
    let beforeRow: typeof schema.messages.$inferSelect | undefined;
    if (query.data.before) {
      [beforeRow] = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.channelId, channelId),
            eq(schema.messages.id, query.data.before),
          ),
        );
      if (!beforeRow)
        throw new HttpError(400, 'invalid_query', 'before message not found');
    }
    const condition = beforeRow
      ? and(
          eq(schema.messages.channelId, channelId),
          or(
            lt(schema.messages.createdAt, beforeRow.createdAt),
            and(
              eq(schema.messages.createdAt, beforeRow.createdAt),
              lt(schema.messages.id, beforeRow.id),
            ),
          ),
        )
      : eq(schema.messages.channelId, channelId);
    const page = await db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(condition)
      .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
      .limit(query.data.limit);
    const ids = page.map((row) => row.id).reverse();
    let messages = await Promise.all(ids.map((id) => engine.loadMessage(id)));
    const pageTaskIds = [
      ...new Set(messages.flatMap((message) => message.taskId ?? [])),
    ];
    const activeTaskRuns = await db
      .select({ taskId: schema.agentRuns.taskId })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.channelId, channelId),
          inArray(schema.agentRuns.reason, ['task', 'verify']),
          inArray(schema.agentRuns.status, [
            'queued',
            'running',
            'waiting_approval',
            'waiting_input',
            'waiting_agents',
            'waiting_human',
          ]),
          isNotNull(schema.agentRuns.taskId),
        ),
      );
    const activeTaskIds = [
      ...new Set(activeTaskRuns.flatMap(({ taskId }) => taskId ?? [])),
    ];
    const taskIds = [...new Set([...pageTaskIds, ...activeTaskIds])];
    const extraTaskAnchors = activeTaskIds.length
      ? await db
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(
            and(
              inArray(schema.messages.taskId, activeTaskIds),
              eq(schema.messages.authorKind, 'system'),
            ),
          )
      : [];
    const messageIds = [
      ...new Set([...ids, ...extraTaskAnchors.map(({ id }) => id)]),
    ];
    const missingAnchorIds = messageIds.filter((id) => !ids.includes(id));
    if (missingAnchorIds.length) {
      messages = [
        ...messages,
        ...(await Promise.all(
          missingAnchorIds.map((id) => engine.loadMessage(id)),
        )),
      ].sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.id.localeCompare(right.id),
      );
    }
    const tasks = await Promise.all(
      taskIds.map((id) => engine.loadTask(orgId, id)),
    );
    const now = Date.now();
    const runFilters = [
      ...(messageIds.length
        ? [inArray(schema.agentRuns.triggerMessageId, messageIds)]
        : []),
      ...(taskIds.length ? [inArray(schema.agentRuns.taskId, taskIds)] : []),
    ];
    const runs = runFilters.length
      ? await db
          .select({ id: schema.agentRuns.id })
          .from(schema.agentRuns)
          .where(
            and(eq(schema.agentRuns.channelId, channelId), or(...runFilters)),
          )
          .orderBy(asc(schema.agentRuns.createdAt), asc(schema.agentRuns.id))
      : [];
    const loadedRuns = await Promise.all(
      runs.map(({ id }) => engine.loadRun(id)),
    );
    const runIds = loadedRuns.map((run) => run.id);
    const [runRows, silentSteps, runMessages, visibleStepRows, childRows] =
      runIds.length
        ? await Promise.all([
            db
              .select({
                id: schema.agentRuns.id,
                status: schema.agentRuns.status,
                turnSeq: schema.agentRuns.turnSeq,
              })
              .from(schema.agentRuns)
              .where(inArray(schema.agentRuns.id, runIds)),
            db
              .select({
                runId: schema.agentRunSteps.runId,
                data: schema.agentRunSteps.data,
              })
              .from(schema.agentRunSteps)
              .where(
                and(
                  inArray(schema.agentRunSteps.runId, runIds),
                  eq(schema.agentRunSteps.kind, 'silent'),
                ),
              ),
            db
              .select({ runId: schema.messages.runId })
              .from(schema.messages)
              .where(inArray(schema.messages.runId, runIds)),
            db
              .select({ runId: schema.agentRunSteps.runId })
              .from(schema.agentRunSteps)
              .where(
                and(
                  inArray(schema.agentRunSteps.runId, runIds),
                  inArray(schema.agentRunSteps.kind, [...VISIBLE_STEP_KINDS]),
                ),
              ),
            db
              .select({ parentRunId: schema.agentRuns.parentRunId })
              .from(schema.agentRuns)
              .where(inArray(schema.agentRuns.parentRunId, runIds)),
          ])
        : [[], [], [], [], []];
    const runRowById = new Map(runRows.map((row) => [row.id, row]));
    const runsWithMessages = new Set(
      runMessages.flatMap(({ runId }) => (runId ? [runId] : [])),
    );
    const runsWithVisibleSteps = new Set(
      visibleStepRows.map(({ runId }) => runId),
    );
    const runsWithChildren = new Set(
      childRows.flatMap(({ parentRunId }) =>
        parentRunId ? [parentRunId] : [],
      ),
    );
    const hiddenSilentRunIds = new Set<string>();
    for (const step of silentSteps) {
      const run = runRowById.get(step.runId);
      const data = step.data;
      if (
        run?.status === 'done' &&
        !runsWithMessages.has(step.runId) &&
        !runsWithVisibleSteps.has(step.runId) &&
        !runsWithChildren.has(step.runId) &&
        data !== null &&
        typeof data === 'object' &&
        'turnSeq' in data &&
        data.turnSeq === run.turnSeq
      )
        hiddenSilentRunIds.add(step.runId);
    }
    const visibleRuns = loadedRuns.filter(
      (run) =>
        !hiddenSilentRunIds.has(run.id) &&
        run.reason !== 'task' &&
        run.reason !== 'verify' &&
        !run.reason.startsWith('child_'),
    );
    const visibleRunIds = visibleRuns.map((run) => run.id);
    const stepRows = visibleRunIds.length
      ? await db
          .select()
          .from(schema.agentRunSteps)
          .where(
            and(
              inArray(schema.agentRunSteps.runId, visibleRunIds),
              inArray(schema.agentRunSteps.kind, [...VISIBLE_STEP_KINDS]),
            ),
          )
          .orderBy(schema.agentRunSteps.runId, schema.agentRunSteps.seq)
      : [];
    const visibleRunById = new Map(visibleRuns.map((run) => [run.id, run]));
    const controlledDesktopRuns = await resolveControlledDesktopRuns(
      orgId,
      member,
      visibleRunById,
      stepRows,
    );
    const steps = stepRows.reduce((acc, row) => {
      const list = acc.get(row.runId) ?? [];
      if (list.length < 50) {
        const run = visibleRunById.get(row.runId);
        const step = formatVisibleStep(
          row,
          { channelId },
          run,
          member,
          controlledDesktopRuns,
        );
        if (!step) return acc;
        list.push(step);
        acc.set(row.runId, list);
      }
      return acc;
    }, new Map<string, Record<string, unknown>[]>());
    // Cartões: de TODAS as execuções da página (inclusive done/canceled), §7.
    const pageRunIds = runIds;
    const since = new Date(now - 86_400_000);
    const [approvalRows, questionRows] = pageRunIds.length
      ? await Promise.all([
          db
            .select({ row: schema.approvals, memberName: schema.user.name })
            .from(schema.approvals)
            .leftJoin(
              schema.members,
              eq(schema.approvals.decidedByMemberId, schema.members.id),
            )
            .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
            .where(
              and(
                inArray(schema.approvals.runId, pageRunIds),
                or(
                  eq(schema.approvals.status, 'pending'),
                  gte(schema.approvals.decidedAt, since),
                  and(
                    eq(schema.approvals.status, 'expired'),
                    gte(schema.approvals.expiresAt, since),
                  ),
                ),
              ),
            ),
          db
            .select({
              row: schema.agentQuestions,
              memberName: schema.user.name,
            })
            .from(schema.agentQuestions)
            .leftJoin(
              schema.members,
              eq(schema.agentQuestions.answeredByMemberId, schema.members.id),
            )
            .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
            .where(
              and(
                inArray(schema.agentQuestions.runId, pageRunIds),
                or(
                  eq(schema.agentQuestions.status, 'pending'),
                  gte(schema.agentQuestions.answeredAt, since),
                  and(
                    eq(schema.agentQuestions.status, 'expired'),
                    gte(schema.agentQuestions.expiresAt, since),
                  ),
                ),
              ),
            ),
        ])
      : [[], []];
    const approvals = await Promise.all(
      approvalRows.map(async ({ row, memberName }) => ({
        id: row.id,
        runId: row.runId,
        agentId: row.agentId,
        channelId: row.channelId,
        title: row.title,
        detail: row.detail,
        ...(await approvalToolFields(db, row)),
        directory: row.directory,
        reason: row.reason,
        risk: row.risk as 'low' | 'medium' | 'high' | null,
        status: row.status,
        decidedBy: row.decidedByMemberId
          ? { id: row.decidedByMemberId, name: memberName ?? '' }
          : null,
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
    );
    const questions = questionRows.map(({ row, memberName }) => ({
      id: row.id,
      runId: row.runId,
      agentId: row.agentId,
      channelId: row.channelId,
      question: row.question,
      options: row.options,
      status: row.status,
      answer: row.answer,
      answeredBy: row.answeredByMemberId
        ? { id: row.answeredByMemberId, name: memberName ?? '' }
        : null,
      createdAt: row.createdAt.toISOString(),
    }));
    return c.json({
      messages,
      tasks,
      runs: visibleRuns,
      steps: [...steps.values()].flat(),
      approvals,
      questions,
    });
  });
  // Pedidos pendentes para a paleta ⌘K (docs/specs/passo-12/11-paleta-de-comandos.md, R4).
  app.get('/api/orgs/:orgId/approvals/pending', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    // GUI-68: aprovações de workflow entram na mesma lista, com `kind: 'workflow'`.
    const workflowApprovals = (
      await engine.listPendingWorkflowApprovals(orgId, member)
    ).map((approval) => ({
      kind: 'workflow' as const,
      id: approval.id,
      channelId: null,
      agent: null,
      title: approval.title,
      detail: approval.detail,
      risk: null,
      expiresAt: approval.expiresAt,
      workflow: approval.workflow,
    }));
    return c.json({
      approvals: [
        ...(await pendingApprovalsFor(db, { orgId, member })),
        ...workflowApprovals,
      ],
    });
  });
  app.post('/api/orgs/:orgId/approvals/:approvalId/decision', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    // GUI-68: Aprovação humana de workflow usa a mesma rota; o id é o do passo.
    if (await engine.isWorkflowApproval(orgId, c.req.param('approvalId'))) {
      const parsed = z
        .object({ decision: z.enum(['approve', 'deny']) })
        .strict()
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        throw new HttpError(400, 'invalid_body', 'Invalid decision');
      const approval = await engine.decideWorkflowApproval({
        orgId,
        approvalId: c.req.param('approvalId'),
        member,
        decision: parsed.data.decision,
      });
      return c.json({ approval });
    }
    if (!engine.gateway)
      throw new HttpError(500, 'internal_error', 'Gateway unavailable');
    const body = z
      .object({
        decision: z.enum(['approve', 'deny']),
        rememberRule: ruleTextInput.optional(),
        validity: z.enum(['15m', '1h', 'run']).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid decision');
    if (body.data.rememberRule && body.data.decision !== 'deny')
      throw new HttpError(
        400,
        'invalid_body',
        'A rule can only be remembered when denying',
      );
    const approval = await engine.gateway.decideApproval({
      orgId,
      approvalId: c.req.param('approvalId'),
      memberId: member.id,
      decision: body.data.decision,
      ...(body.data.rememberRule
        ? { rememberRule: body.data.rememberRule }
        : {}),
      ...(body.data.validity ? { validity: body.data.validity } : {}),
    });
    return c.json({ approval });
  });
  // Registros estruturados (docs/specs/registros-por-agente R9): só o dono lê e apaga.
  app.get('/api/orgs/:orgId/agents/:agentId/collections', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    return c.json({
      collections: await engine.listAgentCollections(orgId, agentId),
    });
  });
  app.get(
    '/api/orgs/:orgId/agents/:agentId/collections/:name/records',
    async (c) => {
      const { orgId, agentId, name } = c.req.param();
      await requireAgentManager(orgId, c.get('session').user.id, agentId);
      const requested = Number(c.req.query('limit') ?? 200);
      const limit = Number.isInteger(requested)
        ? Math.min(200, Math.max(1, requested))
        : 200;
      return c.json({
        records: await engine.listAgentRecords(orgId, agentId, name, limit),
      });
    },
  );
  app.delete(
    '/api/orgs/:orgId/agents/:agentId/records/:recordId',
    async (c) => {
      const { orgId, agentId, recordId } = c.req.param();
      await requireAgentManager(orgId, c.get('session').user.id, agentId);
      await engine.deleteAgentRecord(orgId, agentId, recordId);
      return c.body(null, 204);
    },
  );
  // Passo 12 · 13 (GUI-28): "Meu dia". Membro vê o que é dele; só o owner da org pede o time.
  app.get('/api/orgs/:orgId/my-day', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const scope = c.req.query('scope') ?? 'me';
    if (scope !== 'me' && scope !== 'team')
      throw new HttpError(400, 'invalid_query', 'Invalid my-day scope');
    if (scope === 'team' && member.role !== 'owner')
      throw new HttpError(
        403,
        'not_owner',
        'Only organization owners can see the team',
      );
    return c.json(await loadMyDay(db, { orgId, member, scope }));
  });
  // Passo 15 · 08: pedidos e perguntas de um agente (DM) ou de uma tarefa (painel).
  app.get('/api/orgs/:orgId/decisions', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const { agentId, taskId } = c.req.query();
    if (Boolean(agentId) === Boolean(taskId))
      throw new HttpError(400, 'invalid_query', 'Use agentId or taskId');
    if (taskId)
      await requireVisibleTask(
        orgId,
        await engine.loadTask(orgId, taskId),
        member.id,
      );
    return c.json(
      await loadDecisions(db, {
        orgId,
        member,
        of: taskId ? { taskId } : { agentId: agentId as string },
      }),
    );
  });
  app.get('/api/orgs/:orgId/agents/:agentId/goals', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    return c.json({ goals: await listAgentGoals(db, orgId, agentId) });
  });
  app.post('/api/orgs/:orgId/agents/:agentId/goals', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const parsed = goalInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid goal');
    const goal = await addAgentGoal(db, orgId, agentId, parsed.data.text);
    await publishTeamEvent({
      type: 'agent.goal.updated',
      orgId,
      agentId,
      goalId: goal.id,
    });
    return c.json({ goal }, 201);
  });
  app.patch('/api/orgs/:orgId/agents/:agentId/goals/:goalId', async (c) => {
    const { orgId, agentId, goalId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const parsed = goalPatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid goal');
    const goal = await updateAgentGoal(db, orgId, agentId, goalId, parsed.data);
    await publishTeamEvent({
      type: 'agent.goal.updated',
      orgId,
      agentId,
      goalId,
    });
    return c.json({ goal });
  });
  app.delete('/api/orgs/:orgId/agents/:agentId/goals/:goalId', async (c) => {
    const { orgId, agentId, goalId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    await removeAgentGoal(db, orgId, agentId, goalId);
    await publishTeamEvent({
      type: 'agent.goal.updated',
      orgId,
      agentId,
      goalId,
    });
    return c.body(null, 204);
  });
  // Passo 12 · 14 (GUI-30): custo vem de `usage_records`; membro vê só os próprios agentes.
  app.get('/api/orgs/:orgId/costs', async (c) => {
    const { orgId } = c.req.param();
    const member = await requireOrg(orgId, c.get('session').user.id);
    const period = c.req.query('period');
    const from = c.req.query('from');
    const to = c.req.query('to');
    const preset = COST_PERIODS.find((p) => p === period);
    if (period !== undefined && !preset)
      throw new HttpError(400, 'invalid_range', 'Invalid cost period');
    const report = await loadCostReport(db, {
      orgId,
      viewer: {
        memberId: member.id,
        role: member.role === 'owner' ? 'owner' : 'member',
      },
      ...(preset ? { period: preset } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
    });
    return c.json(report);
  });
  app.patch('/api/orgs/:orgId/agents/:agentId/budget', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    const parsed = budgetInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid budget');
    const {
      monthlyBudgetUsd,
      alertPercent,
      mode,
      fallbackModel,
      runBudgetUsd,
    } = parsed.data;
    const budget = await setAgentBudget(db, orgId, agentId, {
      monthlyBudgetUsd,
      ...(alertPercent !== undefined ? { alertPercent } : {}),
      ...(mode !== undefined ? { mode } : {}),
      ...(fallbackModel !== undefined ? { fallbackModel } : {}),
      ...(runBudgetUsd !== undefined ? { runBudgetUsd } : {}),
    });
    await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.json({ budget });
  });
  // Passo 12 · 20 (R8): tira a pausa do orçamento; quem gerencia o agente.
  app.post('/api/orgs/:orgId/agents/:agentId/budget/resume', async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(orgId, c.get('session').user.id, agentId);
    if (!(await resumeAgentBudget(db, orgId, agentId)))
      throw new HttpError(404, 'not_found', 'Agent not found');
    await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.body(null, 204);
  });
  // Passo 12 · 20 (R8): orçamento mensal da org; só owner.
  app.patch('/api/orgs/:orgId/budget', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const parsed = orgBudgetInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid budget');
    const budget = await setOrgBudget(db, orgId, parsed.data.monthlyBudgetUsd);
    return c.json({ budget });
  });
  app.get('/api/orgs/:orgId/agents/:agentId/rules', async (c) => {
    const orgId = c.req.param('orgId');
    const agentId = c.req.param('agentId');
    await requireOrg(orgId, c.get('session').user.id);
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    const rules = await db
      .select()
      .from(schema.agentRules)
      .where(
        and(
          eq(schema.agentRules.orgId, orgId),
          eq(schema.agentRules.agentId, agentId),
        ),
      )
      .orderBy(asc(schema.agentRules.createdAt));
    return c.json({ rules });
  });
  app.post('/api/orgs/:orgId/agents/:agentId/rules', async (c) => {
    const orgId = c.req.param('orgId');
    const agentId = c.req.param('agentId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const body = z
      .object({ text: ruleTextInput })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid rule');
    const rule = await db.transaction(async (tx) => {
      const [agent] = await tx
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, agentId),
            eq(schema.agents.orgId, orgId),
            isNull(schema.agents.deletedAt),
          ),
        )
        .for('update');
      if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
      const [count] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.agentRules)
        .where(
          and(
            eq(schema.agentRules.orgId, orgId),
            eq(schema.agentRules.agentId, agentId),
          ),
        );
      if ((count?.count ?? 0) >= 50)
        throw new HttpError(
          409,
          'rule_limit',
          'An agent can have at most 50 rules',
        );
      const [created] = await tx
        .insert(schema.agentRules)
        .values({
          id: newId(),
          orgId,
          agentId,
          text: body.data.text,
          authorMemberId: member.id,
          source: 'human_message',
        })
        .returning();
      return created;
    });
    if (rule)
      await publishTeamEvent({
        type: 'agent.rule.updated',
        orgId,
        agentId,
        ruleId: rule.id,
      });
    return c.json({ rule }, 201);
  });
  app.patch('/api/orgs/:orgId/agents/:agentId/rules/:ruleId', async (c) => {
    const orgId = c.req.param('orgId');
    const agentId = c.req.param('agentId');
    const ruleId = c.req.param('ruleId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const body = z
      .object({ text: ruleTextInput })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid rule');
    const [rule] = await db
      .select()
      .from(schema.agentRules)
      .where(
        and(
          eq(schema.agentRules.id, ruleId),
          eq(schema.agentRules.orgId, orgId),
          eq(schema.agentRules.agentId, agentId),
        ),
      );
    if (!rule) throw new HttpError(404, 'not_found', 'Rule not found');
    if (member.role !== 'owner' && rule.authorMemberId !== member.id)
      throw new HttpError(
        403,
        'forbidden',
        'Only the author or organization owner can edit this rule',
      );
    const [updated] = await db
      .update(schema.agentRules)
      .set({ text: body.data.text, updatedAt: new Date() })
      .where(eq(schema.agentRules.id, ruleId))
      .returning();
    await publishTeamEvent({
      type: 'agent.rule.updated',
      orgId,
      agentId,
      ruleId,
    });
    return c.json({ rule: updated });
  });
  app.delete('/api/orgs/:orgId/agents/:agentId/rules/:ruleId', async (c) => {
    const orgId = c.req.param('orgId');
    const agentId = c.req.param('agentId');
    const ruleId = c.req.param('ruleId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const [rule] = await db
      .select()
      .from(schema.agentRules)
      .where(
        and(
          eq(schema.agentRules.id, ruleId),
          eq(schema.agentRules.orgId, orgId),
          eq(schema.agentRules.agentId, agentId),
        ),
      );
    if (!rule) throw new HttpError(404, 'not_found', 'Rule not found');
    if (member.role !== 'owner' && rule.authorMemberId !== member.id)
      throw new HttpError(
        403,
        'forbidden',
        'Only the author or organization owner can delete this rule',
      );
    await db.delete(schema.agentRules).where(eq(schema.agentRules.id, ruleId));
    await publishTeamEvent({
      type: 'agent.rule.updated',
      orgId,
      agentId,
      ruleId,
    });
    return c.body(null, 204);
  });
  app.get('/api/orgs/:orgId/search/semantic', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const query = z
      .object({
        q: z.string().trim().min(2).max(500),
        limit: z.coerce.number().int().min(1).max(20).default(10),
        kinds: z
          .string()
          .optional()
          .transform((value) =>
            value
              ? value
                  .split(',')
                  .map((kind) => kind.trim())
                  .filter(Boolean)
              : [],
          )
          .pipe(
            z.array(
              z.enum(
                SEMANTIC_KINDS as [SemanticSourceKind, ...SemanticSourceKind[]],
              ),
            ),
          ),
      })
      .safeParse(c.req.query());
    if (!query.success)
      throw new HttpError(400, 'invalid_query', 'Invalid query');
    try {
      const results = await semanticSearch(db, semanticEmbedder, {
        orgId,
        viewer: { kind: 'member', memberId: member.id },
        query: query.data.q,
        limit: query.data.limit,
        kinds: query.data.kinds,
      });
      return c.json({ embedder: semanticEmbedder.id, results });
    } catch (error) {
      if (error instanceof SemanticEmbedderError) {
        console.error('semantic search embedder failed', {
          orgId,
          error: error.causeError,
        });
        throw new HttpError(
          503,
          'embeddings_unavailable',
          'Embeddings provider is unavailable',
        );
      }
      throw error;
    }
  });
  app.post('/api/orgs/:orgId/questions/:questionId/answer', async (c) => {
    if (!engine.gateway)
      throw new HttpError(500, 'internal_error', 'Gateway unavailable');
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const body = z
      .object({ answer: z.string().min(1).max(4000) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid answer');
    const question = await engine.gateway.answerQuestion({
      orgId,
      questionId: c.req.param('questionId'),
      memberId: member.id,
      answer: body.data.answer,
    });
    return c.json({ question });
  });
  const messageBodyLimit = bodyLimit({
    maxSize: MAX_ATTACHMENTS_BYTES + 256 * 1024,
    onError: () => {
      throw new AttachmentError(
        'attachment_total',
        'Attachments exceed 15 MiB in total',
      );
    },
  });
  /** JSON (só texto) ou multipart (`body`, `clientId` e um `files` por anexo). */
  const readMessageInput = async (c: Context) => {
    if (!c.req.header('content-type')?.startsWith('multipart/form-data')) {
      const input = messageInput.safeParse(
        await c.req.json().catch(() => null),
      );
      return input.success ? { ...input.data, files: [] } : null;
    }
    const form = await c.req.formData().catch((error: unknown) => {
      if (error instanceof AttachmentError) throw error;
      return null;
    });
    const files = form?.getAll('files') ?? [];
    const input = messageFormInput.safeParse({
      body: form?.get('body') ?? undefined,
      clientId: form?.get('clientId') ?? undefined,
    });
    if (!form || !input.success || files.some((f) => typeof f === 'string'))
      return null;
    return { ...input.data, files: files as File[] };
  };
  app.get(
    '/api/orgs/:orgId/channels/:channelId/attachments/:attachmentId',
    async (c) => {
      const { orgId, channelId, attachmentId } = c.req.param();
      await requireChannel(orgId, channelId, c.get('session').user.id);
      const file = await loadAttachment(db, { orgId, channelId, attachmentId });
      if (!file) throw new HttpError(404, 'not_found', 'Attachment not found');
      // confere o acesso a cada uso (sair do canal ou da conta vale na hora) sem baixar de novo o que não muda
      const cache = {
        'cache-control': 'private, no-cache',
        etag: `"${attachmentId}"`,
      };
      if (c.req.header('if-none-match')?.includes(cache.etag))
        return new Response(null, { status: 304, headers: cache });
      const ascii = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
      return new Response(Buffer.from(file.content), {
        headers: {
          'content-type': file.mediaType,
          'content-length': String(file.content.byteLength),
          'content-disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'x-content-type-options': 'nosniff',
          // o visualizador de PDF do navegador não abre dentro de `sandbox`
          ...(file.mediaType === 'application/pdf'
            ? {}
            : { 'content-security-policy': "default-src 'none'; sandbox" }),
          ...cache,
        },
      });
    },
  );
  app.post(
    '/api/orgs/:orgId/channels/:channelId/messages',
    messageBodyLimit,
    async (c) => {
      const orgId = c.req.param('orgId');
      const channelId = c.req.param('channelId');
      const session = c.get('session');
      const { channel, member, channelMember } = await requireChannel(
        orgId,
        channelId,
        session.user.id,
      );
      if (channel.kind === 'dm' && !channelMember)
        throw new HttpError(
          403,
          'agent_dm_readonly',
          'Agent-to-agent DMs are read-only',
        );
      const input = await readMessageInput(c);
      if (!input)
        throw new HttpError(400, 'invalid_body', 'Invalid message body');
      const attachments = await Promise.all(
        input.files.map(async (file) => ({
          name: file.name,
          content: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      const result = await engine.postMessage({
        orgId,
        channelId,
        author: { kind: 'member', memberId: member.id },
        ...(input.clientId ? { clientId: input.clientId } : {}),
        body: input.body,
        attachments,
      });
      return c.json(
        { message: result.message, runs: result.runs },
        result.created ? 201 : 200,
      );
    },
  );
  const skillMetadata = async (orgId: string, skillId: string) => {
    const [skill] = await db
      .select()
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill) return null;
    const [teams, agents, files] = await Promise.all([
      db
        .select({ id: schema.skillTeams.teamId })
        .from(schema.skillTeams)
        .where(eq(schema.skillTeams.skillId, skillId)),
      db
        .select({ id: schema.skillAgents.agentId })
        .from(schema.skillAgents)
        .where(eq(schema.skillAgents.skillId, skillId)),
      db
        .select({ name: schema.skillFiles.name })
        .from(schema.skillFiles)
        .where(eq(schema.skillFiles.skillId, skillId)),
    ]);
    return {
      id: skill.id,
      name: skill.name,
      whenToUse: skill.whenToUse,
      scope: skill.scope,
      teamIds: teams.map((x) => x.id),
      agentIds: agents.map((x) => x.id),
      fileNames: files.map((x) => x.name),
      hasInstructions: skill.instructionsMarkdown.length > 0,
    };
  };
  const serializedSkillMarkdown = (
    name: string,
    whenToUse: string,
    instructionsMarkdown: string,
  ) =>
    `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(whenToUse)}\n---\n\n${instructionsMarkdown}`;
  const validateSkillPackageSize = (
    name: string,
    whenToUse: string,
    instructionsMarkdown: string,
    attachmentBytes: number,
  ) => {
    const skillBytes = Buffer.byteLength(
      serializedSkillMarkdown(name, whenToUse, instructionsMarkdown),
      'utf8',
    );
    if (skillBytes > 64 * 1024)
      throw new HttpError(413, 'too_large', 'SKILL.md exceeds 64 KiB');
    if (skillBytes + attachmentBytes > 1024 * 1024)
      throw new HttpError(
        413,
        'too_large',
        'Skill files exceed 1 MiB in total',
      );
  };
  const validateSkillTargets = async (
    orgId: string,
    scope: string,
    teamIds: string[],
    agentIds: string[],
  ) => {
    if (
      new Set(teamIds).size !== teamIds.length ||
      new Set(agentIds).size !== agentIds.length ||
      (scope === 'workspace' && (teamIds.length || agentIds.length)) ||
      (scope === 'teams' && (!teamIds.length || agentIds.length)) ||
      (scope === 'agents' && (!agentIds.length || teamIds.length))
    )
      return false;
    const [teams, agents] = await Promise.all([
      teamIds.length
        ? db
            .select({ id: schema.teams.id })
            .from(schema.teams)
            .where(
              and(
                eq(schema.teams.orgId, orgId),
                inArray(schema.teams.id, teamIds),
                isNull(schema.teams.deletedAt),
              ),
            )
        : [],
      agentIds.length
        ? db
            .select({ id: schema.agents.id })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.orgId, orgId),
                inArray(schema.agents.id, agentIds),
                isNull(schema.agents.deletedAt),
              ),
            )
        : [],
    ]);
    return teams.length === teamIds.length && agents.length === agentIds.length;
  };
  const replaceSkillTargets = async (
    tx: Tx,
    skillId: string,
    scope: string,
    teamIds: string[],
    agentIds: string[],
  ) => {
    await tx
      .delete(schema.skillTeams)
      .where(eq(schema.skillTeams.skillId, skillId));
    await tx
      .delete(schema.skillAgents)
      .where(eq(schema.skillAgents.skillId, skillId));
    if (teamIds.length)
      await tx
        .insert(schema.skillTeams)
        .values(teamIds.map((teamId) => ({ skillId, teamId })));
    if (agentIds.length)
      await tx
        .insert(schema.skillAgents)
        .values(agentIds.map((agentId) => ({ skillId, agentId })));
    await tx
      .update(schema.skills)
      .set({ scope, updatedAt: new Date() })
      .where(eq(schema.skills.id, skillId));
  };
  app.get('/api/orgs/:orgId/skills', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const rows = await db
      .select({ id: schema.skills.id })
      .from(schema.skills)
      .where(eq(schema.skills.orgId, orgId));
    return c.json({
      skills: (
        await Promise.all(rows.map(({ id }) => skillMetadata(orgId, id)))
      ).filter(Boolean),
    });
  });
  app.get('/api/orgs/:orgId/skills/:skillId/content', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    const [skill] = await db
      .select({ instructionsMarkdown: schema.skills.instructionsMarkdown })
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
    return c.json({
      skillId,
      instructionsMarkdown: skill.instructionsMarkdown,
    });
  });
  app.post('/api/orgs/:orgId/skills', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = skillCreateInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid skill');
    const imported = body.data.skillMarkdown
      ? parseSkillMarkdown(body.data.skillMarkdown)
      : null;
    if (body.data.skillMarkdown && !imported)
      throw new HttpError(
        400,
        'invalid_body',
        'SKILL.md needs name and description frontmatter',
      );
    const name = imported?.name ?? body.data.name;
    const whenToUse = imported?.whenToUse ?? body.data.whenToUse;
    const instructionsMarkdown =
      imported?.instructionsMarkdown ?? body.data.instructionsMarkdown ?? '';
    const teamIds = body.data.teamIds ?? [];
    const agentIds = body.data.agentIds ?? [];
    if (
      !name ||
      whenToUse === undefined ||
      !(await validateSkillTargets(orgId, body.data.scope, teamIds, agentIds))
    )
      throw new HttpError(
        400,
        'invalid_body',
        'Invalid skill scope or targets',
      );
    validateSkillPackageSize(name, whenToUse, instructionsMarkdown, 0);
    const skillId = newId();
    await db.transaction(async (tx) => {
      await tx.insert(schema.skills).values({
        id: skillId,
        orgId,
        name,
        whenToUse,
        instructionsMarkdown,
        scope: body.data.scope,
      });
      if (teamIds.length)
        await tx
          .insert(schema.skillTeams)
          .values(teamIds.map((teamId) => ({ skillId, teamId })));
      if (agentIds.length)
        await tx
          .insert(schema.skillAgents)
          .values(agentIds.map((agentId) => ({ skillId, agentId })));
    });
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json(await skillMetadata(orgId, skillId), 201);
  });
  const createImportedSkill = async (
    c: Context,
    imported: ReturnType<typeof importSkillZip>,
    agentIds: string[],
  ) => {
    const orgId = c.req.param('orgId');
    if (!orgId)
      throw new HttpError(400, 'invalid_body', 'Organization is required');
    if (!skillSlug.test(imported.name))
      throw new HttpError(400, 'invalid_body', 'Invalid skill name');
    if (!(await validateSkillTargets(orgId, 'agents', [], agentIds)))
      throw new HttpError(
        400,
        'invalid_body',
        'Agents must belong to this organization',
      );
    validateSkillPackageSize(
      imported.name,
      imported.whenToUse,
      imported.instructionsMarkdown,
      imported.files.reduce(
        (total, file) => total + Buffer.byteLength(file.content, 'utf8'),
        0,
      ),
    );
    const skillId = newId();
    await db.transaction(async (tx) => {
      await tx.insert(schema.skills).values({
        id: skillId,
        orgId,
        name: imported.name,
        whenToUse: imported.whenToUse,
        instructionsMarkdown: imported.instructionsMarkdown,
        scope: 'agents',
      });
      if (agentIds.length)
        await tx
          .insert(schema.skillAgents)
          .values(agentIds.map((agentId) => ({ skillId, agentId })));
      if (imported.files.length)
        await tx.insert(schema.skillFiles).values(
          imported.files.map(({ path, content }) => ({
            id: newId(),
            skillId,
            name: path,
            content: Buffer.from(content, 'utf8'),
          })),
        );
    });
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json(await skillMetadata(orgId, skillId), 201);
  };
  const parseImportTargets = (form: FormData): string[] => {
    const raw = form.get('agentIds');
    if (typeof raw !== 'string') return [];
    try {
      const value: unknown = JSON.parse(raw);
      if (!Array.isArray(value) || value.some((id) => typeof id !== 'string'))
        throw new Error();
      return value;
    } catch {
      throw new HttpError(400, 'invalid_body', 'Invalid skill agents');
    }
  };
  const parseImportPaths = (form: FormData, files: File[]): string[] => {
    const raw = form.get('paths');
    if (raw === null) return files.map((file) => file.name);
    if (typeof raw !== 'string')
      throw new HttpError(400, 'invalid_body', 'Invalid skill directory paths');
    try {
      const value: unknown = JSON.parse(raw);
      if (
        !Array.isArray(value) ||
        value.length !== files.length ||
        value.some((path) => typeof path !== 'string')
      )
        throw new Error();
      return value;
    } catch {
      throw new HttpError(400, 'invalid_body', 'Invalid skill directory paths');
    }
  };
  app.post(
    '/api/orgs/:orgId/skills/import-zip',
    bodyLimit({ maxSize: 10 * 1024 * 1024 + 64 * 1024 }),
    async (c) => {
      const orgId = c.req.param('orgId');
      await requireOwner(orgId, c.get('session').user.id);
      const form = await c.req.formData().catch(() => null);
      const zip = form?.get('file');
      if (!(zip instanceof File) || zip.size > 10 * 1024 * 1024)
        throw new HttpError(
          413,
          'too_large',
          'Skill ZIP must be at most 10 MiB',
        );
      const agentIds = parseImportTargets(form!);
      let imported: ReturnType<typeof importSkillZip>;
      try {
        imported = importSkillZip(new Uint8Array(await zip.arrayBuffer()));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Invalid skill ZIP';
        throw new HttpError(
          message.includes('exceeds') ? 413 : 400,
          message.includes('exceeds') ? 'too_large' : 'invalid_body',
          message,
        );
      }
      return createImportedSkill(c, imported, agentIds);
    },
  );
  app.post(
    '/api/orgs/:orgId/skills/import-directory',
    bodyLimit({ maxSize: 1024 * 1024 + 64 * 1024 }),
    async (c) => {
      const orgId = c.req.param('orgId');
      await requireOwner(orgId, c.get('session').user.id);
      const form = await c.req.formData().catch(() => null);
      if (!form)
        throw new HttpError(400, 'invalid_body', 'Invalid skill upload');
      const uploads = form.getAll('files');
      if (
        !uploads.length ||
        uploads.length > 100 ||
        uploads.some((file) => !(file instanceof File))
      )
        throw new HttpError(
          400,
          'invalid_body',
          'Directory upload must contain 1 to 100 files',
        );
      const files = uploads as File[];
      if (
        files.some((file) => file.size > 256 * 1024) ||
        files.reduce((sum, file) => sum + file.size, 0) > 1024 * 1024
      )
        throw new HttpError(
          413,
          'too_large',
          'Skill files exceed their size limit',
        );
      let imported: ReturnType<typeof importSkillZip>;
      try {
        const paths = parseImportPaths(form, files);
        imported = importSkillDirectory(
          await Promise.all(
            files.map(async (file, index) => ({
              path: paths[index] ?? file.name,
              content: new Uint8Array(await file.arrayBuffer()),
            })),
          ),
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Invalid skill directory';
        throw new HttpError(
          message.includes('exceeds') ? 413 : 400,
          message.includes('exceeds') ? 'too_large' : 'invalid_body',
          message,
        );
      }
      return createImportedSkill(c, imported, parseImportTargets(form));
    },
  );
  app.patch('/api/orgs/:orgId/skills/:skillId', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = skillPatchInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid skill');
    const row = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: schema.skills.id,
          name: schema.skills.name,
          whenToUse: schema.skills.whenToUse,
          instructionsMarkdown: schema.skills.instructionsMarkdown,
          scope: schema.skills.scope,
        })
        .from(schema.skills)
        .where(
          and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
        )
        .for('update');
      if (!existing) throw new HttpError(404, 'not_found', 'Skill not found');
      if (
        body.data.name !== undefined &&
        body.data.name !== existing.name &&
        !skillSlug.test(body.data.name)
      )
        throw new HttpError(400, 'invalid_body', 'Invalid skill name');
      const nextName = body.data.name ?? existing.name;
      const nextWhenToUse = body.data.whenToUse ?? existing.whenToUse;
      const nextInstructions =
        body.data.instructionsMarkdown ?? existing.instructionsMarkdown;
      const [stored] = await tx
        .select({
          size: sql<number>`coalesce(sum(octet_length(${schema.skillFiles.content})), 0)::int`,
        })
        .from(schema.skillFiles)
        .where(eq(schema.skillFiles.skillId, skillId));
      validateSkillPackageSize(
        nextName,
        nextWhenToUse,
        nextInstructions,
        existing.scope === 'agents' ? (stored?.size ?? 0) : 0,
      );
      const [updated] = await tx
        .update(schema.skills)
        .set({ ...body.data, updatedAt: new Date() })
        .where(
          and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
        )
        .returning({ id: schema.skills.id });
      return updated;
    });
    if (!row) throw new HttpError(404, 'not_found', 'Skill not found');
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json(await skillMetadata(orgId, skillId));
  });
  app.put('/api/orgs/:orgId/skills/:skillId/targets', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = skillTargetsInput.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid skill targets');
    if (
      !(await validateSkillTargets(
        orgId,
        body.data.scope,
        body.data.teamIds,
        body.data.agentIds,
      ))
    )
      throw new HttpError(400, 'invalid_body', 'Invalid skill targets');
    await db.transaction(async (tx) => {
      const [skill] = await tx
        .select({ id: schema.skills.id, scope: schema.skills.scope })
        .from(schema.skills)
        .where(
          and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
        )
        .for('update');
      if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
      if (skill.scope !== 'agents' && skill.scope !== body.data.scope)
        throw new HttpError(
          400,
          'invalid_body',
          'Workspace and team skill scopes cannot be changed',
        );
      await replaceSkillTargets(
        tx,
        skillId,
        body.data.scope,
        body.data.teamIds,
        body.data.agentIds,
      );
    });
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json(await skillMetadata(orgId, skillId));
  });
  app.put('/api/orgs/:orgId/skills/:skillId/agents', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = z
      .object({ agentIds: z.array(z.string().min(1)) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (
      !body.success ||
      !(await validateSkillTargets(orgId, 'agents', [], body.data.agentIds))
    )
      throw new HttpError(400, 'invalid_body', 'Invalid skill agent targets');
    const [skill] = await db
      .select({ id: schema.skills.id, scope: schema.skills.scope })
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill || skill.scope !== 'agents')
      throw new HttpError(404, 'not_found', 'Agent skill not found');
    await db.transaction(async (tx) => {
      await tx
        .delete(schema.skillAgents)
        .where(eq(schema.skillAgents.skillId, skillId));
      if (body.data.agentIds.length)
        await tx
          .insert(schema.skillAgents)
          .values(body.data.agentIds.map((agentId) => ({ skillId, agentId })));
    });
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json(await skillMetadata(orgId, skillId));
  });
  app.delete('/api/orgs/:orgId/skills/:skillId', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    const rows = await db
      .delete(schema.skills)
      .where(and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)))
      .returning({ id: schema.skills.id });
    if (!rows.length) throw new HttpError(404, 'not_found', 'Skill not found');
    await publishTeamEvent({ type: 'skill.deleted', orgId, skillId });
    return c.body(null, 204);
  });
  app.post('/api/orgs/:orgId/skills/:skillId/files', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOwner(orgId, c.get('session').user.id);
    let bodyReadFailed = false;
    const rawBody = await c.req.text().catch(() => {
      bodyReadFailed = true;
      return '';
    });
    if (bodyReadFailed)
      throw new HttpError(413, 'too_large', 'Attachment exceeds 10 MiB');
    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {}
    const body = skillFileInput.safeParse(parsedBody);
    if (!body.success) {
      if (rawBody.length > 13_981_016 + 2048)
        throw new HttpError(413, 'too_large', 'Attachment exceeds 10 MiB');
      throw new HttpError(400, 'invalid_body', 'Invalid skill attachment');
    }
    const content = Buffer.from(body.data.contentBase64, 'base64');
    if (content.toString('base64') !== body.data.contentBase64)
      throw new HttpError(400, 'invalid_body', 'Invalid skill attachment');
    const name = body.data.name.replaceAll('\\', '/');
    if (
      name.includes('\0') ||
      name.startsWith('/') ||
      /^[A-Za-z]:/.test(name) ||
      name
        .split('/')
        .some((segment) => !segment || segment === '.' || segment === '..') ||
      name.toLowerCase() === 'skill.md'
    )
      throw new HttpError(400, 'invalid_body', 'Invalid attachment name');
    const [skill] = await db
      .select({ id: schema.skills.id, scope: schema.skills.scope })
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
    if (skill.scope === 'agents') {
      if (
        body.data.contentBase64.length > 349_528 ||
        content.byteLength > 256 * 1024
      )
        throw new HttpError(413, 'too_large', 'Skill file exceeds 256 KiB');
      const extension = name.split('.').at(-1)?.toLowerCase();
      let textFile = !content.includes(0);
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(content);
      } catch {
        textFile = false;
      }
      if (
        !extension ||
        ![
          'md',
          'txt',
          'json',
          'yaml',
          'yml',
          'toml',
          'csv',
          'xml',
          'html',
          'css',
          'js',
          'ts',
          'py',
          'sh',
        ].includes(extension) ||
        !textFile
      )
        throw new HttpError(
          400,
          'invalid_body',
          'Skill files must be UTF-8 text files',
        );
    } else if (content.byteLength > 10 * 1024 * 1024) {
      throw new HttpError(413, 'too_large', 'Attachment exceeds 10 MiB');
    }
    const fileId = newId();
    try {
      if (skill.scope === 'agents') {
        await db.transaction(async (tx) => {
          const [locked] = await tx
            .select({
              id: schema.skills.id,
              name: schema.skills.name,
              whenToUse: schema.skills.whenToUse,
              instructionsMarkdown: schema.skills.instructionsMarkdown,
              scope: schema.skills.scope,
            })
            .from(schema.skills)
            .where(
              and(
                eq(schema.skills.id, skillId),
                eq(schema.skills.orgId, orgId),
              ),
            )
            .for('update');
          if (!locked || locked.scope !== 'agents')
            throw new HttpError(404, 'not_found', 'Agent skill not found');
          const [stored] = await tx
            .select({
              size: sql<number>`coalesce(sum(octet_length(${schema.skillFiles.content})), 0)::int`,
            })
            .from(schema.skillFiles)
            .where(eq(schema.skillFiles.skillId, skillId));
          if ((stored?.size ?? 0) + content.byteLength > 1024 * 1024)
            throw new HttpError(
              413,
              'too_large',
              'Skill files exceed 1 MiB in total',
            );
          const existingFiles = await tx
            .select({ name: schema.skillFiles.name })
            .from(schema.skillFiles)
            .where(eq(schema.skillFiles.skillId, skillId));
          if (existingFiles.length >= 100)
            throw new HttpError(
              413,
              'too_large',
              'Skill may have at most 100 attachments',
            );
          validateSkillPackageSize(
            locked.name,
            locked.whenToUse,
            locked.instructionsMarkdown,
            (stored?.size ?? 0) + content.byteLength,
          );
          if (
            existingFiles.some(
              (file) => file.name.toLowerCase() === name.toLowerCase(),
            )
          )
            throw new HttpError(
              409,
              'already_exists',
              'Attachment name already exists',
            );
          await tx
            .insert(schema.skillFiles)
            .values({ id: fileId, skillId, name, content });
        });
      } else {
        await db.transaction(async (tx) => {
          const [locked] = await tx
            .select({ id: schema.skills.id, scope: schema.skills.scope })
            .from(schema.skills)
            .where(
              and(
                eq(schema.skills.id, skillId),
                eq(schema.skills.orgId, orgId),
              ),
            )
            .for('update');
          if (!locked) throw new HttpError(404, 'not_found', 'Skill not found');
          if (locked.scope !== skill.scope)
            throw new HttpError(
              409,
              'conflict',
              'Skill changed during attachment upload',
            );
          const existingFiles = await tx
            .select({ name: schema.skillFiles.name })
            .from(schema.skillFiles)
            .where(eq(schema.skillFiles.skillId, skillId));
          if (
            existingFiles.some(
              (file) => file.name.toLowerCase() === name.toLowerCase(),
            )
          )
            throw new HttpError(
              409,
              'already_exists',
              'Attachment name already exists',
            );
          await tx.insert(schema.skillFiles).values({
            id: fileId,
            skillId,
            name,
            content,
          });
        });
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const databaseError = error as {
        code?: unknown;
        constraint?: unknown;
        cause?: { code?: unknown; constraint?: unknown };
      };
      if (
        (databaseError.code === '23505' ||
          databaseError.cause?.code === '23505') &&
        (databaseError.constraint ?? databaseError.cause?.constraint) ===
          'skill_files_skill_name_unique'
      )
        throw new HttpError(
          409,
          'already_exists',
          'Attachment name already exists',
        );
      throw error;
    }
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.json({ id: fileId, name, size: content.byteLength }, 201);
  });
  app.get('/api/orgs/:orgId/skills/:skillId/files', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    await requireOrg(orgId, c.get('session').user.id);
    const [skill] = await db
      .select({ id: schema.skills.id })
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
    const files = await db
      .select({ id: schema.skillFiles.id, name: schema.skillFiles.name })
      .from(schema.skillFiles)
      .where(eq(schema.skillFiles.skillId, skillId));
    return c.json({ files });
  });
  app.delete('/api/orgs/:orgId/skills/:skillId/files/:fileId', async (c) => {
    const orgId = c.req.param('orgId');
    const skillId = c.req.param('skillId');
    const fileId = c.req.param('fileId');
    await requireOwner(orgId, c.get('session').user.id);
    const [skill] = await db
      .select({ id: schema.skills.id })
      .from(schema.skills)
      .where(
        and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
      );
    if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
    const deleted = await db
      .delete(schema.skillFiles)
      .where(
        and(
          eq(schema.skillFiles.id, fileId),
          eq(schema.skillFiles.skillId, skillId),
        ),
      )
      .returning({ id: schema.skillFiles.id });
    if (!deleted.length)
      throw new HttpError(404, 'not_found', 'Attachment not found');
    await publishTeamEvent({ type: 'skill.updated', orgId, skillId });
    return c.body(null, 204);
  });
  app.get(
    '/api/orgs/:orgId/skills/:skillId/files/:fileId/content',
    async (c) => {
      const orgId = c.req.param('orgId');
      const skillId = c.req.param('skillId');
      const fileId = c.req.param('fileId');
      await requireOwner(orgId, c.get('session').user.id);
      const [skill] = await db
        .select({ id: schema.skills.id })
        .from(schema.skills)
        .where(
          and(eq(schema.skills.id, skillId), eq(schema.skills.orgId, orgId)),
        );
      if (!skill) throw new HttpError(404, 'not_found', 'Skill not found');
      const [file] = await db
        .select({
          name: schema.skillFiles.name,
          content: schema.skillFiles.content,
        })
        .from(schema.skillFiles)
        .where(
          and(
            eq(schema.skillFiles.id, fileId),
            eq(schema.skillFiles.skillId, skillId),
          ),
        );
      if (!file)
        throw new HttpError(404, 'not_found', 'Skill attachment not found');
      return c.json({
        name: file.name,
        contentBase64: Buffer.from(file.content).toString('base64'),
        size: file.content.byteLength,
      });
    },
  );
  app.get('/api/orgs/:orgId/agents/:agentId/skills', async (c) => {
    const orgId = c.req.param('orgId');
    const agentId = c.req.param('agentId');
    await requireOrg(orgId, c.get('session').user.id);
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    const teams = await db
      .select({ id: schema.teamMembers.teamId })
      .from(schema.teamMembers)
      .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
      .where(
        and(
          eq(schema.teamMembers.agentId, agentId),
          eq(schema.teams.orgId, orgId),
          isNull(schema.teams.deletedAt),
        ),
      );
    const teamIds = teams.map((x) => x.id);
    const all = await db
      .select({ id: schema.skills.id, scope: schema.skills.scope })
      .from(schema.skills)
      .where(eq(schema.skills.orgId, orgId));
    const ids = all
      .filter(
        (x) =>
          x.scope === 'workspace' ||
          x.scope === 'agents' ||
          x.scope === 'teams',
      )
      .map((x) => x.id);
    const out: unknown[] = [];
    for (const id of ids) {
      const meta = await skillMetadata(orgId, id);
      if (
        meta &&
        (meta.scope === 'workspace' ||
          (meta.scope === 'agents' && meta.agentIds.includes(agentId)) ||
          (meta.scope === 'teams' &&
            meta.teamIds.some((id) => teamIds.includes(id))))
      )
        out.push(meta);
    }
    return c.json({ skills: out });
  });
  app.get('/api/orgs/:orgId/teams/:teamId/skills', async (c) => {
    const orgId = c.req.param('orgId');
    const teamId = c.req.param('teamId');
    await requireOrg(orgId, c.get('session').user.id);
    const [team] = await db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.id, teamId),
          eq(schema.teams.orgId, orgId),
          isNull(schema.teams.deletedAt),
        ),
      );
    if (!team) throw new HttpError(404, 'not_found', 'Team not found');
    const all = await db
      .select({ id: schema.skills.id, scope: schema.skills.scope })
      .from(schema.skills)
      .where(eq(schema.skills.orgId, orgId));
    const out: unknown[] = [];
    for (const row of all) {
      const meta = await skillMetadata(orgId, row.id);
      if (
        meta &&
        (meta.scope === 'workspace' ||
          (meta.scope === 'teams' && meta.teamIds.includes(teamId)))
      )
        out.push(meta);
    }
    return c.json({ skills: out });
  });
  app.get('/api/orgs/:orgId/files', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const root = await resolveFileRoot(orgId, c.req.query('root'));
    const entries = await performFileOperation(orgId, {
      type: 'fs.list',
      root,
      path: c.req.query('path') ?? '',
    });
    return c.json(entries);
  });
  app.get('/api/orgs/:orgId/files/content', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const root = await resolveFileRoot(orgId, c.req.query('root'));
    const content = await performFileOperation(orgId, {
      type: 'fs.read',
      root,
      path: c.req.query('path') ?? '',
    });
    return c.json(content);
  });
  app.put('/api/orgs/:orgId/files/content', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const body = z
      .object({
        root: z.string().min(1).max(256),
        path: z.string().max(4096),
        contentBase64: z.string(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid file content');
    if (body.data.contentBase64.length > 13_981_016)
      throw new HttpError(413, 'too_large', 'File exceeds 10 MiB');
    if (
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        body.data.contentBase64,
      )
    )
      throw new HttpError(400, 'invalid_body', 'Invalid base64 file content');
    if (
      Buffer.from(body.data.contentBase64, 'base64').byteLength >
      10 * 1024 * 1024
    )
      throw new HttpError(413, 'too_large', 'File exceeds 10 MiB');
    const root = await resolveFileRoot(orgId, body.data.root);
    await performFileOperation(orgId, {
      type: 'fs.write',
      root,
      path: body.data.path,
      contentBase64: body.data.contentBase64,
    });
    void publishTeamEvent({
      type: 'file.changed',
      orgId,
      root,
      path: body.data.path,
      action: 'write',
    }).catch(() => {});
    return c.json({ ok: true });
  });
  app.post('/api/orgs/:orgId/files/directories', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const body = z
      .object({ root: z.string().min(1).max(256), path: z.string().max(4096) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid directory');
    const root = await resolveFileRoot(orgId, body.data.root);
    const entry = await performFileOperation(orgId, {
      type: 'fs.mkdir',
      root,
      path: body.data.path,
    });
    void publishTeamEvent({
      type: 'file.changed',
      orgId,
      root,
      path: body.data.path,
      action: 'mkdir',
    }).catch(() => {});
    return c.json(entry);
  });
  app.post('/api/orgs/:orgId/files/move', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const body = z
      .object({
        root: z.string().min(1).max(256),
        from: z.string().min(1).max(4096),
        to: z.string().min(1).max(4096),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'invalid_body', 'Invalid move');
    const root = await resolveFileRoot(orgId, body.data.root);
    const result = await performFileOperation(orgId, {
      type: 'fs.move',
      root,
      from: body.data.from,
      to: body.data.to,
    });
    void publishTeamEvent({
      type: 'file.changed',
      orgId,
      root,
      path: body.data.to,
      action: 'move',
    }).catch(() => {});
    return c.json(result);
  });
  app.delete('/api/orgs/:orgId/files', async (c) => {
    const orgId = c.req.param('orgId');
    await requireFileMember(orgId, c.get('session').user.id);
    const root = await resolveFileRoot(orgId, c.req.query('root'));
    const path = c.req.query('path') ?? '';
    await performFileOperation(orgId, { type: 'fs.delete', root, path });
    void publishTeamEvent({
      type: 'file.changed',
      orgId,
      root,
      path,
      action: 'delete',
    }).catch(() => {});
    return c.body(null, 204);
  });
  const mcpDTO = (row: typeof schema.mcpServers.$inferSelect) => ({
    id: row.id,
    presetKey: row.presetKey,
    name: row.name,
    transport: row.transport,
    auth: row.auth,
    trusted: row.trusted,
    ...(row.url ? { url: row.url } : {}),
    ...(row.command ? { command: row.command } : {}),
    ...(row.transport === 'stdio' ? { args: row.args } : {}),
    secretNames: row.headersCiphertext
      ? secretNames(
          decryptSecret<Record<string, string>>(
            row.headersCiphertext,
            process.env.SECRETS_KEY,
            {
              orgId: row.orgId,
              table: 'mcp_servers',
              recordId: row.id,
              field: 'headers_ciphertext',
            },
          ),
        )
      : row.envCiphertext
        ? secretNames(
            decryptSecret<Record<string, string>>(
              row.envCiphertext,
              process.env.SECRETS_KEY,
              {
                orgId: row.orgId,
                table: 'mcp_servers',
                recordId: row.id,
                field: 'env_ciphertext',
              },
            ),
          )
        : [],
    hasCredentials: Boolean(
      row.headersCiphertext ||
        row.envCiphertext ||
        row.oauthClientId ||
        row.oauthClientSecretCiphertext ||
        row.oauthAccessTokenCiphertext ||
        row.oauthRefreshTokenCiphertext,
    ),
    oauthStatus: row.oauthStatus,
    oauthExpiresAt: row.oauthExpiresAt?.toISOString() ?? null,
  });
  const cliDTO = (
    row: typeof schema.cliTools.$inferSelect,
    availability: 'installed' | 'missing' | 'unknown' = 'unknown',
  ) => ({
    id: row.id,
    presetKey: row.presetKey,
    name: row.name,
    command: row.command,
    description: row.description,
    trusted: row.trusted,
    envNames: row.envCiphertext
      ? secretNames(
          decryptSecret<Record<string, string>>(
            row.envCiphertext,
            process.env.SECRETS_KEY,
            {
              orgId: row.orgId,
              table: 'cli_tools',
              recordId: row.id,
              field: 'env_ciphertext',
            },
          ),
        )
      : [],
    availability,
  });
  const mcpDTOWithLinks = async (
    row: typeof schema.mcpServers.$inferSelect,
  ) => {
    const linked = await db
      .select({ agentId: schema.agentMcpServers.agentId })
      .from(schema.agentMcpServers)
      .where(eq(schema.agentMcpServers.mcpServerId, row.id));
    return {
      ...mcpDTO(row),
      linkedAgentIds: linked.map(({ agentId }) => agentId),
    };
  };
  const mcpDTOsWithLinks = async (
    rows: (typeof schema.mcpServers.$inferSelect)[],
  ) => {
    const ids = rows.map(({ id }) => id);
    const links = ids.length
      ? await db
          .select({
            resourceId: schema.agentMcpServers.mcpServerId,
            agentId: schema.agentMcpServers.agentId,
          })
          .from(schema.agentMcpServers)
          .where(inArray(schema.agentMcpServers.mcpServerId, ids))
      : [];
    const byId = new Map<string, string[]>();
    for (const link of links)
      byId.set(link.resourceId, [
        ...(byId.get(link.resourceId) ?? []),
        link.agentId,
      ]);
    return rows.map((row) => ({
      ...mcpDTO(row),
      linkedAgentIds: byId.get(row.id) ?? [],
    }));
  };
  const cliDTOWithLinks = async (
    row: typeof schema.cliTools.$inferSelect,
    availability: 'installed' | 'missing' | 'unknown' = 'unknown',
  ) => {
    const linked = await db
      .select({ agentId: schema.agentCliTools.agentId })
      .from(schema.agentCliTools)
      .where(eq(schema.agentCliTools.cliToolId, row.id));
    return {
      ...cliDTO(row, availability),
      linkedAgentIds: linked.map(({ agentId }) => agentId),
    };
  };
  const cliDTOsWithLinks = async (
    rows: (typeof schema.cliTools.$inferSelect)[],
    availability: Map<string, 'installed' | 'missing' | 'unknown'> = new Map(),
  ) => {
    const ids = rows.map(({ id }) => id);
    const links = ids.length
      ? await db
          .select({
            resourceId: schema.agentCliTools.cliToolId,
            agentId: schema.agentCliTools.agentId,
          })
          .from(schema.agentCliTools)
          .where(inArray(schema.agentCliTools.cliToolId, ids))
      : [];
    const byId = new Map<string, string[]>();
    for (const link of links)
      byId.set(link.resourceId, [
        ...(byId.get(link.resourceId) ?? []),
        link.agentId,
      ]);
    return rows.map((row) => ({
      ...cliDTO(row, availability.get(row.id) ?? 'unknown'),
      linkedAgentIds: byId.get(row.id) ?? [],
    }));
  };
  const secretRecord = z.record(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    z.string(),
  );
  /** Cabeçalhos HTTP: token RFC 7230 (ex.: `X-API-Key`); env de stdio/CLI segue `secretRecord`. */
  const headerRecord = z.record(
    z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/),
    z.string(),
  );
  const mcpInput = z
    .object({
      name: z
        .string()
        .trim()
        .regex(/^(?!yard$)[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/i),
      transport: z.enum(['http', 'stdio']),
      auth: z.enum(['none', 'header', 'oauth']).default('none'),
      trusted: z.boolean().default(false),
      url: z
        .string()
        .url()
        .refine((value) =>
          ['http:', 'https:'].includes(new URL(value).protocol),
        )
        .optional(),
      headers: headerRecord.optional(),
      oauthClientId: z.string().trim().min(1).max(512).optional(),
      oauthClientSecret: z.string().min(1).max(4096).optional(),
      command: z.string().min(1).max(256).optional(),
      args: z.array(z.string().max(2048)).max(64).optional(),
      env: secretRecord.optional(),
    })
    .strict();
  const cliInput = z
    .object({
      name: z.string().trim().min(1).max(100),
      command: z
        .string()
        .min(1)
        .max(256)
        .regex(/^[A-Za-z0-9_.+-]+$/),
      description: z.string().max(1000).default(''),
      env: secretRecord.optional(),
      trusted: z.boolean().default(false),
    })
    .strict();
  const encryptFor = (
    value: Record<string, string> | undefined,
    orgId: string,
    table: string,
    id: string,
    field: string,
  ) =>
    value && Object.keys(value).length
      ? encryptSecret(value, process.env.SECRETS_KEY, {
          orgId,
          table,
          recordId: id,
          field,
        })
      : null;
  app.get('/api/orgs/:orgId/mcp-servers', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const rows = await db
      .select()
      .from(schema.mcpServers)
      .where(eq(schema.mcpServers.orgId, orgId));
    return c.json({ mcpServers: await mcpDTOsWithLinks(rows) });
  });
  app.post('/api/orgs/:orgId/mcp-servers', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = mcpInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid MCP server');
    const input = body.data;
    const [sameName] = await db
      .select({ id: schema.mcpServers.id })
      .from(schema.mcpServers)
      .where(
        and(
          eq(schema.mcpServers.orgId, orgId),
          eq(schema.mcpServers.name, input.name),
        ),
      );
    if (sameName)
      throw new HttpError(
        409,
        'name_taken',
        'MCP server name is already taken',
      );
    if (
      (input.transport === 'http' &&
        (!input.url ||
          (input.auth === 'header' &&
            !Object.keys(input.headers ?? {}).length) ||
          (input.auth !== 'header' && input.headers !== undefined) ||
          input.env)) ||
      (input.auth !== 'oauth' &&
        (input.oauthClientId !== undefined ||
          input.oauthClientSecret !== undefined)) ||
      (input.transport === 'stdio' &&
        (!input.command || input.url || input.headers || input.auth !== 'none'))
    )
      throw new HttpError(
        400,
        'invalid_body',
        'Invalid MCP server configuration',
      );
    if (input.auth === 'oauth' && input.transport !== 'http')
      throw new HttpError(400, 'invalid_body', 'OAuth requires HTTP transport');
    const id = newId();
    const headersCiphertext = encryptFor(
      input.headers,
      orgId,
      'mcp_servers',
      id,
      'headers_ciphertext',
    );
    const envCiphertext = encryptFor(
      input.env,
      orgId,
      'mcp_servers',
      id,
      'env_ciphertext',
    );
    const [row] = await db
      .insert(schema.mcpServers)
      .values({
        id,
        orgId,
        name: input.name,
        transport: input.transport,
        auth: input.auth,
        trusted: input.trusted,
        url: input.url ?? null,
        command: input.command ?? null,
        args: input.args ?? [],
        headersCiphertext,
        envCiphertext,
        oauthClientId: input.oauthClientId ?? null,
        oauthClientSecretCiphertext: input.oauthClientSecret
          ? encryptSecret(input.oauthClientSecret, process.env.SECRETS_KEY, {
              orgId,
              table: 'mcp_servers',
              recordId: id,
              field: 'oauth_client_secret_ciphertext',
            })
          : null,
      })
      .returning();
    if (!row)
      throw new HttpError(500, 'internal_error', 'Unable to save MCP server');
    await publishTeamEvent({
      type: 'mcp_server.updated',
      orgId,
      mcpServerId: id,
    });
    return c.json(await mcpDTOWithLinks(row), 201);
  });
  app.post('/api/orgs/:orgId/mcp-servers/:id/connect', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    const owner = await requireOwner(orgId, c.get('session').user.id);
    const [server] = await db
      .select()
      .from(schema.mcpServers)
      .where(
        and(eq(schema.mcpServers.id, id), eq(schema.mcpServers.orgId, orgId)),
      );
    if (
      !server ||
      server.auth !== 'oauth' ||
      server.transport !== 'http' ||
      !server.url
    )
      throw new HttpError(404, 'not_found', 'OAuth MCP server not found');
    if (!process.env.BETTER_AUTH_URL && process.env.NODE_ENV !== 'test')
      throw new HttpError(
        500,
        'oauth_unavailable',
        'OAuth callback is not configured',
      );
    const redirectUri = `${(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/api/mcp-oauth/callback`;
    try {
      const metadata = await discoverOAuth(server.url);
      const state = newOAuthState(),
        verifier = newOAuthState();
      const fallback = server.oauthClientId
        ? {
            clientId: server.oauthClientId,
            ...(server.oauthClientSecretCiphertext
              ? {
                  clientSecret: decryptSecret<string>(
                    server.oauthClientSecretCiphertext,
                    process.env.SECRETS_KEY,
                    {
                      orgId,
                      table: 'mcp_servers',
                      recordId: id,
                      field: 'oauth_client_secret_ciphertext',
                    },
                  ),
                }
              : {}),
          }
        : undefined;
      const presetForScopes = server.presetKey
        ? connectorCatalog.find((entry) => entry.key === server.presetKey)
        : undefined;
      const client = await createAuthorizationUrl(
        metadata,
        redirectUri,
        state,
        verifier,
        fallback,
        presetForScopes?.kind === 'mcp'
          ? presetForScopes.oauthScopes
          : undefined,
      );
      const attemptId = newId();
      await db
        .update(schema.mcpOauthAttempts)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(schema.mcpOauthAttempts.mcpServerId, id),
            isNull(schema.mcpOauthAttempts.consumedAt),
          ),
        );
      await db.insert(schema.mcpOauthAttempts).values({
        id: attemptId,
        orgId,
        mcpServerId: id,
        memberId: owner.id,
        stateHash: hashOAuthState(state),
        pkceVerifierCiphertext: encryptSecret(
          verifier,
          process.env.SECRETS_KEY,
          {
            orgId,
            table: 'mcp_oauth_attempts',
            recordId: attemptId,
            field: 'pkce_verifier_ciphertext',
          },
        ),
        redirectUri,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      await db
        .update(schema.mcpServers)
        .set({
          oauthStatus: 'pending',
          oauthClientId: client.clientId,
          ...(client.clientSecret
            ? {
                oauthClientSecretCiphertext: encryptSecret(
                  client.clientSecret,
                  process.env.SECRETS_KEY,
                  {
                    orgId,
                    table: 'mcp_servers',
                    recordId: id,
                    field: 'oauth_client_secret_ciphertext',
                  },
                ),
              }
            : { oauthClientSecretCiphertext: null }),
          oauthIssuer: metadata.issuer,
          oauthResource: metadata.resource ?? server.url,
          updatedAt: new Date(),
        })
        .where(eq(schema.mcpServers.id, id));
      await publishTeamEvent({
        type: 'mcp_oauth.updated',
        orgId,
        mcpServerId: id,
      });
      return c.json({ authorizationUrl: client.url });
    } catch (error) {
      console.error('mcp oauth start failed', {
        mcpServerId: id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new HttpError(
        400,
        'oauth_unavailable',
        'OAuth provider is unavailable',
      );
    }
  });
  /** Origem do web (configurada no servidor, nunca vinda da query) para voltar a Configurações → MCPs. */
  const oauthReturnUrl = () => {
    const raw =
      process.env.WEB_ORIGIN ??
      process.env.BETTER_AUTH_URL ??
      'http://localhost:3000';
    try {
      return `${new URL(raw).origin}/settings?tab=connectors&kind=mcp`;
    } catch {
      return 'http://localhost:3000/settings?tab=connectors&kind=mcp';
    }
  };
  /** Página estática do callback OAuth: nada da query é refletido; CSP restrita com nonce para o redirecionamento. */
  /** O que fazer com cada recusa do provedor (códigos da RFC 6749 e do Google). */
  const OAUTH_REASONS: Record<string, [string, string]> = {
    invalid_client: [
      'O provedor recusou o ID ou o segredo do cliente. Copie os dois de novo, remova o conector e adicione outra vez.',
      'The provider refused the client ID or secret. Copy both again, remove the connector and add it back.',
    ],
    invalid_request: [
      'O provedor recusou o pedido. Confira se o segredo do cliente foi informado ao adicionar o conector.',
      'The provider refused the request. Check that the client secret was entered when adding the connector.',
    ],
    redirect_uri_mismatch: [
      'O endereço de retorno não está autorizado no provedor.',
      'The callback address is not authorized at the provider.',
    ],
  };
  const oauthPage = (
    c: Context,
    kind: 'connected' | 'failed',
    status: 200 | 400,
    refusal?: string,
  ) => {
    const reason = refusal
      ? (OAUTH_REASONS[refusal] ?? [
          `O provedor não concluiu a autorização${/^[a-z_]{1,60}$/.test(refusal) ? ` (${refusal})` : ''}. Tente conectar de novo.`,
          'The provider did not complete the authorization. Try connecting again.',
        ])
      : undefined;
    const nonce = crypto.randomUUID().replaceAll('-', '');
    const target = oauthReturnUrl();
    const ok = kind === 'connected';
    const pt = ok
      ? [
          'Conexão concluída',
          'Você já pode fechar esta aba. Voltando para o Agents Yard…',
        ]
      : [
          'Não foi possível conectar',
          reason?.[0] ??
            'A autorização falhou ou expirou. Voltando para o Agents Yard…',
        ];
    const en = ok
      ? [
          'Connection complete',
          'You can close this tab. Returning to Agents Yard…',
        ]
      : [
          'Could not connect',
          reason?.[1] ??
            'Authorization failed or expired. Returning to Agents Yard…',
        ];
    const esc = (v: string) =>
      v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Agents Yard</title>
<style nonce="${nonce}">body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#111;color:#eee}main{max-width:26rem;padding:1.5rem}h1{font-size:1.25rem}h2{font-size:1rem;margin-top:1.5rem}a{color:#8ab4ff}</style></head>
<body><main data-status="${kind}"><h1>${esc(pt[0] ?? '')}</h1><p>${esc(pt[1] ?? '')}</p><h2>${esc(en[0] ?? '')}</h2><p>${esc(en[1] ?? '')}</p>
<p><a href="${esc(target)}">Agents Yard</a></p></main>
${reason ? '' : `<script nonce="${nonce}">setTimeout(function(){try{window.close()}catch(e){}location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})},1500)</script>`}</body></html>`;
    return c.body(html, status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
  };
  app.get('/api/mcp-oauth/callback', async (c) => {
    const state = c.req.query('state'),
      code = c.req.query('code'),
      oauthError = c.req.query('error');
    if (!state) return oauthPage(c, 'failed', 400);
    const digest = hashOAuthState(state);
    const [attempt] = await db
      .select()
      .from(schema.mcpOauthAttempts)
      .where(eq(schema.mcpOauthAttempts.stateHash, digest));
    if (
      !attempt ||
      !equalOAuthState(attempt.stateHash, digest) ||
      attempt.consumedAt ||
      attempt.expiresAt <= new Date()
    )
      return oauthPage(c, 'failed', 400);
    const [consumed] = await db
      .update(schema.mcpOauthAttempts)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(schema.mcpOauthAttempts.id, attempt.id),
          isNull(schema.mcpOauthAttempts.consumedAt),
          gte(schema.mcpOauthAttempts.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!consumed) return oauthPage(c, 'failed', 400);
    const [server] = await db
      .select()
      .from(schema.mcpServers)
      .where(
        and(
          eq(schema.mcpServers.id, attempt.mcpServerId),
          eq(schema.mcpServers.orgId, attempt.orgId),
        ),
      );
    const redirectUriExpected = `${(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/api/mcp-oauth/callback`;
    const member = server
      ? await memberFor(
          attempt.orgId,
          (
            await db
              .select({ userId: schema.members.userId })
              .from(schema.members)
              .where(eq(schema.members.id, attempt.memberId))
          )[0]?.userId ?? '',
        )
      : undefined;
    if (
      !server?.url ||
      !server.oauthClientId ||
      server.auth !== 'oauth' ||
      server.transport !== 'http' ||
      attempt.redirectUri !== redirectUriExpected ||
      !member ||
      member.role !== 'owner'
    )
      return oauthPage(c, 'failed', 400);
    if (oauthError) {
      await db
        .update(schema.mcpServers)
        .set({ oauthStatus: 'disconnected', updatedAt: new Date() })
        .where(
          and(
            eq(schema.mcpServers.id, attempt.mcpServerId),
            eq(schema.mcpServers.orgId, attempt.orgId),
          ),
        );
      await publishTeamEvent({
        type: 'mcp_oauth.updated',
        orgId: attempt.orgId,
        mcpServerId: attempt.mcpServerId,
      });
      return oauthPage(c, 'failed', 200);
    }
    if (!code) return oauthPage(c, 'failed', 400);
    try {
      const metadata = await discoverOAuth(server.url);
      if (server.oauthIssuer && metadata.issuer !== server.oauthIssuer)
        throw new Error('OAuth issuer changed');
      const verifier = decryptSecret<string>(
        attempt.pkceVerifierCiphertext,
        process.env.SECRETS_KEY,
        {
          orgId: attempt.orgId,
          table: 'mcp_oauth_attempts',
          recordId: attempt.id,
          field: 'pkce_verifier_ciphertext',
        },
      );
      const clientSecret = server.oauthClientSecretCiphertext
        ? decryptSecret<string>(
            server.oauthClientSecretCiphertext,
            process.env.SECRETS_KEY,
            {
              orgId: server.orgId,
              table: 'mcp_servers',
              recordId: server.id,
              field: 'oauth_client_secret_ciphertext',
            },
          )
        : undefined;
      const token = await exchangeAuthorizationCode(metadata, {
        code,
        redirectUri: attempt.redirectUri,
        clientId: server.oauthClientId,
        verifier,
        ...(clientSecret ? { clientSecret } : {}),
      });
      await db
        .update(schema.mcpServers)
        .set({
          oauthAccessTokenCiphertext: encryptSecret(
            token.access_token,
            process.env.SECRETS_KEY,
            {
              orgId: server.orgId,
              table: 'mcp_servers',
              recordId: server.id,
              field: 'oauth_access_token_ciphertext',
            },
          ),
          oauthRefreshTokenCiphertext: token.refresh_token
            ? encryptSecret(token.refresh_token, process.env.SECRETS_KEY, {
                orgId: server.orgId,
                table: 'mcp_servers',
                recordId: server.id,
                field: 'oauth_refresh_token_ciphertext',
              })
            : null,
          oauthExpiresAt: token.expires_in
            ? new Date(Date.now() + token.expires_in * 1000)
            : null,
          oauthStatus: 'connected',
          updatedAt: new Date(),
        })
        .where(eq(schema.mcpServers.id, server.id));
      await publishTeamEvent({
        type: 'mcp_oauth.updated',
        orgId: server.orgId,
        mcpServerId: server.id,
      });
      return oauthPage(c, 'connected', 200);
    } catch (error) {
      console.error('mcp oauth callback failed', {
        mcpServerId: server.id,
        error: error instanceof Error ? error.message : String(error),
      });
      await db
        .update(schema.mcpServers)
        .set({ oauthStatus: 'expired', updatedAt: new Date() })
        .where(eq(schema.mcpServers.id, server.id));
      await publishTeamEvent({
        type: 'mcp_oauth.updated',
        orgId: server.orgId,
        mcpServerId: server.id,
      });
      return oauthPage(
        c,
        'failed',
        400,
        error instanceof Error ? error.message : 'unknown',
      );
    }
  });
  app.patch('/api/orgs/:orgId/mcp-servers/:id', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    await requireOwner(orgId, c.get('session').user.id);
    const body = mcpInput
      .extend({
        auth: z.enum(['none', 'header', 'oauth']).optional(),
        trusted: z.boolean().optional(),
      })
      .partial()
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || !Object.keys(body.data).length)
      throw new HttpError(400, 'invalid_body', 'Invalid MCP server');
    const [existing] = await db
      .select()
      .from(schema.mcpServers)
      .where(
        and(eq(schema.mcpServers.id, id), eq(schema.mcpServers.orgId, orgId)),
      );
    if (!existing)
      throw new HttpError(404, 'not_found', 'MCP server not found');
    const patch = body.data;
    const preset = existing.presetKey
      ? connectorCatalog.find((entry) => entry.key === existing.presetKey)
      : undefined;
    if (preset?.kind === 'mcp') {
      const declaredHeaders = preset.secretFields
        .map((field) => field.header)
        .filter((header): header is string => Boolean(header));
      const declaredEnv = preset.secretFields
        .filter((field) => !field.header)
        .map((field) => field.name);
      if (
        (patch.headers &&
          Object.keys(patch.headers).some(
            (key) => !declaredHeaders.includes(key),
          )) ||
        (patch.env &&
          (preset.transport === 'http' ||
            Object.keys(patch.env).some((key) => !declaredEnv.includes(key))))
      )
        throw new HttpError(
          400,
          'invalid_secrets',
          'Secret field is not supported by this preset',
        );
    }
    if (
      existing.presetKey &&
      (['url', 'command', 'args', 'transport', 'auth'] as const).some(
        (field) => {
          if (patch[field] === undefined) return false;
          if (
            field === 'args' &&
            JSON.stringify(patch.args) === JSON.stringify(existing.args)
          )
            return false;
          if (
            field === 'auth' &&
            (patch.auth === 'none' || patch.auth === 'header') &&
            (existing.auth === 'none' || existing.auth === 'header') &&
            preset?.kind === 'mcp' &&
            preset.secretFields.some(
              (secretField) => secretField.header && secretField.optional,
            )
          )
            return false;
          return patch[field] !== existing[field];
        },
      )
    )
      throw new HttpError(
        400,
        'preset_field_locked',
        'Catalog preset fields cannot be changed',
      );
    if (patch.name && patch.name !== existing.name) {
      const [sameName] = await db
        .select({ id: schema.mcpServers.id })
        .from(schema.mcpServers)
        .where(
          and(
            eq(schema.mcpServers.orgId, orgId),
            eq(schema.mcpServers.name, patch.name),
          ),
        );
      if (sameName)
        throw new HttpError(
          409,
          'name_taken',
          'MCP server name is already taken',
        );
    }
    const transport = patch.transport ?? existing.transport;
    const auth = patch.auth ?? existing.auth;
    const switchingTransport = transport !== existing.transport;
    const resetOAuth =
      auth !== 'oauth' ||
      existing.auth !== auth ||
      (patch.url !== undefined && patch.url !== existing.url);
    if (resetOAuth)
      await db
        .update(schema.mcpOauthAttempts)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(schema.mcpOauthAttempts.mcpServerId, id),
            isNull(schema.mcpOauthAttempts.consumedAt),
          ),
        );
    const headersCiphertext =
      patch.headers !== undefined
        ? encryptFor(
            patch.headers,
            orgId,
            'mcp_servers',
            id,
            'headers_ciphertext',
          )
        : switchingTransport || (auth !== existing.auth && auth !== 'header')
          ? null
          : existing.headersCiphertext;
    const envCiphertext =
      patch.env !== undefined
        ? encryptFor(patch.env, orgId, 'mcp_servers', id, 'env_ciphertext')
        : switchingTransport
          ? null
          : existing.envCiphertext;
    const candidateUrl = patch.url ?? existing.url;
    const candidateCommand = patch.command ?? existing.command;
    if (
      (transport === 'http' &&
        (!candidateUrl ||
          (auth !== 'oauth' &&
            (patch.oauthClientId !== undefined ||
              patch.oauthClientSecret !== undefined)) ||
          (auth === 'header' &&
            !headersCiphertext &&
            !(
              preset?.kind === 'mcp' &&
              preset.secretFields.some(
                (field) => field.header && field.optional,
              )
            )) ||
          (auth !== 'header' && headersCiphertext) ||
          patch.env !== undefined)) ||
      (transport === 'stdio' &&
        (!candidateCommand ||
          auth !== 'none' ||
          headersCiphertext ||
          patch.url !== undefined ||
          patch.headers !== undefined))
    )
      throw new HttpError(
        400,
        'invalid_body',
        'Invalid MCP server configuration',
      );
    const updated = {
      ...patch,
      oauthClientId: resetOAuth
        ? auth === 'oauth'
          ? (patch.oauthClientId ?? existing.oauthClientId)
          : null
        : (patch.oauthClientId ?? existing.oauthClientId),
      oauthClientSecretCiphertext:
        patch.oauthClientSecret !== undefined
          ? encryptSecret(patch.oauthClientSecret, process.env.SECRETS_KEY, {
              orgId,
              table: 'mcp_servers',
              recordId: id,
              field: 'oauth_client_secret_ciphertext',
            })
          : resetOAuth && auth !== 'oauth'
            ? null
            : existing.oauthClientSecretCiphertext,
      ...(resetOAuth
        ? {
            oauthStatus: 'disconnected',
            oauthAccessTokenCiphertext: null,
            oauthRefreshTokenCiphertext: null,
            oauthExpiresAt: null,
            oauthIssuer: null,
            oauthResource: null,
            oauthClientId:
              auth === 'oauth' ? (patch.oauthClientId ?? null) : null,
            oauthClientSecretCiphertext:
              auth === 'oauth' && patch.oauthClientSecret !== undefined
                ? encryptSecret(
                    patch.oauthClientSecret,
                    process.env.SECRETS_KEY,
                    {
                      orgId,
                      table: 'mcp_servers',
                      recordId: id,
                      field: 'oauth_client_secret_ciphertext',
                    },
                  )
                : null,
          }
        : {}),
      headersCiphertext: switchingTransport
        ? transport === 'http'
          ? headersCiphertext
          : null
        : auth === 'none'
          ? null
          : headersCiphertext,
      envCiphertext: switchingTransport
        ? transport === 'stdio'
          ? envCiphertext
          : null
        : envCiphertext,
      ...(switchingTransport && transport === 'stdio' ? { url: null } : {}),
      ...(switchingTransport && transport === 'http'
        ? { command: null, args: [] }
        : {}),
      updatedAt: new Date(),
    };
    delete (updated as Record<string, unknown>).headers;
    delete (updated as Record<string, unknown>).env;
    delete (updated as Record<string, unknown>).oauthClientSecret;
    const [row] = await db
      .update(schema.mcpServers)
      .set(updated)
      .where(
        and(eq(schema.mcpServers.id, id), eq(schema.mcpServers.orgId, orgId)),
      )
      .returning();
    if (!row) throw new HttpError(404, 'not_found', 'MCP server not found');
    await publishTeamEvent({
      type: 'mcp_server.updated',
      orgId,
      mcpServerId: id,
    });
    return c.json(await mcpDTOWithLinks(row));
  });
  app.delete('/api/orgs/:orgId/mcp-servers/:id', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    await requireOwner(orgId, c.get('session').user.id);
    const rows = await db
      .delete(schema.mcpServers)
      .where(
        and(eq(schema.mcpServers.id, id), eq(schema.mcpServers.orgId, orgId)),
      )
      .returning({ id: schema.mcpServers.id });
    if (!rows.length)
      throw new HttpError(404, 'not_found', 'MCP server not found');
    await publishTeamEvent({
      type: 'mcp_server.deleted',
      orgId,
      mcpServerId: id,
    });
    return c.body(null, 204);
  });
  app.get('/api/orgs/:orgId/connectors/catalog', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const [mcps, clis] = await Promise.all([
      db
        .select()
        .from(schema.mcpServers)
        .where(eq(schema.mcpServers.orgId, orgId)),
      db.select().from(schema.cliTools).where(eq(schema.cliTools.orgId, orgId)),
    ]);
    const agentId = c.req.query('agentId');
    const [availabilityAgent] = agentId
      ? await db
          .select({ machineId: schema.agents.machineId })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.id, agentId),
              eq(schema.agents.orgId, orgId),
              isNull(schema.agents.deletedAt),
            ),
          )
      : [];
    const statusRows =
      availabilityAgent?.machineId && clis.length
        ? await db
            .select()
            .from(schema.cliToolMachineStatus)
            .where(
              and(
                inArray(
                  schema.cliToolMachineStatus.cliToolId,
                  clis.map((cli) => cli.id),
                ),
                eq(
                  schema.cliToolMachineStatus.machineId,
                  availabilityAgent.machineId,
                ),
              ),
            )
        : [];
    return c.json({
      connectors: connectorCatalog.map((preset) => {
        const installed =
          preset.kind === 'mcp'
            ? mcps.find((row) => row.presetKey === preset.key)
            : clis.find((row) => row.presetKey === preset.key);
        return {
          ...preset,
          setup: presetSetup(preset),
          installed: installed ? { id: installed.id } : null,
          ...(installed && preset.kind === 'mcp'
            ? {
                oauthStatus: (installed as (typeof mcps)[number]).oauthStatus,
                auth: (installed as (typeof mcps)[number]).auth,
              }
            : {}),
          ...(installed &&
          preset.kind === 'cli' &&
          agentId &&
          availabilityAgent?.machineId
            ? {
                availability: (() => {
                  const status = statusRows.find(
                    (row) => row.cliToolId === installed.id,
                  );
                  return status &&
                    status.checkedAt >=
                      (installed as (typeof clis)[number]).updatedAt
                    ? (status.availability as 'installed' | 'missing')
                    : 'unknown';
                })(),
              }
            : {}),
        };
      }),
    });
  });
  /** Nome que o runner usa como chave do MCP (letras, números, ponto e hífen): espaços e acentos viram hífen. */
  const mcpRuntimeName = (value: string): string => {
    const slug = value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 100);
    return slug && slug.toLowerCase() !== 'yard' ? slug : 'mcp';
  };
  app.post('/api/orgs/:orgId/connectors/catalog/:key/install', async (c) => {
    const orgId = c.req.param('orgId'),
      key = c.req.param('key');
    await requireOwner(orgId, c.get('session').user.id);
    const preset = connectorCatalog.find((entry) => entry.key === key);
    if (!preset)
      throw new HttpError(
        404,
        'preset_not_found',
        'Connector preset not found',
      );
    const body = z
      .object({
        authMode: z.enum(['oauth', 'token']).optional(),
        secrets: secretRecord.optional(),
        trusted: z.boolean().optional(),
        name: z.string().trim().min(1).max(100).optional(),
        agentIds: z.array(z.string().min(1).max(100)).max(100).optional(),
        oauthClient: z
          .object({
            clientId: z.string().trim().min(1).max(512),
            clientSecret: z.string().trim().min(1).max(4096).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(
        400,
        'invalid_body',
        'Invalid connector installation',
      );
    const input = body.data;
    // Passo 12 · 18: só presets sem registro dinâmico aceitam (e exigem) um app OAuth próprio.
    const needsOauthApp = preset.kind === 'mcp' && !!preset.oauthApp;
    if (input.oauthClient && !needsOauthApp)
      throw new HttpError(
        400,
        'invalid_body',
        'This preset does not take an OAuth client',
      );
    if (needsOauthApp && !input.oauthClient)
      throw new HttpError(
        400,
        'oauth_client_required',
        'This preset needs the client ID of your own OAuth app',
      );
    const agentIds = input.agentIds ?? [];
    if (
      new Set(agentIds).size !== agentIds.length ||
      (agentIds.length > 0 &&
        (
          await db
            .select({ id: schema.agents.id })
            .from(schema.agents)
            .where(
              and(
                eq(schema.agents.orgId, orgId),
                isNull(schema.agents.deletedAt),
                inArray(schema.agents.id, agentIds),
              ),
            )
        ).length !== agentIds.length)
    )
      throw new HttpError(400, 'invalid_agent_ids', 'Invalid connector agents');
    const allowedSecrets =
      preset.kind === 'mcp'
        ? preset.secretFields.map((f) => f.name)
        : preset.envFields.map((f) => f.name);
    if (
      Object.keys(input.secrets ?? {}).some(
        (name) => !allowedSecrets.includes(name),
      )
    )
      throw new HttpError(
        400,
        'invalid_secrets',
        'Secret field is not supported by this preset',
      );
    if (
      preset.kind === 'mcp' &&
      preset.authOptions?.includes('token') &&
      !input.authMode
    )
      throw new HttpError(
        400,
        'invalid_auth_mode',
        'Choose an authentication mode',
      );
    if (
      preset.kind === 'mcp' &&
      input.authMode &&
      !preset.authOptions?.includes(input.authMode)
    )
      throw new HttpError(
        400,
        'invalid_auth_mode',
        'Authentication mode is not available for this preset',
      );
    if (
      preset.kind === 'mcp' &&
      input.authMode === 'token' &&
      preset.secretFields.some(
        (field) => !field.optional && !input.secrets?.[field.name]?.trim(),
      )
    )
      throw new HttpError(
        400,
        'invalid_secrets',
        'A token is required for this authentication mode',
      );
    if (
      preset.kind === 'cli' &&
      !preset.loginHint &&
      preset.envFields.some(
        (field) => !field.optional && !input.secrets?.[field.name]?.trim(),
      )
    )
      throw new HttpError(
        400,
        'invalid_secrets',
        'Required credential is missing',
      );
    if (Object.values(input.secrets ?? {}).some((value) => !value.trim()))
      throw new HttpError(
        400,
        'invalid_secrets',
        'Secret values must not be blank',
      );
    const duplicate =
      preset.kind === 'mcp'
        ? await db
            .select({ id: schema.mcpServers.id })
            .from(schema.mcpServers)
            .where(
              and(
                eq(schema.mcpServers.orgId, orgId),
                eq(schema.mcpServers.presetKey, key),
              ),
            )
        : await db
            .select({ id: schema.cliTools.id })
            .from(schema.cliTools)
            .where(
              and(
                eq(schema.cliTools.orgId, orgId),
                eq(schema.cliTools.presetKey, key),
              ),
            );
    if (duplicate.length)
      throw new HttpError(
        409,
        'preset_already_installed',
        'Connector preset is already installed',
      );
    const id = newId(),
      name =
        preset.kind === 'mcp'
          ? mcpRuntimeName(input.name ?? preset.name['pt-BR'])
          : (input.name ?? preset.name['pt-BR']);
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
      const headers: Record<string, string> = {};
      const secretEnv: Record<string, string> = {};
      for (const field of preset.secretFields) {
        const value = input.secrets?.[field.name];
        if (value === undefined) continue;
        if (field.header)
          headers[field.header] = `${field.prefix ?? ''}${value}`;
        else secretEnv[field.name] = value;
      }
      const row = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(schema.mcpServers)
          .values({
            id,
            orgId,
            name,
            presetKey: key,
            transport: preset.transport,
            auth,
            trusted: input.trusted ?? preset.trustedDefault,
            url: preset.url ?? null,
            command: preset.command ?? null,
            args: preset.args ?? [],
            ...(input.oauthClient
              ? {
                  oauthClientId: input.oauthClient.clientId,
                  ...(input.oauthClient.clientSecret
                    ? {
                        oauthClientSecretCiphertext: encryptSecret(
                          input.oauthClient.clientSecret,
                          process.env.SECRETS_KEY,
                          {
                            orgId,
                            table: 'mcp_servers',
                            recordId: id,
                            field: 'oauth_client_secret_ciphertext',
                          },
                        ),
                      }
                    : {}),
                }
              : {}),
            headersCiphertext: encryptFor(
              headers,
              orgId,
              'mcp_servers',
              id,
              'headers_ciphertext',
            ),
            envCiphertext: encryptFor(
              secretEnv,
              orgId,
              'mcp_servers',
              id,
              'env_ciphertext',
            ),
          })
          .returning();
        if (agentIds.length)
          await tx
            .insert(schema.agentMcpServers)
            .values(agentIds.map((agentId) => ({ agentId, mcpServerId: id })));
        return inserted;
      });
      if (!row)
        throw new HttpError(
          500,
          'internal_error',
          'Unable to install connector',
        );
      await publishTeamEvent({
        type: 'mcp_server.updated',
        orgId,
        mcpServerId: id,
      });
      for (const agentId of agentIds)
        await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
      return c.json(await mcpDTOWithLinks(row), 201);
    }
    const envCiphertext = encryptFor(
      input.secrets,
      orgId,
      'cli_tools',
      id,
      'env_ciphertext',
    );
    const row = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(schema.cliTools)
        .values({
          id,
          orgId,
          name,
          presetKey: key,
          command: preset.command,
          description: preset.description['pt-BR'],
          envCiphertext,
          trusted: input.trusted ?? preset.trustedDefault,
        })
        .returning();
      if (agentIds.length)
        await tx
          .insert(schema.agentCliTools)
          .values(agentIds.map((agentId) => ({ agentId, cliToolId: id })));
      return inserted;
    });
    if (!row)
      throw new HttpError(500, 'internal_error', 'Unable to install connector');
    await publishTeamEvent({ type: 'cli_tool.updated', orgId, cliToolId: id });
    for (const agentId of agentIds)
      await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.json(await cliDTOWithLinks(row), 201);
  });
  app.get('/api/orgs/:orgId/cli-tools', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, c.get('session').user.id);
    const rows = await db
      .select()
      .from(schema.cliTools)
      .where(eq(schema.cliTools.orgId, orgId));
    const agentId = c.req.query('agentId');
    const availability = new Map<string, 'installed' | 'missing' | 'unknown'>();
    for (const row of rows) availability.set(row.id, 'unknown');
    if (agentId && rows.length) {
      const [agent] = await db
        .select({ machineId: schema.agents.machineId })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, agentId),
            eq(schema.agents.orgId, orgId),
            isNull(schema.agents.deletedAt),
          ),
        );
      if (agent?.machineId) {
        const statuses = await db
          .select()
          .from(schema.cliToolMachineStatus)
          .where(
            and(
              inArray(
                schema.cliToolMachineStatus.cliToolId,
                rows.map(({ id }) => id),
              ),
              eq(schema.cliToolMachineStatus.machineId, agent.machineId),
            ),
          );
        const byCli = new Map(
          statuses.map((status) => [status.cliToolId, status]),
        );
        for (const row of rows) {
          const status = byCli.get(row.id);
          if (status && status.checkedAt >= row.updatedAt)
            availability.set(
              row.id,
              status.availability as 'installed' | 'missing',
            );
        }
      }
    }
    return c.json({ cliTools: await cliDTOsWithLinks(rows, availability) });
  });
  app.post('/api/orgs/:orgId/cli-tools', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = cliInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid CLI tool');
    const id = newId(),
      input = body.data;
    const [sameName] = await db
      .select({ id: schema.cliTools.id })
      .from(schema.cliTools)
      .where(
        and(
          eq(schema.cliTools.orgId, orgId),
          eq(schema.cliTools.name, input.name),
        ),
      );
    if (sameName)
      throw new HttpError(409, 'name_taken', 'CLI tool name is already taken');
    const envCiphertext = encryptFor(
      input.env,
      orgId,
      'cli_tools',
      id,
      'env_ciphertext',
    );
    const [row] = await db
      .insert(schema.cliTools)
      .values({
        id,
        orgId,
        name: input.name,
        command: input.command,
        description: input.description,
        envCiphertext,
        trusted: input.trusted,
      })
      .returning();
    if (!row)
      throw new HttpError(500, 'internal_error', 'Unable to save CLI tool');
    await publishTeamEvent({ type: 'cli_tool.updated', orgId, cliToolId: id });
    return c.json(await cliDTOWithLinks(row), 201);
  });
  app.post('/api/orgs/:orgId/cli-tools/check-command', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = z
      .object({ agentId: z.string().min(1), command: cliInput.shape.command })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid CLI check');
    const [agent] = await db
      .select({ machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, body.data.agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'not_found', 'Agent not found');
    // Verificação de digitação: não persiste nada (o estado por máquina é só de CLIs salvas).
    const availability =
      agent.machineId && cliCheck
        ? await cliCheck(agent.machineId, body.data.command)
        : null;
    return c.json({ availability: availability ?? 'unknown' });
  });
  app.post('/api/orgs/:orgId/cli-tools/:id/check', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    await requireOwner(orgId, c.get('session').user.id);
    const body = z
      .object({ agentId: z.string().min(1) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid CLI check');
    const [row] = await db
      .select()
      .from(schema.cliTools)
      .where(and(eq(schema.cliTools.id, id), eq(schema.cliTools.orgId, orgId)));
    if (!row) throw new HttpError(404, 'not_found', 'CLI tool not found');
    const [agent] = await db
      .select({ id: schema.agents.id, machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, body.data.agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) {
      const [deletedAgent] = await db
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(
          and(
            eq(schema.agents.id, body.data.agentId),
            eq(schema.agents.orgId, orgId),
          ),
        );
      if (deletedAgent)
        throw new HttpError(404, 'not_found', 'Agent not found');
      throw new HttpError(400, 'invalid_body', 'Invalid CLI check agent');
    }
    const availability =
      agent.machineId && cliCheck
        ? await cliCheck(agent.machineId, row.command)
        : null;
    if (availability && agent.machineId)
      await db
        .insert(schema.cliToolMachineStatus)
        .values({
          cliToolId: id,
          machineId: agent.machineId,
          availability,
          checkedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            schema.cliToolMachineStatus.cliToolId,
            schema.cliToolMachineStatus.machineId,
          ],
          set: { availability, checkedAt: new Date() },
        });
    return c.json(await cliDTOWithLinks(row, availability ?? 'unknown'));
  });
  app.patch('/api/orgs/:orgId/cli-tools/:id', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    await requireOwner(orgId, c.get('session').user.id);
    const body = cliInput
      .partial()
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || !Object.keys(body.data).length)
      throw new HttpError(400, 'invalid_body', 'Invalid CLI tool');
    const patch = body.data;
    const [existingCli] = await db
      .select()
      .from(schema.cliTools)
      .where(and(eq(schema.cliTools.id, id), eq(schema.cliTools.orgId, orgId)));
    if (!existingCli)
      throw new HttpError(404, 'not_found', 'CLI tool not found');
    if (existingCli.presetKey) {
      const preset = connectorCatalog.find(
        (entry) => entry.key === existingCli.presetKey,
      );
      if (
        preset?.kind === 'cli' &&
        patch.env &&
        Object.keys(patch.env).some(
          (key) => !preset.envFields.some((field) => field.name === key),
        )
      )
        throw new HttpError(
          400,
          'invalid_secrets',
          'Secret field is not supported by this preset',
        );
      if (patch.env && Object.values(patch.env).some((value) => !value.trim()))
        throw new HttpError(
          400,
          'invalid_secrets',
          'Secret values must not be blank',
        );
    }
    if (
      existingCli.presetKey &&
      patch.command !== undefined &&
      patch.command !== existingCli.command
    )
      throw new HttpError(
        400,
        'preset_field_locked',
        'Catalog preset fields cannot be changed',
      );
    if (patch.name) {
      const [sameName] = await db
        .select({ id: schema.cliTools.id })
        .from(schema.cliTools)
        .where(
          and(
            eq(schema.cliTools.orgId, orgId),
            eq(schema.cliTools.name, patch.name),
          ),
        );
      if (sameName && sameName.id !== id)
        throw new HttpError(
          409,
          'name_taken',
          'CLI tool name is already taken',
        );
    }
    const values = {
      ...patch,
      ...(patch.env
        ? {
            envCiphertext: encryptFor(
              patch.env,
              orgId,
              'cli_tools',
              id,
              'env_ciphertext',
            ),
          }
        : {}),
      updatedAt: new Date(),
    };
    delete (values as Record<string, unknown>).env;
    const [row] = await db
      .update(schema.cliTools)
      .set(values)
      .where(and(eq(schema.cliTools.id, id), eq(schema.cliTools.orgId, orgId)))
      .returning();
    if (!row) throw new HttpError(404, 'not_found', 'CLI tool not found');
    await publishTeamEvent({ type: 'cli_tool.updated', orgId, cliToolId: id });
    return c.json(await cliDTOWithLinks(row));
  });
  app.delete('/api/orgs/:orgId/cli-tools/:id', async (c) => {
    const orgId = c.req.param('orgId'),
      id = c.req.param('id');
    await requireOwner(orgId, c.get('session').user.id);
    const rows = await db
      .delete(schema.cliTools)
      .where(and(eq(schema.cliTools.id, id), eq(schema.cliTools.orgId, orgId)))
      .returning({ id: schema.cliTools.id });
    if (!rows.length)
      throw new HttpError(404, 'not_found', 'CLI tool not found');
    await publishTeamEvent({ type: 'cli_tool.deleted', orgId, cliToolId: id });
    return c.body(null, 204);
  });
  const replaceLinks = async (
    orgId: string,
    agentId: string,
    ids: string[],
    kind: 'mcp' | 'cli',
  ) => {
    const agentRows = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agentRows.length) {
      const [deletedAgent] = await db
        .select({ id: schema.agents.id, deletedAt: schema.agents.deletedAt })
        .from(schema.agents)
        .where(
          and(eq(schema.agents.id, agentId), eq(schema.agents.orgId, orgId)),
        );
      if (deletedAgent?.deletedAt)
        throw new HttpError(404, 'not_found', 'Agent not found');
      throw new HttpError(400, 'invalid_body', 'Invalid agent or resource id');
    }
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length !== ids.length)
      throw new HttpError(400, 'invalid_body', 'Duplicate resource id');
    const resource = kind === 'mcp' ? schema.mcpServers : schema.cliTools;
    const rows = uniqueIds.length
      ? await db
          .select({ id: resource.id })
          .from(resource)
          .where(
            and(eq(resource.orgId, orgId), inArray(resource.id, uniqueIds)),
          )
      : [];
    if (rows.length !== uniqueIds.length)
      throw new HttpError(400, 'invalid_body', 'Invalid agent or resource id');
    await db.transaction(async (tx) => {
      if (kind === 'mcp') {
        await tx
          .delete(schema.agentMcpServers)
          .where(eq(schema.agentMcpServers.agentId, agentId));
        if (uniqueIds.length)
          await tx
            .insert(schema.agentMcpServers)
            .values(uniqueIds.map((mcpServerId) => ({ agentId, mcpServerId })));
      } else {
        await tx
          .delete(schema.agentCliTools)
          .where(eq(schema.agentCliTools.agentId, agentId));
        if (uniqueIds.length)
          await tx
            .insert(schema.agentCliTools)
            .values(uniqueIds.map((cliToolId) => ({ agentId, cliToolId })));
      }
    });
  };
  app.put('/api/orgs/:orgId/agents/:agentId/mcp-servers', async (c) => {
    const orgId = c.req.param('orgId'),
      agentId = c.req.param('agentId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = z
      .object({ serverIds: z.array(z.string().min(1)) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid links');
    await replaceLinks(orgId, agentId, body.data.serverIds, 'mcp');
    await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.json({ ok: true });
  });
  app.put('/api/orgs/:orgId/agents/:agentId/cli-tools', async (c) => {
    const orgId = c.req.param('orgId'),
      agentId = c.req.param('agentId');
    await requireOwner(orgId, c.get('session').user.id);
    const body = z
      .object({ cliToolIds: z.array(z.string().min(1)) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid links');
    await replaceLinks(orgId, agentId, body.data.cliToolIds, 'cli');
    await publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.json({ ok: true });
  });
  if (screen)
    registerScreenRoutes(
      app,
      {
        db,
        requireOrg,
        requireOwner,
        requireAgentManager,
        HttpError,
        publishTeamEvent,
      },
      screen,
    );
  if (push)
    registerPushRoutes(app as never, { db, requireOrg, HttpError }, push);
  registerWhatsappRoutes(
    app as never,
    {
      db,
      requireOwner,
      requireOrg,
      HttpError,
      publish: publishTeamEvent,
      embedder: semanticEmbedder,
    },
    whatsapp,
  );
  registerWorkflowRoutes(app, { engine, requireOrg, requireOwner, HttpError });
  return app;
}

class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
