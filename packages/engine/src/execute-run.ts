import { randomBytes } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { BrainErrorCode } from '@agents-yard/protocol';
import { and, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import type { BrainEvent, BrainTurn, EngineDeps, EngineEvent } from './types';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type RunRow = typeof schema.agentRuns.$inferSelect;
type MessageRow = typeof schema.messages.$inferSelect;
type AgentRow = typeof schema.agents.$inferSelect;
type Transcript = {
  version: 1;
  turns: Array<{
    attempt: number;
    prompt: string;
    events: BrainEvent[];
    endedAt: string;
  }>;
};
type UsageEvent = Extract<BrainEvent, { type: 'usage' }>;
type Failure = { code: BrainErrorCode; message: string; retryable: boolean };
const truncate = (value: string, max = 4000) => Array.from(value).slice(0, max).join('');

function toolSummary(ev: Extract<BrainEvent, { type: 'tool_call' | 'tool_result' }>) {
  if (ev.type === 'tool_result') return truncate(ev.output.split(/\r?\n/, 1)[0] ?? '', 200);
  const input = ev.input && typeof ev.input === 'object' ? ev.input as Record<string, unknown> : {};
  const detail = input.command ?? input.file_path ?? input.path ?? input.pattern ?? '';
  return truncate(`${ev.name === 'Bash' ? 'Bash: ' : `${ev.name} `}${String(detail)}`, 200);
}

async function saveToolEvent(db: Db, run: RunRow, ev: Extract<BrainEvent, { type: 'tool_call' | 'tool_result' }>): Promise<EngineEvent> {
  const serialized = ev.type === 'tool_call' ? JSON.stringify(ev.input) ?? 'null' : ev.output;
  const summary = toolSummary(ev);
  const row = await db.transaction(async (tx) => {
    const seq = await nextStepSeq(tx, run.id);
    const step = {
      runId: run.id,
      channelId: run.channelId,
      seq,
      kind: ev.type,
      toolUseId: ev.toolUseId,
      name: ev.type === 'tool_call' ? ev.name : null,
      summary,
      ok: ev.type === 'tool_result' ? ev.ok : null,
      createdAt: new Date().toISOString(),
    } as const;
    await tx.insert(schema.agentRunSteps).values({
      id: newId(), orgId: run.orgId, runId: run.id, seq, kind: ev.type,
      data: ev.type === 'tool_call'
        ? { toolUseId: ev.toolUseId, name: ev.name, origin: ev.origin, input: truncate(serialized) }
        : { toolUseId: ev.toolUseId, ok: ev.ok, output: truncate(serialized) },
    });
    return step;
  });
  return { type: 'run.step', step: row };
}

const truncateReply = (text: string) => {
  const suffix = '…[truncado]';
  const characters = Array.from(text);
  const maxLength = 20_000;
  if (characters.length <= maxLength) return text;
  return `${characters.slice(0, maxLength - Array.from(suffix).length).join('')}${suffix}`;
};

async function nextStepSeq(tx: Tx, runId: string) {
  const [maxStep] = await tx
    .select({ n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}), 0)` })
    .from(schema.agentRunSteps)
    .where(eq(schema.agentRunSteps.runId, runId));
  return Number(maxStep?.n ?? 0) + 1;
}

async function insertUsage(
  tx: Tx,
  run: RunRow,
  agent: AgentRow,
  usageEvents: UsageEvent[],
) {
  if (!usageEvents.length) return;
  await tx.insert(schema.usageRecords).values(
    usageEvents.map((usage) => ({
      id: newId(),
      orgId: run.orgId,
      agentId: agent.id,
      runId: run.id,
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
}

async function buildContext(
  db: Db,
  run: RunRow,
  trigger: MessageRow,
  transcript: Transcript,
) {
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
  const memberNames = new Map(
    members.map((member) => [member.id, member.name]),
  );
  const agentHandles = new Map(agents.map((agent) => [agent.id, agent.handle]));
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
  return { prompt, resumeSessionId, messageCount: priorMessages.length + 1 };
}

async function commitFailure({
  db,
  queue,
  run,
  agent,
  runId,
  attempt,
  appended,
  usageEvents,
  failure,
  retryDelaysMs,
  clock,
}: {
  db: Db;
  queue: EngineDeps['queue'];
  run: RunRow;
  agent: AgentRow;
  runId: string;
  attempt: number;
  appended: Transcript['turns'];
  usageEvents: UsageEvent[];
  failure: Failure;
  retryDelaysMs: number[];
  clock: () => Date;
}) {
  const retry = failure.retryable && attempt < 4;
  return db.transaction(async (tx) => {
    const [cas] = await tx
      .update(schema.agentRuns)
      .set({
        status: retry ? 'queued' : 'failed',
        errorCode: failure.code,
        errorMessage: failure.message,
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
    await insertUsage(tx, run, agent, usageEvents);
    await tx.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: run.orgId,
      runId,
      seq: await nextStepSeq(tx, runId),
      kind: 'error',
      data: failure,
    });
    if (retry)
      await queue.enqueue(tx, {
        name: 'agent_run.execute',
        payload: { runId },
        jobKey: `run:${runId}:${attempt + 1}`,
        priority: 0,
        runAt: new Date(clock().getTime() + (retryDelaysMs[attempt - 1] ?? 0)),
      });
    return true;
  });
}

async function commitDone({
  db,
  run,
  agent,
  trigger,
  runId,
  appended,
  usageEvents,
  doneSessionId,
  finalText,
  clock,
}: {
  db: Db;
  run: RunRow;
  agent: AgentRow;
  trigger: MessageRow;
  runId: string;
  appended: Transcript['turns'];
  usageEvents: UsageEvent[];
  doneSessionId: string | null;
  finalText: string;
  clock: () => Date;
}) {
  return db.transaction(async (tx) => {
    const [changed] = await tx
      .update(schema.agentRuns)
      .set({
        status: 'done',
        finishedAt: clock(),
        transcript: { version: 1, turns: appended },
        ...(doneSessionId === null ? {} : { brainSessionId: doneSessionId }),
      })
      .where(
        and(
          eq(schema.agentRuns.id, runId),
          eq(schema.agentRuns.status, 'running'),
        ),
      )
      .returning({ id: schema.agentRuns.id });
    if (!changed) return null;
    await insertUsage(tx, run, agent, usageEvents);
    const messageId = newId();
    await tx.insert(schema.messages).values({
      id: messageId,
      orgId: run.orgId,
      channelId: run.channelId,
      authorKind: 'agent',
      authorAgentId: agent.id,
      body: truncateReply(finalText.trim()),
      hop: trigger.hop + 1,
      runId,
    });
    const firstStepSeq = await nextStepSeq(tx, runId);
    await tx.insert(schema.agentRunSteps).values([
      {
        id: newId(),
        orgId: run.orgId,
        runId,
        seq: firstStepSeq,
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
        seq: firstStepSeq + 1,
        kind: 'message',
        data: { messageId },
      },
    ]);
    return messageId;
  });
}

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
    const transcript = run.transcript as Transcript;
    const context = await buildContext(db, run, trigger, transcript);
    const { prompt, resumeSessionId } = context;
    const systemPrompt = `Você é ${agent.name} (@${agent.handle}).\n${agent.instructions}\nResponda em texto e no idioma de quem escreveu.`;
    const started = await db.transaction(async (tx) => {
      const rows = await tx
        .update(schema.agentRuns)
        .set({
          status: 'running',
          startedAt: run.startedAt ?? now,
          heartbeatAt: now,
        })
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            eq(schema.agentRuns.status, 'queued'),
            // Leitura obsoleta: outra tentativa já rodou desde que lemos a run.
            eq(schema.agentRuns.attempts, run.attempts),
          ),
        )
        .returning({ id: schema.agentRuns.id });
      if (!rows.length) return false;
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: run.orgId,
        runId,
        seq: await nextStepSeq(tx, runId),
        kind: 'context',
        data: {
          promptLength: prompt.length,
          systemPromptLength: systemPrompt.length,
          resumedSession: Boolean(resumeSessionId),
          messageCount: context.messageCount,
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
      toolToken: randomBytes(32).toString('base64url'),
      turnCtx: {
        orgId: run.orgId,
        runId,
        agentId: agent.id,
        channelId: run.channelId,
        triggerMemberId: trigger.authorMemberId,
        turnSeq: run.turnSeq,
      },
    };
    const turnEvents: BrainEvent[] = [];
    const usageEvents: UsageEvent[] = [];
    let finalText = '';
    let sawDone = false;
    let doneSessionId: string | null = null;
    let fail: Failure | undefined;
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
          continue;
        }
        turnEvents.push(ev);
        if (ev.type === 'tool_call' || ev.type === 'tool_result')
          await publish(await saveToolEvent(db, run, ev));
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
      transitionCommitted = await commitFailure({
        db,
        queue,
        run,
        agent,
        runId,
        attempt,
        appended,
        usageEvents,
        failure: fail,
        retryDelaysMs,
        clock,
      });
    } else {
      const messageId = await commitDone({
        db,
        run,
        agent,
        trigger,
        runId,
        appended,
        usageEvents,
        doneSessionId,
        finalText,
        clock,
      });
      if (messageId) {
        transitionCommitted = true;
        await publish({
          type: 'message.created',
          orgId: run.orgId,
          channelId: run.channelId,
          messageId,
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
        await tx.insert(schema.agentRunSteps).values({
          id: newId(),
          orgId: run.orgId,
          runId: run.id,
          seq: await nextStepSeq(tx, run.id),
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
