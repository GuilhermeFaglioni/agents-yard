import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import type { BrainEvent, BrainTurn, EngineDeps, EngineEvent } from './types';

const truncateReply = (text: string) => {
  const suffix = '…[truncado]';
  const characters = Array.from(text);
  const maxLength = 20_000;
  if (characters.length <= maxLength) return text;
  return `${characters.slice(0, maxLength - Array.from(suffix).length).join('')}${suffix}`;
};

export function createRunHandlers({
  db,
  queue,
  events,
  brainFor,
  clock = () => new Date(),
  retryDelaysMs = [5000, 30000, 120000],
}: EngineDeps) {
  const executeRun = async function executeRun(runId: string) {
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
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, run.agentId));
    const [trigger] = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, run.triggerMessageId));
    if (!agent || !trigger) return;
    const transcript = run.transcript as {
      version: 1;
      turns: Array<{
        attempt: number;
        prompt: string;
        events: BrainEvent[];
        endedAt: string;
      }>;
    };
    const doneBefore = await db
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.agentId, run.agentId),
          eq(schema.agentRuns.channelId, run.channelId),
          eq(schema.agentRuns.status, 'done'),
          or(
            lt(schema.agentRuns.createdAt, run.createdAt),
            and(
              eq(schema.agentRuns.createdAt, run.createdAt),
              lt(schema.agentRuns.id, run.id),
            ),
          ),
        ),
      )
      .orderBy(desc(schema.agentRuns.createdAt), desc(schema.agentRuns.id))
      .limit(1);
    const hadSessionLost = transcript.turns.some((turn) =>
      turn.events.some(
        (event) => event.type === 'error' && event.code === 'session_lost',
      ),
    );
    const resumeSessionId =
      run.errorCode === 'session_lost' || hadSessionLost
        ? null
        : (doneBefore[0]?.brainSessionId ?? null);
    const previousTrigger =
      resumeSessionId && doneBefore[0]
        ? (
            await db
              .select()
              .from(schema.messages)
              .where(eq(schema.messages.id, doneBefore[0].triggerMessageId))
          )[0]
        : undefined;
    const newestMessages = await db
      .select()
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.channelId, run.channelId),
          ...(previousTrigger
            ? [
                or(
                  gt(schema.messages.createdAt, previousTrigger.createdAt),
                  and(
                    eq(schema.messages.createdAt, previousTrigger.createdAt),
                    gt(schema.messages.id, previousTrigger.id),
                  ),
                ),
              ]
            : []),
          or(
            lt(schema.messages.createdAt, trigger.createdAt),
            and(
              eq(schema.messages.createdAt, trigger.createdAt),
              lt(schema.messages.id, trigger.id),
            ),
          ),
        ),
      )
      .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
      .limit(20);
    const priorMessages = newestMessages.reverse();
    const memberIds = priorMessages.flatMap((message) =>
      message.authorMemberId ? [message.authorMemberId] : [],
    );
    const agentIds = priorMessages.flatMap((message) =>
      message.authorAgentId ? [message.authorAgentId] : [],
    );
    const members = memberIds.length
      ? await db
          .select({ id: schema.members.id, name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
          .where(inArray(schema.members.id, memberIds))
      : [];
    const agents = agentIds.length
      ? await db
          .select({ id: schema.agents.id, handle: schema.agents.handle })
          .from(schema.agents)
          .where(inArray(schema.agents.id, agentIds))
      : [];
    const memberNames = new Map(members.map((member) => [member.id, member.name]));
    const agentHandles = new Map(agents.map((entry) => [entry.id, entry.handle]));
    const prompt = [
      ...priorMessages.map((message) => {
        const author =
          message.authorKind === 'member'
            ? memberNames.get(message.authorMemberId ?? '')
            : message.authorKind === 'agent'
              ? agentHandles.get(message.authorAgentId ?? '')
              : undefined;
        const label =
          author === undefined
            ? message.authorKind
            : message.authorKind === 'agent'
              ? `@${author}`
              : author;
        return `[${label}] ${message.body.slice(0, 2000)}`;
      }),
      `Mensagem para você: ${trigger.body}`,
    ].join('\n');
    const systemPrompt = `Você é ${agent.name} (@${agent.handle}).\n${agent.instructions}\nResponda em texto e no idioma de quem escreveu.`;
    const started = await db.transaction(async (tx) => {
      const rows = await tx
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
        .returning({ id: schema.agentRuns.id });
      if (!rows.length) return false;
      const [maxStep] = await tx
        .select({
          n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}), 0)`,
        })
        .from(schema.agentRunSteps)
        .where(eq(schema.agentRunSteps.runId, runId));
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: run.orgId,
        runId,
        seq: Number(maxStep?.n ?? 0) + 1,
        kind: 'context',
        data: {
          promptLength: prompt.length,
          systemPromptLength: systemPrompt.length,
          resumedSession: Boolean(resumeSessionId),
          messageCount: priorMessages.length + 1,
        },
      });
      return true;
    });
    if (!started) return;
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
    const turnEvents: BrainEvent[] = [];
    const usageEvents: Extract<BrainEvent, { type: 'usage' }>[] = [];
    let finalText = '';
    let sawDone = false;
    let doneSessionId: string | null = null;
    let fail: { code: string; message: string; retryable: boolean } | undefined;
    let lastHeartbeatAt = now.getTime();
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
        const tick = clock();
        if (tick.getTime() - lastHeartbeatAt >= 15_000) {
          await db
            .update(schema.agentRuns)
            .set({ heartbeatAt: tick })
            .where(
              and(
                eq(schema.agentRuns.id, runId),
                eq(schema.agentRuns.status, 'running'),
              ),
            );
          lastHeartbeatAt = tick.getTime();
        }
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
          sawDone = true;
          turnEvents.push(ev);
          finalText = ev.text;
          doneSessionId = ev.sessionId;
          continue;
        }
        if (ev.type === 'error') {
          turnEvents.push(ev);
          fail = ev;
          if (ev.code === 'session_lost')
            await db
              .update(schema.agentRuns)
              .set({ brainSessionId: null })
              .where(
                and(
                  eq(schema.agentRuns.id, runId),
                  eq(schema.agentRuns.status, 'running'),
                ),
              );
          continue;
        }
        turnEvents.push(ev);
        if (ev.type === 'session')
          await db
            .update(schema.agentRuns)
            .set({ brainSessionId: ev.sessionId })
            .where(
              and(
                eq(schema.agentRuns.id, runId),
                eq(schema.agentRuns.status, 'running'),
              ),
            );
        if (ev.type === 'usage') usageEvents.push(ev);
      }
    } catch (e) {
      fail = {
        code: 'crashed',
        message: e instanceof Error ? e.message : String(e),
        retryable: true,
      };
    }
    if (!fail && !sawDone)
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
    let transitionCommitted = false;
    if (fail) {
      const retry = fail.retryable && attempt < 4;
      transitionCommitted = await db.transaction(async (tx) => {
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
        if (!cas) return false;
        if (usageEvents.length)
          await tx.insert(schema.usageRecords).values(
            usageEvents.map((usage) => ({
              id: newId(),
              orgId: run.orgId,
              agentId: agent.id,
              runId,
              kind: 'agent' as const,
              source: usage.source,
              model: usage.model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cacheReadTokens: usage.cacheReadTokens,
              cacheWriteTokens: usage.cacheWriteTokens,
              costUsd: String(usage.costUsd),
              partial: usage.partial,
            })),
          );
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
        return true;
      });
    } else {
      const cas = await db.transaction(async (tx) => {
        const changed = await tx
          .update(schema.agentRuns)
          .set({
            status: 'done',
            finishedAt: clock(),
            transcript: { version: 1, turns: appended },
            ...(doneSessionId === null
              ? {}
              : { brainSessionId: doneSessionId }),
          })
          .where(
            and(
              eq(schema.agentRuns.id, runId),
              eq(schema.agentRuns.status, 'running'),
            ),
          )
          .returning({ id: schema.agentRuns.id });
        if (!changed.length) return null;
        if (usageEvents.length)
          await tx.insert(schema.usageRecords).values(
            usageEvents.map((usage) => ({
              id: newId(),
              orgId: run.orgId,
              agentId: agent.id,
              runId,
              kind: 'agent' as const,
              source: usage.source,
              model: usage.model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cacheReadTokens: usage.cacheReadTokens,
              cacheWriteTokens: usage.cacheWriteTokens,
              costUsd: String(usage.costUsd),
              partial: usage.partial,
            })),
          );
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
          body: truncateReply(finalText.trim()),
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
            data: {
              model: usageEvents[0]?.model ?? agent.model,
              source: usageEvents[0]?.source ?? null,
              inputTokens: usageEvents.reduce(
                (sum, usage) => sum + usage.inputTokens,
                0,
              ),
              outputTokens: usageEvents.reduce(
                (sum, usage) => sum + usage.outputTokens,
                0,
              ),
              cacheReadTokens: usageEvents.reduce(
                (sum, usage) => sum + usage.cacheReadTokens,
                0,
              ),
              cacheWriteTokens: usageEvents.reduce(
                (sum, usage) => sum + usage.cacheWriteTokens,
                0,
              ),
            },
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
        return msgId;
      });
      if (cas) {
        transitionCommitted = true;
        await publish({
          type: 'message.created',
          orgId: run.orgId,
          channelId: run.channelId,
          messageId: cas,
        });
      }
    }
    if (transitionCommitted)
      await publish({
        type: 'run.updated',
        orgId: run.orgId,
        channelId: run.channelId,
        runId,
      });
  };
  const recoverStaleRuns = async function recoverStaleRuns(
    olderThanMs: number,
  ) {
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
  };
  return { executeRun, recoverStaleRuns };
}
