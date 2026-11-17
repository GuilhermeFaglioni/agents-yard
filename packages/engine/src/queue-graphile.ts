import { sql } from 'drizzle-orm';
import type { TaskList } from 'graphile-worker';
import type { EngineJob, JobQueue } from './queue';

type EngineTaskHandler = {
  executeRun(runId: string): Promise<void>;
};

export function createGraphileQueue(): JobQueue {
  return {
    async enqueue(tx, job: EngineJob) {
      const runner = tx as {
        execute(query: ReturnType<typeof sql>): Promise<unknown>;
      };
      await runner.execute(sql`select graphile_worker.add_job(
        identifier => ${job.name},
        payload => ${JSON.stringify(job.payload)}::json,
        run_at => ${job.runAt ?? null},
        max_attempts => 1,
        job_key => ${job.jobKey},
        priority => ${job.priority}
      )`);
    },
  };
}

export function graphileTaskList(engine: EngineTaskHandler): TaskList {
  return {
    'agent_run.execute': async (payload) => {
      const runId = (payload as { runId: string }).runId;
      await engine.executeRun(runId);
    },
  };
}
