import { loadMessage, loadRun } from './dto';
import { createRunHandlers } from './execute-run';
import { createPostMessage } from './post-message';
import type { EngineDeps } from './types';

export function createEngine(deps: EngineDeps) {
  const postMessage = createPostMessage(deps);
  const { executeRun, recoverStaleRuns } = createRunHandlers(deps);
  return { postMessage, executeRun, recoverStaleRuns,
    loadMessage: (id: string) => loadMessage(deps.db, id),
    loadRun: (id: string) => loadRun(deps.db, id),
  };
}
export { enginePackage, EngineError } from './types';
export type { Brain, BrainTurn, BrainEvent, BrainTurnWire, EngineEvent, EngineDeps, MessageDTO, RunDTO } from './types';
export { GraphileWorkerQueue, MemoryJobQueue } from './queue';
export type { EngineJob, JobQueue } from './queue';
