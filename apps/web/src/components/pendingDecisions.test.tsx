import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { MyDayDTO } from '../chat/types';
import { ChannelView } from '../pages/ChannelPage';
import { TaskFeedContext } from '../tasks/feedContext';
import { channelFixture } from '../team/fixtures';
import { applyDecisionEvent } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { whatsappKeys } from '../whatsapp/model';
import { TaskPanel } from './TaskPanel';

// Passo 15 · 08: docs/specs/passo-15/08-decisoes-visiveis.md.

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const yardie = { id: 'a1', name: 'Yardie', handle: 'yardie' };
const at = '2026-12-27T19:20:00.000Z';
type Approval = MyDayDTO['approvals'][number];
const approval = (over: Partial<Approval>): Approval => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: null,
  taskId: 't1',
  agent: yardie,
  title: 'Enviar WhatsApp para Lele',
  detail: 'Oi!',
  toolName: 'whatsapp_send_text',
  deciderScope: 'owner',
  validity: null,
  directory: '',
  reason: null,
  risk: 'low',
  status: 'pending',
  decidedBy: null,
  expiresAt: '2099-12-28T19:20:00.000Z',
  createdAt: at,
  ...over,
});
const question: MyDayDTO['blocked'][number] = {
  kind: 'question',
  id: 'q1',
  agent: yardie,
  channelId: null,
  taskId: 't1',
  question: {
    id: 'q1',
    runId: 'r1',
    agentId: 'a1',
    channelId: null,
    question: 'Posso confirmar o horário?',
    options: ['Sim', 'Não'],
    status: 'pending',
    answer: null,
    answeredBy: null,
    createdAt: at,
  } as never,
  createdAt: at,
};
const withDay = (day: Partial<MyDayDTO>, over: Partial<ChatApi> = {}) => {
  const state: MyDayDTO = {
    scope: 'team',
    goals: [],
    blocked: [],
    approvals: [],
    deliveries: [],
    ...day,
  };
  const chat = createFakeChat();
  const scopes: string[] = [];
  const api = {
    ...chat.api,
    channels: async () => [
      channelFixture({
        id: 'd1',
        name: 'dm',
        kind: 'dm',
        dmWith: { kind: 'agent', role: 'agent', ...yardie },
      }),
    ],
    messages: async () => ({ messages: [], runs: [] }),
    markRead: async () => {},
    myDay: async (_o: string, scope?: 'me' | 'team') => {
      scopes.push(scope ?? 'me');
      return structuredClone(state);
    },
    ...over,
  } as ChatApi;
  return { api, state, scopes, realtime: chat.realtime };
};
const dm = (
  s: ReturnType<typeof withDay>,
  onOpenTask: (id: string) => void = () => {},
) =>
  render(
    <Harness>
      <ChannelView
        api={s.api}
        realtime={s.realtime}
        orgId="o1"
        memberId="m1"
        isOwner
        userName="Ana"
        channelId="d1"
        onOpenTask={onOpenTask}
      />
    </Harness>,
  );
const panel = (
  s: ReturnType<typeof withDay>,
  view: 'details' | 'activity' = 'details',
) =>
  render(
    <Harness shell={false}>
      <TaskFeedContext.Provider value={{}}>
        <TaskPanel
          api={s.api}
          orgId="o1"
          taskId="t1"
          view={view}
          memberId="m1"
          isOwner
          onOpenTask={() => {}}
        />
      </TaskFeedContext.Provider>
    </Harness>,
  );

describe('decisões na DM do agente', () => {
  it('A1: mostra o pedido da tarefa sem canal, aprova e some; o resto não aparece', async () => {
    const s = withDay({
      approvals: [
        approval({}),
        approval({ id: 'ap2', title: 'Da própria DM', channelId: 'd1' }),
        approval({ id: 'ap3', title: 'De outro agente', agentId: 'a2' }),
      ],
    });
    const decideApproval = mock(async () => {
      s.state.approvals = [];
      return {} as never;
    });
    s.api.decideApproval = decideApproval;
    const onOpenTask = mock((_: string) => {});
    dm(s, onOpenTask);
    const box = await screen.findByRole('region', { name: T('pendingTitle') });
    expect(within(box).getByText('Enviar WhatsApp para Lele')).toBeTruthy();
    expect(within(box).queryByText('Da própria DM')).toBeNull();
    expect(within(box).queryByText('De outro agente')).toBeNull();
    // o dono decide pedidos de agentes de qualquer pessoa
    expect(s.scopes).toContain('team');
    fireEvent.click(
      within(box).getByRole('button', { name: T('pendingOpenTask') }),
    );
    expect(onOpenTask).toHaveBeenCalledWith('t1');
    fireEvent.click(within(box).getByRole('button', { name: T('approve') }));
    await waitFor(() =>
      expect(decideApproval).toHaveBeenCalledWith('o1', 'ap1', 'approve'),
    );
    await waitFor(() =>
      expect(screen.queryByText('Enviar WhatsApp para Lele')).toBeNull(),
    );
  });

  it('A1: falha ao decidir mostra o erro e mantém o pedido', async () => {
    const s = withDay({ approvals: [approval({})] });
    s.api.decideApproval = async () => {
      throw new ApiError(500, 'internal_error', 'x');
    };
    dm(s);
    fireEvent.click(await screen.findByRole('button', { name: T('approve') }));
    expect(await screen.findByText(T('actionFailed'))).toBeTruthy();
    expect(screen.getByText('Enviar WhatsApp para Lele')).toBeTruthy();
  });

  it('A2: pergunta da tarefa sem canal é respondida ali', async () => {
    const answerQuestion = mock(async () => ({}) as never);
    dm(withDay({ blocked: [question] }, { answerQuestion }));
    expect(await screen.findByText('Posso confirmar o horário?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sim' }));
    await waitFor(() => expect(answerQuestion).toHaveBeenCalled());
    expect((answerQuestion.mock.calls[0] as unknown[]).slice(0, 3)).toEqual([
      'o1',
      'q1',
      'Sim',
    ]);
  });
});

describe('decisões no painel da tarefa', () => {
  it('A3: aparece em Detalhes e em Atividade; a de outra tarefa não', async () => {
    const s = withDay({
      approvals: [
        approval({}),
        approval({ id: 'ap9', title: 'Outra tarefa', taskId: 't-outra' }),
      ],
    });
    for (const view of ['details', 'activity'] as const) {
      const r = panel(s, view);
      expect(await screen.findByText('Enviar WhatsApp para Lele')).toBeTruthy();
      expect(screen.getByRole('button', { name: T('approve') })).toBeTruthy();
      expect(screen.queryByText('Outra tarefa')).toBeNull();
      r.unmount();
    }
  });
});

describe('tempo real', () => {
  it('A8: approval.updated relê os envios do WhatsApp', () => {
    const qc = new QueryClient();
    const key = whatsappKeys.outbox('o1', 'c1');
    qc.setQueryData(key, []);
    applyDecisionEvent(qc, 'o1', { type: 'approval.updated' } as never);
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
