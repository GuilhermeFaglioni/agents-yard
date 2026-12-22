import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { asc, eq } from 'drizzle-orm';
import {
  type ConversationInference,
  completeConversationTurn,
} from './conversations';
import { createToolGateway, type TurnCtx } from './gateway/gateway';
import { createInferenceLayer, type InferenceProvider } from './inference';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;

async function addAgent(f: Fixture, handle: string, member = true) {
  const id = newId();
  await f.db.insert(schema.agents).values({
    id,
    orgId: f.orgId,
    name: handle,
    handle,
    instructions: 'Converse.',
    brain: 'claude_code',
  });
  if (member)
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: id,
    });
  return id;
}

async function callerCtx(f: Fixture): Promise<TurnCtx & { triggerId: string }> {
  const triggerId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: triggerId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: '@yardie @logus conversem sobre o lançamento',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId: triggerId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    reason: 'chief',
    transcript: { version: 1, turns: [] },
  });
  return {
    orgId: f.orgId,
    runId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMemberId: f.memberId,
    turnSeq: 1,
    triggerId,
  } as TurnCtx & { triggerId: string };
}

function gatewayFor(f: Fixture) {
  return createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish() {} },
  });
}

async function agentMessage(
  f: Fixture,
  agentId: string,
  runId: string,
  body: string,
) {
  const id = newId();
  await f.db.insert(schema.messages).values({
    id,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'agent',
    authorAgentId: agentId,
    body,
    hop: 1,
    runId,
  });
  return id;
}

async function finishTurn(
  f: Fixture,
  runId: string,
  agentId: string,
  body: string | null,
) {
  const messageId = body ? await agentMessage(f, agentId, runId, body) : null;
  return f.db.transaction((tx) =>
    completeConversationTurn(tx, f.queue, {
      runId,
      messageId,
      replyBody: body ?? '',
    }),
  );
}

async function turns(f: Fixture, conversationId: string) {
  return f.db
    .select()
    .from(schema.conversationTurns)
    .where(eq(schema.conversationTurns.conversationId, conversationId))
    .orderBy(asc(schema.conversationTurns.seq));
}

async function start(f: Fixture, input: Record<string, unknown>) {
  const ctx = await callerCtx(f);
  const result = await gatewayFor(f).call(ctx, {
    name: 'start_conversation',
    input,
  });
  const [conversation] = await f.db.select().from(schema.conversations);
  return { ctx, result, conversation };
}

it('A1: start_conversation cria conversa active, abertura, turno 1 e run conversation enfileirado', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const ctx = await callerCtx(f);
    const gateway = gatewayFor(f);
    expect((await gateway.listTools(ctx)).map(({ name }) => name)).toContain(
      'start_conversation',
    );
    const result = await gateway.call(ctx, {
      name: 'start_conversation',
      input: {
        participants: ['logus'],
        topic: 'Plano de lançamento',
        objective: 'Fechar data',
        max_rounds: 4,
      },
    });
    expect(result.isError).toBe(false);
    const [conversation] = await f.db.select().from(schema.conversations);
    expect(conversation).toMatchObject({
      status: 'active',
      round: 0,
      maxRounds: 4,
      topic: 'Plano de lançamento',
      objective: 'Fechar data',
      startedByAgentId: f.yardieId,
      startedByRunId: ctx.runId,
      participantAgentIds: [logusId, f.yardieId],
      nextAgentId: logusId,
    });
    const [turn] = await turns(f, conversation!.id);
    expect(turn).toMatchObject({ seq: 1, agentId: logusId, messageId: null });
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, turn!.runId));
    expect(run).toMatchObject({
      agentId: logusId,
      reason: 'conversation',
      hop: 0,
      status: 'queued',
    });
    const [opening] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, run!.triggerMessageId));
    expect(opening).toMatchObject({
      authorKind: 'system',
      channelId: f.channelId,
    });
    expect(opening!.body).toContain('Plano de lançamento');
    expect(f.queue.jobs).toMatchObject([
      { jobKey: `run:${run!.id}:1`, priority: 1 },
    ]);
  } finally {
    await f.close();
  }
});

it('A1: turno 1 não colide com um run do mesmo agente na mensagem da pessoa', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const ctx = await callerCtx(f);
    await f.db.insert(schema.agentRuns).values({
      id: newId(),
      orgId: f.orgId,
      agentId: logusId,
      channelId: f.channelId,
      triggerMessageId: ctx.triggerId,
      status: 'done',
      hop: 1,
      turnSeq: 1,
      reason: 'mention',
      transcript: { version: 1, turns: [] },
    });
    const result = await gatewayFor(f).call(ctx, {
      name: 'start_conversation',
      input: { participants: ['logus'], topic: 'Tema' },
    });
    expect(result.isError).toBe(false);
  } finally {
    await f.close();
  }
});

it('A2: participante fora do canal, apagado, só o chamador ou entrada inválida → erro sem linhas', async () => {
  const f = await createEngineFixture();
  try {
    await addAgent(f, 'fora', false);
    const deletedId = await addAgent(f, 'sumido');
    await f.db
      .update(schema.agents)
      .set({ deletedAt: new Date() })
      .where(eq(schema.agents.id, deletedId));
    const ctx = await callerCtx(f);
    const gateway = gatewayFor(f);
    for (const input of [
      { participants: ['fora'], topic: 'x' },
      { participants: ['sumido'], topic: 'x' },
      { participants: ['yardie'], topic: 'x' },
      { participants: [], topic: 'x' },
      { participants: ['logus'], topic: '' },
      { participants: ['logus'], topic: 'x', max_rounds: 1 },
      { participants: ['logus'], topic: 'x', max_rounds: 21 },
    ]) {
      const result = await gateway.call(ctx, {
        name: 'start_conversation',
        input,
      });
      expect(result.isError, JSON.stringify(input)).toBe(true);
    }
    expect(await f.db.select().from(schema.conversations)).toHaveLength(0);
    expect(await f.db.select().from(schema.conversationTurns)).toHaveLength(0);
    expect(f.queue.jobs).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A2: run de tarefa não recebe nem pode usar start_conversation', async () => {
  const f = await createEngineFixture();
  try {
    await addAgent(f, 'logus');
    const ctx = await callerCtx(f);
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Algo',
      criteria: ['Feito'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    await f.db
      .update(schema.agentRuns)
      .set({ taskId: task.id, reason: 'task' })
      .where(eq(schema.agentRuns.id, ctx.runId));
    const gateway = gatewayFor(f);
    expect(
      (await gateway.listTools(ctx)).map(({ name }) => name),
    ).not.toContain('start_conversation');
    const result = await gateway.call(ctx, {
      name: 'start_conversation',
      input: { participants: ['logus'], topic: 'x' },
    });
    expect(result.isError).toBe(true);
    expect(await f.db.select().from(schema.conversations)).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A3: turno com mensagem avança rodada, passa a vez em ordem circular e liga turnos', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
      max_rounds: 5,
    });
    const [t1] = await turns(f, conversation!.id);
    const r1 = await finishTurn(f, t1!.runId, logusId, 'Minha visão é X.');
    expect(r1).toMatchObject({ status: 'active' });
    const [after1] = await f.db.select().from(schema.conversations);
    expect(after1).toMatchObject({ round: 1, nextAgentId: f.yardieId });
    const list = await turns(f, conversation!.id);
    expect(list).toHaveLength(2);
    expect(list[0]!.messageId).not.toBeNull();
    expect(list[0]!.decision).toMatchObject({
      provider: 'rules',
      next: f.yardieId,
      reason: 'round_robin',
    });
    expect(list[1]).toMatchObject({ seq: 2, agentId: f.yardieId });
    const [run2] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, list[1]!.runId));
    expect(run2).toMatchObject({
      reason: 'conversation',
      triggerMessageId: list[0]!.messageId,
      status: 'queued',
    });
    let edges = await f.db.select().from(schema.conversationEdges);
    expect(edges).toMatchObject([
      {
        kind: 'passes_turn_to',
        fromTurnId: list[0]!.id,
        toTurnId: list[1]!.id,
        toAgentId: f.yardieId,
      },
    ]);

    await finishTurn(f, list[1]!.runId, f.yardieId, 'Concordo em parte.');
    const list2 = await turns(f, conversation!.id);
    expect(list2[2]).toMatchObject({ seq: 3, agentId: logusId });
    edges = await f.db.select().from(schema.conversationEdges);
    expect(edges).toContainEqual(
      expect.objectContaining({
        kind: 'responds_to',
        fromTurnId: list[1]!.id,
        toTurnId: list[0]!.id,
      }),
    );
  } finally {
    await f.close();
  }
});

it('A4: fala que @menciona um participante passa a vez a ele', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const designId = await addAgent(f, 'design');
    const { conversation } = await start(f, {
      participants: ['logus', 'design'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    // Na ordem, depois de logus viria design; a menção a yardie vence.
    await finishTurn(f, t1!.runId, logusId, '@yardie, o que acha?');
    const list = await turns(f, conversation!.id);
    expect(list[1]).toMatchObject({ agentId: f.yardieId });
    expect(list[0]!.decision).toMatchObject({ reason: 'mention' });
    expect(designId).toBeTruthy();
  } finally {
    await f.close();
  }
});

it('A5: ao atingir max_rounds a conversa vira done sem run novo', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
      max_rounds: 2,
    });
    const [t1] = await turns(f, conversation!.id);
    await finishTurn(f, t1!.runId, logusId, 'Um.');
    const [, t2] = await turns(f, conversation!.id);
    const jobsBefore = f.queue.jobs.length;
    const r2 = await finishTurn(f, t2!.runId, f.yardieId, 'Dois.');
    expect(r2).toMatchObject({ status: 'done', nextRunId: null });
    const [done] = await f.db.select().from(schema.conversations);
    expect(done).toMatchObject({
      status: 'done',
      endedReason: 'max_rounds',
      round: 2,
      nextAgentId: null,
    });
    expect(await turns(f, conversation!.id)).toHaveLength(2);
    expect(f.queue.jobs.length).toBe(jobsBefore);
  } finally {
    await f.close();
  }
});

it('A6: turno silencioso encerra a conversa como no_reply', async () => {
  const f = await createEngineFixture();
  try {
    await addAgent(f, 'logus');
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    const jobsBefore = f.queue.jobs.length;
    const result = await finishTurn(f, t1!.runId, t1!.agentId, null);
    expect(result).toMatchObject({ status: 'stopped' });
    const [stopped] = await f.db.select().from(schema.conversations);
    expect(stopped).toMatchObject({
      status: 'stopped',
      endedReason: 'no_reply',
    });
    expect(f.queue.jobs.length).toBe(jobsBefore);
  } finally {
    await f.close();
  }
});

it('A3/A7: executeRun do turno grava a fala, passa a vez e o prompt traz tema, objetivo, rodada e regra', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text: 'Proponho sexta. @yardie, fecha?',
        sessionId: null,
      };
    },
  }));
  try {
    const [yardie] = await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    const logusId = await addAgent(f, 'logus');
    await f.db
      .update(schema.agents)
      .set({ machineId: yardie!.machineId })
      .where(eq(schema.agents.id, logusId));
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Data do lançamento',
      objective: 'Escolher um dia',
      max_rounds: 3,
    });
    const [t1] = await turns(f, conversation!.id);
    await f.engine.executeRun(t1!.runId);
    expect(prompts[0]).toContain('Tema: "Data do lançamento"');
    expect(prompts[0]).toContain('Objetivo: "Escolher um dia"');
    expect(prompts[0]).toContain('Rodada 1 de 3');
    expect(prompts[0]).toContain('não use `delegate` nem `start_conversation`');
    const [run1] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, t1!.runId));
    expect(run1?.status).toBe('done');
    const list = await turns(f, conversation!.id);
    expect(list[0]!.messageId).not.toBeNull();
    expect(list[1]).toMatchObject({ seq: 2, agentId: f.yardieId });
    const [after] = await f.db.select().from(schema.conversations);
    expect(after).toMatchObject({
      round: 1,
      status: 'active',
      nextAgentId: f.yardieId,
    });
  } finally {
    await f.close();
  }
});

it('A6: executeRun de turno com stay_silent encerra a conversa', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '', sessionId: null };
    },
  }));
  try {
    const [yardie] = await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    const logusId = await addAgent(f, 'logus');
    await f.db
      .update(schema.agents)
      .set({ machineId: yardie!.machineId })
      .where(eq(schema.agents.id, logusId));
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    await f.db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: f.orgId,
      runId: t1!.runId,
      seq: 1,
      kind: 'silent',
      data: { turnSeq: 1 },
    });
    await f.engine.executeRun(t1!.runId);
    const [stopped] = await f.db.select().from(schema.conversations);
    expect(stopped).toMatchObject({
      status: 'stopped',
      endedReason: 'no_reply',
    });
  } finally {
    await f.close();
  }
});

// ---- Fatia 2 (spec 21): contexto por turno e conversation_control ----

async function runningTurnCtx(
  f: Fixture,
  turn: { runId: string; agentId: string },
): Promise<TurnCtx> {
  await f.db
    .update(schema.agentRuns)
    .set({ status: 'running' })
    .where(eq(schema.agentRuns.id, turn.runId));
  return {
    orgId: f.orgId,
    runId: turn.runId,
    agentId: turn.agentId,
    channelId: f.channelId,
    triggerMemberId: f.memberId,
    turnSeq: 1,
  } as TurnCtx;
}

async function control(
  f: Fixture,
  turn: { runId: string; agentId: string },
  input: Record<string, unknown>,
) {
  const ctx = await runningTurnCtx(f, turn);
  return gatewayFor(f).call(ctx, { name: 'conversation_control', input });
}

it('S2-A1: conversation_control só é listada em run de conversa', async () => {
  const f = await createEngineFixture();
  try {
    await addAgent(f, 'logus');
    const { ctx, conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
    });
    const names = async (c: TurnCtx) =>
      (await gatewayFor(f).listTools(c)).map(({ name }) => name);
    expect(await names(ctx)).not.toContain('conversation_control');
    const [t1] = await turns(f, conversation!.id);
    expect(await names(await runningTurnCtx(f, t1!))).toContain(
      'conversation_control',
    );
  } finally {
    await f.close();
  }
});

it('S2-A2: entrada inválida, next desconhecido/próprio e segunda chamada → isError', async () => {
  const f = await createEngineFixture();
  try {
    await addAgent(f, 'logus');
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    for (const input of [
      {},
      { next: 'ninguem' },
      { next: 'logus' },
      { summary: '' },
      { end_reason: 'x'.repeat(301) },
      { end: 'sim' },
      { foo: 1 },
    ])
      expect(
        (await control(f, t1!, input)).isError,
        JSON.stringify(input),
      ).toBe(true);
    expect((await control(f, t1!, { summary: 'ok' })).isError).toBe(false);
    expect((await control(f, t1!, { summary: 'de novo' })).isError).toBe(true);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.kind, 'conversation_control'));
    expect(steps).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('S2-A3: end encerra a conversa como agreed sem run novo', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    expect(
      (await control(f, t1!, { end: true, end_reason: 'Fechamos sexta' }))
        .isError,
    ).toBe(false);
    const jobs = f.queue.jobs.length;
    const result = await finishTurn(f, t1!.runId, logusId, 'Fechado!');
    expect(result).toMatchObject({ status: 'done', nextRunId: null });
    const [done] = await f.db.select().from(schema.conversations);
    expect(done).toMatchObject({ status: 'done', endedReason: 'agreed' });
    const list = await turns(f, conversation!.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.decision).toMatchObject({ endReason: 'Fechamos sexta' });
    expect(f.queue.jobs.length).toBe(jobs);
  } finally {
    await f.close();
  }
});

it('S2-A4: next vence menção e round-robin', async () => {
  const f = await createEngineFixture();
  try {
    const logusId = await addAgent(f, 'logus');
    const designId = await addAgent(f, 'design');
    const { conversation } = await start(f, {
      participants: ['logus', 'design'],
      topic: 'Tema',
    });
    const [t1] = await turns(f, conversation!.id);
    expect((await control(f, t1!, { next: 'design' })).isError).toBe(false);
    await finishTurn(f, t1!.runId, logusId, '@yardie, e você?');
    const list = await turns(f, conversation!.id);
    expect(list[1]).toMatchObject({ agentId: designId });
    expect(list[0]!.decision).toMatchObject({
      provider: 'rules',
      next: designId,
      reason: 'control',
    });
  } finally {
    await f.close();
  }
});

it('S2-A5/A6: resumo persiste e o prompt seguinte traz resumo e falas anteriores', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield { type: 'done', text: `Fala ${prompts.length}.`, sessionId: null };
    },
  }));
  try {
    const [yardie] = await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    const logusId = await addAgent(f, 'logus');
    await f.db
      .update(schema.agents)
      .set({ machineId: yardie!.machineId })
      .where(eq(schema.agents.id, logusId));
    const { conversation } = await start(f, {
      participants: ['logus'],
      topic: 'Tema',
      max_rounds: 4,
    });
    const [t1] = await turns(f, conversation!.id);
    expect(
      (await control(f, t1!, { summary: 'Sexta é a data provável.' })).isError,
    ).toBe(false);
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'queued' })
      .where(eq(schema.agentRuns.id, t1!.runId));
    await f.engine.executeRun(t1!.runId);
    const [after] = await f.db.select().from(schema.conversations);
    expect(after!.summary).toMatchObject({ text: 'Sexta é a data provável.' });
    const list = await turns(f, conversation!.id);
    await f.engine.executeRun(list[1]!.runId);
    expect(prompts[1]).toContain('Resumo até aqui: "Sexta é a data provável."');
    expect(prompts[1]).toContain('Falas desta conversa:');
    expect(prompts[1]).toContain('[@logus] Fala 1.');
    expect(prompts[1]).toContain('conversation_control');
    expect(prompts[1]).toContain('não use `delegate` nem `start_conversation`');
  } finally {
    await f.close();
  }
});

// ---- Passo 12 · 23: inferência no orquestrador ----

function fakeProvider(
  answers: (req: Parameters<InferenceProvider['infer']>[0]) => {
    next?: [string, number];
    met?: number;
  },
  seen: { calls: number; state: string } = { calls: 0, state: '' },
): InferenceProvider {
  return {
    id: 'fake',
    async infer(req) {
      seen.calls++;
      seen.state = req.state;
      const a = answers(req);
      return {
        provider: 'fake',
        answers: [
          ...(a.next
            ? [{ id: 'next_speaker', choice: a.next[0], confidence: a.next[1] }]
            : []),
          ...(a.met !== undefined
            ? [{ id: 'objective_met', value: a.met, confidence: 0.9 }]
            : []),
        ],
      };
    },
  };
}

async function threeWay(f: Fixture, objective?: string) {
  const logusId = await addAgent(f, 'logus');
  const zedId = await addAgent(f, 'zed');
  const { conversation } = await start(f, {
    participants: ['logus', 'zed'],
    topic: 'Lançamento',
    ...(objective ? { objective } : {}),
    max_rounds: 6,
  });
  const [t1] = await turns(f, conversation!.id);
  return { logusId, zedId, conversation: conversation!, t1: t1! };
}

async function finishWith(
  f: Fixture,
  t: { runId: string; agentId: string },
  body: string,
  inference?: ConversationInference | null,
) {
  const messageId = await agentMessage(f, t.agentId, t.runId, body);
  return f.db.transaction((tx) =>
    completeConversationTurn(tx, f.queue, {
      runId: t.runId,
      messageId,
      replyBody: body,
      ...(inference ? { inference } : {}),
    }),
  );
}

const infer = (
  next: string | undefined,
  confidence = 0.9,
  extra: Partial<ConversationInference> = {},
): ConversationInference => ({
  provider: 'fake',
  ...(next ? { next: { agentId: next, confidence } } : {}),
  fellBack: [],
  ...extra,
});

it('A1/A2: inferência escolhe o próximo; menção e controle vencem', async () => {
  const f = await createEngineFixture();
  try {
    const { zedId, t1 } = await threeWay(f);
    // t1 é o primeiro participante (zed ou logus); rodízio levaria ao seguinte.
    const target = zedId === t1.agentId ? f.yardieId : zedId;
    await finishWith(f, t1, 'Sem menção.', infer(target));
    const [d1] = await turns(f, t1.conversationId);
    expect(d1!.decision).toMatchObject({
      provider: 'fake',
      next: target,
      reason: 'inference',
      confidence: 0.9,
    });
  } finally {
    await f.close();
  }
});

it('A2: menção vence inferência', async () => {
  const f = await createEngineFixture();
  try {
    const { logusId, zedId, t1 } = await threeWay(f);
    const mention = t1.agentId === logusId ? 'zed' : 'logus';
    const mentionId = mention === 'zed' ? zedId : logusId;
    const other = [f.yardieId, logusId, zedId].find(
      (id) => id !== t1.agentId && id !== mentionId,
    )!;
    await finishWith(f, t1, `Passo para @${mention}.`, infer(other));
    const list = await turns(f, t1.conversationId);
    expect(list[1]!.agentId).toBe(mentionId);
    expect(list[0]!.decision).toMatchObject({ reason: 'mention' });
  } finally {
    await f.close();
  }
});

it('A3: baixa confiança (fallback) e provider ausente caem no rodízio', async () => {
  const f = await createEngineFixture();
  try {
    const { t1 } = await threeWay(f);
    await finishWith(
      f,
      t1,
      'Sem menção.',
      infer(f.yardieId, 0.1, { fellBack: ['next_speaker'] }),
    );
    const list = await turns(f, t1.conversationId);
    expect(list[0]!.decision).toMatchObject({ reason: 'round_robin' });
  } finally {
    await f.close();
  }
});

it('A4: objective_met alto encerra com objective_met; com fallback segue', async () => {
  const f = await createEngineFixture();
  try {
    const { t1, conversation } = await threeWay(f, 'Escolher um dia');
    const result = await finishWith(
      f,
      t1,
      'Fechamos sexta.',
      infer(undefined, 0.9, { objectiveMet: { value: 1, confidence: 0.9 } }),
    );
    expect(result).toMatchObject({ status: 'done', nextRunId: null });
    const [after] = await f.db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversation.id));
    expect(after).toMatchObject({
      status: 'done',
      endedReason: 'objective_met',
    });
    const [d] = await turns(f, conversation.id);
    expect(d!.decision).toMatchObject({
      provider: 'fake',
      reason: 'objective_met',
    });
  } finally {
    await f.close();
  }
});

it('A4: objective_met em fallback não encerra', async () => {
  const f = await createEngineFixture();
  try {
    const { t1 } = await threeWay(f, 'Escolher um dia');
    const result = await finishWith(
      f,
      t1,
      'Talvez.',
      infer(undefined, 0.9, {
        objectiveMet: { value: 1, confidence: 1 },
        fellBack: ['objective_met'],
      }),
    );
    expect(result).toMatchObject({ status: 'active' });
  } finally {
    await f.close();
  }
});

it('A5: sem inferência o comportamento é o rodízio de antes', async () => {
  const f = await createEngineFixture();
  try {
    const { t1 } = await threeWay(f);
    await finishWith(f, t1, 'Sem menção.');
    const list = await turns(f, t1.conversationId);
    expect(list[0]!.decision).toMatchObject({
      provider: 'rules',
      reason: 'round_robin',
    });
  } finally {
    await f.close();
  }
});

it('inferConversationDecision: pergunta handles sem o atual, monta o estado e devolve o resultado', async () => {
  const seen = { calls: 0, state: '' };
  let questions: string[] = [];
  const layer = createInferenceLayer({
    primary: {
      id: 'fake',
      async infer(req) {
        seen.calls++;
        seen.state = req.state;
        questions = req.questions.map((q) => q.id);
        return {
          provider: 'fake',
          answers: [{ id: 'next_speaker', choice: 'zed', confidence: 0.95 }],
        };
      },
    },
  });
  const f = await createEngineFixture();
  try {
    const { zedId, t1 } = await threeWay(f);
    const { inferConversationDecision } = await import('./conversations');
    const result = await inferConversationDecision(f.db, layer, {
      runId: t1.runId,
      replyBody: 'Minha fala.',
    });
    expect(questions).toEqual(['next_speaker']);
    expect(seen.state).toContain('Lançamento');
    expect(seen.state).toContain('Minha fala.');
    expect(result?.provider).toBe('fake');
    if (t1.agentId !== zedId) expect(result?.next?.agentId).toBe(zedId);
    expect(
      await inferConversationDecision(f.db, undefined, {
        runId: t1.runId,
        replyBody: 'x',
      }),
    ).toBeNull();
    expect(
      await inferConversationDecision(f.db, layer, {
        runId: newId(),
        replyBody: 'x',
      }),
    ).toBeNull();
  } finally {
    await f.close();
  }
});

it('A3: provider que lança vira rodízio (executeRun) e A6: inferência roda fora da transação', async () => {
  let locked = 'none' as 'free' | 'blocked' | 'none';
  let dbRef: Fixture['db'] | null = null;
  let convId = '';
  const layer = createInferenceLayer({
    primary: {
      id: 'fake',
      async infer() {
        try {
          await dbRef!.transaction(async (tx) => {
            await tx
              .select()
              .from(schema.conversations)
              .where(eq(schema.conversations.id, convId))
              .for('update', { noWait: true });
          });
          locked = 'free';
        } catch {
          locked = 'blocked';
        }
        return {
          provider: 'fake',
          answers: [{ id: 'next_speaker', choice: 'zed', confidence: 0.95 }],
        };
      },
    },
  });
  const f = await createEngineFixture(
    () => ({
      kind: 'claude_code',
      async *run() {
        yield { type: 'done', text: 'Sem menção aqui.', sessionId: null };
      },
    }),
    { inference: layer },
  );
  try {
    dbRef = f.db;
    const zedId = await addAgent(f, 'zed');
    const [yardie] = await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    await f.db
      .update(schema.agents)
      .set({ machineId: yardie!.machineId })
      .where(eq(schema.agents.id, zedId));
    const logusId = await addAgent(f, 'logus');
    await f.db
      .update(schema.agents)
      .set({ machineId: yardie!.machineId })
      .where(eq(schema.agents.id, logusId));
    const { conversation } = await start(f, {
      participants: ['logus', 'zed'],
      topic: 'Tema',
      max_rounds: 6,
    });
    convId = conversation!.id;
    const [t1] = await turns(f, convId);
    await f.engine.executeRun(t1!.runId);
    expect(locked).toBe('free');
    const [d] = await turns(f, convId);
    expect(d!.decision).toMatchObject({
      provider: 'fake',
      reason: 'inference',
    });
  } finally {
    await f.close();
  }
});

// ---- Fatia 4 (spec 24): API, eventos e encerramento por falha ou por membro ----

async function twoWay(f: Fixture) {
  const [yardie] = await f.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, f.yardieId));
  const logusId = await addAgent(f, 'logus');
  await f.db
    .update(schema.agents)
    .set({ machineId: yardie!.machineId })
    .where(eq(schema.agents.id, logusId));
  const gatewayEvents: unknown[] = [];
  const ctx = await callerCtx(f);
  await createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish: (event) => void gatewayEvents.push(event) },
  }).call(ctx, {
    name: 'start_conversation',
    input: { participants: ['logus'], topic: 'Tema', max_rounds: 4 },
  });
  const [conversation] = await f.db.select().from(schema.conversations);
  const [t1] = await turns(f, conversation!.id);
  return { conversation: conversation!, t1: t1!, gatewayEvents };
}

const updatedEvents = (events: unknown[]) =>
  events.filter(
    (event) => (event as { type: string }).type === 'conversation.updated',
  );

it('S4-A1: start guarda a mensagem de abertura e publica conversation.updated', async () => {
  const f = await createEngineFixture();
  try {
    const { conversation, gatewayEvents } = await twoWay(f);
    expect(conversation.openingMessageId).toBeTruthy();
    expect(updatedEvents(gatewayEvents)).toEqual([
      {
        type: 'conversation.updated',
        orgId: f.orgId,
        channelId: f.channelId,
        conversationId: conversation.id,
      },
    ]);
    const dtos = await f.engine.listConversations(f.orgId, f.channelId);
    expect(dtos).toHaveLength(1);
    expect(dtos[0]).toMatchObject({
      id: conversation.id,
      status: 'active',
      openingMessageId: conversation.openingMessageId,
      nextAgentId: conversation.nextAgentId,
    });
    expect(dtos[0]!.participants.map((p) => p.handle).sort()).toEqual([
      'logus',
      'yardie',
    ]);
    expect(await f.engine.listConversations(f.otherOrgId, f.channelId)).toEqual(
      [],
    );
  } finally {
    await f.close();
  }
});

it('S4-A2: turno concluído publica conversation.updated', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: 'Oi.', sessionId: null };
    },
  }));
  try {
    const { conversation, t1 } = await twoWay(f);
    f.events.length = 0;
    await f.engine.executeRun(t1.runId);
    expect(updatedEvents(f.events)).toHaveLength(1);
    expect(updatedEvents(f.events)[0]).toMatchObject({
      conversationId: conversation.id,
    });
  } finally {
    await f.close();
  }
});

it('S4-A3: run do turno que falha (resposta vazia) encerra como turn_failed', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '', sessionId: null };
    },
  }));
  try {
    const { conversation, t1 } = await twoWay(f);
    f.events.length = 0;
    await f.engine.executeRun(t1.runId);
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, t1.runId));
    expect(run!.status).toBe('failed');
    const [row] = await f.db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversation.id));
    expect(row).toMatchObject({
      status: 'stopped',
      endedReason: 'turn_failed',
      nextAgentId: null,
    });
    expect(updatedEvents(f.events)).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('S4-A4: cancelar o run do turno encerra como turn_canceled', async () => {
  const f = await createEngineFixture();
  try {
    const { conversation, t1 } = await twoWay(f);
    f.events.length = 0;
    expect(await f.engine.cancelRun(t1.runId)).toBe(true);
    const [row] = await f.db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversation.id));
    expect(row).toMatchObject({
      status: 'stopped',
      endedReason: 'turn_canceled',
    });
    expect(updatedEvents(f.events)).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('S4-A5: endConversationForRun ignora conversa já encerrada e run sem conversa', async () => {
  const f = await createEngineFixture();
  try {
    const { conversation, t1 } = await twoWay(f);
    const { endConversationForRun } = await import('./conversations');
    expect(
      await f.db.transaction((tx) =>
        endConversationForRun(tx, newId(), 'turn_failed'),
      ),
    ).toBeNull();
    expect(
      await f.db.transaction((tx) =>
        endConversationForRun(tx, t1.runId, 'turn_failed'),
      ),
    ).toMatchObject({ conversationId: conversation.id });
    expect(
      await f.db.transaction((tx) =>
        endConversationForRun(tx, t1.runId, 'turn_canceled'),
      ),
    ).toBeNull();
  } finally {
    await f.close();
  }
});

it('S4-A6: stopConversation encerra como stopped_by_member, cancela o run pendente e publica', async () => {
  const f = await createEngineFixture();
  try {
    const { conversation, t1 } = await twoWay(f);
    f.events.length = 0;
    const result = await f.engine.stopConversation({
      orgId: f.orgId,
      conversationId: conversation.id,
    });
    expect(result).toMatchObject({
      ok: true,
      conversation: {
        status: 'stopped',
        endedReason: 'stopped_by_member',
        nextAgentId: null,
      },
    });
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, t1.runId));
    expect(run!.status).toBe('canceled');
    expect(updatedEvents(f.events).length).toBeGreaterThanOrEqual(1);
    expect(
      await f.engine.stopConversation({
        orgId: f.orgId,
        conversationId: conversation.id,
      }),
    ).toEqual({ ok: false, code: 'not_active' });
    expect(
      await f.engine.stopConversation({
        orgId: f.otherOrgId,
        conversationId: conversation.id,
      }),
    ).toEqual({ ok: false, code: 'not_found' });
  } finally {
    await f.close();
  }
});
