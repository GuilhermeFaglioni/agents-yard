import { loadMessage, loadRun } from './dto';
import { createRunHandlers } from './execute-run';
import { createPostMessage } from './post-message';
import type { EngineDeps } from './types';

export function createEngine(deps: EngineDeps) {
  const postMessage = createPostMessage(deps);
  const { executeRun, recoverStaleRuns } = createRunHandlers(deps);
  return {
    postMessage,
    executeRun,
    recoverStaleRuns,
    loadMessage: (id: string) => loadMessage(deps.db, id),
    loadRun: (id: string) => loadRun(deps.db, id),
  };
}
export type { EngineJob, JobQueue, Tx } from './queue';
export { MemoryJobQueue } from './queue';
export { createGraphileQueue, graphileTaskList } from './queue-graphile';
export { actionHash } from './gateway/hash';
export { evaluate } from './gateway/policy';
export type { Decision, Evaluation } from './gateway/policy';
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
} from './types';
export { EngineError, enginePackage } from './types';
