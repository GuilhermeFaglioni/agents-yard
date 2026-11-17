import { loadMessage, loadRun } from './dto';
import { createRunHandlers } from './execute-run';
import { createPostMessage } from './post-message';
import type { EngineDeps } from './types';

export function createEngine(deps: EngineDeps) {
  const postMessage = createPostMessage(deps);
  const { executeRun, recoverStaleRuns, cancelRun } = createRunHandlers(deps);
  return {
    postMessage,
    executeRun,
    recoverStaleRuns,
    cancelRun,
    loadMessage: (id: string) => loadMessage(deps.db, id),
    loadRun: (id: string) => loadRun(deps.db, id),
  };
}
export { formatStepSummary } from './execute-run';
export type {
  ApprovalDTO,
  GatewayEvents,
  QuestionDTO,
  ToolDef,
  TurnCtx,
} from './gateway/gateway';
export { createToolGateway, GatewayError } from './gateway/gateway';
export { actionHash } from './gateway/hash';
export type { Decision, Evaluation } from './gateway/policy';
export { evaluate } from './gateway/policy';
export type { EngineJob, JobQueue, Tx } from './queue';
export { MemoryJobQueue } from './queue';
export { createGraphileQueue, graphileTaskList } from './queue-graphile';
export type {
  Brain,
  BrainErrorCode,
  BrainEvent,
  BrainTurn,
  BrainTurnWire,
  EngineDeps,
  EngineEvent,
  MessageDTO,
  RunDTO,
  RunStepEvent,
  StepDTO,
} from './types';
export { EngineError, enginePackage } from './types';
