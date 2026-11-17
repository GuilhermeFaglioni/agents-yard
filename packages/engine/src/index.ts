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
export type { EngineJob, JobQueue } from './queue';
export { GraphileWorkerQueue, MemoryJobQueue } from './queue';
export { createGraphileQueue, graphileTaskList } from './queue-graphile';
export type {
  Brain,
  BrainEvent,
  BrainTurn,
  BrainTurnWire,
  EngineDeps,
  EngineEvent,
  MessageDTO,
  RunDTO,
} from './types';
export { EngineError, enginePackage } from './types';
