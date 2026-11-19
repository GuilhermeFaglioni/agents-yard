import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
import { createEngine, MemoryJobQueue } from './index';
import { createEngineFixture } from './test-utils';
import type { EngineEvent } from './types';

it('A1: postMessage cria mensagem, execução e job com chave por tentativa', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId(),
      userId = newId(),
      memberId = newId(),
      channelId = newId();
    const agentId = newId(),
      machineId = newId();
    await db
      .insert(schema.user)
      .values({ id: userId, name: 'Owner', email: 'owner@test' });
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Yard', slug: 'yard' });
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId, role: 'owner' });
    await db
      .insert(schema.channels)
      .values({ id: channelId, orgId, name: 'geral' });
    await db.insert(schema.machines).values({
      id: machineId,
      orgId,
      name: 'local',
      tokenHash: 'a'.repeat(64),
    });
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: 'Ajude.',
      brain: 'claude_code',
      machineId,
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, memberId },
      { id: newId(), orgId, channelId, agentId },
    ]);
    const queue = new MemoryJobQueue();
    const engine = createEngine({
      db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    const result = await engine.postMessage({
      orgId,
      channelId,
      author: { kind: 'member', memberId },
      body: 'oi @yardie',
    });
    expect(result.message.body).toBe('oi @yardie');
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]?.status).toBe('queued');
    expect(queue.jobs[0]?.jobKey).toBe(`run:${result.runs[0]?.id}:1`);
    expect((await db.select().from(schema.agentRuns))[0]?.turnSeq).toBe(1);
  } finally {
    await db.$client.close();
  }
});

it('A2: pessoa aciona agente por DM sem @; pessoa com pessoa não cria execução', async () => {
  let receivedPrompt = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      receivedPrompt = turn.prompt;
      yield { type: 'done', text: 'Resposta na DM.', sessionId: null };
    },
  }));
  try {
    const agentDmId = newId();
    await f.db.insert(schema.channels).values({
      id: agentDmId,
      orgId: f.orgId,
      name: `dm-${agentDmId.slice(-8)}-a`,
      kind: 'dm',
      dmKey: `a:${f.yardieId}|m:${f.memberId}`,
    });
    await f.db.insert(schema.channelMembers).values([
      {
        id: newId(),
        orgId: f.orgId,
        channelId: agentDmId,
        memberId: f.memberId,
      },
      {
        id: newId(),
        orgId: f.orgId,
        channelId: agentDmId,
        agentId: f.yardieId,
      },
    ]);
    const previousAt = new Date(Date.now() - 10_000);
    await f.db.insert(schema.messages).values({
      id: newId(),
      orgId: f.orgId,
      channelId: agentDmId,
      authorKind: 'agent',
      authorAgentId: f.yardieId,
      body: 'Contexto anterior da DM.',
      hop: 1,
      createdAt: previousAt,
    });

    const triggered = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: agentDmId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Qual é o próximo passo?',
    });
    expect(triggered.runs).toHaveLength(1);
    expect(triggered.runs[0]).toMatchObject({
      agentId: f.yardieId,
      channelId: agentDmId,
      reason: 'dm',
      triggerMessageId: triggered.message.id,
    });
    const dmRun = triggered.runs[0];
    if (!dmRun) throw new Error('DM run not queued');

    await f.engine.executeRun(dmRun.id);
    expect(receivedPrompt).toContain('[@yardie] Contexto anterior da DM.');
    expect(receivedPrompt).toContain(
      'Responda agora a Member: Qual é o próximo passo?',
    );
    const [reply] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.runId, dmRun.id));
    expect(reply).toMatchObject({
      channelId: agentDmId,
      authorAgentId: f.yardieId,
      body: 'Resposta na DM.',
    });
    expect(f.events).toContainEqual(
      expect.objectContaining({
        type: 'channel.unread',
        channelId: agentDmId,
        memberId: f.memberId,
        unread: 2,
      }),
    );
    expect(f.events).toContainEqual(
      expect.objectContaining({
        type: 'notification',
        kind: 'dm',
        channelId: agentDmId,
        memberId: f.memberId,
        preview: 'Resposta na DM.',
      }),
    );

    const peerUserId = newId();
    const peerMemberId = newId();
    const memberDmId = newId();
    await f.db.insert(schema.user).values({
      id: peerUserId,
      name: 'Outra pessoa',
      email: `${peerUserId}@test`,
    });
    await f.db.insert(schema.members).values({
      id: peerMemberId,
      orgId: f.orgId,
      userId: peerUserId,
      role: 'member',
    });
    await f.db.insert(schema.channels).values({
      id: memberDmId,
      orgId: f.orgId,
      name: `dm-${memberDmId.slice(-8)}-m`,
      kind: 'dm',
      dmKey: [`m:${f.memberId}`, `m:${peerMemberId}`].sort().join('|'),
    });
    await f.db.insert(schema.channelMembers).values([
      {
        id: newId(),
        orgId: f.orgId,
        channelId: memberDmId,
        memberId: f.memberId,
      },
      {
        id: newId(),
        orgId: f.orgId,
        channelId: memberDmId,
        memberId: peerMemberId,
      },
    ]);
    const personMessage = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: memberDmId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Mensagem só entre pessoas.',
    });
    expect(personMessage.runs).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A7: mensagem em DM pessoa-pessoa publica unread ao outro membro', async () => {
  const f = await createEngineFixture();
  try {
    const channelId = newId();
    await f.db.insert(schema.channels).values({
      id: channelId,
      orgId: f.orgId,
      name: `dm-${channelId.slice(-8)}-member`,
      kind: 'dm',
      dmKey: [`m:${f.memberId}`, `m:${f.outsiderMemberId}`].sort().join('|'),
    });
    await f.db.insert(schema.channelMembers).values([
      {
        id: newId(),
        orgId: f.orgId,
        channelId,
        memberId: f.memberId,
      },
      {
        id: newId(),
        orgId: f.orgId,
        channelId,
        memberId: f.outsiderMemberId,
      },
    ]);

    const body = 'Oi, consegue olhar isso? '.repeat(10);
    const posted = await f.engine.postMessage({
      orgId: f.orgId,
      channelId,
      author: { kind: 'member', memberId: f.memberId },
      body,
    });

    expect(posted.runs).toEqual([]);
    expect(f.events).toContainEqual(
      expect.objectContaining({
        type: 'channel.unread',
        orgId: f.orgId,
        channelId,
        memberId: f.outsiderMemberId,
        unread: 1,
      }),
    );
    const notifications = (f.events as EngineEvent[]).filter(
      (
        event,
      ): event is Extract<EngineEvent, { type: 'notification'; kind: 'dm' }> =>
        event.type === 'notification' && event.kind === 'dm',
    );
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      type: 'notification',
      orgId: f.orgId,
      memberId: f.outsiderMemberId,
      kind: 'dm',
      channelId,
      from: { kind: 'member', id: f.memberId, name: 'Member' },
      preview: body.slice(0, 160),
    });
    expect(notifications[0]?.preview.length).toBeLessThanOrEqual(160);
  } finally {
    await f.close();
  }
});

it('A1: canal sem menção aciona o bot do workspace como chefe mesmo sem membro', async () => {
  const f = await createEngineFixture();
  try {
    await f.db
      .update(schema.agents)
      .set({ role: 'workspace_bot' })
      .where(eq(schema.agents.id, f.yardieId));
    await f.db
      .delete(schema.channelMembers)
      .where(eq(schema.channelMembers.agentId, f.yardieId));
    await f.db
      .update(schema.channels)
      .set({ agentsAlwaysReply: true })
      .where(eq(schema.channels.id, f.channelId));

    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Alguém pode ajudar?',
    });

    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]).toMatchObject({
      agentId: f.yardieId,
      reason: 'chief',
      triggerMessageId: result.message.id,
    });
    expect(f.queue.jobs[0]?.jobKey).toBe(`run:${result.runs[0]?.id}:1`);
  } finally {
    await f.close();
  }
});

it('A1: canal sem resposta automática não cria execução sem menção', async () => {
  const f = await createEngineFixture();
  try {
    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Alguém viu o arquivo?',
    });

    expect(result.runs).toHaveLength(0);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(0);
    expect(f.queue.jobs).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A1/A2: usa chefe membro, recua ao bot e ignora agente excluído', async () => {
  const f = await createEngineFixture();
  try {
    const botId = newId();
    await f.db.insert(schema.agents).values({
      id: botId,
      orgId: f.orgId,
      name: 'Bot',
      handle: 'bot',
      instructions: '',
      brain: 'claude_code',
      role: 'workspace_bot',
    });
    await f.db
      .update(schema.channels)
      .set({ agentsAlwaysReply: true, chiefAgentId: f.outsiderAgentId })
      .where(eq(schema.channels.id, f.channelId));

    const fallback = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Quem pode ajudar?',
    });
    expect(fallback.runs[0]).toMatchObject({ agentId: botId, reason: 'chief' });

    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: f.outsiderAgentId,
    });
    const selectedChief = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Revisor, pode ajudar?',
    });
    expect(selectedChief.runs[0]).toMatchObject({
      agentId: f.outsiderAgentId,
      reason: 'chief',
    });

    await f.db
      .update(schema.agents)
      .set({ deletedAt: new Date() })
      .where(eq(schema.agents.id, f.outsiderAgentId));
    const deletedChief = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'Quem pode ajudar agora?',
    });
    expect(deletedChief.runs[0]).toMatchObject({
      agentId: botId,
      reason: 'chief',
    });
    const deletedMention = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: '@agente_de_fora, pode revisar?',
    });
    expect(deletedMention.runs).toMatchObject([
      { agentId: botId, reason: 'chief' },
    ]);
  } finally {
    await f.close();
  }
});

it('A3: só reconhece menções válidas a agentes membros do canal', async () => {
  const f = await createEngineFixture();
  try {
    for (const body of ['@fantasma', '@agente_de_fora', 'a@yardie.com']) {
      const result = await f.engine.postMessage({
        orgId: f.orgId,
        channelId: f.channelId,
        author: { kind: 'member', memberId: f.memberId },
        body,
      });
      expect(result.runs).toHaveLength(0);
    }
    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: '@yardie,',
    });
    expect(result.runs).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('A4: duas menções ao mesmo agente criam uma execução', async () => {
  const f = await createEngineFixture();
  try {
    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: '@yardie @yardie',
    });
    expect(result.runs).toHaveLength(1);
    expect(f.queue.jobs).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('A2: menciona dois agentes membros e cria uma execução para cada', async () => {
  const f = await createEngineFixture();
  try {
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: f.outsiderAgentId,
    });

    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: '@yardie @agente_de_fora',
    });

    expect(result.runs).toHaveLength(2);
    expect(result.runs.map((run) => run.agentId).sort()).toEqual(
      [f.yardieId, f.outsiderAgentId].sort(),
    );
    expect(result.runs.map((run) => run.reason)).toEqual([
      'mention',
      'mention',
    ]);
    expect(f.queue.jobs).toHaveLength(2);
  } finally {
    await f.close();
  }
});

it('A5: só publica eventos depois do commit e não publica se a transação falha', async () => {
  const f = await createEngineFixture();
  try {
    const seen: boolean[] = [];
    const eventsEngine = createEngine({
      db: f.db,
      queue: f.queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: {
        async publish() {
          seen.push((await f.db.select().from(schema.messages)).length > 0);
        },
      },
    });
    await eventsEngine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: 'hello',
    });
    expect(seen).toEqual([true]);
    const emitted: unknown[] = [];
    const failing = createEngine({
      db: f.db,
      queue: {
        async enqueue() {
          throw new Error('queue down');
        },
      },
      brainFor: () => {
        throw new Error('unused');
      },
      events: {
        publish(event) {
          emitted.push(event);
        },
      },
    });
    await expect(
      failing.postMessage({
        orgId: f.orgId,
        channelId: f.channelId,
        author: { kind: 'member', memberId: f.memberId },
        body: '@yardie',
      }),
    ).rejects.toThrow('queue down');
    expect(emitted).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A17: clientId repetido devolve a mesma mensagem sem criar itens novos', async () => {
  const f = await createEngineFixture();
  try {
    const input = {
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member' as const, memberId: f.memberId },
      body: '@yardie',
      clientId: 'client-1',
    };
    const first = await f.engine.postMessage(input);
    const again = await f.engine.postMessage({
      ...input,
      body: 'texto alterado @yardie',
    });
    expect(again.created).toBe(false);
    expect(again.message.id).toBe(first.message.id);
    expect(await f.db.select().from(schema.messages)).toHaveLength(1);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
    expect(f.queue.jobs).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('A17: duas postagens concorrentes com o mesmo clientId criam uma única mensagem', async () => {
  const f = await createEngineFixture();
  try {
    const input = {
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member' as const, memberId: f.memberId },
      body: '@yardie',
      clientId: 'concurrent-client',
    };
    const [first, second] = await Promise.all([
      f.engine.postMessage(input),
      f.engine.postMessage(input),
    ]);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(first.message.id).toBe(second.message.id);
    expect(await f.db.select().from(schema.messages)).toHaveLength(1);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
    expect(f.queue.jobs).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('clientId vazio ou maior que 64 caracteres é inválido', async () => {
  const f = await createEngineFixture();
  try {
    const post = (clientId: string) =>
      f.engine.postMessage({
        orgId: f.orgId,
        channelId: f.channelId,
        author: { kind: 'member', memberId: f.memberId },
        body: 'hello',
        clientId,
      });
    await expect(post('')).rejects.toMatchObject({ code: 'ValidationError' });
    await expect(post('x'.repeat(65))).rejects.toMatchObject({
      code: 'ValidationError',
    });
  } finally {
    await f.close();
  }
});

it('R2: reconhece variações válidas de menção e rejeita handles parciais', async () => {
  const f = await createEngineFixture();
  try {
    for (const body of ['@Yardie', '@yardie.']) {
      const result = await f.engine.postMessage({
        orgId: f.orgId,
        channelId: f.channelId,
        author: { kind: 'member', memberId: f.memberId },
        body,
      });
      expect(result.runs).toHaveLength(1);
    }
    for (const body of ['@a', `@${'a'.repeat(33)}`, '@@yardie']) {
      const result = await f.engine.postMessage({
        orgId: f.orgId,
        channelId: f.channelId,
        author: { kind: 'member', memberId: f.memberId },
        body,
      });
      expect(result.runs).toHaveLength(0);
    }
  } finally {
    await f.close();
  }
});

it('R2: duas menções a agentes distintos membros criam duas execuções', async () => {
  const f = await createEngineFixture();
  try {
    const secondAgentId = newId();
    await f.db.insert(schema.agents).values({
      id: secondAgentId,
      orgId: f.orgId,
      name: 'Helper',
      handle: 'helper',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: secondAgentId,
    });
    const result = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body: '@yardie @helper',
    });
    expect(result.runs).toHaveLength(2);
    expect(f.queue.jobs).toHaveLength(2);
  } finally {
    await f.close();
  }
});

it('A18: valida corpo, organização do canal e vínculo do autor', async () => {
  const f = await createEngineFixture();
  try {
    const post = (
      body: string,
      channelId = f.channelId,
      orgId = f.orgId,
      memberId = f.memberId,
    ) =>
      f.engine.postMessage({
        orgId,
        channelId,
        author: { kind: 'member', memberId },
        body,
      });
    await expect(post('   ')).rejects.toMatchObject({
      code: 'ValidationError',
    });
    await expect(post('x'.repeat(20001))).rejects.toMatchObject({
      code: 'ValidationError',
    });
    await expect(post('hello', f.otherChannelId)).rejects.toMatchObject({
      code: 'NotFound',
    });
    await expect(
      post('hello', f.channelId, f.orgId, f.outsiderMemberId),
    ).rejects.toMatchObject({ code: 'Forbidden' });
  } finally {
    await f.close();
  }
});

it('A2: falha no enfileiramento desfaz mensagem e execução', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId(),
      userId = newId(),
      memberId = newId(),
      channelId = newId();
    const agentId = newId();
    await db
      .insert(schema.user)
      .values({ id: userId, name: 'Owner', email: 'owner2@test' });
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Yard', slug: 'yard2' });
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId, role: 'owner' });
    await db
      .insert(schema.channels)
      .values({ id: channelId, orgId, name: 'geral' });
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: '',
      brain: 'claude_code',
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, memberId },
      { id: newId(), orgId, channelId, agentId },
    ]);
    const engine = createEngine({
      db,
      queue: {
        async enqueue() {
          throw new Error('queue down');
        },
      },
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    await expect(
      engine.postMessage({
        orgId,
        channelId,
        author: { kind: 'member', memberId },
        body: '@yardie',
      }),
    ).rejects.toThrow('queue down');
    expect(await db.select().from(schema.messages)).toHaveLength(0);
    expect(await db.select().from(schema.agentRuns)).toHaveLength(0);
  } finally {
    await db.$client.close();
  }
});
