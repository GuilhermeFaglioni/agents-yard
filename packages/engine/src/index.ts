import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { BrainEvent, BrainTurnWire } from '@agents-yard/protocol';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';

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

export function createEngine({
  db,
  queue,
  events,
  brainFor,
  clock = () => new Date(),
  retryDelaysMs = [5000, 30000, 120000],
}: EngineDeps) {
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
    async executeRun(runId: string) {
      const now = clock();
      const [run] = await db
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            eq(schema.agentRuns.status, 'queued'),
          ),
        );
      if (!run) return;
      const attempt = run.attempts + 1;
      const started = await db.transaction(async (tx) =>
        tx
          .update(schema.agentRuns)
          .set({
            status: 'running',
            attempts: attempt,
            startedAt: run.startedAt ?? now,
            heartbeatAt: now,
          })
          .where(
            and(
              eq(schema.agentRuns.id, runId),
              eq(schema.agentRuns.status, 'queued'),
            ),
          )
          .returning({ id: schema.agentRuns.id }),
      );
      if (!started.length) return;
      const [agent] = await db
        .select()
        .from(schema.agents)
        .where(eq(schema.agents.id, run.agentId));
      const [trigger] = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.id, run.triggerMessageId));
      if (!agent || !trigger) return;
      const doneBefore = await db
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.agentId, run.agentId),
            eq(schema.agentRuns.channelId, run.channelId),
            eq(schema.agentRuns.status, 'done'),
            lt(schema.agentRuns.createdAt, run.createdAt),
          ),
        )
        .orderBy(sql`${schema.agentRuns.createdAt} desc`)
        .limit(1);
      const resumeSessionId = doneBefore[0]?.brainSessionId ?? null;
      const priorMessages = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.channelId, run.channelId),
            lt(schema.messages.createdAt, trigger.createdAt),
          ),
        )
        .orderBy(asc(schema.messages.createdAt))
        .limit(20);
      const prompt = [
        ...priorMessages.map(
          (m) => `[${m.authorKind}] ${m.body.slice(0, 2000)}`,
        ),
        `Mensagem para você: ${trigger.body}`,
      ].join('\n');
      const systemPrompt = `Você é ${agent.name} (@${agent.handle}).\n${agent.instructions}\nResponda em texto e no idioma de quem escreveu.`;
      await db.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: run.orgId,
        runId,
        seq: 1,
        kind: 'context',
        data: {
          promptLength: prompt.length,
          systemPromptLength: systemPrompt.length,
          resumedSession: Boolean(resumeSessionId),
          messageCount: priorMessages.length + 1,
        },
      });
      const turn: BrainTurn = {
        orgId: run.orgId,
        runId,
        agent: {
          id: agent.id,
          handle: agent.handle,
          name: agent.name,
          model: agent.model,
        },
        sessionKey: `${agent.id}:${run.channelId}`,
        resumeSessionId,
        systemPrompt,
        prompt,
      };
      const transcript = run.transcript as {
        version: 1;
        turns: Array<{
          attempt: number;
          prompt: string;
          events: BrainEvent[];
          endedAt: string;
        }>;
      };
      const turnEvents: BrainEvent[] = [];
      let finalText = '';
      let fail:
        | { code: string; message: string; retryable: boolean }
        | undefined;
      const publish = async (ev: EngineEvent) => events.publish(ev);
      await publish({
        type: 'run.updated',
        orgId: run.orgId,
        channelId: run.channelId,
        runId,
      });
      try {
        for await (const ev of brainFor(agent).run(
          turn,
          new AbortController().signal,
        )) {
          if (ev.type === 'text_delta') {
            finalText += ev.text;
            await publish({
              type: 'run.delta',
              orgId: run.orgId,
              channelId: run.channelId,
              runId,
              text: ev.text,
            });
            continue;
          }
          if (ev.type === 'done') {
            finalText = ev.text;
            if (ev.sessionId)
              await db
                .update(schema.agentRuns)
                .set({ brainSessionId: ev.sessionId })
                .where(eq(schema.agentRuns.id, runId));
            continue;
          }
          if (ev.type === 'error') {
            fail = ev;
            continue;
          }
          turnEvents.push(ev);
          if (ev.type === 'session')
            await db
              .update(schema.agentRuns)
              .set({ brainSessionId: ev.sessionId })
              .where(eq(schema.agentRuns.id, runId));
          if (ev.type === 'usage')
            await db.insert(schema.usageRecords).values({
              id: newId(),
              orgId: run.orgId,
              agentId: agent.id,
              runId,
              kind: 'agent',
              source: ev.source,
              model: ev.model,
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens,
              cacheReadTokens: ev.cacheReadTokens,
              cacheWriteTokens: ev.cacheWriteTokens,
              costUsd: String(ev.costUsd),
              partial: ev.partial,
            });
        }
      } catch (e) {
        fail = {
          code: 'crashed',
          message: e instanceof Error ? e.message : String(e),
          retryable: true,
        };
      }
      if (!fail && !finalText)
        fail = {
          code: 'crashed',
          message: 'Brain stream ended without result',
          retryable: true,
        };
      if (!fail && !finalText.trim())
        fail = {
          code: 'empty_reply',
          message: 'Brain returned an empty reply',
          retryable: false,
        };
      const endedAt = clock().toISOString();
      const appended = [
        ...transcript.turns,
        { attempt, prompt, events: turnEvents, endedAt },
      ];
      if (fail) {
        const retry = fail.retryable && attempt < 4;
        await db.transaction(async (tx) => {
          const [cas] = await tx
            .update(schema.agentRuns)
            .set({
              status: retry ? 'queued' : 'failed',
              errorCode: fail.code,
              errorMessage: fail.message,
              finishedAt: retry ? null : clock(),
              transcript: { version: 1, turns: appended },
            })
            .where(
              and(
                eq(schema.agentRuns.id, runId),
                eq(schema.agentRuns.status, 'running'),
              ),
            )
            .returning({ id: schema.agentRuns.id });
          if (!cas) return;
          const [mx] = await tx
            .select({
              n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}),0)`,
            })
            .from(schema.agentRunSteps)
            .where(eq(schema.agentRunSteps.runId, runId));
          await tx.insert(schema.agentRunSteps).values({
            id: newId(),
            orgId: run.orgId,
            runId,
            seq: Number(mx?.n ?? 0) + 1,
            kind: 'error',
            data: fail,
          });
          if (retry)
            await queue.enqueue(tx as never, {
              name: 'agent_run.execute',
              payload: { runId },
              jobKey: `run:${runId}:${attempt + 1}`,
              priority: 0,
              runAt: new Date(
                clock().getTime() + (retryDelaysMs[attempt - 1] ?? 0),
              ),
            });
        });
      } else {
        const [cas] = await db.transaction(async (tx) => {
          const changed = await tx
            .update(schema.agentRuns)
            .set({
              status: 'done',
              finishedAt: clock(),
              transcript: { version: 1, turns: appended },
            })
            .where(
              and(
                eq(schema.agentRuns.id, runId),
                eq(schema.agentRuns.status, 'running'),
              ),
            )
            .returning({ id: schema.agentRuns.id });
          if (!changed.length) return [];
          const [mx] = await tx
            .select({
              n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}),0)`,
            })
            .from(schema.agentRunSteps)
            .where(eq(schema.agentRunSteps.runId, runId));
          const seq = Number(mx?.n ?? 0);
          const msgId = newId();
          await tx.insert(schema.messages).values({
            id: msgId,
            orgId: run.orgId,
            channelId: run.channelId,
            authorKind: 'agent',
            authorAgentId: agent.id,
            body: finalText.trim(),
            hop: trigger.hop + 1,
            runId,
          });
          await tx.insert(schema.agentRunSteps).values([
            {
              id: newId(),
              orgId: run.orgId,
              runId,
              seq: seq + 1,
              kind: 'model_call',
              data: { model: agent.model, source: null },
            },
            {
              id: newId(),
              orgId: run.orgId,
              runId,
              seq: seq + 2,
              kind: 'message',
              data: { messageId: msgId },
            },
          ]);
          return [{ id: msgId }];
        });
        if (cas)
          await publish({
            type: 'message.created',
            orgId: run.orgId,
            channelId: run.channelId,
            messageId: cas.id,
          });
      }
      await publish({
        type: 'run.updated',
        orgId: run.orgId,
        channelId: run.channelId,
        runId,
      });
    },
    async recoverStaleRuns(olderThanMs: number) {
      const cutoff = new Date(clock().getTime() - olderThanMs);
      const stale = await db
        .select()
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.status, 'running'),
            lt(schema.agentRuns.heartbeatAt, cutoff),
          ),
        );
      let count = 0;
      for (const run of stale) {
        const [updated] = await db.transaction(async (tx) => {
          const rows = await tx
            .update(schema.agentRuns)
            .set({
              status: 'failed',
              errorCode: 'stale',
              errorMessage: 'Stale run',
              finishedAt: clock(),
            })
            .where(
              and(
                eq(schema.agentRuns.id, run.id),
                eq(schema.agentRuns.status, 'running'),
                lt(schema.agentRuns.heartbeatAt, cutoff),
              ),
            )
            .returning({ id: schema.agentRuns.id });
          if (!rows.length) return [];
          const [mx] = await tx
            .select({
              n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}),0)`,
            })
            .from(schema.agentRunSteps)
            .where(eq(schema.agentRunSteps.runId, run.id));
          await tx.insert(schema.agentRunSteps).values({
            id: newId(),
            orgId: run.orgId,
            runId: run.id,
            seq: Number(mx?.n ?? 0) + 1,
            kind: 'error',
            data: { code: 'stale', message: 'Stale run' },
          });
          return rows;
        });
        if (updated) {
          count++;
          await events.publish({
            type: 'run.updated',
            orgId: run.orgId,
            channelId: run.channelId,
            runId: run.id,
          });
        }
      }
      return count;
    },
    loadMessage,
    loadRun,
  };
}
