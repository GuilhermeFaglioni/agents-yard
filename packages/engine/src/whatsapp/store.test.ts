import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { processRoutineEventOutbox } from '../routines';
import { createEngineFixture } from '../test-utils';
import {
  applyWhatsappEvents,
  ensureWhatsappInstance,
  findWhatsappInstanceByWebhook,
  getWhatsappInstance,
  listWhatsappConversations,
  listWhatsappMessages,
  markWhatsappConversationRead,
  setWhatsappGroupTitles,
} from './store';
import type { WhatsappEvent, WhatsappIncomingMessage } from './types';

const secretsKey = randomBytes(32).toString('base64');
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
async function setup() {
  const f = await createEngineFixture();
  fixtures.push(f);
  return f;
}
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
    sentAt: new Date('2026-12-18T12:00:00Z'),
    status: null,
    ...extra,
  };
}
const live = (m: WhatsappIncomingMessage): WhatsappEvent => ({
  type: 'message',
  history: false,
  message: m,
});

describe('instância', () => {
  it('A8: cria uma instância por org e acha pelo token em tempo constante', async () => {
    const f = await setup();
    const first = await ensureWhatsappInstance(f.db, {
      orgId: f.orgId,
      provider: 'fake',
      secretsKey,
      webhookBaseUrl: 'http://server:3000/',
    });
    expect(first.created).toBe(true);
    expect(first.webhookUrl).toMatch(
      new RegExp(
        `^http://server:3000/whatsapp/webhook/${first.instance.id}/[A-Za-z0-9_-]{43}$`,
      ),
    );
    const again = await ensureWhatsappInstance(f.db, {
      orgId: f.orgId,
      provider: 'fake',
      secretsKey,
      webhookBaseUrl: 'http://server:3000',
    });
    expect(again.created).toBe(false);
    expect(again.instance.id).toBe(first.instance.id);
    expect(again.webhookUrl).toBe(first.webhookUrl);
    const [row] = await f.db.select().from(schema.whatsappInstances);
    expect(row?.webhookSecret.startsWith('v1.')).toBe(true);
    const token = first.webhookUrl.split('/').pop()!;
    expect(
      (
        await findWhatsappInstanceByWebhook(
          f.db,
          first.instance.id,
          token,
          secretsKey,
        )
      )?.orgId,
    ).toBe(f.orgId);
    expect(
      await findWhatsappInstanceByWebhook(
        f.db,
        first.instance.id,
        `${token.slice(0, -1)}x`,
        secretsKey,
      ),
    ).toBeNull();
    expect(
      await findWhatsappInstanceByWebhook(f.db, 'nope', token, secretsKey),
    ).toBeNull();
  });
});

describe('gravação', () => {
  it('A5: mensagem recebida cria a conversa, soma não lida e repetir não duplica', async () => {
    const f = await setup();
    const first = await applyWhatsappEvents(f.db, f.orgId, [live(msg('M1'))]);
    await applyWhatsappEvents(f.db, f.orgId, [live(msg('M1'))]);
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('M2', { sentAt: new Date('2026-12-18T12:05:00Z') })),
    ]);
    expect(first.conversationIds).toHaveLength(1);
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    expect(conversation).toMatchObject({
      jid: ana,
      title: 'Ana',
      unreadCount: 2,
      lastMessagePreview: 'mensagem M2',
      isGroup: false,
    });
    expect(
      (await listWhatsappMessages(f.db, f.orgId, conversation!.id)).map(
        (m) => m.providerMessageId,
      ),
    ).toEqual(['M1', 'M2']);
    await markWhatsappConversationRead(f.db, f.orgId, conversation!.id);
    expect(
      (await listWhatsappConversations(f.db, f.orgId))[0]?.unreadCount,
    ).toBe(0);
    expect(await listWhatsappConversations(f.db, f.otherOrgId)).toEqual([]);
  });

  it('A5: histórico e mensagens minhas não somam não lida; prévia só avança com mensagem mais nova', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('NEW', { sentAt: new Date('2026-12-18T13:00:00Z') })),
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: true,
        message: msg('OLD', { sentAt: new Date('2026-12-01T10:00:00Z') }),
      },
      live(
        msg('MINE', { fromMe: true, sentAt: new Date('2026-12-18T12:00:00Z') }),
      ),
    ]);
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    expect(conversation).toMatchObject({
      unreadCount: 1,
      lastMessagePreview: 'mensagem NEW',
    });
    expect(
      (await listWhatsappMessages(f.db, f.orgId, conversation!.id)).map(
        (m) => m.providerMessageId,
      ),
    ).toEqual(['OLD', 'MINE', 'NEW']);
  });

  it('A5: status só avança, edição troca o corpo e exclusão apaga', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('S1', { fromMe: true, status: 'sent' })),
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'status', jid: ana, id: 'S1', status: 'read' },
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'status', jid: ana, id: 'S1', status: 'delivered' },
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('E1')),
      live(msg('D1')),
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'edit',
        jid: ana,
        id: 'E1',
        body: 'corrigida',
        editedAt: new Date('2026-12-18T12:10:00Z'),
      },
      { type: 'delete', jid: ana, id: 'D1' },
    ]);
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    const messages = await listWhatsappMessages(
      f.db,
      f.orgId,
      conversation!.id,
    );
    const byId = Object.fromEntries(
      messages.map((m) => [m.providerMessageId, m]),
    );
    expect(byId.S1?.status).toBe('read');
    expect(byId.E1).toMatchObject({
      body: 'corrigida',
      editedAt: '2026-12-18T12:10:00.000Z',
    });
    expect(byId.D1).toMatchObject({ body: '', deletedAt: expect.any(String) });
  });

  it('A5: contato dá nome às conversas e conexão muda o estado da instância', async () => {
    const f = await setup();
    await ensureWhatsappInstance(f.db, {
      orgId: f.orgId,
      provider: 'fake',
      secretsKey,
      webhookBaseUrl: 'http://s',
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('C1', { senderName: null })),
    ]);
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'contact', jid: ana, name: 'Ana Souza' },
      {
        type: 'connection',
        state: 'connected',
        phoneJid: '5531900001111@s.whatsapp.net',
        profileName: 'Guilherme',
      },
    ]);
    expect((await listWhatsappConversations(f.db, f.orgId))[0]?.title).toBe(
      'Ana Souza',
    );
    expect(await getWhatsappInstance(f.db, f.orgId)).toMatchObject({
      status: 'connected',
      phoneJid: '5531900001111@s.whatsapp.net',
      profileName: 'Guilherme',
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'connection',
        state: 'disconnected',
        phoneJid: null,
        profileName: null,
      },
    ]);
    expect((await getWhatsappInstance(f.db, f.orgId))?.status).toBe(
      'disconnected',
    );
  });
});

describe('rotinas', () => {
  it('A6: mensagem recebida dispara rotina que escuta whatsapp.message.received, não a de qualquer evento', async () => {
    const f = await setup();
    const base = {
      owner: { kind: 'agent' as const, id: f.yardieId },
      createdByMemberId: f.memberId,
      scheduleKind: 'app_event' as const,
      taskTitle: 'Responder',
      taskCriteria: ['Feito'],
      assignee: { kind: 'agent' as const, id: f.yardieId },
    };
    // Ninguém escuta ainda: nada vai para o outbox.
    await applyWhatsappEvents(f.db, f.orgId, [live(msg('Q0'))]);
    expect(
      await f.db
        .select()
        .from(schema.routineEventOutbox)
        .where(
          eq(schema.routineEventOutbox.eventType, 'whatsapp.message.received'),
        ),
    ).toEqual([]);

    const listening = await f.engine.createRoutine({
      ...base,
      name: 'Zap',
      eventFilter: {
        events: ['whatsapp.message.received'],
        keyword: 'orçamento',
      },
    });
    const anything = await f.engine.createRoutine({
      ...base,
      name: 'Qualquer',
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('Q1', { body: 'Pode mandar o orçamento?' })),
      live(msg('Q2', { body: 'só um oi' })),
      {
        type: 'message',
        history: true,
        message: msg('Q3', { body: 'orçamento antigo' }),
      },
      live(msg('Q4', { body: 'meu orçamento', fromMe: true })),
    ]);
    const outbox = await f.db
      .select()
      .from(schema.routineEventOutbox)
      .where(
        eq(schema.routineEventOutbox.eventType, 'whatsapp.message.received'),
      );
    expect(outbox).toHaveLength(2);
    expect(outbox[0]?.eventData).toMatchObject({
      jid: ana,
      senderName: 'Ana',
      isGroup: false,
      conversationId: expect.any(String),
      messageId: expect.any(String),
    });
    await processRoutineEventOutbox({
      db: f.db,
      queue: f.queue,
      events: { publish: () => {} },
    });
    const runs = await f.db.select().from(schema.routineRuns);
    expect(runs.filter((r) => r.routineId === listening.id)).toHaveLength(1);
    expect(runs.filter((r) => r.routineId === anything.id)).toHaveLength(0);
  });

  it('contato salvo vence o pushName; pushName só preenche título vazio', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('N1', { senderName: null })),
      { type: 'contact', jid: ana, name: 'Ana Pública', source: 'push' },
    ]);
    const title = async () =>
      (await listWhatsappConversations(f.db, f.orgId))[0]?.title;
    expect(await title()).toBe('Ana Pública');
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'contact', jid: ana, name: 'Ana Salva', source: 'saved' },
    ]);
    expect(await title()).toBe('Ana Salva');
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'contact', jid: ana, name: 'Outro Push', source: 'push' },
      live(msg('N2', { senderName: 'Push Novo' })),
    ]);
    expect(await title()).toBe('Ana Salva');
  });

  it('mensagem minha não dá título; grupo sem nome é devolvido e recebe o assunto', async () => {
    const f = await setup();
    const group = '5511930850543-1605750102@g.us';
    const first = await applyWhatsappEvents(f.db, f.orgId, [
      live(msg('M1', { fromMe: true, senderName: 'Dono', senderJid: null })),
      live(
        msg('G1', {
          jid: group,
          isGroup: true,
          senderJid: ana,
          senderName: 'Ana',
        }),
      ),
    ]);
    expect(first.untitledGroups).toEqual([group]);
    const rows = await listWhatsappConversations(f.db, f.orgId);
    expect(rows.find((r) => r.jid === ana)?.title).toBeNull();
    const changed = await setWhatsappGroupTitles(f.db, f.orgId, [
      { jid: group, subject: 'Jogos CPM' },
      { jid: ana, subject: 'não é grupo' },
    ]);
    expect(changed).toHaveLength(1);
    const after = await listWhatsappConversations(f.db, f.orgId);
    expect(after.find((r) => r.jid === group)?.title).toBe('Jogos CPM');
    expect(after.find((r) => r.jid === ana)?.title).toBeNull();
    await setWhatsappGroupTitles(f.db, f.orgId, [
      { jid: group, subject: 'Outro' },
    ]);
    expect(
      (await listWhatsappConversations(f.db, f.orgId)).find(
        (r) => r.jid === group,
      )?.title,
    ).toBe('Jogos CPM');
  });
});
