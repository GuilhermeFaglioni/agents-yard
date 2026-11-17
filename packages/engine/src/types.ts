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
  kind: 'tool_call' | 'tool_result';
  toolUseId: string;
  name: string | null;
  summary: string;
  ok: boolean | null;
  createdAt: string;
};
export type EngineEvent =
  | RunStepEvent
  | {
      type: 'message.created';
      orgId: string;
      channelId: string;
      messageId: string;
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
    | 'done'
    | 'failed'
    | 'canceled';
  errorCode: BrainErrorCode | 'stale' | null;
  reason: 'mention' | 'chief' | 'handoff';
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
