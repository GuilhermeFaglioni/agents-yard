import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { InferenceLayer, InferenceQuestion } from './inference';
import type { JobQueue, Tx } from './queue';
import type { EngineEvent } from './types';

/** Conversa entre agentes (passo 12 · 20): o servidor decide a vez, cria o run do turno e encerra. */

export const CONVERSATION_MAX_PARTICIPANTS = 6;
export const CONVERSATION_DEFAULT_ROUNDS = 10;
const CONVERSATION_CONTEXT_TURNS = 8;
const CONVERSATION_BODY_LIMIT = 1500;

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
    openingMessageId,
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

export type ConversationInference = {
  provider: string;
  next?: { agentId: string; confidence: number };
  objectiveMet?: { value: number; confidence: number };
  fellBack: string[];
};

/**
 * Pergunta à camada de inferência quem fala em seguida e se o objetivo foi atingido (passo 12 · 23).
 * Só lê (sem locks): roda antes da transação que grava a fala. Erros viram `null`.
 */
export async function inferConversationDecision(
  db: Pick<Db, 'select'>,
  layer: InferenceLayer | undefined,
  input: { runId: string; replyBody: string },
): Promise<ConversationInference | null> {
  if (!layer) return null;
  try {
    const [turn] = await db
      .select()
      .from(schema.conversationTurns)
      .where(eq(schema.conversationTurns.runId, input.runId));
    if (!turn) return null;
    const [conversation] = await db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, turn.conversationId));
    if (!conversation || conversation.status !== 'active') return null;
    const agentRows = await db
      .select({ id: schema.agents.id, handle: schema.agents.handle })
      .from(schema.agents)
      .where(
        and(
          inArray(schema.agents.id, conversation.participantAgentIds),
          isNull(schema.agents.deletedAt),
        ),
      );
    const byId = new Map(agentRows.map((row) => [row.id, row]));
    const participants = conversation.participantAgentIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const options = participants.filter((row) => row.id !== turn.agentId);
    const spoken = await db
      .select({
        agentId: schema.conversationTurns.agentId,
        body: schema.messages.body,
      })
      .from(schema.conversationTurns)
      .innerJoin(
        schema.messages,
        eq(schema.messages.id, schema.conversationTurns.messageId),
      )
      .where(eq(schema.conversationTurns.conversationId, conversation.id))
      .orderBy(desc(schema.conversationTurns.seq))
      .limit(CONVERSATION_CONTEXT_TURNS);
    const handleOf = (id: string) => byId.get(id)?.handle ?? 'agente';
    const clip = (text: string) =>
      Array.from(text).slice(0, CONVERSATION_BODY_LIMIT).join('');
    const summaryText = (conversation.summary as { text?: unknown } | null)
      ?.text;
    const state = [
      `Tema: ${conversation.topic}`,
      ...(conversation.objective
        ? [`Objetivo: ${conversation.objective}`]
        : []),
      ...(typeof summaryText === 'string' && summaryText.trim()
        ? [`Resumo: ${summaryText}`]
        : []),
      ...spoken
        .reverse()
        .map((row) => `[@${handleOf(row.agentId)}] ${clip(row.body)}`),
      `Nova fala [@${handleOf(turn.agentId)}]: ${clip(input.replyBody)}`,
    ].join('\n');
    const questions: InferenceQuestion[] = [
      ...(options.length > 1
        ? [
            {
              id: 'next_speaker',
              kind: 'choice' as const,
              prompt:
                'Quem deve falar em seguida para fazer a conversa avançar rumo ao objetivo?',
              options: options.map((row) => row.handle),
            },
          ]
        : []),
      ...(conversation.objective
        ? [
            {
              id: 'objective_met',
              kind: 'binary' as const,
              prompt:
                'O objetivo da conversa já foi atingido, de forma que não é preciso continuar?',
            },
          ]
        : []),
    ];
    if (!questions.length) return null;
    const result = await layer.infer({ state, questions });
    const answer = (id: string) => result.answers.find((a) => a.id === id);
    const next = answer('next_speaker');
    const chosen = options.find((row) => row.handle === next?.choice);
    const met = answer('objective_met');
    return {
      provider: result.provider,
      ...(chosen && next
        ? { next: { agentId: chosen.id, confidence: next.confidence } }
        : {}),
      ...(met && typeof met.value === 'number'
        ? { objectiveMet: { value: met.value, confidence: met.confidence } }
        : {}),
      fellBack: result.fellBack,
    };
  } catch (error) {
    console.warn('conversation inference failed', error);
    return null;
  }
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
  input: {
    runId: string;
    messageId: string | null;
    replyBody: string;
    inference?: ConversationInference | null;
  },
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
    await saveSummary(tx, conversation, await readControl(tx, input.runId));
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
  const control = await readControl(tx, input.runId);
  await saveSummary(tx, conversation, control);
  if (control.end) {
    await tx
      .update(schema.conversationTurns)
      .set({
        messageId: input.messageId,
        decision: {
          provider: 'rules',
          next: null,
          reason: 'end',
          ...(control.endReason ? { endReason: control.endReason } : {}),
        },
      })
      .where(eq(schema.conversationTurns.id, turn.id));
    await tx
      .update(schema.conversations)
      .set({
        round,
        status: 'done',
        endedReason: 'agreed',
        nextAgentId: null,
        updatedAt: now,
      })
      .where(eq(schema.conversations.id, conversation.id));
    return { conversationId: conversation.id, status: 'done', nextRunId: null };
  }
  const inference = input.inference ?? null;
  const usable = (id: string | undefined) =>
    id !== undefined &&
    id !== turn.agentId &&
    participants.some((row) => row.id === id);
  const ruled = chooseNextSpeaker(participants, turn.agentId, input.replyBody);
  let confidence: number | undefined;
  let next: { agentId: string; reason: string };
  if (usable(control.next))
    next = { agentId: control.next as string, reason: 'control' };
  else if (ruled.reason === 'mention') next = ruled;
  else if (
    inference?.objectiveMet &&
    !inference.fellBack.includes('objective_met') &&
    inference.objectiveMet.value >= 0.5
  ) {
    await tx
      .update(schema.conversationTurns)
      .set({
        messageId: input.messageId,
        decision: {
          provider: inference.provider,
          next: null,
          reason: 'objective_met',
          confidence: inference.objectiveMet.confidence,
        },
      })
      .where(eq(schema.conversationTurns.id, turn.id));
    await tx
      .update(schema.conversations)
      .set({
        round,
        status: 'done',
        endedReason: 'objective_met',
        nextAgentId: null,
        updatedAt: now,
      })
      .where(eq(schema.conversations.id, conversation.id));
    return { conversationId: conversation.id, status: 'done', nextRunId: null };
  } else if (
    inference?.next &&
    !inference.fellBack.includes('next_speaker') &&
    usable(inference.next.agentId)
  ) {
    next = { agentId: inference.next.agentId, reason: 'inference' };
    confidence = inference.next.confidence;
  } else next = ruled;
  await tx
    .update(schema.conversationTurns)
    .set({
      messageId: input.messageId,
      decision: {
        provider: next.reason === 'inference' ? inference!.provider : 'rules',
        next: next.agentId,
        reason: next.reason,
        ...(confidence !== undefined ? { confidence } : {}),
      },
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

type TurnControl = {
  next?: string;
  end?: boolean;
  endReason?: string;
  summary?: string;
};

/** Último passo `conversation_control` do run para o `turnSeq` atual dele. */
async function readControl(tx: Tx, runId: string): Promise<TurnControl> {
  const [run] = await tx
    .select({ turnSeq: schema.agentRuns.turnSeq })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, runId));
  const steps = await tx
    .select({ data: schema.agentRunSteps.data })
    .from(schema.agentRunSteps)
    .where(
      and(
        eq(schema.agentRunSteps.runId, runId),
        eq(schema.agentRunSteps.kind, 'conversation_control'),
      ),
    )
    .orderBy(desc(schema.agentRunSteps.seq));
  const step = steps
    .map((row) => row.data as Record<string, unknown>)
    .find((data) => data.turnSeq === run?.turnSeq);
  if (!step) return {};
  return {
    ...(typeof step.next === 'string' ? { next: step.next } : {}),
    ...(step.end === true ? { end: true } : {}),
    ...(typeof step.endReason === 'string'
      ? { endReason: step.endReason }
      : {}),
    ...(typeof step.summary === 'string' ? { summary: step.summary } : {}),
  };
}

async function saveSummary(
  tx: Tx,
  conversation: { id: string; summary: unknown },
  control: TurnControl,
) {
  if (!control.summary) return;
  await tx
    .update(schema.conversations)
    .set({
      summary: {
        ...((conversation.summary as Record<string, unknown>) ?? {}),
        text: control.summary,
      },
    })
    .where(eq(schema.conversations.id, conversation.id));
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
  const summaryText = (conversation.summary as { text?: unknown } | null)?.text;
  const spoken = await tx
    .select({
      seq: schema.conversationTurns.seq,
      agentId: schema.conversationTurns.agentId,
      body: schema.messages.body,
    })
    .from(schema.conversationTurns)
    .innerJoin(
      schema.messages,
      eq(schema.messages.id, schema.conversationTurns.messageId),
    )
    .where(eq(schema.conversationTurns.conversationId, conversation.id))
    .orderBy(desc(schema.conversationTurns.seq))
    .limit(CONVERSATION_CONTEXT_TURNS);
  const speakerIds = [...new Set(spoken.map((row) => row.agentId))].filter(
    (id) => !byId.has(id),
  );
  if (speakerIds.length)
    for (const row of await tx
      .select({ id: schema.agents.id, handle: schema.agents.handle })
      .from(schema.agents)
      .where(inArray(schema.agents.id, speakerIds)))
      byId.set(row.id, row.handle);
  const spokenLines = spoken
    .reverse()
    .map(
      (row) =>
        `[@${byId.get(row.agentId) ?? 'agente'}] ${Array.from(row.body).slice(0, CONVERSATION_BODY_LIMIT).join('')}`,
    );
  return [
    `Você está numa conversa entre agentes. Tema: ${JSON.stringify(conversation.topic)}.`,
    ...(conversation.objective
      ? [`Objetivo: ${JSON.stringify(conversation.objective)}.`]
      : []),
    `Participantes: ${handles.join(', ')}. Rodada ${turn.seq} de ${conversation.maxRounds}.`,
    ...(typeof summaryText === 'string' && summaryText.trim()
      ? [`Resumo até aqui: ${JSON.stringify(summaryText)}`]
      : []),
    ...(spokenLines.length ? ['Falas desta conversa:', ...spokenLines] : []),
    'Escreva sua fala respondendo à mensagem atual. O sistema passa a vez sozinho: não use `delegate` nem `start_conversation`. Você pode chamar `conversation_control` antes de falar para escolher quem fala em seguida (`next`), encerrar a conversa quando o objetivo foi cumprido (`end`) e atualizar o resumo (`summary`); sua fala continua sendo o texto final. Sem isso, @mencione um participante para passar a vez.',
  ];
}

export type ConversationDTO = {
  id: string;
  channelId: string;
  topic: string;
  objective: string | null;
  status: 'active' | 'done' | 'stopped';
  round: number;
  maxRounds: number;
  endedReason: string | null;
  participants: { agentId: string; handle: string; name: string }[];
  nextAgentId: string | null;
  startedByAgentId: string | null;
  openingMessageId: string | null;
  createdAt: string;
  updatedAt: string;
};

type ConversationRow = typeof schema.conversations.$inferSelect;

async function toConversationDTOs(
  db: Pick<Db, 'select'>,
  rows: ConversationRow[],
): Promise<ConversationDTO[]> {
  const ids = [...new Set(rows.flatMap((row) => row.participantAgentIds))];
  const agentRows = ids.length
    ? await db
        .select({
          id: schema.agents.id,
          handle: schema.agents.handle,
          name: schema.agents.name,
        })
        .from(schema.agents)
        .where(inArray(schema.agents.id, ids))
    : [];
  const byId = new Map(agentRows.map((row) => [row.id, row]));
  return rows.map((row) => ({
    id: row.id,
    channelId: row.channelId,
    topic: row.topic,
    objective: row.objective,
    status: row.status as ConversationDTO['status'],
    round: row.round,
    maxRounds: row.maxRounds,
    endedReason: row.endedReason,
    participants: row.participantAgentIds.flatMap((agentId) => {
      const agent = byId.get(agentId);
      return agent ? [{ agentId, handle: agent.handle, name: agent.name }] : [];
    }),
    nextAgentId: row.nextAgentId,
    startedByAgentId: row.startedByAgentId,
    openingMessageId: row.openingMessageId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** Conversas do canal, mais novas primeiro (passo 12 · 24). */
export async function listConversations(
  db: Pick<Db, 'select'>,
  orgId: string,
  channelId: string,
  limit = 50,
): Promise<ConversationDTO[]> {
  const rows = await db
    .select()
    .from(schema.conversations)
    .where(
      and(
        eq(schema.conversations.orgId, orgId),
        eq(schema.conversations.channelId, channelId),
      ),
    )
    .orderBy(
      desc(schema.conversations.createdAt),
      desc(schema.conversations.id),
    )
    .limit(limit);
  return toConversationDTOs(db, rows);
}

export async function loadConversation(
  db: Pick<Db, 'select'>,
  orgId: string,
  conversationId: string,
): Promise<ConversationDTO | null> {
  const [row] = await db
    .select()
    .from(schema.conversations)
    .where(
      and(
        eq(schema.conversations.orgId, orgId),
        eq(schema.conversations.id, conversationId),
      ),
    );
  return row ? (await toConversationDTOs(db, [row]))[0]! : null;
}

export type ConversationRef = {
  orgId: string;
  channelId: string;
  conversationId: string;
};

export const conversationUpdatedEvent = (
  ref: ConversationRef,
): Extract<EngineEvent, { type: 'conversation.updated' }> => ({
  type: 'conversation.updated',
  orgId: ref.orgId,
  channelId: ref.channelId,
  conversationId: ref.conversationId,
});

/**
 * Run de turno terminou `failed`/`canceled`: encerra a conversa que ainda está ativa (passo 12 · 24).
 * Devolve a referência para o chamador publicar `conversation.updated` depois do commit.
 */
export async function endConversationForRun(
  tx: Tx,
  runId: string,
  reason: 'turn_failed' | 'turn_canceled',
): Promise<ConversationRef | null> {
  const [turn] = await tx
    .select({ conversationId: schema.conversationTurns.conversationId })
    .from(schema.conversationTurns)
    .where(eq(schema.conversationTurns.runId, runId));
  if (!turn) return null;
  const [row] = await tx
    .update(schema.conversations)
    .set({
      status: 'stopped',
      endedReason: reason,
      nextAgentId: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.conversations.id, turn.conversationId),
        eq(schema.conversations.status, 'active'),
      ),
    )
    .returning({
      orgId: schema.conversations.orgId,
      channelId: schema.conversations.channelId,
      conversationId: schema.conversations.id,
    });
  return row ?? null;
}

export type StopConversationResult =
  | { ok: true; conversation: ConversationDTO }
  | { ok: false; code: 'not_found' | 'not_active' };

/** Membro encerra a conversa: marca `stopped` e cancela o run do turno pendente. */
export async function stopConversation(
  deps: {
    db: Db;
    events: { publish(ev: EngineEvent): void | Promise<void> };
    cancelRun: (runId: string) => Promise<unknown>;
  },
  input: { orgId: string; conversationId: string },
): Promise<StopConversationResult> {
  const outcome = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.orgId, input.orgId),
          eq(schema.conversations.id, input.conversationId),
        ),
      )
      .for('update');
    if (!row) return { code: 'not_found' as const };
    if (row.status !== 'active') return { code: 'not_active' as const };
    await tx
      .update(schema.conversations)
      .set({
        status: 'stopped',
        endedReason: 'stopped_by_member',
        nextAgentId: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.conversations.id, row.id));
    const pending = await tx
      .select({ runId: schema.conversationTurns.runId })
      .from(schema.conversationTurns)
      .where(
        and(
          eq(schema.conversationTurns.conversationId, row.id),
          isNull(schema.conversationTurns.messageId),
        ),
      );
    return {
      row,
      runIds: pending.flatMap((turn) => (turn.runId ? [turn.runId] : [])),
    };
  });
  if ('code' in outcome) return { ok: false, code: outcome.code };
  for (const runId of outcome.runIds) await deps.cancelRun(runId);
  await deps.events.publish(
    conversationUpdatedEvent({
      orgId: outcome.row.orgId,
      channelId: outcome.row.channelId,
      conversationId: outcome.row.id,
    }),
  );
  const conversation = await loadConversation(
    deps.db,
    input.orgId,
    input.conversationId,
  );
  return { ok: true, conversation: conversation! };
}
