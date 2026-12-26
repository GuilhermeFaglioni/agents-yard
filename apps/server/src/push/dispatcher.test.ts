import { afterEach, describe, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
import type { EventReference } from '../realtime/events';
import { createPushDispatcher } from './dispatcher';
import type { PushPayload } from './payload';
import type { SendResult } from './webpush';

const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});

const ORG = 'o1';
const endpointOf = (member: string) =>
  `https://fcm.googleapis.com/fcm/send/${member}`;

/** Org com dona (fora do canal), Ana e Bia no canal #geral, Caio fora; um dispositivo por pessoa. */
async function fixture(result: SendResult = { result: 'ok', status: 201 }) {
  const db = await createTestDb();
  dbs.push(db);
  await db
    .insert(schema.organizations)
    .values({ id: ORG, name: 'Org', slug: 'org' });
  await db.insert(schema.user).values(
    ['owner', 'ana', 'bia', 'caio'].map((n) => ({
      id: `u-${n}`,
      name: n,
      email: `${n}@x.io`,
    })),
  );
  await db.insert(schema.members).values([
    { id: 'owner', orgId: ORG, userId: 'u-owner', role: 'owner' },
    { id: 'ana', orgId: ORG, userId: 'u-ana', role: 'member' },
    { id: 'bia', orgId: ORG, userId: 'u-bia', role: 'member' },
    { id: 'caio', orgId: ORG, userId: 'u-caio', role: 'member' },
  ]);
  await db
    .insert(schema.channels)
    .values({ id: 'c1', orgId: ORG, name: 'geral' });
  await db.insert(schema.channelMembers).values([
    { id: 'cm1', orgId: ORG, channelId: 'c1', memberId: 'ana' },
    { id: 'cm2', orgId: ORG, channelId: 'c1', memberId: 'bia' },
  ]);
  await db.insert(schema.agents).values({
    id: 'a1',
    orgId: ORG,
    name: 'Yardie',
    handle: 'yardie',
    instructions: 'x',
    brain: 'claude_code',
  });
  await db.insert(schema.messages).values([
    {
      id: 'msg-ana',
      orgId: ORG,
      channelId: 'c1',
      authorKind: 'member',
      authorMemberId: 'ana',
      body: 'faça',
      hop: 0,
    },
    {
      id: 'msg-sys',
      orgId: ORG,
      channelId: 'c1',
      authorKind: 'system',
      body: 'rotina',
      hop: 0,
    },
  ]);
  await db.insert(schema.tasks).values({
    id: 't1',
    orgId: ORG,
    channelId: 'c1',
    originChannelId: 'c1',
    title: 'Site novo',
    criteria: [],
    assigneeKind: 'agent',
    assigneeAgentId: 'a1',
    createdByMemberId: 'bia',
    status: 'in_progress',
  });
  await db.insert(schema.agentRuns).values([
    {
      id: 'run-ana',
      orgId: ORG,
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'msg-ana',
      status: 'waiting_approval',
      hop: 0,
      transcript: [],
    },
    {
      id: 'run-sys',
      orgId: ORG,
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'msg-sys',
      status: 'waiting_approval',
      hop: 0,
      transcript: [],
    },
    {
      id: 'run-task',
      orgId: ORG,
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'msg-sys',
      status: 'waiting_approval',
      hop: 0,
      transcript: [],
      taskId: 't1',
      reason: 'task',
    },
  ]);
  await db.insert(schema.pushSubscriptions).values(
    ['owner', 'ana', 'bia', 'caio'].map((m) => ({
      id: `s-${m}`,
      orgId: ORG,
      memberId: m,
      endpoint: endpointOf(m),
      p256dh: 'k',
      auth: 'a',
      locale: m === 'bia' ? 'en-US' : 'pt-BR',
    })),
  );
  const sent: Array<{
    endpoint: string;
    payload: PushPayload;
    topic: string;
    urgency: string;
  }> = [];
  const dispatcher = createPushDispatcher({
    db,
    send: async (target, payload, opts) => {
      sent.push({
        endpoint: target.endpoint,
        payload,
        topic: opts.topic,
        urgency: opts.urgency,
      });
      return result;
    },
    log: () => {},
  });
  const approval = async (
    id: string,
    runId: string,
    over: Partial<typeof schema.approvals.$inferInsert> = {},
  ) => {
    await db.insert(schema.approvals).values({
      id,
      orgId: ORG,
      runId,
      agentId: 'a1',
      channelId: 'c1',
      toolName: 'Bash',
      input: {},
      actionHash: id,
      title: 'Publicar pacote',
      detail: 'npm publish',
      ...over,
    });
    return {
      type: 'approval.updated',
      orgId: ORG,
      channelId: 'c1',
      taskId: null,
      approvalId: id,
    } as EventReference;
  };
  const who = () => sent.map((s) => s.endpoint.split('/').at(-1)).sort();
  return { db, dispatcher, sent, approval, who };
}

describe('despachante de push (spec passo-12/16)', () => {
  it('A9: aprovação pedida por Ana vai só para Ana, com destino no canal e detalhes', async () => {
    const f = await fixture();
    await f.dispatcher.handle(await f.approval('ap1', 'run-ana'));
    expect(f.sent).toEqual([
      {
        endpoint: endpointOf('ana'),
        payload: {
          v: 1,
          kind: 'approval',
          tag: 'approval:ap1',
          url: '/channels/c1',
          locale: 'pt-BR',
          agent: 'Yardie',
          title: 'Publicar pacote',
        },
        topic: 'approval:ap1',
        urgency: 'high',
      },
    ]);
  });

  it('A9: aprovação de run de tarefa vai para quem criou e quem responde pela tarefa', async () => {
    const f = await fixture();
    await f.db
      .update(schema.tasks)
      .set({
        assigneeKind: 'member',
        assigneeAgentId: null,
        assigneeMemberId: 'caio',
      })
      .where(eq(schema.tasks.id, 't1'));
    await f.dispatcher.handle(
      await f.approval('ap2', 'run-task', { channelId: null }),
    );
    expect(f.who()).toEqual(['bia', 'caio']);
    expect(f.sent[0]?.payload.url).toBe('/tasks?task=t1');
  });

  it('A9: sem pessoa por trás (rotina), a aprovação vai para os donos', async () => {
    const f = await fixture();
    await f.dispatcher.handle(await f.approval('ap3', 'run-sys'));
    expect(f.who()).toEqual(['owner']);
  });

  it('A9: escopo dono vai só para os donos; add_rule só para quem está no canal', async () => {
    const f = await fixture();
    await f.dispatcher.handle(
      await f.approval('ap4', 'run-ana', { deciderScope: 'owner' }),
    );
    expect(f.who()).toEqual(['owner']);
    f.sent.length = 0;
    await f.dispatcher.handle(
      await f.approval('ap5', 'run-sys', { toolName: 'add_rule' }),
    );
    expect(f.who()).toEqual(['ana', 'bia']);
  });

  it('A9: aprovação já decidida ou vencida não notifica', async () => {
    const f = await fixture();
    await f.dispatcher.handle(
      await f.approval('ap6', 'run-ana', { status: 'approved' }),
    );
    await f.dispatcher.handle(
      await f.approval('ap7', 'run-ana', {
        expiresAt: new Date(Date.now() - 1000),
      }),
    );
    expect(f.sent).toEqual([]);
  });

  it('A9: pergunta pendente vai para a pessoa perguntada, se ainda pode responder', async () => {
    const f = await fixture();
    await f.db.insert(schema.agentQuestions).values([
      {
        id: 'q1',
        orgId: ORG,
        runId: 'run-ana',
        agentId: 'a1',
        channelId: 'c1',
        askedMemberId: 'ana',
        question: 'Qual cor?',
      },
      {
        id: 'q2',
        orgId: ORG,
        runId: 'run-sys',
        agentId: 'a1',
        channelId: 'c1',
        askedMemberId: 'caio',
        question: 'E agora?',
      },
    ]);
    const ref = (id: string) =>
      ({
        type: 'question.updated',
        orgId: ORG,
        channelId: 'c1',
        taskId: null,
        questionId: id,
      }) as EventReference;
    await f.dispatcher.handle(ref('q1'));
    await f.dispatcher.handle(ref('q2'));
    expect(f.sent).toEqual([
      {
        endpoint: endpointOf('ana'),
        payload: {
          v: 1,
          kind: 'blocked',
          tag: 'question:q1',
          url: '/channels/c1',
          locale: 'pt-BR',
          agent: 'Yardie',
          title: 'Qual cor?',
        },
        topic: 'question:q1',
        urgency: 'high',
      },
    ]);
  });

  it('A9: tarefa entregue e tarefa travada avisam o membro da notificação, se ele vê a tarefa', async () => {
    const f = await fixture();
    const note = (kind: 'task_done' | 'task_blocked', memberId: string) =>
      ({
        type: 'notification',
        orgId: ORG,
        memberId,
        kind,
        channelId: 'c1',
        taskId: 't1',
        title: 'Site novo',
      }) as EventReference;
    await f.dispatcher.handle(note('task_done', 'bia'));
    await f.dispatcher.handle(note('task_blocked', 'bia'));
    await f.dispatcher.handle(note('task_done', 'caio'));
    expect(
      f.sent.map((s) => [s.endpoint.split('/').at(-1), s.payload, s.urgency]),
    ).toEqual([
      [
        'bia',
        {
          v: 1,
          kind: 'done',
          tag: 'done:t1',
          url: '/tasks?task=t1',
          locale: 'en-US',
          agent: 'Yardie',
          title: 'Site novo',
        },
        'normal',
      ],
      [
        'bia',
        {
          v: 1,
          kind: 'blocked',
          tag: 'blocked:t1',
          url: '/tasks?task=t1',
          locale: 'en-US',
          agent: 'Yardie',
          title: 'Site novo',
        },
        'high',
      ],
    ]);
  });

  it('A9: preferências do dispositivo filtram o tipo e escondem detalhes', async () => {
    const f = await fixture();
    await f.db
      .update(schema.pushSubscriptions)
      .set({ notifyApproval: false })
      .where(eq(schema.pushSubscriptions.memberId, 'ana'));
    await f.dispatcher.handle(await f.approval('ap8', 'run-ana'));
    expect(f.sent).toEqual([]);
    await f.db
      .update(schema.pushSubscriptions)
      .set({ notifyApproval: true, showPreview: false })
      .where(eq(schema.pushSubscriptions.memberId, 'ana'));
    await f.dispatcher.handle(await f.approval('ap9', 'run-ana'));
    expect(f.sent.map((s) => s.payload)).toEqual([
      {
        v: 1,
        kind: 'approval',
        tag: 'approval:ap9',
        url: '/channels/c1',
        locale: 'pt-BR',
      },
    ]);
  });

  it('A9: o mesmo item não sai duas vezes', async () => {
    const f = await fixture();
    const ref = await f.approval('ap10', 'run-ana');
    await f.dispatcher.handle(ref);
    await f.dispatcher.handle(ref);
    expect(f.sent).toHaveLength(1);
  });

  it('A9: push service respondendo 410 apaga a inscrição', async () => {
    const f = await fixture({ result: 'gone', status: 410 });
    await f.dispatcher.handle(await f.approval('ap11', 'run-ana'));
    const left = await f.db
      .select({ m: schema.pushSubscriptions.memberId })
      .from(schema.pushSubscriptions);
    expect(left.map((r) => r.m).sort()).toEqual(['bia', 'caio', 'owner']);
  });

  // Passo 12 · 20 (GUI-45), R7: pausa por orçamento vira push para os donos da org e o dono do agente.
  it('A8: pausa por orçamento avisa dono da org e dono do agente, no idioma do dispositivo', async () => {
    const f = await fixture();
    const pausedAt = new Date('2026-12-18T12:00:00Z');
    await f.db
      .update(schema.agents)
      .set({
        ownerMemberId: 'bia',
        budgetPausedAt: pausedAt,
        budgetPausedScope: 'agent',
      })
      .where(eq(schema.agents.id, 'a1'));
    const ref: EventReference = {
      type: 'agent.budget_paused',
      orgId: ORG,
      agentId: 'a1',
      scope: 'agent',
    };
    await f.dispatcher.handle(ref);
    expect(f.who()).toEqual(['bia', 'owner']);
    const byMember = Object.fromEntries(
      f.sent.map((s) => [s.endpoint.split('/').at(-1), s]),
    );
    expect(byMember.owner).toEqual({
      endpoint: endpointOf('owner'),
      payload: {
        v: 1,
        kind: 'blocked',
        tag: 'budget:a1',
        url: '/costs',
        locale: 'pt-BR',
        title: '@yardie estourou o orçamento e foi pausado.',
      },
      topic: 'budget:a1',
      urgency: 'high',
    });
    expect(byMember.bia?.payload).toMatchObject({
      locale: 'en-US',
      title: '@yardie went over budget and was paused.',
    });
    // O mesmo evento (mesma pausa) não sai duas vezes.
    await f.dispatcher.handle(ref);
    expect(f.sent).toHaveLength(2);
  });

  it('A8: respeita notify_blocked e não avisa se a pausa já foi tirada', async () => {
    const f = await fixture();
    await f.db
      .update(schema.pushSubscriptions)
      .set({ notifyBlocked: false })
      .where(eq(schema.pushSubscriptions.memberId, 'owner'));
    const ref: EventReference = {
      type: 'agent.budget_paused',
      orgId: ORG,
      agentId: 'a1',
      scope: 'org',
    };
    await f.dispatcher.handle(ref);
    expect(f.sent).toEqual([]);
    await f.db
      .update(schema.agents)
      .set({ budgetPausedAt: new Date(), budgetPausedScope: 'org' })
      .where(eq(schema.agents.id, 'a1'));
    await f.dispatcher.handle(ref);
    expect(f.sent).toEqual([]);
    await f.db
      .update(schema.pushSubscriptions)
      .set({ notifyBlocked: true })
      .where(eq(schema.pushSubscriptions.memberId, 'owner'));
    // Nova pausa (outro instante) é outro aviso.
    await f.db
      .update(schema.agents)
      .set({ budgetPausedAt: new Date(Date.now() + 60_000) })
      .where(eq(schema.agents.id, 'a1'));
    await f.dispatcher.handle(ref);
    expect(f.who()).toEqual(['owner']);
  });

  it('A9: eventos que não interessam não tocam no banco nem enviam', async () => {
    const f = await fixture();
    await f.dispatcher.handle({
      type: 'agent.activity',
      orgId: ORG,
      agentId: 'a1',
    });
    await f.dispatcher.handle({
      type: 'notification',
      orgId: ORG,
      memberId: 'ana',
      kind: 'dm',
      channelId: 'c1',
      from: {
        kind: 'agent',
        id: 'a1',
        handle: 'yardie',
        name: 'Yardie',
        role: 'agent',
      },
      preview: 'oi',
    } as EventReference);
    expect(f.sent).toEqual([]);
  });
});

// WhatsApp · fatia 3 · A3 (R5, GUI-55): push de mensagem que precisa do dono.
describe('whatsapp.attention', () => {
  it('A3: só os donos com WhatsApp ligado recebem, com prévia quando permitido; privada não avisa', async () => {
    const f = await fixture();
    await f.db.insert(schema.whatsappConversations).values([
      { id: 'wc1', orgId: ORG, jid: '5531@s.whatsapp.net', title: 'Ana Souza' },
      {
        id: 'wc2',
        orgId: ORG,
        jid: '5532@s.whatsapp.net',
        title: 'Sigilo',
        isPrivate: true,
      },
    ]);
    await f.db.insert(schema.whatsappMessages).values([
      {
        id: 'wm1',
        orgId: ORG,
        conversationId: 'wc1',
        providerMessageId: 'P1',
        fromMe: false,
        kind: 'text',
        body: 'Pode me mandar o orçamento?',
        sentAt: new Date(),
      },
      {
        id: 'wm2',
        orgId: ORG,
        conversationId: 'wc2',
        providerMessageId: 'P2',
        fromMe: false,
        kind: 'text',
        body: 'Segredo?',
        sentAt: new Date(),
      },
    ]);
    const ref = (
      conversationId: string,
      messageId: string,
    ): EventReference => ({
      type: 'whatsapp.attention',
      orgId: ORG,
      conversationId,
      messageId,
    });
    await f.dispatcher.handle(ref('wc2', 'wm2'));
    expect(f.sent).toEqual([]);
    await f.dispatcher.handle(ref('wc1', 'wm1'));
    expect(f.sent.map((s) => s.endpoint)).toEqual([endpointOf('owner')]);
    expect(f.sent[0]!.payload).toMatchObject({
      kind: 'whatsapp',
      agent: 'Ana Souza',
      title: 'Pode me mandar o orçamento?',
      url: '/whatsapp?c=wc1',
    });
    // Segundo aviso da mesma conversa na mesma janela não sai.
    await f.dispatcher.handle(ref('wc1', 'wm1'));
    expect(f.sent).toHaveLength(1);
  });

  it('A3: WhatsApp desligado nas preferências não recebe', async () => {
    const f = await fixture();
    await f.db
      .update(schema.pushSubscriptions)
      .set({ notifyWhatsapp: false })
      .where(eq(schema.pushSubscriptions.memberId, 'owner'));
    await f.db
      .insert(schema.whatsappConversations)
      .values({ id: 'wc1', orgId: ORG, jid: '5531@s.whatsapp.net' });
    await f.db.insert(schema.whatsappMessages).values({
      id: 'wm1',
      orgId: ORG,
      conversationId: 'wc1',
      providerMessageId: 'P1',
      fromMe: false,
      kind: 'text',
      body: 'Oi?',
      sentAt: new Date(),
    });
    await f.dispatcher.handle({
      type: 'whatsapp.attention',
      orgId: ORG,
      conversationId: 'wc1',
      messageId: 'wm1',
    });
    expect(f.sent).toEqual([]);
  });
});

describe('whatsapp.inbox_overdue (GUI-62)', () => {
  it('A5: prazo vencido avisa só quem foi indicado, uma vez por prazo, e abre a caixa de atendimento', async () => {
    const f = await fixture();
    const due = new Date(Date.now() - 60_000);
    await f.db.insert(schema.whatsappConversations).values({
      id: 'wc1',
      orgId: ORG,
      jid: '5531@s.whatsapp.net',
      title: 'Ana Souza',
      inboxStatus: 'open',
      responseDueAt: due,
      assigneeMemberId: 'ana',
    });
    const ref: EventReference = {
      type: 'whatsapp.inbox_overdue',
      orgId: ORG,
      conversationId: 'wc1',
      memberIds: ['ana'],
    };
    await f.dispatcher.handle(ref);
    expect(f.sent.map((s) => s.endpoint)).toEqual([endpointOf('ana')]);
    expect(f.sent[0]!.payload).toMatchObject({
      kind: 'whatsapp',
      url: '/atendimento?c=wc1',
    });
    expect(String(f.sent[0]!.payload.title)).toContain('Ana Souza');
    await f.dispatcher.handle(ref);
    expect(f.sent).toHaveLength(1);
  });
});
