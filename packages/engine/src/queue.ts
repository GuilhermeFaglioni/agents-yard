import type { Db } from '@agents-yard/db';
import { sql } from 'drizzle-orm';

export type EngineJob = {
  name: 'agent_run.execute';
  payload: { runId: string };
  jobKey: string;
  priority: 0 | 1 | 2;
  runAt?: Date;
};
export interface JobQueue {
  enqueue(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    job: EngineJob,
  ): Promise<void>;
}
export class MemoryJobQueue implements JobQueue {
  readonly jobs: EngineJob[] = [];
  async enqueue(_tx: never, job: EngineJob) {
    this.jobs.push(job);
  }
}
export class GraphileWorkerQueue implements JobQueue {
  async enqueue(tx: never, job: EngineJob) {
    const runner = tx as {
      execute(query: ReturnType<typeof sql>): Promise<unknown>;
    };
    await runner.execute(sql`select graphile_worker.add_job(
      ${job.name}, ${JSON.stringify(job.payload)}::json,
      queue_name := null, run_at := ${job.runAt ?? null},
      max_attempts := 1, job_key := ${job.jobKey}, priority := ${job.priority}
    )`);
  }
}
