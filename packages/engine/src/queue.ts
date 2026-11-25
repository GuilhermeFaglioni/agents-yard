import type { Db } from '@agents-yard/db';
export type EngineJob =
  | {
      name: 'agent_run.execute';
      payload: { runId: string };
      jobKey: string;
      priority: 0 | 1 | 2;
      runAt?: Date;
    }
  | {
      name: 'maintenance.tick';
      payload: Record<string, never>;
      jobKey: string;
      priority: 0 | 1 | 2;
      runAt?: Date;
      maxAttempts?: number;
    }
  | {
      name: 'webhook.dispatch';
      payload: unknown;
      jobKey: string;
      priority: 0 | 1 | 2;
      runAt?: Date;
      maxAttempts?: number;
    }
  | {
      name: 'task.follow_up.checkup';
      payload: { taskId: string; runId: string; checkpoint: number };
      jobKey: string;
      priority: 0 | 1 | 2;
      runAt?: Date;
    };
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export interface JobQueue {
  enqueue(tx: Tx, job: EngineJob): Promise<void>;
}
export class MemoryJobQueue implements JobQueue {
  readonly jobs: EngineJob[] = [];
  async enqueue(_tx: Tx, job: EngineJob) {
    if (!this.jobs.some(({ jobKey }) => jobKey === job.jobKey))
      this.jobs.push(job);
  }
}
