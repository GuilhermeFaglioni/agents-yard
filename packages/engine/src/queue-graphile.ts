import { sql } from 'drizzle-orm';
import type { TaskList } from 'graphile-worker';
import type { EngineJob, JobQueue, Tx } from './queue';
import type { WebhookDispatchPayload } from './routines';

type EngineTaskHandler = {
  executeRun(runId: string): Promise<void>;
  maintenanceTick?(): Promise<unknown>;
  dispatchWebhookDelivery?(payload: WebhookDispatchPayload): Promise<void>;
  executeWorkflowStep?(stepId: string): Promise<void>;
  publishTaskCheckup(
    taskId: string,
    runId: string,
    checkpoint: number,
  ): Promise<void>;
};

export function createGraphileQueue(): JobQueue {
  return {
    async enqueue(tx: Tx, job: EngineJob) {
      await tx.execute(sql`select graphile_worker.add_job(
        identifier => ${job.name},
        payload => ${JSON.stringify(job.payload)}::json,
        run_at => ${job.runAt ?? null},
        max_attempts => ${('maxAttempts' in job ? job.maxAttempts : undefined) ?? 1},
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
    'maintenance.tick': async () => {
      await engine.maintenanceTick?.();
    },
    'webhook.dispatch': async (payload) => {
      if (!engine.dispatchWebhookDelivery)
        throw new Error('Webhook dispatcher is unavailable');
      await engine.dispatchWebhookDelivery(payload as WebhookDispatchPayload);
    },
    'workflow.step': async (payload) => {
      if (!engine.executeWorkflowStep)
        throw new Error('Workflow engine is unavailable');
      await engine.executeWorkflowStep((payload as { stepId: string }).stepId);
    },
    'task.follow_up.checkup': async (payload) => {
      const { taskId, runId, checkpoint } = payload as {
        taskId: string;
        runId: string;
        checkpoint: number;
      };
      await engine.publishTaskCheckup(taskId, runId, checkpoint);
    },
  };
}
