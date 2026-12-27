import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { approvalDeliveryLine, createToolGateway } from '../gateway/gateway';
import { createEngineFixture } from '../test-utils';
import { updateWhatsappConversationSettings } from './outbox';
import { applyWhatsappEvents, listWhatsappConversations } from './store';
import type { WhatsappIncomingMessage } from './types';

// WhatsApp · fatia 2 · A3, A4, A5 (R9, R10): ferramentas do agente no gateway.
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const ana = '5531999990000@s.whatsapp.net';
const msg = (
  id: string,
  extra: Partial<WhatsappIncomingMessage> = {},
): WhatsappIncomingMessage => ({
  jid: ana,
  id,
  fromMe: false,
  isGroup: false,
  senderJid: ana,
  senderName: 'Ana Souza',
  kind: 'text',
  body: `mensagem ${id}`,
  sentAt: new Date(),
  status: null,
  ...extra,
});

async function setup() {
  const f = await createEngineFixture();
  fixtures.push(f);
  await applyWhatsappEvents(f.db, f.orgId, [
    {
      type: 'message',
      history: false,
      message: msg('IN1', { body: 'Oi! Sábado está de pé?' }),
    },
  ]);
  const [conversation] = await listWhatsappConversations(f.db, f.orgId);
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: 'responde a Ana',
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
  const ctx = {
    orgId: f.orgId,
    runId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMemberId: f.memberId,
    turnSeq: 1,
  };
  const published: unknown[] = [];
  const gateway = createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish: (e) => void published.push(e) },
  });
  return { ...f, ctx, gateway, published, conversationId: conversation!.id };
}
const names = async (s: Awaited<ReturnType<typeof setup>>) =>
  (await s.gateway.listTools(s.ctx)).map((t) => t.name);
const outbox = (s: Awaited<ReturnType<typeof setup>>) =>
  s.db.select().from(schema.whatsappOutbox);

describe('ferramentas do WhatsApp', () => {
  it('R9: sem conversa liberada as ferramentas nem aparecem; liberada, aparecem', async () => {
    const s = await setup();
    expect(await names(s)).not.toContain('whatsapp_send_text');
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    expect(await names(s)).toEqual(
      expect.arrayContaining([
        'whatsapp_send_text',
        'whatsapp_mark_read',
        'whatsapp_read_conversation',
      ]),
    );
  });

  it('A4: fora da lista permitida o envio é recusado e nada entra na fila', async () => {
    const s = await setup();
    const result = await s.gateway.call(s.ctx, {
      name: 'whatsapp_send_text',
      input: { conversationId: s.conversationId, text: 'Oi!' },
    });
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain('lista permitida');
    expect(await outbox(s)).toEqual([]);
  });

  it('A4/A5: primeiro contato pede aprovação do dono e deixa o envio esperando', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: s.yardieId,
      agentAccess: 'approval',
    });
    const result = await s.gateway.call(s.ctx, {
      name: 'mcp__yard__whatsapp_send_text',
      input: { contact: 'ana', text: 'Está sim, até sábado!' },
    });
    expect(result).toMatchObject({ isError: false });
    const [approval] = await s.db.select().from(schema.approvals);
    expect(approval).toMatchObject({
      toolName: 'whatsapp_send_text',
      deciderScope: 'owner',
      risk: 'high',
      reason: 'Primeira mensagem para este contato.',
      detail: 'Está sim, até sábado!',
    });
    expect((await outbox(s)).map((r) => [r.status, r.approvalId])).toEqual([
      ['pending_approval', approval!.id],
    ]);
    expect(s.published).toContainEqual(
      expect.objectContaining({ type: 'approval.updated' }),
    );
  });

  it('A11: repetir o envio na mesma execução não duplica nem pede de novo', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: s.yardieId,
      agentAccess: 'approval',
    });
    const send = (text: string) =>
      s.gateway.call(s.ctx, {
        name: 'whatsapp_send_text',
        input: { conversationId: s.conversationId, text },
      });
    await send('Oi!');
    await s.db.update(schema.approvals).set({ status: 'approved' });
    await s.db.update(schema.whatsappOutbox).set({ status: 'sent' });
    const again = await send('Oi!');
    expect(again).toMatchObject({ isError: false });
    expect(again.content).toContain('Não envie de novo');
    expect(await outbox(s)).toHaveLength(1);
    expect(await s.db.select().from(schema.approvals)).toHaveLength(1);
    // negado ou com falha não conta como enviado; texto novo segue a regra normal
    await send('Outra coisa');
    expect(await outbox(s)).toHaveLength(2);
    await s.db.update(schema.whatsappOutbox).set({ status: 'canceled' });
    await s.db.update(schema.approvals).set({ status: 'denied' });
    await send('Oi!');
    expect(await outbox(s)).toHaveLength(3);
  });

  it('A11: chamadas simultâneas iguais geram um envio só', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: s.yardieId,
      agentAccess: 'auto',
    });
    const call = () =>
      s.gateway.call(s.ctx, {
        name: 'whatsapp_send_text',
        input: { conversationId: s.conversationId, text: 'Oi!' },
      });
    await Promise.all([call(), call(), call()]);
    // primeiro contato no automático: sai direto, sem pedido, uma vez
    expect((await outbox(s)).map((r) => r.status)).toEqual(['scheduled']);
    expect(await s.db.select().from(schema.approvals)).toEqual([]);
  });

  it('A11: a retomada avisa que o envio aprovado já é da fila', () => {
    const row = {
      toolName: 'whatsapp_send_text',
      status: 'approved',
      title: 'Enviar WhatsApp para Ana',
      validity: null,
    };
    const line = approvalDeliveryLine(row as never, 'Dono');
    expect(line).toContain('Não envie de novo');
    expect(line).not.toContain('Pode executar agora');
    expect(
      approvalDeliveryLine({ ...row, status: 'denied' } as never, 'Dono'),
    ).toContain('Negado por Dono');
  });

  it('passo 15 · 08 A9: o aviso da aprovação só sai com o envio já na fila', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    const queued: number[] = [];
    const gateway = createToolGateway({
      db: s.db,
      queue: s.queue,
      events: {
        publish: async (e) => {
          if (e.type === 'approval.updated')
            queued.push((await outbox(s)).length);
        },
      },
    });
    await gateway.call(s.ctx, {
      name: 'whatsapp_send_text',
      input: { conversationId: s.conversationId, text: 'Oi!' },
    });
    expect(queued).toEqual([1]);
  });

  it('A4: conversa do agente, acesso automático e contato conhecido: envia direto', async () => {
    const s = await setup();
    await applyWhatsappEvents(s.db, s.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('OUT1', { fromMe: true, body: 'Oi Ana' }),
      },
    ]);
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: s.yardieId,
      agentAccess: 'auto',
    });
    expect(
      await s.gateway.call(s.ctx, {
        name: 'whatsapp_send_text',
        input: { conversationId: s.conversationId, text: 'Está sim!' },
      }),
    ).toMatchObject({
      isError: false,
      content: 'Mensagem para Ana Souza na fila de envio.',
    });
    expect((await outbox(s)).map((r) => r.status)).toEqual(['scheduled']);
    // Assunto sensível volta a pedir aprovação.
    await s.gateway.call(s.ctx, {
      name: 'whatsapp_send_text',
      input: { conversationId: s.conversationId, text: 'Me passa seu CPF?' },
    });
    const [approval] = await s.db.select().from(schema.approvals);
    expect(approval?.reason).toContain('sensível');
  });

  it('A3: acima do limite o agente é recusado', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    for (let i = 0; i < 6; i++)
      await s.db.insert(schema.whatsappOutbox).values({
        id: newId(),
        orgId: s.orgId,
        conversationId: s.conversationId,
        body: `x${i}`,
        status: 'sent',
        origin: 'member',
        sentAt: new Date(),
      });
    const result = await s.gateway.call(s.ctx, {
      name: 'whatsapp_send_text',
      input: { conversationId: s.conversationId, text: 'mais uma' },
    });
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain('Limite');
  });

  it('R9: ler a conversa devolve as mensagens marcadas como de terceiros; marcar como lida enfileira', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    const read = await s.gateway.call(s.ctx, {
      name: 'whatsapp_read_conversation',
      input: { conversationId: s.conversationId },
    });
    expect(read.content).toContain('Conteúdo de terceiros');
    expect(read.content).toContain('Ana Souza: Oi! Sábado está de pé?');
    await s.gateway.call(s.ctx, {
      name: 'whatsapp_mark_read',
      input: { conversationId: s.conversationId },
    });
    expect((await outbox(s)).map((r) => [r.kind, r.status])).toEqual([
      ['read', 'scheduled'],
    ]);
    const [conversation] = await s.db
      .select()
      .from(schema.whatsappConversations)
      .where(eq(schema.whatsappConversations.id, s.conversationId));
    expect(conversation?.unreadCount).toBe(0);
  });
});

// WhatsApp · fatia 3 · A5 (R3): leitura a pedido do dono.
describe('leitura a pedido do dono (GUI-55)', () => {
  it('A5: o dono pediu: lê conversa sem acesso, mas não a privada nem envia', async () => {
    const s = await setup();
    expect(await names(s)).toEqual(
      expect.arrayContaining(['whatsapp_read_conversation']),
    );
    expect(await names(s)).not.toContain('whatsapp_send_text');
    const read = await s.gateway.call(s.ctx, {
      name: 'whatsapp_read_conversation',
      input: { contact: 'Ana', since: '2026-01-01T00:00:00Z' },
    });
    expect(read).toMatchObject({ isError: false });
    expect(read.content).toContain('Sábado está de pé?');
    expect(
      await s.gateway.call(s.ctx, {
        name: 'whatsapp_send_text',
        input: { conversationId: s.conversationId, text: 'oi' },
      }),
    ).toMatchObject({ isError: true });
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      isPrivate: true,
    });
    expect(await names(s)).not.toContain('whatsapp_read_conversation');
    expect(
      await s.gateway.call(s.ctx, {
        name: 'whatsapp_read_conversation',
        input: { conversationId: s.conversationId },
      }),
    ).toMatchObject({ isError: true });
  });

  it('A5: pedido de outra pessoa não lê conversa sem acesso', async () => {
    const s = await setup();
    const [run] = await s.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, s.ctx.runId));
    await s.db
      .update(schema.messages)
      .set({ authorMemberId: s.outsiderMemberId })
      .where(eq(schema.messages.id, run!.triggerMessageId));
    expect(await names(s)).not.toContain('whatsapp_read_conversation');
    expect(
      await s.gateway.call(s.ctx, {
        name: 'whatsapp_read_conversation',
        input: { conversationId: s.conversationId },
      }),
    ).toMatchObject({ isError: true });
  });
});

// WhatsApp · fatia 4 · A4, A6, A9 (R4, R5, R6): áudio, reenvio de arquivo e busca pelo agente.
describe('ferramentas do WhatsApp com mídia e busca', () => {
  it('A6: o agente busca o que foi dito em áudio numa conversa liberada', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    await applyWhatsappEvents(s.db, s.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('AUD1', { kind: 'audio', body: '' }),
      },
    ]);
    await s.db
      .update(schema.whatsappMessages)
      .set({
        transcript: 'o pedreiro chega terça às oito',
        transcriptStatus: 'done',
      })
      .where(eq(schema.whatsappMessages.providerMessageId, 'AUD1'));
    expect(await names(s)).toEqual(
      expect.arrayContaining(['whatsapp_search', 'whatsapp_send_media']),
    );
    const result = await s.gateway.call(s.ctx, {
      name: 'whatsapp_search',
      input: { query: 'pedreiro' },
    });
    expect(result).toMatchObject({ isError: false });
    expect(result.content).toContain('(nota de voz)');
    expect(result.content).toContain('o pedreiro chega terça');
    const read = await s.gateway.call(s.ctx, {
      name: 'whatsapp_read_conversation',
      input: { conversationId: s.conversationId },
    });
    expect(read.content).toContain(
      '(áudio transcrito) o pedreiro chega terça às oito',
    );
  });

  it('A9: reenviar arquivo segue a aprovação; arquivo de conversa privada não sai', async () => {
    const s = await setup();
    await updateWhatsappConversationSettings(s.db, s.orgId, s.conversationId, {
      agentAccess: 'approval',
    });
    await applyWhatsappEvents(s.db, s.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('DOC1', { kind: 'document', body: 'cardapio.pdf' }),
      },
    ]);
    const [doc] = await s.db
      .select()
      .from(schema.whatsappMessages)
      .where(eq(schema.whatsappMessages.providerMessageId, 'DOC1'));
    const send = () =>
      s.gateway.call(s.ctx, {
        name: 'whatsapp_send_media',
        input: {
          conversationId: s.conversationId,
          mediaMessageId: doc!.id,
          caption: 'segue',
        },
      });
    expect(await send()).toMatchObject({ isError: true });
    await s.db
      .update(schema.whatsappMessages)
      .set({
        mediaStatus: 'stored',
        mediaKey: `${s.orgId}/${doc!.id}`,
        mediaMime: 'application/pdf',
        mediaFileName: 'cardapio.pdf',
        mediaSize: 10,
      })
      .where(eq(schema.whatsappMessages.id, doc!.id));
    expect(await send()).toMatchObject({ isError: false });
    const [row] = await outbox(s);
    expect(row).toMatchObject({
      kind: 'media',
      status: 'pending_approval',
      mediaFileName: 'cardapio.pdf',
      body: 'segue',
    });
    await s.db.update(schema.whatsappConversations).set({ isPrivate: true });
    expect(await send()).toMatchObject({ isError: true });
  });
});
