import { describe, expect, it } from 'bun:test';
import { createFakeWhatsappProvider } from './provider-fake';
import {
  createWhatsmiauProvider,
  WHATSAPP_WEBHOOK_EVENTS,
} from './provider-whatsmiau';

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};
function recorder(
  responses: Record<string, { status?: number; body: unknown }>,
) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({
      url,
      method,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const key = `${method} ${new URL(url).pathname}`;
    const res = responses[key] ?? {
      status: 404,
      body: { message: 'not found' },
    };
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

describe('whatsmiau provider', () => {
  it('A4: cria a instância com apikey, webhook e opções desligadas', async () => {
    const { calls, fetch } = recorder({
      'POST /v1/instance/create': { body: { id: 'ay-o1' } },
    });
    const provider = createWhatsmiauProvider({
      baseUrl: 'http://whatsmiau:8081/',
      apiKey: 'k1',
      fetch,
    });
    await provider.createInstance({
      instanceName: 'ay-o1',
      webhookUrl: 'http://server:3000/whatsapp/webhook/i1/tok',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://whatsmiau:8081/v1/instance/create');
    expect(calls[0]?.headers.apikey).toBe('k1');
    expect(calls[0]?.body).toEqual({
      instanceName: 'ay-o1',
      readMessages: false,
      alwaysOnline: false,
      rejectCall: false,
      groupsIgnore: false,
      syncFullHistory: false,
      webhook: {
        enabled: true,
        url: 'http://server:3000/whatsapp/webhook/i1/tok',
        base64: false,
        events: [...WHATSAPP_WEBHOOK_EVENTS],
      },
    });
    expect(WHATSAPP_WEBHOOK_EVENTS).toEqual([
      'MESSAGES_UPSERT',
      'MESSAGES_SET',
      'MESSAGES_UPDATE',
      'MESSAGES_EDITED',
      'MESSAGES_DELETE',
      'CONTACTS_UPSERT',
      'CONNECTION_UPDATE',
    ]);
  });

  it('A4: traduz QR, estado e logout', async () => {
    const { calls, fetch } = recorder({
      'GET /v1/instance/connect/ay-o1': {
        body: {
          connected: false,
          base64: 'data:image/png;base64,AAA',
          pairingCode: 'ABCD-1234',
          message: 'scan',
        },
      },
      'GET /v1/instance/connectionState/ay-o1': {
        body: { id: 'ay-o1', state: 'qr-code' },
      },
      'DELETE /v1/instance/logout/ay-o1': { body: { message: 'ok' } },
    });
    const provider = createWhatsmiauProvider({
      baseUrl: 'http://whatsmiau:8081',
      apiKey: 'k1',
      fetch,
    });
    expect(await provider.connect('ay-o1')).toEqual({
      connected: false,
      qr: 'data:image/png;base64,AAA',
      pairingCode: 'ABCD-1234',
    });
    expect(await provider.status('ay-o1')).toBe('connecting');
    await provider.logout('ay-o1');
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /v1/instance/connect/ay-o1',
      'GET /v1/instance/connectionState/ay-o1',
      'DELETE /v1/instance/logout/ay-o1',
    ]);
  });

  it('A4: estados do whatsmiau viram os do domínio', async () => {
    for (const [state, expected] of [
      ['open', 'connected'],
      ['connecting', 'connecting'],
      ['qr-code', 'connecting'],
      ['closed', 'disconnected'],
      ['???', 'disconnected'],
    ] as const) {
      const { fetch } = recorder({
        'GET /v1/instance/connectionState/x': { body: { state } },
      });
      expect(
        await createWhatsmiauProvider({
          baseUrl: 'http://w',
          apiKey: 'k',
          fetch,
        }).status('x'),
      ).toBe(expected);
    }
    const { fetch } = recorder({
      'GET /v1/instance/connect/x': {
        body: { connected: true, message: 'instance already connected' },
      },
    });
    expect(
      await createWhatsmiauProvider({
        baseUrl: 'http://w',
        apiKey: 'k',
        fetch,
      }).connect('x'),
    ).toEqual({ connected: true });
  });

  it('A4: erro HTTP vira WhatsappProviderError sem vazar a chave', async () => {
    const { fetch } = recorder({
      'GET /v1/instance/connect/x': { status: 500, body: { message: 'boom' } },
    });
    const error = await createWhatsmiauProvider({
      baseUrl: 'http://w',
      apiKey: 'segredo',
      fetch,
    })
      .connect('x')
      .catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe('WhatsappProviderError');
    expect((error as Error).message).not.toContain('segredo');
  });
});

describe('fake provider', () => {
  it('A4: segue o mesmo contrato e conecta quando o teste manda', async () => {
    const fake = createFakeWhatsappProvider();
    await fake.createInstance({
      instanceName: 'ay-o1',
      webhookUrl: 'http://x/whatsapp/webhook/i1/t',
    });
    expect(fake.instances.get('ay-o1')?.webhookUrl).toBe(
      'http://x/whatsapp/webhook/i1/t',
    );
    expect(await fake.status('ay-o1')).toBe('connecting');
    expect(await fake.connect('ay-o1')).toMatchObject({
      connected: false,
      pairingCode: expect.any(String),
    });
    fake.setState('ay-o1', 'connected');
    expect(await fake.connect('ay-o1')).toEqual({ connected: true });
    await fake.logout('ay-o1');
    expect(await fake.status('ay-o1')).toBe('disconnected');
  });
});

// WhatsApp · fatia 2 · A1 (R4): envio de texto e confirmação de leitura no whatsmiau.
describe('whatsmiau provider · envio (GUI-54)', () => {
  it('A1: sendText manda number, text e delay e lê o id devolvido', async () => {
    const { calls, fetch } = recorder({
      'POST /v1/message/sendText/ay-x': {
        body: { key: { id: 'WAID1', remoteJid: '5511@s.whatsapp.net' } },
      },
      'POST /v1/chat/markMessageAsRead/ay-x': { body: { ok: true } },
    });
    const provider = createWhatsmiauProvider({
      baseUrl: 'http://wm:8081/',
      apiKey: 'k',
      fetch,
    });
    expect(
      await provider.sendText('ay-x', {
        jid: '5511@s.whatsapp.net',
        text: 'oi',
        delayMs: 1500,
      }),
    ).toEqual({ id: 'WAID1' });
    await provider.markRead('ay-x', {
      jid: '5511@s.whatsapp.net',
      ids: ['A', 'B'],
    });
    expect(
      calls.map((c) => [c.method, new URL(c.url).pathname, c.headers.apikey]),
    ).toEqual([
      ['POST', '/v1/message/sendText/ay-x', 'k'],
      ['POST', '/v1/chat/markMessageAsRead/ay-x', 'k'],
    ]);
    expect(calls[0]?.body).toEqual({
      number: '5511@s.whatsapp.net',
      text: 'oi',
      delay: 1500,
    });
    expect(calls[1]?.body).toEqual({
      readMessages: [
        { remoteJid: '5511@s.whatsapp.net', fromMe: false, id: 'A' },
        { remoteJid: '5511@s.whatsapp.net', fromMe: false, id: 'B' },
      ],
    });
  });

  it('A1: resposta sem id vira erro do provedor', async () => {
    const { fetch } = recorder({
      'POST /v1/message/sendText/ay-x': { body: { status: 'PENDING' } },
    });
    const provider = createWhatsmiauProvider({
      baseUrl: 'http://wm:8081',
      apiKey: 'k',
      fetch,
    });
    await expect(
      provider.sendText('ay-x', { jid: '1@s.whatsapp.net', text: 'oi' }),
    ).rejects.toThrow('did not return a message id');
  });

  it('grupos: fetchAllGroups e findGroupInfos, com parser tolerante', async () => {
    const { calls, fetch } = recorder({
      'GET /v1/group/fetchAllGroups/ay-x': {
        body: [
          { id: '120363@g.us', subject: ' Família ', size: 3 },
          { id: '1@g.us' },
          { id: '2@s.whatsapp.net', subject: 'nao grupo' },
          'lixo',
        ],
      },
      'GET /v1/group/findGroupInfos/ay-x': {
        body: { id: '120363@g.us', subject: 'Família' },
      },
    });
    const provider = createWhatsmiauProvider({
      baseUrl: 'http://w',
      apiKey: 'k',
      fetch,
    });
    expect(await provider.fetchGroups('ay-x')).toEqual([
      { jid: '120363@g.us', subject: 'Família' },
    ]);
    expect(await provider.groupInfo('ay-x', '120363@g.us')).toEqual({
      jid: '120363@g.us',
      subject: 'Família',
    });
    expect(new URL(calls[1]!.url).searchParams.get('groupJid')).toBe(
      '120363@g.us',
    );
    expect(await provider.groupInfo('ay-y', '9@g.us')).toBeNull();
  });
});
