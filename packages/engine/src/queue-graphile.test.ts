import { describe, expect, it } from 'bun:test';
import type { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createGraphileQueue, graphileTaskList } from './queue-graphile';

describe('createGraphileQueue', () => {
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
    expect(queries[0]?.sql).toContain('max_attempts => 1');
    expect(queries[0]?.sql).toContain('job_key =>');
    expect(queries[0]?.sql).toContain('priority =>');
    expect(queries[0]?.params).toEqual([
      'agent_run.execute',
      JSON.stringify({ runId: 'run-123' }),
      runAt,
      'run:run-123:1',
      2,
    ]);
  });
});

describe('graphileTaskList', () => {
  it('A2: direciona o payload runId para engine.executeRun', async () => {
    const calls: string[] = [];
    const tasks = graphileTaskList({
      async executeRun(runId: string) {
        calls.push(runId);
      },
    });

    await tasks['agent_run.execute']?.({ runId: 'run-456' }, {} as never);

    expect(calls).toEqual(['run-456']);
  });
});
