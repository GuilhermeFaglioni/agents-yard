import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { JobQueue, Tx } from './queue';

/** Conversa entre agentes (passo 12 · 20): o servidor decide a vez, cria o run do turno e encerra. */

export const CONVERSATION_MAX_PARTICIPANTS = 6;
export const CONVERSATION_DEFAULT_ROUNDS = 10;

export type StartConversationInput = {
  orgId: string;
  channelId: string;
  callerAgentId: string;
  callerRunId: string;
  /** Handles sem @, na ordem de fala. O chamador entra se não estiver na lista. */
  participants: string[];
  topic: string;
  objective?: string | null;
  maxRounds?: number;
};

export type StartConversationResult =
  | { error: string }
  | {
      conversationId: string;
      openingMessageId: string;
      firstRunId: string;
      firstHandle: string;
      handles: string[];
    };

/** Valida, cria a conversa, a mensagem de abertura (gatilho do turno 1), o turno 1 e o run dele. */
export async function startConversation(
  tx: Tx,
  queue: JobQueue,
  input: StartConversationInput,
): Promise<StartConversationResult> {
  const handles = [...new Set(input.participants)];
  if (handles.length < 1 || handles.length > CONVERSATION_MAX_PARTICIPANTS)
    return {
      error: `Informe de 1 a ${CONVERSATION_MAX_PARTICIPANTS} participantes.`,
    };
  const rows = await tx
    .select({ id: schema.agents.id, handle: schema.agents.handle })
    .from(schema.agents)
    .innerJoin(
      schema.channelMembers,
      eq(schema.channelMembers.agentId, schema.agents.id),
    )
    .where(
      and(
        eq(schema.agents.orgId, input.orgId),
        inArray(schema.agents.handle, handles),
        eq(schema.channelMembers.channelId, input.channelId),
        isNull(schema.agents.deletedAt),
      ),
    );
  const byHandle = new Map(rows.map((row) => [row.handle, row]));
  const missing = handles.filter((handle) => !byHandle.has(handle));
  if (missing.length)
    return {
      error: `Não encontrei agente ativo neste canal: ${missing.map((handle) => `@${handle}`).join(', ')}.`,
    };
  const [caller] = await tx
    .select({ id: schema.agents.id, handle: schema.agents.handle })
    .from(schema.agents)
    .where(eq(schema.agents.id, input.callerAgentId));
  if (!caller) return { error: 'Agente chamador não encontrado.' };
  const ordered = handles.map((handle) => byHandle.get(handle)!);
  if (!ordered.some((row) => row.id === caller.id)) ordered.push(caller);
  const others = ordered.filter((row) => row.id !== caller.id);
  if (!others.length)
    return { error: 'Inclua ao menos um agente além de você.' };
  const [active] = await tx
    .select({ id: schema.conversations.id })
    .from(schema.conversations)
    .where(
      and(
        eq(schema.conversations.channelId, input.channelId),
        eq(schema.conversations.status, 'active'),
        eq(schema.conversations.startedByRunId, input.callerRunId),
      ),
    )
    .limit(1);
  if (active) return { error: 'Você já iniciou uma conversa nesta execução.' };

  const maxRounds = input.maxRounds ?? CONVERSATION_DEFAULT_ROUNDS;
  const first = others[0]!;
  const conversationId = newId();
  const openingMessageId = newId();
  const objective = input.objective?.trim() || null;
  await tx.insert(schema.messages).values({
    id: openingMessageId,
    orgId: input.orgId,
    channelId: input.channelId,
    authorKind: 'system',
    body: `@${caller.handle} iniciou uma conversa com ${others.map((row) => `@${row.handle}`).join(', ')}: ${input.topic}`,
    hop: 0,
  });
  await tx.insert(schema.conversations).values({
    id: conversationId,
    orgId: input.orgId,
    channelId: input.channelId,
    startedByAgentId: caller.id,
    startedByRunId: input.callerRunId,
    topic: input.topic,
    objective,
    participantAgentIds: ordered.map((row) => row.id),
    status: 'active',
    round: 0,
    maxRounds,
    nextAgentId: first.id,
  });
  const firstRunId = await createTurn(tx, queue, {
    orgId: input.orgId,
    channelId: input.channelId,
    conversationId,
    seq: 1,
    agentId: first.id,
    triggerMessageId: openingMessageId,
  });
  return {
    conversationId,
    openingMessageId,
    firstRunId,
    firstHandle: first.handle,
    handles: ordered.map((row) => row.handle),
  };
}

async function createTurn(
  tx: Tx,
  queue: JobQueue,
  input: {
    orgId: string;
    channelId: string;
    conversationId: string;
    seq: number;
    agentId: string;
    triggerMessageId: string;
  },
): Promise<string> {
  const runId = newId();
  await tx.insert(schema.agentRuns).values({
    id: runId,
    orgId: input.orgId,
    agentId: input.agentId,
    channelId: input.channelId,
    triggerMessageId: input.triggerMessageId,
    status: 'queued',
    turnSeq: 1,
    hop: 0,
    eventDepth: 0,
    reason: 'conversation',
    transcript: { version: 1, turns: [] },
  });
  await tx.insert(schema.conversationTurns).values({
    id: newId(),
    orgId: input.orgId,
    conversationId: input.conversationId,
    seq: input.seq,
    agentId: input.agentId,
    runId,
  });
  await queue.enqueue(tx, {
    name: 'agent_run.execute',
    payload: { runId },
    jobKey: `run:${runId}:1`,
    priority: 1,
  });
  return runId;
}

/** Próximo a falar (regras): o único outro participante @mencionado; senão, o seguinte na ordem (circular). */
export function chooseNextSpeaker(
  participants: { id: string; handle: string }[],
  currentAgentId: string,
  replyBody: string,
): { agentId: string; reason: 'mention' | 'round_robin' } {
  const mentioned = new Set(
    Array.from(replyBody.matchAll(/(?<![\w@])@([a-z0-9_]{2,32})\b/gi), (m) =>
      m[1]!.toLowerCase(),
    ),
  );
  const targets = participants.filter(
    (row) => row.id !== currentAgentId && mentioned.has(row.handle),
  );
  if (targets.length === 1)
    return { agentId: targets[0]!.id, reason: 'mention' };
  const index = participants.findIndex((row) => row.id === currentAgentId);
  const next = participants[(index + 1) % participants.length]!;
  return { agentId: next.id, reason: 'round_robin' };
}

export type CompleteTurnResult = {
  conversationId: string;
  status: 'active' | 'done' | 'stopped';
  nextRunId: string | null;
} | null;

/**
 * Fecha o turno do run (na transação que grava a resposta). Com mensagem: avança a rodada e passa a vez
 * ou encerra no teto. Sem mensagem (messageId null): encerra como `no_reply`.
 */
export async function completeConversationTurn(
  tx: Tx,
  queue: JobQueue,
  input: { runId: string; messageId: string | null; replyBody: string },
): Promise<CompleteTurnResult> {
  const [turn] = await tx
    .select()
    .from(schema.conversationTurns)
    .where(eq(schema.conversationTurns.runId, input.runId));
  if (!turn) return null;
  const [conversation] = await tx
    .select()
    .from(schema.conversations)
    .where(eq(schema.conversations.id, turn.conversationId))
    .for('update');
  if (!conversation || conversation.status !== 'active' || turn.messageId)
    return null;
  const now = new Date();
  const [previous] = await tx
    .select({ id: schema.conversationTurns.id })
    .from(schema.conversationTurns)
    .where(
      and(
        eq(schema.conversationTurns.conversationId, conversation.id),
        eq(schema.conversationTurns.seq, turn.seq - 1),
      ),
    )
    .orderBy(desc(schema.conversationTurns.seq))
    .limit(1);

  if (!input.messageId) {
    await tx
      .update(schema.conversationTurns)
      .set({ decision: { provider: 'rules', next: null, reason: 'no_reply' } })
      .where(eq(schema.conversationTurns.id, turn.id));
    await tx
      .update(schema.conversations)
      .set({
        status: 'stopped',
        endedReason: 'no_reply',
        nextAgentId: null,
        updatedAt: now,
      })
      .where(eq(schema.conversations.id, conversation.id));
    return {
      conversationId: conversation.id,
      status: 'stopped',
      nextRunId: null,
    };
  }

  if (previous)
    await tx.insert(schema.conversationEdges).values({
      id: newId(),
      orgId: conversation.orgId,
      conversationId: conversation.id,
      fromTurnId: turn.id,
      toTurnId: previous.id,
      kind: 'responds_to',
    });
  const round = conversation.round + 1;
  if (round >= conversation.maxRounds) {
    await tx
      .update(schema.conversationTurns)
      .set({
        messageId: input.messageId,
        decision: { provider: 'rules', next: null, reason: 'max_rounds' },
      })
      .where(eq(schema.conversationTurns.id, turn.id));
    await tx
      .update(schema.conversations)
      .set({
        round,
        status: 'done',
        endedReason: 'max_rounds',
        nextAgentId: null,
        updatedAt: now,
      })
      .where(eq(schema.conversations.id, conversation.id));
    return { conversationId: conversation.id, status: 'done', nextRunId: null };
  }

  const ids = conversation.participantAgentIds;
  const agentRows = await tx
    .select({ id: schema.agents.id, handle: schema.agents.handle })
    .from(schema.agents)
    .where(
      and(inArray(schema.agents.id, ids), isNull(schema.agents.deletedAt)),
    );
  const byId = new Map(agentRows.map((row) => [row.id, row]));
  const participants = ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
  const next = chooseNextSpeaker(participants, turn.agentId, input.replyBody);
  await tx
    .update(schema.conversationTurns)
    .set({
      messageId: input.messageId,
      decision: { provider: 'rules', next: next.agentId, reason: next.reason },
    })
    .where(eq(schema.conversationTurns.id, turn.id));
  if (next.agentId === turn.agentId) {
    await tx
      .update(schema.conversations)
      .set({
        round,
        status: 'stopped',
        endedReason: 'no_participants',
        nextAgentId: null,
        updatedAt: now,
      })
      .where(eq(schema.conversations.id, conversation.id));
    return {
      conversationId: conversation.id,
      status: 'stopped',
      nextRunId: null,
    };
  }
  const nextRunId = await createTurn(tx, queue, {
    orgId: conversation.orgId,
    channelId: conversation.channelId,
    conversationId: conversation.id,
    seq: turn.seq + 1,
    agentId: next.agentId,
    triggerMessageId: input.messageId,
  });
  const [nextTurn] = await tx
    .select({ id: schema.conversationTurns.id })
    .from(schema.conversationTurns)
    .where(eq(schema.conversationTurns.runId, nextRunId));
  await tx.insert(schema.conversationEdges).values({
    id: newId(),
    orgId: conversation.orgId,
    conversationId: conversation.id,
    fromTurnId: turn.id,
    toTurnId: nextTurn!.id,
    toAgentId: next.agentId,
    kind: 'passes_turn_to',
  });
  await tx
    .update(schema.conversations)
    .set({ round, nextAgentId: next.agentId, updatedAt: now })
    .where(eq(schema.conversations.id, conversation.id));
  return { conversationId: conversation.id, status: 'active', nextRunId };
}

/** Linhas do prompt de um run `conversation` (R8). Vazio se o run não é turno de conversa. */
export async function conversationPromptLines(
  tx: Pick<Tx, 'select'>,
  runId: string,
): Promise<string[]> {
  const [turn] = await tx
    .select({
      seq: schema.conversationTurns.seq,
      conversationId: schema.conversationTurns.conversationId,
    })
    .from(schema.conversationTurns)
    .where(eq(schema.conversationTurns.runId, runId));
  if (!turn) return [];
  const [conversation] = await tx
    .select()
    .from(schema.conversations)
    .where(eq(schema.conversations.id, turn.conversationId));
  if (!conversation) return [];
  const agentRows = await tx
    .select({ id: schema.agents.id, handle: schema.agents.handle })
    .from(schema.agents)
    .where(inArray(schema.agents.id, conversation.participantAgentIds));
  const byId = new Map(agentRows.map((row) => [row.id, row.handle]));
  const handles = conversation.participantAgentIds
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((handle) => `@${handle}`);
  return [
    `Você está numa conversa entre agentes. Tema: ${JSON.stringify(conversation.topic)}.`,
    ...(conversation.objective
      ? [`Objetivo: ${JSON.stringify(conversation.objective)}.`]
      : []),
    `Participantes: ${handles.join(', ')}. Rodada ${turn.seq} de ${conversation.maxRounds}.`,
    'Escreva sua fala respondendo à mensagem atual. O sistema passa a vez sozinho: não use `delegate` nem `start_conversation`. Para escolher quem fala em seguida, @mencione um participante.',
  ];
}
