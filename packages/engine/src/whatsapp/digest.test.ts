import { afterEach, describe, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from '../test-utils';
import { buildWhatsappDigest, localDateAndHour, startOfDayIn } from './digest';
import {
  processWhatsappAgentReplies,
  updateWhatsappConversationSettings,
} from './outbox';
import { applyWhatsappEvents, listWhatsappConversations } from './store';
import type { WhatsappIncomingMessage } from './types';

// WhatsApp · fatia 3 · A2, A4 (R2, R4, R6): classificação ao receber, privadas e resumo do dia.
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const jid = (n: number) => `55319999900${n}@s.whatsapp.net`;
const msg = (
  n: number,
  id: string,
  body: string,
  at: string,
  extra: Partial<WhatsappIncomingMessage> = {},
) => ({
  type: 'message' as const,
  history: false,
  message: {
    jid: jid(n),
    id,
    fromMe: false,
    isGroup: false,
    senderJid: jid(n),
    senderName: `Contato ${n}`,
    kind: 'text' as const,
    body,
    sentAt: new Date(at),
    status: null,
    ...extra,
  },
});

describe('resumo e avisos', () => {
  it('R6: meia-noite e data local respeitam o fuso', () => {
    expect(startOfDayIn('2026-12-20', 'America/Sao_Paulo').toISOString()).toBe(
      '2026-12-20T03:00:00.000Z',
    );
    expect(
      localDateAndHour(new Date('2026-12-21T01:30:00Z'), 'America/Sao_Paulo'),
    ).toEqual({
      date: '2026-12-20',
      hour: 22,
    });
  });

  it('A2: mensagem com pergunta é marcada e avisada; privada não marca, não vira tarefa nem rotina', async () => {
    const f = await createEngineFixture();
    fixtures.push(f);
    const first = await applyWhatsappEvents(f.db, f.orgId, [
      msg(1, 'A1', 'Bom dia', '2026-12-20T12:00:00Z'),
      msg(
        1,
        'A2',
        'Você pode me mandar o orçamento hoje?',
        '2026-12-20T12:01:00Z',
      ),
    ]);
    expect(first.attention).toHaveLength(1);
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    await updateWhatsappConversationSettings(f.db, f.orgId, conversation!.id, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
    });
    const priv = await updateWhatsappConversationSettings(
      f.db,
      f.orgId,
      conversation!.id,
      {
        isPrivate: true,
      },
    );
    expect(priv).toMatchObject({
      isPrivate: true,
      agentAccess: 'none',
      ownerKind: 'me',
    });
    const second = await applyWhatsappEvents(f.db, f.orgId, [
      msg(1, 'A3', 'Consegue responder até amanhã?', '2026-12-20T12:02:00Z'),
    ]);
    expect(second.attention).toEqual([]);
    const [row] = await f.db
      .select()
      .from(schema.whatsappMessages)
      .where(eq(schema.whatsappMessages.providerMessageId, 'A3'));
    expect(row?.attention).toEqual([]);
    expect(await f.db.select().from(schema.routineEventOutbox)).toEqual([]);
    expect(
      await processWhatsappAgentReplies({
        db: f.db,
        queue: f.queue,
        events: { publish() {} },
        now: new Date(Date.now() + 60_000),
      }),
    ).toEqual([]);
    await expect(
      updateWhatsappConversationSettings(f.db, f.orgId, conversation!.id, {
        agentAccess: 'approval',
      }),
    ).rejects.toMatchObject({ code: 'invalid_owner' });
  });

  it('A4: resumo do dia conta, marca sem resposta, deixa privadas e outros dias de fora', async () => {
    const f = await createEngineFixture();
    fixtures.push(f);
    await applyWhatsappEvents(f.db, f.orgId, [
      msg(1, 'B1', 'Oi', '2026-12-20T13:00:00Z'),
      msg(1, 'B2', 'Quanto custa a revisão?', '2026-12-20T13:05:00Z'),
      msg(2, 'C1', 'Valeu!', '2026-12-20T14:00:00Z'),
      msg(2, 'C2', 'De nada', '2026-12-20T14:01:00Z', { fromMe: true }),
      msg(3, 'D1', 'Segredo?', '2026-12-20T15:00:00Z'),
      msg(1, 'B0', 'Ontem', '2026-12-20T02:00:00Z'),
    ]);
    const conversations = await listWhatsappConversations(f.db, f.orgId);
    const third = conversations.find((c) => c.jid === jid(3))!;
    await updateWhatsappConversationSettings(f.db, f.orgId, third.id, {
      isPrivate: true,
    });
    const digest = await buildWhatsappDigest(f.db, f.orgId, {
      date: '2026-12-20',
      timeZone: 'America/Sao_Paulo',
    });
    expect(digest.totals).toEqual({
      conversations: 2,
      received: 3,
      sent: 1,
      needsYou: 1,
    });
    expect(
      digest.conversations.map((c) => [
        c.title,
        c.received,
        c.sent,
        c.unanswered,
      ]),
    ).toEqual([
      ['Contato 1', 2, 0, true],
      ['Contato 2', 1, 1, false],
    ]);
    expect(digest.conversations[0]!.attention).toEqual([
      expect.objectContaining({
        reasons: ['question', 'quote'],
        preview: 'Quanto custa a revisão?',
      }),
    ]);
  });
});
