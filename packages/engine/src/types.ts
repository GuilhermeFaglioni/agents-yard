import type { Db } from '@agents-yard/db';
import type {
  BrainErrorCode,
  BrainEvent,
  BrainTurnWire,
} from '@agents-yard/protocol';
import type { AttachmentDTO } from './attachments';
import type { TurnCtx } from './gateway/gateway';
import type { JobQueue } from './queue';

export const enginePackage = 'agents-yard-engine';
export type { BrainErrorCode, BrainEvent, BrainTurnWire };
/** Códigos de falha da run: os do cérebro mais os do próprio motor (passo 12 · 20: orçamento). */
export type RunFailureCode = BrainErrorCode | 'budget_exceeded';
export class EngineError extends Error {
  constructor(
    public readonly code:
      | 'ValidationError'
      | 'NotFound'
      | 'Forbidden'
      | 'Conflict',
    message: string,
  ) {
    super(message);
  }
}
export interface Brain {
  readonly kind: 'claude_code';
  run(turn: BrainTurn, signal: AbortSignal): AsyncIterable<BrainEvent>;
}
/** BrainTurn always includes toolToken; new engine turns also include turnCtx. */
export type BrainTurn = Omit<BrainTurnWire, 'followUp'> & {
  followUp?: BrainTurnWire['followUp'];
} & {
  orgId: string;
  turnCtx?: TurnCtx;
  devWorktree?: {
    teamId: string;
    rootTaskId: string;
    repoUrl: string;
    baseBranch: string;
    credentialCliId?: string;
    credentialCliCommand?: string;
    credentialEnv?: Record<string, string>;
  };
};
export type StepDTO = {
  runId: string;
  channelId: string | null;
  taskId: string | null;
  seq: number;
  kind:
    | 'tool_call'
    | 'tool_result'
    | 'delegate'
    | 'message_sent'
    | 'final'
    | 'memory_updated'
    | 'team_memory_updated'
    | 'skill_used'
    | 'screenshot';
  evidenceId?: string | null;
  hidden?: boolean;
  to?: string;
  targetChannelId?: string;
  messageId?: string;
  toolUseId: string | null;
  name: string | null;
  agent: string | null;
  task: string | null;
  summary: string;
  data?: unknown;
  ok: boolean | null;
  createdAt: string;
};
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const TOOL_NAMES = [
  'Read',
  'Glob',
  'Grep',
  'Write',
  'Edit',
  'Bash',
  'WebFetch',
  'WebSearch',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
/** GUI-24: o que o agente está fazendo agora (detalhe opcional para clientes antigos). */
export type AgentActivityDetail =
  | 'queued'
  | 'thinking'
  | 'tool'
  | 'approval'
  | 'question'
  | 'agents'
  | 'blocked';
export type AgentActivity = {
  state: 'idle' | 'working' | 'waiting' | 'offline';
  runId?: string;
  taskId?: string;
  detail?: AgentActivityDetail;
  /** Nome da ferramenta aberta (só com `detail: 'tool'`). */
  tool?: string;
  /** Canal da run que pede ajuda (só com `detail: 'blocked'`). */
  channelId?: string;
};
export type AgentDTO = {
  id: string;
  ownerMemberId: string | null;
  handle: string;
  name: string;
  description: string;
  instructions: string;
  tools: ToolName[];
  model: string | null;
  /** Passo 15 · 02: segue a org, login do computador ou provedor escolhido. */
  modelProviderMode: 'default' | 'machine' | 'provider';
  modelProviderId: string | null;
  effort: Effort | null;
  defaultFollowUp: 'live' | 'checkups' | 'result_only';
  defaultFollowUpInterval: 5 | 15 | 30 | 60;
  /** Passo 10: o dono liga navegador e desktop por agente (padrão desligado). */
  browserEnabled?: boolean;
  desktopEnabled?: boolean;
  role: 'agent' | 'workspace_bot';
  yolo: boolean;
  avatar: unknown | null;
  machineId: string | null;
  createdAt: string;
  teams: { id: string; name: string }[];
  activity: AgentActivity;
  openTasks: number;
  /** Passo 8: ids dos MCPs e CLIs vinculados (somente ids, nunca segredos). */
  mcpServerIds: string[];
  cliToolIds: string[];
  /** Passo 12 · 20: o motor pausou o agente por orçamento (até alguém retomar ou o mês virar). */
  budgetPaused?: boolean;
};
export type ChannelDTO = {
  id: string;
  name: string;
  kind: 'channel' | 'dm';
  dmWith: MemberRef | null;
  unread: number;
  topic: string;
  chiefAgentId: string | null;
  agentsAlwaysReply: boolean;
  createdAt: string;
};
export type AgentDmDTO = {
  channelId: string;
  with: Extract<MemberRef, { kind: 'agent' }> & { avatar: unknown | null };
  messageCount: number;
  lastAt: string | null;
};
export type TeamDTO = {
  id: string;
  kind: 'general' | 'dev';
  envInstructions: string;
  repoUrl: string | null;
  baseBranch: string | null;
  gitCredentialCliId: string | null;
  name: string;
  description: string;
  avatar: unknown | null;
  leader: { id: string; handle: string; name: string };
  members: {
    id: string;
    handle: string;
    name: string;
    avatar: unknown | null;
  }[];
  activeTasks: number;
};
export type TaskStatus =
  | 'open'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'blocked'
  | 'canceled';
export type TaskRefDTO = {
  id: string;
  status: Extract<TaskStatus, 'done' | 'blocked' | 'canceled'>;
};
export type TaskEventKind =
  | 'created'
  | 'started'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'unblocked'
  | 'child_blocked'
  | 'commented'
  | 'canceled'
  | 'reminded'
  | 'overdue'
  | 'edited'
  | 'waiting_children'
  | 'message_sent'
  | 'run_summary'
  | 'review_verdict'
  | 'fix_round';
export type TaskDTO = {
  id: string;
  channelId: string | null;
  title: string;
  description: string;
  criteria: { id: string; text: string }[];
  status: TaskStatus;
  assignee:
    | {
        kind: 'agent';
        id: string;
        handle: string;
        name: string;
        avatar: unknown | null;
      }
    | {
        kind: 'team';
        id: string;
        name: string;
        handle?: string;
        avatar?: unknown | null;
      }
    | {
        kind: 'member';
        id: string;
        name: string;
        handle?: string;
        avatar?: unknown | null;
      };
  verifier: { id: string; handle: string; name: string } | null;
  createdBy: { kind: 'member' | 'agent'; id: string; name: string };
  sourceMessageId: string | null;
  origin: {
    channelId: string;
    channelName: string;
    messageId: string | null;
  } | null;
  parentTaskId: string | null;
  rootTaskId: string | null;
  blocker: {
    reason: string;
    needs: string;
    by: 'agent' | 'system';
    code?: string;
  } | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  dueAt: string | null;
  overdueAt: string | null;
  reminderOffsetMinutes: number;
  originKind:
    | 'manual'
    | 'routine'
    | 'webhook'
    | 'app_event'
    | 'agent'
    | 'workflow';
  /** Modo ensaio (GUI-53). */
  rehearsal?: boolean;
  followUp: 'live' | 'checkups' | 'result_only';
  followUpInterval: 5 | 15 | 30 | 60;
  channelDisplay: 'running' | 'done' | 'message' | 'hidden';
  subtasks: {
    id: string;
    title: string;
    status: TaskStatus;
    assignee: TaskDTO['assignee'];
  }[];
  progress: { done: number; total: number };
  hasBlockedChild: boolean;
};
export type TaskEventDTO = {
  id: string;
  taskId: string;
  seq: number;
  kind: TaskEventKind;
  actor:
    | { kind: 'member' | 'agent'; id: string; name: string }
    | { kind: 'system' };
  data: unknown;
  createdAt: string;
};
export type MemberRef =
  | { kind: 'member'; id: string; name: string }
  | {
      kind: 'agent';
      id: string;
      handle: string;
      name: string;
      role: 'agent' | 'workspace_bot';
    };
export type EngineEvent =
  | RunStepEvent
  | { type: 'agent.updated'; orgId: string; agentId: string }
  | {
      /** Passo 12 · 24: conversa entre agentes mudou (início, turno, fim, parada). */
      type: 'conversation.updated';
      orgId: string;
      channelId: string;
      conversationId: string;
    }
  | {
      /** Passo 12 · 20 (R2/R3): o motor pausou o agente por orçamento. */
      type: 'agent.budget_paused';
      orgId: string;
      agentId: string;
      scope: 'agent' | 'run' | 'org';
    }
  | {
      type: 'agent.rule.updated';
      orgId: string;
      agentId: string;
      ruleId: string;
    }
  | {
      type: 'agent.goal.updated';
      orgId: string;
      agentId: string;
      goalId: string;
    }
  | { type: 'mcp_oauth.updated'; orgId: string; mcpServerId: string }
  | { type: 'models.updated'; orgId: string }
  | {
      type: 'channel.created';
      orgId: string;
      channelId: string;
    }
  | {
      type: 'message.created';
      orgId: string;
      channelId: string | null;
      messageId: string;
      taskId?: string | null;
    }
  | {
      type: 'task.updated';
      orgId: string;
      channelId: string | null;
      taskId: string;
    }
  | {
      type: 'task.overdue';
      orgId: string;
      channelId: string | null;
      taskId: string;
    }
  | {
      type: 'routine.run';
      orgId: string;
      routineId: string;
      runId: string;
      taskId: string | null;
      status: 'created' | 'failed' | 'skipped';
    }
  | {
      type: 'task.event';
      orgId: string;
      channelId: string | null;
      taskId: string;
      eventId: string;
    }
  | {
      type: 'channel.unread';
      orgId: string;
      channelId: string;
      memberId: string;
      unread: number;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: string;
      kind: 'dm';
      channelId: string;
      from: MemberRef;
      preview: string;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: string;
      kind: 'task_done' | 'task_blocked' | 'task_cancelled';
      channelId: string | null;
      taskId: string;
      title: string;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: string;
      kind: 'task_due' | 'task_overdue';
      channelId: string | null;
      taskId: string;
      title: string;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: null;
      kind: 'task_overdue';
      channelId: string;
      taskId: string;
      title: string;
    }
  | {
      type: 'run.updated';
      orgId: string;
      channelId: string | null;
      runId: string;
      taskId?: string | null;
      agentId?: string;
    }
  | {
      type: 'run.delta';
      orgId: string;
      channelId: string | null;
      runId: string;
      taskId: string | null;
      text: string;
    };
export type RunStepEvent = { type: 'run.step'; step: StepDTO };
export type MessageDTO = {
  id: string;
  channelId: string | null;
  body: string;
  metadata?: Record<string, unknown>;
  hop: number;
  createdAt: string;
  clientId: string | null;
  rootMessageId: string | null;
  taskId: string | null;
  taskRef: TaskRefDTO | null;
  sentByTask: { id: string; title: string } | null;
  author:
    | { kind: 'member'; id: string; name: string }
    | {
        kind: 'agent';
        id: string;
        name: string;
        handle: string;
        avatar: unknown | null;
      }
    | { kind: 'system' };
  runId: string | null;
  /** Imagens e PDFs da mensagem (passo 15 · 03); ausente quando não há. */
  attachments?: AttachmentDTO[];
};
export type RunDTO = {
  id: string;
  agentId: string;
  channelId: string | null;
  triggerMessageId: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'waiting_input'
    | 'waiting_agents'
    | 'waiting_human'
    | 'done'
    | 'failed'
    | 'canceled';
  errorCode: RunFailureCode | 'stale' | 'help_timeout' | null;
  reason:
    | 'mention'
    | 'chief'
    | 'handoff'
    | 'task'
    | 'verify'
    | 'dm'
    | 'message'
    | `child_${string}`;
  taskId: string | null;
  parentRunId: string | null;
  task: string | null;
  startedByMemberId: string | null;
  updatedAt: string;
};
export type TaskRunDTO = RunDTO & { steps: StepDTO[] };
export type TaskRunsDTO = { rootTaskId: string; runs: TaskRunDTO[] };
/** Porta de envio externo do nó Mensagem (GUI-68). Quem liga o WhatsApp de verdade é a GUI-54. */
export type WorkflowMessageSender = {
  /** `dedupeKey` é o id do passo: a porta não pode enviar duas vezes a mesma chave. */
  send(message: {
    orgId: string;
    channel: 'whatsapp';
    to: string;
    text: string;
    dedupeKey: string;
  }): Promise<{ status: 'sent'; externalId: string } | { status: 'blocked' }>;
};
export type EngineDeps = {
  db: Db;
  queue: JobQueue;
  brainFor: (
    agent: typeof import('@agents-yard/db').schema.agents.$inferSelect,
  ) => Brain;
  events: { publish(ev: EngineEvent): void | Promise<void> };
  clock?: () => Date;
  retryDelaysMs?: number[];
  gateway?: {
    clearCLIGrants?(runId: string, turnSeq?: number): void;
    closeRun(
      tx: import('./queue').Tx,
      runId: string,
    ): Promise<() => Promise<void>>;
  };
  cancelTaskRuns?: (runIds: string[]) => void;
  cleanupDevWorktree?: (
    orgId: string,
    teamId: string,
    rootTaskId: string,
  ) => Promise<void>;
  /** Envio externo do nó Mensagem (GUI-68); sem ele o passo falha com `channel_unavailable`. */
  messaging?: WorkflowMessageSender;
  /** Embedder da busca semântica (GUI-31); padrão: hash local. */
  embedder?: import('@agents-yard/providers').Embedder;
  /** Camada de inferência das conversas entre agentes (passo 12 · 23); sem ela, só regras. */
  inference?: import('./inference').InferenceLayer;
};
