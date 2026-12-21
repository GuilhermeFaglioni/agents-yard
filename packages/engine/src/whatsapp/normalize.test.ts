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
        source: 'push',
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

  describe('mensagens vazias, grupos e contatos', () => {
    const own = '5531900001111@s.whatsapp.net';
    const syncMessage = (message: unknown, messageType = 'unknown') =>
      upsert({
        key: {
          remoteJid: own,
          remoteLid: '100000000000001@lid',
          fromMe: true,
          id: 'SYNC1',
          participant: own,
          addressingMode: 'lid',
        },
        status: 'sent',
        message,
        messageType,
        messageTimestamp: 1797867891,
      });

    it('descarta mensagem vazia ou só de protocolo', () => {
      for (const message of [
        {},
        { protocolMessage: { type: 'REVOKE' } },
        { senderKeyDistributionMessage: { groupId: 'x' } },
        { messageContextInfo: { deviceListMetadata: {} } },
        {
          senderKeyDistributionMessage: {},
          messageContextInfo: {},
        },
        { deviceSentMessage: { destinationJid: 'x', message: {} } },
        null,
      ])
        expect(normalizeWhatsappWebhook(syncMessage(message))).toEqual([]);
    });

    it('messageType unknown sem conteúdo legível é descartado, mas tipo real fica como other', () => {
      expect(
        normalizeWhatsappWebhook(syncMessage({ pollUpdateMessage: {} })),
      ).toEqual([]);
      const [kept] = normalizeWhatsappWebhook(
        syncMessage({ pollUpdateMessage: { vote: {} } }, 'pollUpdateMessage'),
      );
      expect(kept).toMatchObject({
        type: 'message',
        message: { kind: 'other', body: '' },
      });
    });

    it('desembrulha deviceSent, ephemeral, viewOnce e editedMessage', () => {
      for (const message of [
        { deviceSentMessage: { message: { conversation: 'oi' } } },
        { ephemeralMessage: { message: { conversation: 'oi' } } },
        { viewOnceMessageV2: { message: { conversation: 'oi' } } },
        {
          ephemeralMessage: {
            message: {
              deviceSentMessage: { message: { conversation: 'oi' } },
            },
          },
        },
        { editedMessage: { message: { conversation: 'oi' } } },
      ]) {
        const [event] = normalizeWhatsappWebhook(
          syncMessage(message, 'conversation'),
        );
        expect(event).toMatchObject({
          type: 'message',
          message: { kind: 'text', body: 'oi' },
        });
      }
      const [image] = normalizeWhatsappWebhook(
        syncMessage(
          { viewOnceMessage: { message: { imageMessage: { caption: 'c' } } } },
          'imageMessage',
        ),
      );
      expect(image).toMatchObject({
        message: { kind: 'image', body: 'c' },
      });
    });

    const group = '5511930850543-1605750102@g.us';
    const groupKey = (key: Record<string, unknown>) =>
      upsert({
        key: { id: 'G1', fromMe: false, ...key },
        pushName: 'Bia',
        message: { conversation: 'fala galera' },
        messageType: 'conversation',
        messageTimestamp: 1797867930,
      });

    it('grupo com remoteJid @g.us e remoteLid de telefone continua grupo', () => {
      const [event] = normalizeWhatsappWebhook(
        groupKey({
          remoteJid: group,
          remoteLid: '5531988887777@s.whatsapp.net',
          participant: '556181597610@s.whatsapp.net',
          participantLid: '81540155478157@lid',
          addressingMode: 'lid',
        }),
      );
      expect(event).toMatchObject({
        message: {
          jid: group,
          isGroup: true,
          senderJid: '556181597610@s.whatsapp.net',
        },
      });
    });

    it('grupo com remoteJid @lid e remoteLid @g.us vira o grupo', () => {
      const [event] = normalizeWhatsappWebhook(
        groupKey({
          remoteJid: '999@lid',
          remoteLid: group,
          participant: '81540155478157@lid',
          participantAlt: '556181597610@s.whatsapp.net',
        }),
      );
      expect(event).toMatchObject({
        message: {
          jid: group,
          isGroup: true,
          senderJid: '556181597610@s.whatsapp.net',
        },
      });
    });

    it('status, edição e exclusão de grupo mantêm o JID do grupo', () => {
      const alt = '5531988887777@s.whatsapp.net';
      expect(
        normalizeWhatsappWebhook({
          event: 'messages.update',
          data: {
            keyId: 'G1',
            remoteJid: group,
            remoteLid: alt,
            status: 'READ',
          },
        }),
      ).toEqual([{ type: 'status', jid: group, id: 'G1', status: 'read' }]);
      expect(
        normalizeWhatsappWebhook({
          event: 'messages.delete',
          data: { id: 'G1', remoteJid: '1@lid', remoteLid: group },
        }),
      ).toEqual([{ type: 'delete', jid: group, id: 'G1' }]);
      const [edit] = normalizeWhatsappWebhook({
        event: 'messages.edited',
        data: {
          key: { id: 'G1', remoteJid: group, remoteLid: alt },
          editedMessage: { message: { conversation: 'novo' } },
          messageTimestamp: 1797867930,
        },
      });
      expect(edit).toMatchObject({ type: 'edit', jid: group, body: 'novo' });
    });

    it('mensagem minha não leva o pushName do dono', () => {
      const [event] = normalizeWhatsappWebhook(
        upsert({
          ...textMessage,
          key: { ...textMessage.key, fromMe: true, id: 'ME1' },
          pushName: 'Dono',
        }),
      );
      expect(event).toMatchObject({
        message: { fromMe: true, senderName: null, senderJid: null },
      });
    });

    it('contacts.upsert aceita variantes e prefere o nome salvo', () => {
      const jid = '556181597610@s.whatsapp.net';
      const run = (item: Record<string, unknown>) =>
        normalizeWhatsappWebhook({ event: 'contacts.upsert', data: [item] });
      expect(
        run({ id: jid, name: 'Bia Salva', notify: 'Bia Pública' }),
      ).toEqual([{ type: 'contact', jid, name: 'Bia Salva', source: 'saved' }]);
      expect(
        run({ remoteJid: jid, fullName: 'Beatriz Silva', pushName: 'B' }),
      ).toEqual([
        { type: 'contact', jid, name: 'Beatriz Silva', source: 'saved' },
      ]);
      expect(run({ remoteJid: jid, firstName: 'Bia', lastName: 'S' })).toEqual([
        { type: 'contact', jid, name: 'Bia S', source: 'saved' },
      ]);
      expect(run({ id: jid, notify: 'Bia Pública' })).toEqual([
        { type: 'contact', jid, name: 'Bia Pública', source: 'push' },
      ]);
      expect(
        run({ remoteJid: '81540155478157@lid', remoteLid: jid, pushName: 'B' }),
      ).toEqual([{ type: 'contact', jid, name: 'B', source: 'push' }]);
      expect(run({ remoteJid: group, name: 'Grupo' })).toEqual([]);
    });
  });
});
