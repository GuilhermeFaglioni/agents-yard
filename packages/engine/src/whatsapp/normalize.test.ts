import { describe, expect, it } from 'bun:test';
import { normalizeWhatsappWebhook } from './normalize';

// Formatos tirados do código do whatsmiau (models.go / event_emitter.go), sem dados reais.
const upsert = (data: Record<string, unknown>) => ({
  instance: 'ay-org1',
  event: 'messages.upsert',
  date_time: '2026-12-18T12:00:00Z',
  data,
});
const textMessage = {
  key: { remoteJid: '5531999990000@s.whatsapp.net', fromMe: false, id: 'MSG1' },
  pushName: 'Ana',
  status: 'DELIVERY_ACK',
  message: { conversation: 'Oi, tudo bem?' },
  messageType: 'conversation',
  messageTimestamp: 1797000000,
  instanceId: 'ay-org1',
};

describe('normalizeWhatsappWebhook', () => {
  it('A3: messages.upsert de texto vira evento message ao vivo', () => {
    expect(normalizeWhatsappWebhook(upsert(textMessage))).toEqual([
      {
        type: 'message',
        history: false,
        message: {
          jid: '5531999990000@s.whatsapp.net',
          id: 'MSG1',
          fromMe: false,
          isGroup: false,
          senderJid: '5531999990000@s.whatsapp.net',
          senderName: 'Ana',
          kind: 'text',
          body: 'Oi, tudo bem?',
          sentAt: new Date(1797000000 * 1000),
          status: 'delivered',
        },
      },
    ]);
  });

  it('A3: mídia vira rótulo com a legenda e o tipo certo', () => {
    const [event] = normalizeWhatsappWebhook(
      upsert({
        ...textMessage,
        message: {
          imageMessage: { caption: 'Olha isso', mimetype: 'image/jpeg' },
        },
        messageType: 'imageMessage',
      }),
    );
    expect(event).toMatchObject({
      type: 'message',
      message: { kind: 'image', body: 'Olha isso' },
    });
    const [audio] = normalizeWhatsappWebhook(
      upsert({
        ...textMessage,
        message: { audioMessage: { seconds: 12, ptt: true } },
        messageType: 'audioMessage',
      }),
    );
    expect(audio).toMatchObject({ message: { kind: 'audio', body: '' } });
    const [doc] = normalizeWhatsappWebhook(
      upsert({
        ...textMessage,
        message: { documentMessage: { fileName: 'contrato.pdf' } },
        messageType: 'documentMessage',
      }),
    );
    expect(doc).toMatchObject({
      message: { kind: 'document', body: 'contrato.pdf' },
    });
  });

  it('A3: grupo usa o participante como remetente', () => {
    const [event] = normalizeWhatsappWebhook(
      upsert({
        ...textMessage,
        key: {
          remoteJid: '1203630@g.us',
          fromMe: false,
          id: 'G1',
          participant: '5531988887777@s.whatsapp.net',
        },
        pushName: 'Bruno',
      }),
    );
    expect(event).toMatchObject({
      message: {
        jid: '1203630@g.us',
        isGroup: true,
        senderJid: '5531988887777@s.whatsapp.net',
        senderName: 'Bruno',
      },
    });
  });

  it('A3: JID de telefone vence o @lid', () => {
    const [event] = normalizeWhatsappWebhook(
      upsert({
        ...textMessage,
        key: {
          remoteJid: '123456789@lid',
          remoteLid: '5531999990000@s.whatsapp.net',
          fromMe: false,
          id: 'L1',
        },
      }),
    );
    expect(event).toMatchObject({
      message: { jid: '5531999990000@s.whatsapp.net' },
    });
  });

  it('A3: status@broadcast e newsletter são ignorados', () => {
    expect(
      normalizeWhatsappWebhook(
        upsert({
          ...textMessage,
          key: { remoteJid: 'status@broadcast', id: 'S1', fromMe: false },
        }),
      ),
    ).toEqual([]);
    expect(
      normalizeWhatsappWebhook(
        upsert({
          ...textMessage,
          key: { remoteJid: '123@newsletter', id: 'N1', fromMe: false },
        }),
      ),
    ).toEqual([]);
  });

  it('A3: messages.set vira mensagens de histórico', () => {
    const events = normalizeWhatsappWebhook({
      instance: 'ay-org1',
      event: 'messages.set',
      data: [
        textMessage,
        {
          ...textMessage,
          key: { ...textMessage.key, id: 'MSG2', fromMe: true },
          status: 'READ',
        },
      ],
    });
    expect(
      events.map(
        (e) =>
          e.type === 'message' && [e.history, e.message.id, e.message.fromMe],
      ),
    ).toEqual([
      [true, 'MSG1', false],
      [true, 'MSG2', true],
    ]);
  });

  it('A3: messages.update, edited e delete viram status, edição e exclusão', () => {
    expect(
      normalizeWhatsappWebhook({
        event: 'messages.update',
        data: {
          messageId: 'MSG1',
          keyId: 'MSG1',
          remoteJid: '5531999990000@s.whatsapp.net',
          fromMe: true,
          status: 'READ',
        },
      }),
    ).toEqual([
      {
        type: 'status',
        jid: '5531999990000@s.whatsapp.net',
        id: 'MSG1',
        status: 'read',
      },
    ]);
    expect(
      normalizeWhatsappWebhook({
        event: 'messages.edited',
        data: {
          key: {
            remoteJid: '5531999990000@s.whatsapp.net',
            id: 'MSG1',
            fromMe: false,
          },
          editedMessage: { conversation: 'Oi, tudo certo?' },
          messageTimestamp: 1797000100,
        },
      }),
    ).toEqual([
      {
        type: 'edit',
        jid: '5531999990000@s.whatsapp.net',
        id: 'MSG1',
        body: 'Oi, tudo certo?',
        editedAt: new Date(1797000100 * 1000),
      },
    ]);
    expect(
      normalizeWhatsappWebhook({
        event: 'messages.delete',
        data: {
          id: 'MSG1',
          remoteJid: '5531999990000@s.whatsapp.net',
          fromMe: false,
        },
      }),
    ).toEqual([
      { type: 'delete', jid: '5531999990000@s.whatsapp.net', id: 'MSG1' },
    ]);
  });

  it('A3: contacts.upsert e connection.update', () => {
    expect(
      normalizeWhatsappWebhook({
        event: 'contacts.upsert',
        data: [
          { remoteJid: '5531999990000@s.whatsapp.net', pushName: 'Ana Souza' },
          { remoteJid: '', pushName: 'x' },
        ],
      }),
    ).toEqual([
      {
        type: 'contact',
        jid: '5531999990000@s.whatsapp.net',
        name: 'Ana Souza',
      },
    ]);
    expect(
      normalizeWhatsappWebhook({
        event: 'connection.update',
        data: {
          state: 'open',
          wuid: '5531900001111@s.whatsapp.net',
          profileName: 'Guilherme',
        },
      }),
    ).toEqual([
      {
        type: 'connection',
        state: 'connected',
        phoneJid: '5531900001111@s.whatsapp.net',
        profileName: 'Guilherme',
      },
    ]);
    expect(
      normalizeWhatsappWebhook({
        event: 'connection.update',
        data: { state: 'close' },
      }),
    ).toEqual([
      {
        type: 'connection',
        state: 'disconnected',
        phoneJid: null,
        profileName: null,
      },
    ]);
  });

  it('A3: payload ruim ou desconhecido vira lista vazia', () => {
    for (const bad of [
      null,
      'x',
      1,
      [],
      {},
      { event: 'messages.upsert' },
      { event: 'messages.upsert', data: { key: {} } },
      { event: 'call', data: {} },
    ])
      expect(normalizeWhatsappWebhook(bad)).toEqual([]);
  });

  it('A3: corpo é cortado em 8000 caracteres', () => {
    const [event] = normalizeWhatsappWebhook(
      upsert({ ...textMessage, message: { conversation: 'a'.repeat(9000) } }),
    );
    expect(event?.type === 'message' && event.message.body.length).toBe(8000);
  });
});
