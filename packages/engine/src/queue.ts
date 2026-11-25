import type { Db } from '@agents-yard/db';
export type EngineJob = {
  name: 'agent_run.execute' | 'maintenance.tick' | 'webhook.dispatch';
  // Graphile tasks have different payload shapes; retaining a permissive type
  // keeps consumers which inspect agent_run jobs compatible.
  payload: any;
  jobKey: string;
  priority: 0 | 1 | 2;
  runAt?: Date;
  maxAttempts?: number;
};
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export interface JobQueue {
  enqueue(tx: Tx, job: EngineJob): Promise<void>;
}
export class MemoryJobQueue implements JobQueue {
  readonly jobs: EngineJob[] = [];
  async enqueue(_tx: Tx, job: EngineJob) {
    this.jobs.push(job);
  }
}
