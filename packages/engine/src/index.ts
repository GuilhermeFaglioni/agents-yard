import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { BrainEvent, BrainTurnWire } from '@agents-yard/protocol';
import { and, eq, inArray, sql } from 'drizzle-orm';

export const enginePackage = 'agents-yard-engine';
export type { BrainEvent, BrainTurnWire };

export class EngineError extends Error {
  constructor(
    public readonly code: 'ValidationError' | 'NotFound' | 'Forbidden',
    message: string,
  ) {
    super(message);
  }
}
export interface Brain {
  readonly kind: 'claude_code';
  run(turn: BrainTurn, signal: AbortSignal): AsyncIterable<BrainEvent>;
}
export type BrainTurn = BrainTurnWire & { orgId: string };
export type EngineEvent =
  | {
      type: 'message.created';
      orgId: string;
      channelId: string;
      messageId: string;
    }
  | { type: 'run.updated'; orgId: string; channelId: string; runId: string }
  | {
      type: 'run.delta';
      orgId: string;
      channelId: string;
      runId: string;
      text: string;
    };
export interface JobQueue {
  enqueue(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    job: {
      name: 'agent_run.execute';
      payload: { runId: string };
      jobKey: string;
      priority: 0 | 1 | 2;
      runAt?: Date;
    },
  ): Promise<void>;
}
export class MemoryJobQueue implements JobQueue {
  readonly jobs: Array<{
    name: 'agent_run.execute';
    payload: { runId: string };
    jobKey: string;
    priority: 0 | 1 | 2;
    runAt?: Date;
  }> = [];
  async enqueue(_tx: never, job: (typeof this.jobs)[number]) {
    this.jobs.push(job);
  }
}
export class GraphileWorkerQueue implements JobQueue {
  async enqueue(
    tx: never,
    job: (typeof MemoryJobQueue.prototype.jobs)[number],
  ) {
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
export type MessageDTO = {
  id: string;
  channelId: string;
  body: string;
  hop: number;
  createdAt: string;
  clientId: string | null;
  author: { kind: 'member'; id: string; name: string };
  runId: string | null;
};
export type RunDTO = {
  id: string;
  agentId: string;
  channelId: string;
  triggerMessageId: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  errorCode: string | null;
};
export type EngineDeps = {
  db: Db;
  queue: JobQueue;
  brainFor: (agent: typeof schema.agents.$inferSelect) => Brain;
  events: { publish(ev: EngineEvent): void | Promise<void> };
  clock?: () => Date;
  retryDelaysMs?: number[];
};

export function createEngine({ db, queue, events }: EngineDeps) {
  async function loadMessage(id: string): Promise<MessageDTO> {
    const [row] = await db
      .select({ message: schema.messages, memberName: schema.user.name })
      .from(schema.messages)
      .leftJoin(
        schema.members,
        eq(schema.messages.authorMemberId, schema.members.id),
      )
      .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
      .where(eq(schema.messages.id, id));
    if (!row) throw new EngineError('NotFound', 'Message not found');
    if (!row.message.authorMemberId)
      throw new EngineError('NotFound', 'Member author not found');
    return {
      id: row.message.id,
      channelId: row.message.channelId,
      body: row.message.body,
      hop: row.message.hop,
      createdAt: row.message.createdAt.toISOString(),
      clientId: row.message.clientId,
      author: {
        kind: 'member',
        id: row.message.authorMemberId,
        name: row.memberName ?? '',
      },
      runId: row.message.runId,
    };
  }
  async function loadRun(id: string): Promise<RunDTO> {
    const [r] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, id));
    if (!r) throw new EngineError('NotFound', 'Run not found');
    return {
      id: r.id,
      agentId: r.agentId,
      channelId: r.channelId,
      triggerMessageId: r.triggerMessageId,
      status: r.status as RunDTO['status'],
      errorCode: r.errorCode,
    };
  }
  return {
    async postMessage(input: {
      orgId: string;
      channelId: string;
      author: { kind: 'member'; memberId: string };
      body: string;
      clientId?: string;
    }) {
      const body = input.body.trim();
      if (!body || body.length > 20000)
        throw new EngineError('ValidationError', 'Message body is invalid');
      const emitted: EngineEvent[] = [];
      const result = await db.transaction(async (tx) => {
        const [channel] = await tx
          .select()
          .from(schema.channels)
          .where(
            and(
              eq(schema.channels.id, input.channelId),
              eq(schema.channels.orgId, input.orgId),
            ),
          );
        if (!channel) throw new EngineError('NotFound', 'Channel not found');
        const [membership] = await tx
          .select()
          .from(schema.channelMembers)
          .where(
            and(
              eq(schema.channelMembers.channelId, input.channelId),
              eq(schema.channelMembers.memberId, input.author.memberId),
            ),
          );
        if (!membership)
          throw new EngineError('Forbidden', 'Author is not a channel member');
        if (input.clientId) {
          const [old] = await tx
            .select({ id: schema.messages.id })
            .from(schema.messages)
            .where(
              and(
                eq(schema.messages.channelId, input.channelId),
                eq(schema.messages.clientId, input.clientId),
              ),
            );
          if (old)
            return {
              messageId: old.id,
              runIds: [] as string[],
              created: false,
            };
        }
        const id = newId();
        await tx.insert(schema.messages).values({
          id,
          orgId: input.orgId,
          channelId: input.channelId,
          authorKind: 'member',
          authorMemberId: input.author.memberId,
          clientId: input.clientId ?? null,
          body,
          hop: 0,
        });
        const mentionHandles = [
          ...new Set(
            [
              ...body.matchAll(
                /(?:^|[^A-Za-z0-9_.@-])@([a-z0-9_]{2,32})(?=$|[^A-Za-z0-9_])/gi,
              ),
            ].flatMap((m) => (m[1] ? [m[1].toLowerCase()] : [])),
          ),
        ];
        const runIds: string[] = [];
        if (mentionHandles.length) {
          const agents = await tx
            .select({ agent: schema.agents })
            .from(schema.agents)
            .innerJoin(
              schema.channelMembers,
              eq(schema.channelMembers.agentId, schema.agents.id),
            )
            .where(
              and(
                eq(schema.channelMembers.channelId, input.channelId),
                inArray(schema.agents.handle, mentionHandles),
              ),
            );
          for (const { agent } of agents) {
            const runId = newId();
            await tx.insert(schema.agentRuns).values({
              id: runId,
              orgId: input.orgId,
              agentId: agent.id,
              channelId: input.channelId,
              triggerMessageId: id,
              status: 'queued',
              hop: 0,
              transcript: { version: 1, turns: [] },
            });
            await queue.enqueue(tx as never, {
              name: 'agent_run.execute',
              payload: { runId },
              jobKey: `run:${runId}:1`,
              priority: 0,
            });
            runIds.push(runId);
          }
        }
        emitted.push({
          type: 'message.created',
          orgId: input.orgId,
          channelId: input.channelId,
          messageId: id,
        });
        for (const runId of runIds)
          emitted.push({
            type: 'run.updated',
            orgId: input.orgId,
            channelId: input.channelId,
            runId,
          });
        return { messageId: id, runIds, created: true };
      });
      for (const ev of emitted) await events.publish(ev);
      return {
        message: await loadMessage(result.messageId),
        runs: await Promise.all(result.runIds.map(loadRun)),
        created: result.created,
      };
    },
    async executeRun(_runId: string) {
      throw new Error('Run execution not implemented');
    },
    async recoverStaleRuns(_olderThanMs: number) {
      return 0;
    },
    loadMessage,
    loadRun,
  };
}
