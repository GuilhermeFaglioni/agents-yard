import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from '../test-utils';
import {
  cancelWhatsappOutbox,
  listWhatsappOutbox,
  processWhatsappAgentReplies,
  processWhatsappOutbox,
  queueWhatsappMessage,
  queueWhatsappRead,
  updateWhatsappConversationSettings,
  WhatsappOutboxError,
} from './outbox';
import { createFakeWhatsappProvider } from './provider-fake';
import {
  applyWhatsappEvents,
  ensureWhatsappInstance,
  listWhatsappConversations,
  listWhatsappMessages,
} from './store';
import type { WhatsappIncomingMessage } from './types';

// WhatsApp · fatia 2 (docs/specs/whatsapp/02-envio-e-agente.md): fila, limites, dono e tarefas.
const secretsKey = randomBytes(32).toString('base64');
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const ana = '5531999990000@s.whatsapp.net';
function msg(
  id: string,
  extra: Partial<WhatsappIncomingMessage> = {},
): WhatsappIncomingMessage {
  return {
    jid: ana,
    id,
    fromMe: false,
    isGroup: false,
    senderJid: ana,
    senderName: 'Ana',
    kind: 'text',
    body: `mensagem ${id}`,
    sentAt: new Date(),
    status: null,
    ...extra,
  };
}
const pub = (f: { events: unknown[] }) => ({
  publish(event: unknown) {
    f.events.push(event);
  },
});
async function setup() {
  const f = await createEngineFixture();
  fixtures.push(f);
  const provider = createFakeWhatsappProvider();
  const { instance } = await ensureWhatsappInstance(f.db, {
    orgId: f.orgId,
    provider: 'fake',
    secretsKey,
    webhookBaseUrl: 'http://server:3000',
  });
  await provider.createInstance({
    instanceName: instance.instanceName,
    webhookUrl: 'x',
  });
  provider.setState(instance.instanceName, 'connected');
  await f.db
    .update(schema.whatsappInstances)
    .set({ status: 'connected', phoneJid: '5531000@s.whatsapp.net' })
    .where(eq(schema.whatsappInstances.id, instance.id));
  await applyWhatsappEvents(f.db, f.orgId, [
    { type: 'message', history: false, message: msg('IN1') },
  ]);
  const [conversation] = await listWhatsappConversations(f.db, f.orgId);
  return { ...f, provider, conversationId: conversation!.id };
}

describe('fila de envio', () => {
  it('A2: envio do dono sai pelo provedor, vira mensagem nossa e o eco não duplica', async () => {
    const f = await setup();
    const queued = await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: '  Oi Ana!  ',
      origin: 'member',
      memberId: f.memberId,
    });
    expect(queued).toMatchObject({ status: 'scheduled', body: 'Oi Ana!' });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(f.provider.sent).toEqual([
      expect.objectContaining({
        jid: ana,
        text: 'Oi Ana!',
        delayMs: undefined,
      }),
    ]);
    // Eco do webhook com o mesmo id.
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg(f.provider.sent[0]!.id, { fromMe: true, body: 'Oi Ana!' }),
      },
    ]);
    const messages = await listWhatsappMessages(
      f.db,
      f.orgId,
      f.conversationId,
    );
    expect(
      messages.filter((m) => m.fromMe).map((m) => [m.body, m.status]),
    ).toEqual([['Oi Ana!', 'sent']]);
    expect(await listWhatsappOutbox(f.db, f.orgId, f.conversationId)).toEqual(
      [],
    );
  });

  it('A3: acima do limite por minuto o envio do dono é recusado', async () => {
    const f = await setup();
    const limits = { perMinute: 2, perDay: 10 };
    for (const text of ['um', 'dois']) {
      await queueWhatsappMessage(f.db, {
        orgId: f.orgId,
        conversationId: f.conversationId,
        text,
        origin: 'member',
        limits,
      });
      await processWhatsappOutbox({ db: f.db, provider: f.provider, limits });
    }
    await expect(
      queueWhatsappMessage(f.db, {
        orgId: f.orgId,
        conversationId: f.conversationId,
        text: 'três',
        origin: 'member',
        limits,
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('A3: na fila, estourar o minuto espera e estourar o dia falha', async () => {
    const f = await setup();
    const now = new Date();
    for (const text of ['a', 'b'])
      await queueWhatsappMessage(f.db, {
        orgId: f.orgId,
        conversationId: f.conversationId,
        text,
        origin: 'agent',
        agentId: f.yardieId,
        now,
      });
    await processWhatsappOutbox({
      db: f.db,
      provider: f.provider,
      limits: { perMinute: 1, perDay: 10 },
      now,
    });
    expect(f.provider.sent.map((s) => s.text)).toEqual(['a']);
    expect(
      (await listWhatsappOutbox(f.db, f.orgId, f.conversationId)).map(
        (r) => r.status,
      ),
    ).toEqual(['scheduled']);
    await processWhatsappOutbox({
      db: f.db,
      provider: f.provider,
      limits: { perMinute: 5, perDay: 1 },
      now,
    });
    expect(
      (await listWhatsappOutbox(f.db, f.orgId, f.conversationId)).map((r) => [
        r.status,
        r.errorCode,
      ]),
    ).toEqual([['failed', 'daily_limit']]);
  });

  it('A9: agendado só sai depois da hora; cancelar tira da fila', async () => {
    const f = await setup();
    const now = new Date();
    const later = new Date(now.getTime() + 60 * 60_000);
    const scheduled = await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'lembrete',
      origin: 'member',
      scheduledAt: later,
      now,
    });
    await processWhatsappOutbox({ db: f.db, provider: f.provider, now });
    expect(f.provider.sent).toEqual([]);
    await processWhatsappOutbox({
      db: f.db,
      provider: f.provider,
      now: new Date(later.getTime() + 1000),
    });
    expect(f.provider.sent.map((s) => s.text)).toEqual(['lembrete']);
    const other = await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'outro',
      origin: 'member',
      scheduledAt: later,
      now,
    });
    expect((await cancelWhatsappOutbox(f.db, f.orgId, other.id)).status).toBe(
      'canceled',
    );
    await expect(
      cancelWhatsappOutbox(f.db, f.orgId, scheduled.id),
    ).rejects.toBeInstanceOf(WhatsappOutboxError);
  });

  it('R5: sem conexão nada sai; falha do provedor marca como falhou', async () => {
    const f = await setup();
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'oi',
      origin: 'member',
    });
    f.provider.failNextSend();
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(
      (await listWhatsappOutbox(f.db, f.orgId, f.conversationId))[0],
    ).toMatchObject({
      status: 'failed',
      errorCode: 'provider_error',
    });
  });

  it('R4: confirmação de leitura vai pela fila com os ids do contato', async () => {
    const f = await setup();
    await queueWhatsappRead(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      origin: 'agent',
    });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(f.provider.reads).toEqual([
      expect.objectContaining({ jid: ana, ids: ['IN1'] }),
    ]);
  });
});

describe('aprovação', () => {
  async function runFor(f: Awaited<ReturnType<typeof setup>>) {
    const runId = newId();
    const messageId = newId();
    await f.db.insert(schema.messages).values({
      id: messageId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: 'manda oi pra Ana',
      hop: 0,
    });
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: messageId,
      status: 'running',
      hop: 1,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    return runId;
  }
  async function pendingWithApproval(
    f: Awaited<ReturnType<typeof setup>>,
    runId: string,
  ) {
    const approvalId = newId();
    await f.db.insert(schema.approvals).values({
      id: approvalId,
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      toolName: 'whatsapp_send_text',
      input: { conversationId: f.conversationId, text: 'Oi!' },
      actionHash: 'h',
      title: 'Enviar WhatsApp',
      detail: 'Oi!',
      deciderScope: 'owner',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'Oi!',
      origin: 'agent',
      agentId: f.yardieId,
      runId,
      approvalId,
      status: 'pending_approval',
    });
    return approvalId;
  }

  it('passo 15 · 08 A5: arquivo que espera aprovação aparece na lista da conversa', async () => {
    const f = await setup();
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: '',
      origin: 'agent',
      agentId: f.yardieId,
      status: 'pending_approval',
      media: {
        key: 'k',
        kind: 'document',
        mime: 'application/pdf',
        fileName: 'proposta.pdf',
        size: 10,
      },
    });
    expect(
      (await listWhatsappOutbox(f.db, f.orgId, f.conversationId)).map((r) => [
        r.kind,
        r.media?.fileName,
        r.status,
      ]),
    ).toEqual([['media', 'proposta.pdf', 'pending_approval']]);
  });

  it('A5: aprovada libera o envio; negada cancela', async () => {
    const f = await setup();
    const runId = await runFor(f);
    const approvalId = await pendingWithApproval(f, runId);
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(f.provider.sent).toEqual([]);
    await f.db
      .update(schema.approvals)
      .set({ status: 'approved' })
      .where(eq(schema.approvals.id, approvalId));
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(f.provider.sent.map((s) => s.text)).toEqual(['Oi!']);
    expect(f.provider.sent[0]!.delayMs).toBe(1000);

    const denied = await pendingWithApproval(f, runId);
    await f.db
      .update(schema.approvals)
      .set({ status: 'denied' })
      .where(eq(schema.approvals.id, denied));
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    const [row] = await f.db
      .select()
      .from(schema.whatsappOutbox)
      .where(eq(schema.whatsappOutbox.approvalId, denied));
    expect([row?.status, row?.errorCode]).toEqual([
      'canceled',
      'approval_denied',
    ]);
    expect(f.provider.sent).toHaveLength(1);
  });
});

describe('conversa de agente', () => {
  it('A6: mensagens seguidas viram uma tarefa só, depois da janela', async () => {
    const f = await setup();
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
      contactNotes: 'Ana é a vizinha; prefere mensagens curtas.',
    });
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    expect(conversation).toMatchObject({
      ownerKind: 'agent',
      agentAccess: 'approval',
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('IN2', { body: 'Oi, tudo bem?' }),
      },
      {
        type: 'message',
        history: false,
        message: msg('IN3', { body: 'Você vem sábado?' }),
      },
    ]);
    expect(
      await processWhatsappAgentReplies({
        ...f,
        events: pub(f),
        now: new Date(),
      }),
    ).toEqual([]);
    const taskIds = await processWhatsappAgentReplies({
      ...f,
      events: pub(f),
      now: new Date(Date.now() + 10_000),
    });
    expect(taskIds).toHaveLength(1);
    const [task] = await f.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskIds[0]!));
    expect(task).toMatchObject({
      assigneeAgentId: f.yardieId,
      originKind: 'app_event',
      originId: f.conversationId,
    });
    expect(task?.eventContext).toContain('* ');
    expect(task?.eventContext).toContain('Você vem sábado?');
    expect(task?.eventContext).toContain('prefere mensagens curtas');
    // A mensagem de antes de o agente assumir entra no histórico, sem marca de nova.
    expect(task?.eventContext).toContain('  [');
    expect(task?.eventContext?.match(/\* \[/g)).toHaveLength(2);
    // Nada novo, nada de tarefa.
    expect(
      await processWhatsappAgentReplies({
        ...f,
        events: pub(f),
        now: new Date(Date.now() + 20_000),
      }),
    ).toEqual([]);
  });

  it('A12: uma resposta por vez: adia enquanto trabalha e substitui a que espera aprovação', async () => {
    const f = await setup();
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
      agentAccess: 'approval',
    });
    const canceled: string[] = [];
    let at = Date.now();
    const write = (id: string) =>
      applyWhatsappEvents(f.db, f.orgId, [
        {
          type: 'message',
          history: false,
          message: msg(id, { sentAt: new Date(at) }),
        },
      ]);
    const tick = () => {
      at += 10_000;
      return processWhatsappAgentReplies({
        ...f,
        events: pub(f),
        now: new Date(at),
        cancelTask: async ({ taskId }) => void canceled.push(taskId),
      });
    };
    await write('IN2');
    const [first] = await tick();
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, first!));

    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running' })
      .where(eq(schema.agentRuns.id, run!.id));
    await write('IN3');
    expect(await tick()).toEqual([]);
    expect(canceled).toEqual([]);

    // terminou pedindo aprovação do envio: a mensagem adiada substitui o pedido
    const approvalId = newId();
    await f.db.insert(schema.approvals).values({
      id: approvalId,
      orgId: f.orgId,
      runId: run!.id,
      agentId: f.yardieId,
      toolName: 'whatsapp_send_text',
      input: {},
      actionHash: 'h',
      title: 'Enviar WhatsApp',
      detail: 'Oi!',
      deciderScope: 'owner',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'Oi!',
      origin: 'agent',
      agentId: f.yardieId,
      runId: run!.id,
      approvalId,
      status: 'pending_approval',
    });
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, run!.id));
    // o dono acabou de aprovar: o envio dele vale, a mensagem nova espera
    const decide = (status: string) =>
      f.db
        .update(schema.approvals)
        .set({ status })
        .where(eq(schema.approvals.id, approvalId));
    await decide('approved');
    expect(await tick()).toEqual([]);
    expect(canceled).toEqual([]);
    await decide('pending');

    // muitas mensagens depois, as que só a resposta anterior recebeu continuam no contexto
    for (let i = 0; i < 25; i++) await write(`IN-extra-${i}`);
    const [second] = await tick();
    expect(second).toBeTruthy();
    expect(canceled).toEqual([first!]);
    const [task] = await f.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, second!));
    expect(task?.eventContext).toContain('resposta anterior foi cancelada');
    expect(task?.eventContext).toContain('mensagem IN2');
    // aprovado depois da substituição: o envio antigo já não sai
    await decide('approved');
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    expect(f.provider.sent).toEqual([]);

    // execução esquecida na fila não prende a conversa para sempre
    await write('IN4');
    at += 11 * 60_000;
    expect(await tick()).toHaveLength(1);
  });

  it('A6/A7: conversa sem agente não gera tarefa; assumir cancela envios do agente', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: false, message: msg('IN2') },
    ]);
    expect(
      await processWhatsappAgentReplies({
        ...f,
        events: pub(f),
        now: new Date(Date.now() + 10_000),
      }),
    ).toEqual([]);
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
      agentAccess: 'auto',
    });
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'resposta do agente',
      origin: 'agent',
      agentId: f.yardieId,
      scheduledAt: new Date(Date.now() + 60_000),
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: false, message: msg('IN3') },
    ]);
    const updated = await updateWhatsappConversationSettings(
      f.db,
      f.orgId,
      f.conversationId,
      {
        ownerKind: 'me',
      },
    );
    expect(updated).toMatchObject({
      ownerKind: 'me',
      ownerAgentId: null,
      replyDueAt: null,
    });
    expect(
      await processWhatsappAgentReplies({
        ...f,
        events: pub(f),
        now: new Date(Date.now() + 10_000),
      }),
    ).toEqual([]);
    const rows = await f.db.select().from(schema.whatsappOutbox);
    expect(rows.map((r) => [r.status, r.errorCode])).toEqual([
      ['canceled', 'taken_over'],
    ]);
  });

  it('R7: agente de outra org e acesso bloqueado com agente dono são recusados', async () => {
    const f = await setup();
    const foreignAgent = newId();
    const [agent] = await f.db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    await f.db.insert(schema.agents).values({
      ...agent!,
      id: foreignAgent,
      orgId: f.otherOrgId,
      name: 'fora',
    });
    await expect(
      updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
        ownerKind: 'agent',
        ownerAgentId: foreignAgent,
      }),
    ).rejects.toMatchObject({ code: 'invalid_owner' });
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
    });
    await expect(
      updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
        agentAccess: 'none',
      }),
    ).rejects.toMatchObject({ code: 'invalid_owner' });
  });
});
