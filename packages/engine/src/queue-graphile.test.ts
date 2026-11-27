import { describe, expect, it } from 'bun:test';
import { newId } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createGraphileQueue, graphileTaskList } from './queue-graphile';

async function migrateGraphileWorker(
  db: Awaited<ReturnType<typeof createTestDb>>,
) {
  const workerEntry = new URL(import.meta.resolve('graphile-worker'));
  const { migrations } = await import(
    new URL('./generated/sql.js', workerEntry).href
  );
  await db.$client.exec(`
    create schema graphile_worker;
    create table graphile_worker.migrations (
      id int primary key, ts timestamptz default now() not null,
      breaking boolean not null default false
    );
  `);
  for (const [, migration] of Object.entries(migrations).sort()) {
    const replaced = (migration as string).replace(
      /:GRAPHILE_WORKER_SCHEMA\b/g,
      'graphile_worker',
    );
    await db.$client.exec(replaced);
  }
}

describe('createGraphileQueue', () => {
  it('integra com migrações reais e respeita a transação e idempotência da chave', async () => {
    const db = await createTestDb();
    try {
      await migrateGraphileWorker(db);
      const queue = createGraphileQueue();
      const rolledBackKey = `rollback:${newId()}`;
      await expect(
        db.transaction(async (tx) => {
          await queue.enqueue(tx, {
            name: 'agent_run.execute',
            payload: { runId: 'rollback-run' },
            jobKey: rolledBackKey,
            priority: 0,
          });
          throw new Error('rollback transaction');
        }),
      ).rejects.toThrow('rollback transaction');

      const runAt = new Date(Date.now() + 60_000);
      const nullKey = `null:${newId()}`;
      const futureKey = `future:${newId()}`;
      await db.transaction(async (tx) => {
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId: 'null-run' },
          jobKey: nullKey,
          priority: 0,
        });
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId: 'future-run' },
          jobKey: futureKey,
          priority: 2,
          runAt,
        });
      });
      await db.transaction(async (tx) => {
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId: 'duplicate-run' },
          jobKey: futureKey,
          priority: 2,
          runAt,
        });
      });
      const result = (await db.execute(sql`
        select key, max_attempts, priority, run_at
        from graphile_worker.jobs
        order by key
      `)) as {
        rows: Array<{
          key: string;
          max_attempts: number;
          priority: number;
          run_at: Date;
        }>;
      };
      const rows = result.rows;
      expect(rows).toHaveLength(2);
      expect(rows.map((job) => job.key)).toEqual([nullKey, futureKey].sort());
      expect(rows.every((job) => job.max_attempts === 1)).toBe(true);
      const immediateJob = rows.find((job) => job.key === nullKey);
      const scheduledJob = rows.find((job) => job.key === futureKey);
      expect(immediateJob).toBeDefined();
      expect(scheduledJob).toBeDefined();
      expect(immediateJob?.priority).toBe(0);
      expect(new Date(immediateJob?.run_at ?? 0).getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      expect(scheduledJob?.priority).toBe(2);
      expect(new Date(scheduledJob?.run_at ?? 0).getTime()).toBe(
        runAt.getTime(),
      );
    } finally {
      await db.$client.close();
    }
  });

  it('A1: enfileira pelo SQL Graphile na transação recebida', async () => {
    const queries: ReturnType<PgDialect['sqlToQuery']>[] = [];
    const tx = {
      execute(query: ReturnType<typeof sql>) {
        queries.push(new PgDialect().sqlToQuery(query));
      },
    };
    const runAt = new Date('2026-11-17T12:34:56.000Z');

    await createGraphileQueue().enqueue(tx as never, {
      name: 'agent_run.execute',
      payload: { runId: 'run-123' },
      jobKey: 'run:run-123:1',
      priority: 2,
      runAt,
    });

    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain('graphile_worker.add_job');
    expect(queries[0]?.sql).toContain('identifier =>');
    expect(queries[0]?.sql).toContain('payload =>');
    expect(queries[0]?.sql).toContain('max_attempts =>');
    expect(queries[0]?.sql).toContain('job_key =>');
    expect(queries[0]?.sql).toContain('priority =>');
    expect(queries[0]?.params).toEqual([
      'agent_run.execute',
      JSON.stringify({ runId: 'run-123' }),
      runAt,
      1,
      'run:run-123:1',
      2,
    ]);

    await createGraphileQueue().enqueue(tx as never, {
      name: 'webhook.dispatch',
      payload: { deliveryId: 'delivery-123' },
      jobKey: 'webhook:delivery-123',
      priority: 1,
      maxAttempts: 10,
    });
    expect(queries[1]?.params[3]).toBe(10);
  });
});

describe('graphileTaskList', () => {
  it('A2: direciona o payload runId para engine.executeRun', async () => {
    const calls: string[] = [];
    const tasks = graphileTaskList({
      async executeRun(runId: string) {
        calls.push(runId);
      },
      async publishTaskCheckup() {},
    });

    await tasks['agent_run.execute']?.({ runId: 'run-456' }, {} as never);

    expect(calls).toEqual(['run-456']);
  });
});
