import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { Harness, T } from '../testShell';
import type { WhatsappApi, WhatsappMessageDTO } from '../whatsapp/types';
import { InboxView } from './InboxPage';
import { deadlineState, formatDuration } from './model';
import type {
  InboxApi,
  InboxItemDTO,
  InboxMetricsDTO,
  InboxNoteDTO,
} from './types';

// GUI-62 (docs/specs/whatsapp/05-caixa-de-atendimento.md, A11): tela da caixa de atendimento.
const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const NOW = Date.parse('2026-12-21T15:00:00.000Z');
const item = (
  over: Partial<InboxItemDTO> = {},
  inbox: Partial<InboxItemDTO['inbox']> = {},
): InboxItemDTO => ({
  id: 'c1',
  jid: '5531999990000@s.whatsapp.net',
  title: 'Ana Souza',
  isGroup: false,
  unreadCount: 1,
  lastMessageAt: '2026-12-21T14:40:00.000Z',
  lastMessagePreview: 'Pode mandar o orçamento?',
  ownerKind: 'none',
  ownerAgentId: null,
  agentAccess: 'none',
  isPrivate: false,
  ...over,
  inbox: {
    status: 'open',
    assignee: null,
    responseDueAt: '2026-12-21T14:50:00.000Z',
    overdue: true,
    tags: ['orçamento'],
    openedAt: '2026-12-21T14:40:00.000Z',
    firstResponseAt: null,
    resolvedAt: null,
    summary: null,
    noteCount: 0,
    ...inbox,
  },
});
const metrics: InboxMetricsDTO = {
  days: 7,
  firstResponseAvgMs: 12 * 60_000,
  firstResponseMedianMs: 8 * 60_000,
  responded: 5,
  resolved: 4,
  resolvedByAgent: 3,
  agentResolutionRate: 0.75,
  open: 2,
  waiting: 1,
  overdue: 1,
};
const message = (
  id: string,
  body: string,
  fromMe = false,
): WhatsappMessageDTO => ({
  id,
  conversationId: 'c1',
  providerMessageId: id,
  fromMe,
  senderJid: null,
  senderName: fromMe ? null : 'Ana',
  kind: 'text',
  body,
  status: null,
  sentAt: '2026-12-21T14:40:00.000Z',
  editedAt: null,
  deletedAt: null,
});
const note: InboxNoteDTO = {
  id: 'n1',
  conversationId: 'c1',
  memberId: 'm-owner',
  authorName: 'Guilherme',
  body: 'Cliente antigo',
  createdAt: '2026-12-21T14:45:00.000Z',
};

function inboxApi(over: Partial<InboxApi> = {}, isOwner = true): InboxApi {
  return {
    list: async (_o, filter) => ({
      items:
        filter === 'resolved'
          ? [
              item(
                { id: 'c9', title: 'Caio' },
                {
                  status: 'resolved',
                  overdue: false,
                  responseDueAt: null,
                  summary:
                    'Contato pediu: entrega\n2 mensagens · resolvida só pelo agente.',
                },
              ),
            ]
          : [
              item(),
              item(
                { id: 'c2', title: 'Bia', unreadCount: 0 },
                {
                  overdue: false,
                  responseDueAt: '2026-12-21T15:20:00.000Z',
                  assignee: { kind: 'agent', agentId: 'a1', name: 'Yardie' },
                  tags: [],
                },
              ),
            ],
      isOwner,
      memberId: isOwner ? 'm-owner' : 'm-ana',
      responseSlaMinutes: 30,
    }),
    metrics: async () => metrics,
    members: async () => [
      { id: 'm-owner', name: 'Guilherme', role: 'owner' },
      { id: 'm-ana', name: 'Ana Lima', role: 'member' },
    ],
    update: async (_o, id, patch) =>
      item(
        { id },
        {
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.tags ? { tags: patch.tags } : {}),
        },
      ),
    notes: async () => [note],
    addNote: async (_o, conversationId, body) => ({
      ...note,
      id: 'n2',
      conversationId,
      body,
    }),
    deleteNote: async () => {},
    setResponseSla: async () => {},
    ...over,
  };
}
const whatsapp = {
  messages: async () => ({
    conversation: item(),
    messages: [message('m1', 'Pode mandar o orçamento?')],
  }),
  outbox: async () => [],
  agents: async () => [{ id: 'a1', name: 'Yardie' }],
  mediaUrl: (_o: string, id: string) => `/media/${id}`,
  send: async () => ({}),
  sendMedia: async () => ({}),
  cancelOutbox: async () => {},
} as unknown as WhatsappApi;

const mount = (api: InboxApi) =>
  render(
    <Harness>
      <InboxView api={api} whatsapp={whatsapp} orgId="o1" now={() => NOW} />
    </Harness>,
  );

describe('caixa de atendimento · tela', () => {
  it('A11: a fila mostra métricas, contagens, atrasada e responsável', async () => {
    mount(inboxApi());
    const metricsBox = await screen.findByRole('region', {
      name: T('inboxMetrics', { days: 7 }),
    });
    expect(within(metricsBox).getByText('12 min')).toBeTruthy();
    expect(within(metricsBox).getByText('8 min')).toBeTruthy();
    expect(within(metricsBox).getByText('75%')).toBeTruthy();
    const tabs = screen.getByRole('tablist', { name: T('inboxFilters') });
    expect(
      within(tabs).getByRole('tab', {
        name: new RegExp(`^${T('inboxFilter_open')}\\s*2$`),
      }),
    ).toBeTruthy();
    const rows = within(
      await screen.findByRole('list', { name: T('inboxList') }),
    ).getAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]!).getByText(T('inboxOverdueBy', { time: '10 min' })),
    ).toBeTruthy();
    expect(within(rows[1]!).getByText('Yardie')).toBeTruthy();
    expect(
      within(rows[1]!).getByText(T('inboxDueIn', { time: '20 min' })),
    ).toBeTruthy();
  });

  it('A11: filtro resolvidas mostra o resumo ao abrir', async () => {
    const list = mock(inboxApi().list);
    mount(inboxApi({ list }));
    fireEvent.click(
      await screen.findByRole('tab', { name: T('inboxFilter_resolved') }),
    );
    await waitFor(() =>
      expect(list.mock.calls.some((c) => c[1] === 'resolved')).toBe(true),
    );
    fireEvent.click(await screen.findByText('Caio'));
    const summary = await screen.findByRole('heading', {
      name: T('inboxSummary'),
    });
    expect(summary.parentElement?.textContent).toContain(
      'Contato pediu: entrega',
    );
  });

  it('A11: estado, responsável, etiqueta e nota chamam as rotas certas', async () => {
    const update = mock(inboxApi().update);
    const addNote = mock(inboxApi().addNote);
    mount(inboxApi({ update, addNote }));
    fireEvent.click(await screen.findByText('Ana Souza'));
    expect(await screen.findByText('Cliente antigo')).toBeTruthy();
    expect(screen.getByText(T('inboxNotesHint'))).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: T('inboxStatus_waiting') }),
    );
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toMatchObject({ status: 'waiting' });

    const select = (await screen.findByLabelText(
      T('inboxAssignee'),
    )) as HTMLSelectElement;
    await waitFor(() =>
      expect(
        within(select).getByRole('option', { name: 'Ana Lima' }),
      ).toBeTruthy(),
    );
    fireEvent.change(select, { target: { value: 'member:m-ana' } });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]?.[2]).toMatchObject({
      assignee: { kind: 'member', memberId: 'm-ana' },
    });
    fireEvent.change(select, { target: { value: 'agent:a1' } });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(3));
    expect(update.mock.calls[2]?.[2]).toMatchObject({
      assignee: { kind: 'agent', agentId: 'a1' },
    });

    const tagInput = screen.getByLabelText(T('inboxTagAdd'));
    fireEvent.change(tagInput, { target: { value: 'vip' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(4));
    expect(update.mock.calls[3]?.[2]).toMatchObject({
      tags: ['orçamento', 'vip'],
    });

    const noteBox = screen.getByRole('textbox', { name: T('inboxNotes') });
    fireEvent.change(noteBox, { target: { value: 'Liguei para ela' } });
    fireEvent.click(screen.getByRole('button', { name: T('inboxNoteAdd') }));
    await waitFor(() => expect(addNote).toHaveBeenCalledTimes(1));
    expect(addNote.mock.calls[0]?.[2]).toBe('Liguei para ela');
  });

  it('A11: membro não dono vê o aviso, sem métricas e sem escolher responsável', async () => {
    const metricsCall = mock(inboxApi().metrics);
    mount(inboxApi({ metrics: metricsCall }, false));
    expect(await screen.findByText(T('inboxMemberHint'))).toBeTruthy();
    fireEvent.click(await screen.findByText('Ana Souza'));
    await screen.findByText('Cliente antigo');
    expect(
      screen.queryByRole('combobox', { name: T('inboxAssignee') }),
    ).toBeNull();
    expect(metricsCall).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: T('inboxNoteDelete') }),
    ).toBeNull();
  });

  it('prazo e duração legíveis', () => {
    expect(formatDuration(90 * 60_000)).toBe('1 h 30 min');
    expect(formatDuration(3 * 86_400_000)).toBe('3 d');
    expect(deadlineState('2026-12-21T14:50:00.000Z', NOW)).toEqual({
      overdue: true,
      label: '10 min',
    });
    expect(deadlineState(null, NOW)).toBeNull();
  });
});
