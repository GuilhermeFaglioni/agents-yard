import type { Db } from '@agents-yard/db';
import type {
  BrainErrorCode,
  BrainEvent,
  BrainTurnWire,
} from '@agents-yard/protocol';
import type { TurnCtx } from './gateway/gateway';
import type { JobQueue } from './queue';

export const enginePackage = 'agents-yard-engine';
export type { BrainErrorCode, BrainEvent, BrainTurnWire };
export class EngineError extends Error {
  constructor(
    public readonly code: 'ValidationError' | 'NotFound' | 'Forbidden',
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
export type BrainTurn = BrainTurnWire & { orgId: string; turnCtx?: TurnCtx };
export type StepDTO = {
  runId: string;
  channelId: string;
  seq: number;
  kind: 'tool_call' | 'tool_result' | 'delegate';
  toolUseId: string | null;
  name: string | null;
  agent: string | null;
  task: string | null;
  summary: string;
  ok: boolean | null;
  createdAt: string;
};
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AgentDTO = {
  id: string;
  handle: string;
  name: string;
  description: string;
  instructions: string;
  model: string | null;
  effort: Effort | null;
  role: 'agent' | 'workspace_bot';
  avatar: unknown | null;
  machineId: string | null;
  createdAt: string;
};
export type ChannelDTO = {
  id: string;
  name: string;
  topic: string;
  chiefAgentId: string | null;
  agentsAlwaysReply: boolean;
  createdAt: string;
};
export type TaskStatus =
  | 'open'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'blocked'
  | 'canceled';
export type TaskEventKind =
  | 'created'
  | 'started'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'unblocked'
  | 'commented'
  | 'canceled'
  | 'reminded'
  | 'edited';
export type TaskDTO = {
  id: string;
  channelId: string;
  title: string;
  description: string;
  criteria: { id: string; text: string }[];
  status: TaskStatus;
  assignee: { id: string; handle: string; name: string };
  verifier: { id: string; handle: string; name: string };
  createdBy: { kind: 'member' | 'agent'; id: string; name: string };
  sourceMessageId: string | null;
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
  | {
      type: 'message.created';
      orgId: string;
      channelId: string;
      messageId: string;
    }
  | {
      type: 'task.updated';
      orgId: string;
      channelId: string;
      taskId: string;
    }
  | {
      type: 'task.event';
      orgId: string;
      channelId: string;
      taskId: string;
      eventId: string;
    }
  | { type: 'run.updated'; orgId: string; channelId: string; runId: string }
  | {
      type: 'run.delta';
      orgId: string;
      channelId: string;
      runId: string;
      text: string;
    };
export type RunStepEvent = { type: 'run.step'; step: StepDTO };
export type MessageDTO = {
  id: string;
  channelId: string;
  body: string;
  hop: number;
  createdAt: string;
  clientId: string | null;
  rootMessageId: string | null;
  taskId: string | null;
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
};
export type RunDTO = {
  id: string;
  agentId: string;
  channelId: string;
  triggerMessageId: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'waiting_input'
    | 'waiting_agents'
    | 'done'
    | 'failed'
    | 'canceled';
  errorCode: BrainErrorCode | 'stale' | null;
  reason: 'mention' | 'chief' | 'handoff' | 'task' | 'verify';
  taskId: string | null;
  parentRunId: string | null;
  task: string | null;
  updatedAt: string;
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
    closeRun(
      tx: import('./queue').Tx,
      runId: string,
    ): Promise<() => Promise<void>>;
  };
};
