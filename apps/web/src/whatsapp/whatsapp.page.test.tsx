import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { Harness, T } from '../testShell';
import { WhatsappDigestCard } from './DigestCard';
import { previewLabel } from './model';
import type {
  WhatsappApi,
  WhatsappConversationDTO,
  WhatsappDigestDTO,
  WhatsappMessageDTO,
} from './types';
import { WhatsappView } from './WhatsappPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const conversation = (
  over: Partial<WhatsappConversationDTO> = {},
): WhatsappConversationDTO => ({
  id: 'c1',
  jid: '5531999990000@s.whatsapp.net',
  title: 'Ana Souza',
  isGroup: false,
  unreadCount: 2,
  lastMessageAt: '2026-12-18T15:00:00.000Z',
  lastMessagePreview: 'Pode mandar o orçamento?',
  ownerKind: 'none',
  ownerAgentId: null,
  agentAccess: 'none',
  isPrivate: false,
  ...over,
});
const message = (
  id: string,
  over: Partial<WhatsappMessageDTO> = {},
): WhatsappMessageDTO => ({
  id,
  conversationId: 'c1',
  providerMessageId: id,
  fromMe: false,
  senderJid: '5531999990000@s.whatsapp.net',
  senderName: 'Ana',
  kind: 'text',
  body: `texto ${id}`,
  status: null,
  sentAt: '2026-12-18T15:00:00.000Z',
  editedAt: null,
  deletedAt: null,
  ...over,
});
const digestOf = (
  over: Partial<WhatsappDigestDTO> = {},
): WhatsappDigestDTO => ({
  date: '2026-12-18',
  timeZone: 'America/Sao_Paulo',
  digestHour: 20,
  ready: true,
  totals: { conversations: 1, received: 2, sent: 1, needsYou: 1 },
  conversations: [
    {
      id: 'c1',
      title: 'Ana Souza',
      isGroup: false,
      received: 2,
      sent: 1,
      unanswered: true,
      lastAt: '2026-12-18T15:00:00.000Z',
      attention: [
        {
          messageId: 'm9',
          reasons: ['quote'],
          preview: 'Pode mandar o orçamento?',
          at: '2026-12-18T15:00:00.000Z',
        },
      ],
    },
  ],
  ...over,
});
function api(over: Partial<WhatsappApi> = {}): WhatsappApi {
  return {
    status: async () => ({
      state: 'connected',
      phoneJid: '5531900001111@s.whatsapp.net',
      profileName: 'Guilherme',
    }),
    connect: async () => ({
      connected: false,
      qr: 'data:image/png;base64,AAAA',
      pairingCode: 'ABCD-1234',
    }),
    logout: async () => {},
    conversations: async () => [
      conversation(),
      conversation({
        id: 'c2',
        title: null,
        jid: '1203630@g.us',
        isGroup: true,
        unreadCount: 0,
        lastMessagePreview: '[image]',
      }),
    ],
    messages: async () => ({
      conversation: conversation(),
      messages: [
        message('m1', {
          fromMe: true,
          senderName: null,
          status: 'read',
          body: 'Oi Ana',
        }),
        message('m2', {
          editedAt: '2026-12-18T15:01:00.000Z',
          body: 'corrigida',
        }),
        message('m3', { deletedAt: '2026-12-18T15:02:00.000Z', body: '' }),
        message('m4', { kind: 'audio', body: '' }),
      ],
    }),
    markRead: async () => {},
    updateConversation: async (_o, id, patch) =>
      ({
        ...conversation({ id }),
        ...patch,
      }) as WhatsappConversationDTO,
    send: async (_o, conversationId, input) => ({
      id: 'x1',
      conversationId,
      kind: 'text',
      body: input.text,
      status: 'scheduled',
      origin: 'member',
      agentId: null,
      approvalId: null,
      scheduledAt: input.scheduledAt ?? '2026-12-18T15:00:00.000Z',
      sentAt: null,
      errorCode: null,
    }),
    outbox: async () => [],
    cancelOutbox: async () => {},
    agents: async () => [{ id: 'a1', name: 'Yardie' }],
    digest: async () => digestOf(),
    setDigestHour: async () => {},
    ...over,
  };
}
const mount = (value: WhatsappApi | undefined) =>
  render(
    <Harness>
      <WhatsappView api={value} orgId="o1" />
    </Harness>,
  );

describe('WhatsApp · fatia 1 · tela', () => {
  it('A9: servidor sem WhatsApp mostra como ligar', async () => {
    mount(
      api({
        status: async () => ({
          state: 'unconfigured',
          phoneJid: null,
          profileName: null,
        }),
      }),
    );
    expect(
      await screen.findByText(T('whatsappUnconfiguredTitle')),
    ).toBeTruthy();
    cleanup();
    mount(undefined);
    expect(
      await screen.findByText(T('whatsappUnconfiguredTitle')),
    ).toBeTruthy();
  });

  it('A9: sem instância, conectar mostra o QR code e o código de pareamento', async () => {
    const connect = mock(async () => ({
      connected: false as const,
      qr: 'data:image/png;base64,AAAA',
      pairingCode: 'ABCD-1234',
    }));
    mount(
      api({
        status: async () => ({
          state: 'none',
          phoneJid: null,
          profileName: null,
        }),
        connect,
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: T('whatsappConnect') }),
    );
    const qr = (await screen.findByRole('img', {
      name: T('whatsappQrAlt'),
    })) as HTMLImageElement;
    expect(qr.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByText('ABCD-1234')).toBeTruthy();
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('A9: conectado lista conversas com não lidas e abre o histórico com status, edição e exclusão', async () => {
    const markRead = mock(async () => {});
    const { container } = mount(api({ markRead }));
    expect(
      await screen.findByText(T('whatsappConnectedAs', { name: 'Guilherme' })),
    ).toBeTruthy();
    const list = await screen.findByRole('list', {
      name: T('whatsappConversations'),
    });
    expect(within(list).getByText('Ana Souza')).toBeTruthy();
    expect(within(list).getByText('Pode mandar o orçamento?')).toBeTruthy();
    expect(
      within(list).getByLabelText(T('whatsappUnread', { count: 2 })),
    ).toBeTruthy();
    expect(within(list).getByText(T('whatsappKind_image'))).toBeTruthy();
    expect(within(list).getByText(T('whatsappGroup'))).toBeTruthy();

    fireEvent.click(within(list).getByRole('button', { name: /Ana Souza/ }));
    expect(await screen.findByText('Oi Ana')).toBeTruthy();
    expect(screen.getByLabelText(T('whatsappStatus_read'))).toBeTruthy();
    expect(screen.getByText(T('whatsappEdited'))).toBeTruthy();
    expect(screen.getByText(T('whatsappDeleted'))).toBeTruthy();
    expect(screen.getByText(T('whatsappKind_audio'))).toBeTruthy();
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('o1', 'c1'));
    // No celular lista e conversa são telas separadas: o voltar fecha a conversa.
    expect(
      container.querySelector('.wa-layout')?.getAttribute('data-view'),
    ).toBe('thread');
    fireEvent.click(screen.getByRole('button', { name: T('whatsappBack') }));
    expect(
      container.querySelector('.wa-layout')?.getAttribute('data-view'),
    ).toBe('list');
  });

  it('A9: prévia de mídia vira rótulo traduzido', () => {
    expect(previewLabel('[image]', T)).toBe(T('whatsappKind_image'));
    expect(previewLabel('Olá', T)).toBe('Olá');
    expect(previewLabel(null, T)).toBe('');
  });
});

describe('WhatsApp · fatia 2 · tela (GUI-54)', () => {
  const open = async (value: WhatsappApi) => {
    mount(value);
    fireEvent.click(await screen.findByRole('button', { name: /Ana Souza/ }));
    return screen.findByRole('textbox', { name: T('whatsappMessage') });
  };

  it('A8: envia pelo botão e pelo Enter; texto vazio não envia', async () => {
    const send = mock(api().send);
    const box = await open(api({ send }));
    const button = screen.getByRole('button', { name: T('whatsappSend') });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: 'Oi Ana!' } });
    fireEvent.click(button);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[2]).toEqual({ text: 'Oi Ana!' });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
    fireEvent.change(box, { target: { value: 'segunda' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it('A8: agendar manda a data; limite atingido avisa', async () => {
    const send = mock(async () => {
      throw Object.assign(new Error('limit'), { code: 'rate_limited' });
    });
    const box = await open(api({ send }));
    fireEvent.click(
      screen.getByRole('button', { name: T('whatsappSchedule') }),
    );
    const when = screen.getByLabelText(T('whatsappScheduleAt'));
    const future = new Date(Date.now() + 86_400_000);
    const local = new Date(
      future.getTime() - future.getTimezoneOffset() * 60_000,
    )
      .toISOString()
      .slice(0, 16);
    fireEvent.change(when, { target: { value: local } });
    fireEvent.change(box, { target: { value: 'lembrete' } });
    fireEvent.click(
      screen.getByRole('button', { name: T('whatsappScheduleSend') }),
    );
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(
      (
        send.mock.calls[0] as unknown as [
          string,
          string,
          { scheduledAt?: string },
        ]
      )[2].scheduledAt,
    ).toMatch(/^\d{4}-/);
    expect(await screen.findByText(T('whatsappRateLimited'))).toBeTruthy();
  });

  it('A8: trocar dono e acesso, assumir e cancelar envio pendente', async () => {
    const updateConversation = mock(api().updateConversation);
    const cancelOutbox = mock(async () => {});
    await open(
      api({
        updateConversation,
        cancelOutbox,
        messages: async () => ({
          conversation: conversation({
            ownerKind: 'agent',
            ownerAgentId: 'a1',
            agentAccess: 'approval',
          }),
          messages: [],
        }),
        outbox: async () => [
          {
            id: 'x9',
            conversationId: 'c1',
            kind: 'text',
            body: 'resposta do agente',
            status: 'pending_approval',
            origin: 'agent',
            agentId: 'a1',
            approvalId: 'ap1',
            scheduledAt: '2026-12-18T15:00:00.000Z',
            sentAt: null,
            errorCode: null,
          },
        ],
      }),
    );
    expect(
      await screen.findByText(T('whatsappAgentAnswers', { name: 'Yardie' })),
    ).toBeTruthy();
    expect(
      screen.getByText(new RegExp(T('whatsappOutbox_pending_approval'))),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: T('whatsappCancelSend') }),
    );
    await waitFor(() => expect(cancelOutbox).toHaveBeenCalledWith('o1', 'x9'));
    fireEvent.change(screen.getByLabelText(T('whatsappAccess')), {
      target: { value: 'auto' },
    });
    await waitFor(() =>
      expect(updateConversation).toHaveBeenCalledWith('o1', 'c1', {
        agentAccess: 'auto',
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: T('whatsappTakeOver') }),
    );
    await waitFor(() =>
      expect(updateConversation).toHaveBeenCalledWith('o1', 'c1', {
        ownerKind: 'me',
      }),
    );
    fireEvent.change(screen.getByLabelText(T('whatsappOwner')), {
      target: { value: 'agent:a1' },
    });
    await waitFor(() =>
      expect(updateConversation).toHaveBeenCalledWith('o1', 'c1', {
        ownerKind: 'agent',
        ownerAgentId: 'a1',
      }),
    );
  });
});

describe('WhatsApp · fatia 3 · tela (GUI-55)', () => {
  it('A6: marca como privada, troca a hora do resumo e mostra o motivo na mensagem', async () => {
    const updateConversation = mock(api().updateConversation);
    const setDigestHour = mock(async () => {});
    mount(
      api({
        updateConversation,
        setDigestHour,
        messages: async () => ({
          conversation: conversation(),
          messages: [
            message('m1', {
              body: 'Quanto custa?',
              attention: ['question', 'quote'],
            }),
          ],
        }),
      }),
    );
    const hour = await screen.findByLabelText(T('whatsappDigestHour'));
    fireEvent.change(hour, { target: { value: '8' } });
    await waitFor(() => expect(setDigestHour).toHaveBeenCalledWith('o1', 8));
    fireEvent.click(await screen.findByRole('button', { name: /Ana Souza/ }));
    expect(await screen.findByText(T('whatsappAttention_quote'))).toBeTruthy();
    fireEvent.click(screen.getByLabelText(T('whatsappPrivate')));
    await waitFor(() =>
      expect(updateConversation).toHaveBeenCalledWith('o1', 'c1', {
        isPrivate: true,
      }),
    );
  });

  it('A6: cartão do "Meu dia" aparece pronto e some antes da hora', async () => {
    const onNavigate = mock(() => {});
    render(
      <Harness>
        <WhatsappDigestCard api={api()} orgId="o1" onNavigate={onNavigate} />
      </Harness>,
    );
    expect(await screen.findByText(T('whatsappDigestTitle'))).toBeTruthy();
    expect(screen.getByText(T('whatsappDigestUnanswered'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ana Souza' }));
    expect(onNavigate).toHaveBeenCalledWith('/whatsapp?c=c1');
    cleanup();
    render(
      <Harness>
        <WhatsappDigestCard
          api={api({ digest: async () => digestOf({ ready: false }) })}
          orgId="o1"
          onNavigate={onNavigate}
        />
      </Harness>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(T('whatsappDigestTitle'))).toBeNull();
  });
});
