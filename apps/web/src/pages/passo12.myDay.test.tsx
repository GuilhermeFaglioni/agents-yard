import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { MyDayDTO, ServerEvent } from '../chat/types';
import i18n from '../i18n';
import { passo12myday } from '../i18n/passo12myday';
import { createAppRouter } from '../router';
import { Sidebar, type SidebarProps } from '../shell/Sidebar';
import { isMyDayEvent, useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { MyDayView } from './MyDayPage';

// Passo 12 · 13 (GUI-28): "Meu dia". Spec: docs/specs/passo-12/13-meu-dia.md.

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const alfa = { id: 'a1', name: 'Alfa', handle: 'alfa' };
const at = '2026-12-17T10:00:00.000Z';

const full = (): MyDayDTO => ({
  scope: 'me',
  goals: [
    {
      id: 'g1',
      agent: alfa,
      text: 'Publicar o site novo',
      progress: 60,
      updatedAt: at,
      risk: 'blocked',
    },
    {
      id: 'g2',
      agent: alfa,
      text: 'Responder os clientes em 1 h',
      progress: 20,
      updatedAt: at,
      risk: 'stalled',
    },
  ],
  blocked: [
    {
      kind: 'question',
      id: 'q1',
      agent: alfa,
      channelId: 'c1',
      taskId: null,
      question: {
        id: 'q1',
        runId: 'r1',
        agentId: 'a1',
        channelId: 'c1',
        question: 'Qual branch eu uso?',
        options: ['main', 'dev'],
        status: 'pending',
        answer: null,
        answeredBy: null,
        createdAt: at,
      },
      createdAt: at,
    },
    {
      kind: 'task',
      id: 't1',
      agent: alfa,
      title: 'Configurar o DNS',
      channelId: 'c1',
      blocker: {
        reason: 'Falta a chave do provedor',
        needs: 'A chave da API do DNS',
        code: null,
      },
      createdAt: at,
    },
    {
      kind: 'run_failed',
      id: 'r9',
      agent: alfa,
      channelId: 'c1',
      errorCode: 'brain_error',
      errorMessage: 'O modelo caiu',
      retryable: true,
      createdAt: at,
    },
  ],
  approvals: [
    {
      id: 'ap1',
      runId: 'r2',
      agentId: 'a1',
      channelId: 'c1',
      taskId: null,
      agent: alfa,
      title: 'Rodar comando',
      detail: 'rm -rf build',
      toolName: 'Bash',
      deciderScope: 'channel',
      validity: null,
      directory: '/srv/agents/alfa',
      reason: 'Comando fora do sandbox',
      risk: 'high',
      status: 'pending',
      decidedBy: null,
      expiresAt: '2026-12-18T10:00:00.000Z',
      createdAt: at,
    },
  ],
  deliveries: [
    {
      id: 't7',
      title: 'Landing publicada',
      agent: alfa,
      channelId: 'c1',
      completedAt: at,
    },
  ],
});

const empty = (): MyDayDTO => ({
  scope: 'me',
  goals: [],
  blocked: [],
  approvals: [],
  deliveries: [],
});

const apiWith = (over: Partial<ChatApi> = {}) =>
  ({ ...createFakeChat().api, ...over }) as ChatApi;

function Live({
  api,
  realtime,
}: {
  api: ChatApi;
  realtime: ReturnType<typeof createFakeChat>['realtime'];
}) {
  useTeamRealtime(realtime, 'o1');
  return (
    <MyDayView api={api} orgId="o1" isOwner={false} onNavigate={() => {}} />
  );
}

const view = (
  api: ChatApi,
  over: Partial<Parameters<typeof MyDayView>[0]> = {},
) =>
  render(
    <Harness>
      <MyDayView
        api={api}
        orgId="o1"
        isOwner={false}
        onNavigate={() => {}}
        {...over}
      />
    </Harness>,
  );

describe('Meu dia (GUI-28)', () => {
  it('A7: mostra as seções com os dados e o objetivo com progresso e risco rotulado', async () => {
    const myDay = mock(async (_o: string, _s?: string) => full());
    view(apiWith({ myDay }));
    expect(
      await screen.findByRole('region', { name: T('myDayNeedsTitle') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('region', { name: T('myDayGoalsTitle') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('region', { name: T('myDayDeliveriesTitle') }),
    ).toBeTruthy();
    expect(screen.getByText('Qual branch eu uso?')).toBeTruthy();
    expect(screen.getByText('Configurar o DNS')).toBeTruthy();
    expect(screen.getByText('Falta a chave do provedor')).toBeTruthy();
    expect(screen.getByText('O modelo caiu')).toBeTruthy();
    expect(screen.getByText('/srv/agents/alfa')).toBeTruthy();
    expect(screen.getByText('Landing publicada')).toBeTruthy();
    const bar = screen.getByRole('progressbar', {
      name: 'Publicar o site novo',
    });
    expect(bar.getAttribute('aria-valuenow')).toBe('60');
    expect(screen.getByText(T('myDayRiskBlocked'))).toBeTruthy();
    expect(screen.getByText(T('myDayRiskStalled'))).toBeTruthy();
    expect(screen.queryByText(T('myDayNothing'))).toBeNull();
    expect(myDay.mock.calls[0]).toEqual(['o1', 'me']);
  });

  it('A7: sem aprovação nem impedimento mostra "Nada precisa de você agora" e estados vazios', async () => {
    view(apiWith({ myDay: async () => empty() }));
    expect(await screen.findByText(T('myDayNothing'))).toBeTruthy();
    expect(screen.getByText(T('myDayGoalsEmpty'))).toBeTruthy();
    expect(screen.getByText(T('myDayDeliveriesEmpty'))).toBeTruthy();
  });

  it('A8: aprovar, responder a pergunta, tentar de novo e responder ao impedimento usam as APIs existentes', async () => {
    const myDay = mock(async (_o: string, _s?: string) => full());
    const decideApproval = mock(
      async (_o: string, _id: string, _d: string) => ({
        ...full().approvals[0],
        status: 'approved',
      }),
    );
    const answerQuestion = mock(
      async (_o: string, _id: string, _a: string) => ({
        ...(
          full().blocked[0] as Extract<
            MyDayDTO['blocked'][0],
            { kind: 'question' }
          >
        ).question,
      }),
    );
    const retryRun = mock(async (_o: string, _id: string) => ({
      run: { id: 'r9', status: 'queued' },
    }));
    const commentTask = mock(
      async (_o: string, _id: string, _b: string) => ({}),
    );
    view(
      apiWith({
        myDay,
        decideApproval,
        answerQuestion,
        retryRun,
        commentTask,
      } as unknown as Partial<ChatApi>),
    );
    await screen.findByText('Qual branch eu uso?');

    fireEvent.click(screen.getByRole('button', { name: T('approve') }));
    await waitFor(() =>
      expect(decideApproval.mock.calls[0]).toEqual(['o1', 'ap1', 'approve']),
    );
    await waitFor(() => expect(myDay.mock.calls.length).toBeGreaterThan(1));

    fireEvent.click(screen.getByRole('button', { name: 'main' }));
    await waitFor(() =>
      expect(answerQuestion.mock.calls[0]).toEqual(['o1', 'q1', 'main']),
    );

    fireEvent.click(screen.getByRole('button', { name: T('myDayRetry') }));
    await waitFor(() => expect(retryRun.mock.calls[0]).toEqual(['o1', 'r9']));

    fireEvent.change(screen.getByLabelText(T('myDayAnswerBlocker')), {
      target: { value: 'A chave está no cofre' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('myDayAnswerSend') }));
    await waitFor(() =>
      expect(commentTask.mock.calls[0]).toEqual([
        'o1',
        't1',
        'A chave está no cofre',
      ]),
    );
  });

  it('A9: eventos de tarefa, run, aprovação, pergunta e agente revalidam sem polling; outros não', async () => {
    const fake = createFakeChat();
    const myDay = mock(async (_o: string, _s?: string) => full());
    const api = { ...fake.api, myDay } as ChatApi;
    render(
      <Harness>
        <Live api={api} realtime={fake.realtime} />
      </Harness>,
    );
    await screen.findByText('Qual branch eu uso?');
    const before = myDay.mock.calls.length;
    fake.emit({
      type: 'approval.updated',
      approval: { ...full().approvals[0], status: 'approved' },
    } as ServerEvent);
    await waitFor(() => expect(myDay.mock.calls.length).toBe(before + 1));

    const relevant: Array<ServerEvent['type']> = [
      'task.updated',
      'run.updated',
      'approval.updated',
      'question.updated',
      'agent.updated',
      'agent.deleted',
      'agent.activity',
    ];
    for (const type of relevant)
      expect([type, isMyDayEvent({ type } as ServerEvent)]).toEqual([
        type,
        true,
      ]);
    for (const type of ['file.changed', 'run.delta', 'skill.updated'])
      expect([type, isMyDayEvent({ type } as ServerEvent)]).toEqual([
        type,
        false,
      ]);
  });

  it('A10: owner vê "Eu / Time" e trocar busca scope=team; membro não vê a troca', async () => {
    const myDay = mock(async (_o: string, scope?: 'me' | 'team') => ({
      ...full(),
      scope: scope ?? 'me',
    }));
    const { unmount } = view(apiWith({ myDay } as Partial<ChatApi>), {
      isOwner: true,
    });
    await screen.findByText('Qual branch eu uso?');
    const team = screen.getByRole('button', { name: T('myDayScopeTeam') });
    expect(team.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(team);
    await waitFor(() =>
      expect(myDay.mock.calls.at(-1)).toEqual(['o1', 'team']),
    );
    expect(team.getAttribute('aria-pressed')).toBe('true');
    unmount();

    view(apiWith({ myDay } as Partial<ChatApi>), { isOwner: false });
    await screen.findAllByText('Qual branch eu uso?');
    expect(
      screen.queryByRole('button', { name: T('myDayScopeTeam') }),
    ).toBeNull();
  });

  it('A11: a lateral tem "Meu dia" que leva a /my-day, a rota existe e os textos têm as duas línguas', () => {
    const onNavigate = mock((_: string) => {});
    const props = {
      userId: 'u1',
      userName: 'Ana',
      orgName: 'Org',
      channels: [],
      dms: [],
      agents: [],
      teams: [],
      presence: {},
      pendingTasks: 0,
      pathname: '/my-day',
      search: '',
      isOwner: false,
      rail: false,
      isMobile: false,
      theme: 'dark',
      onToggleRail: () => {},
      onToggleTheme: () => {},
      onNavigate,
      onOpenPalette: () => {},
      onNewChannel: () => {},
      onNewDm: () => {},
      onOpenAgentDm: () => {},
      onNewAgent: () => {},
      onNewTeam: () => {},
    } satisfies SidebarProps;
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar {...props} />
      </I18nextProvider>,
    );
    const link = screen.getByRole('link', { name: T('myDayNav') });
    expect(link.getAttribute('aria-current')).toBe('page');
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledWith('/my-day');

    const router = createAppRouter({
      getSession: async () => null,
      signIn: async () => false,
      api: {} as never,
      realtime: {} as never,
    });
    expect(Object.keys(router.routesById)).toContain('/app/my-day');

    const pt = Object.keys(passo12myday['pt-BR']).sort();
    const en = Object.keys(passo12myday['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo12myday[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
    expect(i18n.getFixedT('en-US')('myDayNothing')).toBe(
      passo12myday['en-US'].myDayNothing,
    );
  });
});
