import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi, TaskInput, TaskSubmission } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { TaskFeedContext } from '../tasks/feedContext';
import { taskFixture } from '../tasks/fixtures';
import type { TaskFeed } from '../tasks/taskFeed';
import { agentFixture } from '../team/fixtures';
import { Harness, T } from '../testShell';
import { TaskPanel } from './TaskPanel';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const fake = () => createFakeChat().api;
const panel = (
  api: ChatApi,
  taskId: string,
  over: Partial<Parameters<typeof TaskPanel>[0]> = {},
  feed: TaskFeed = {},
) =>
  render(
    <Harness shell={false}>
      <TaskFeedContext.Provider value={feed}>
        <TaskPanel
          api={api}
          orgId="o1"
          taskId={taskId}
          view="details"
          memberId="m1"
          isOwner
          onOpenTask={() => {}}
          {...over}
        />
      </TaskFeedContext.Provider>
    </Harness>,
  );

describe('A3: painel da tarefa', () => {
  it('subtarefa abre como tarefa; a filha mostra a trilha ← mãe', async () => {
    const onOpenTask = mock((_: string) => {});
    const { unmount } = panel(fake(), 't1', { onOpenTask });
    fireEvent.click(await screen.findByText('Otimizar imagens'));
    expect(onOpenTask).toHaveBeenCalledWith('t1b');
    unmount();
    panel(fake(), 't1b', { onOpenTask });
    fireEvent.click(
      await screen.findByText(
        T('taskBackToParent', { title: 'Landing do site' }),
      ),
    );
    expect(onOpenTask).toHaveBeenLastCalledWith('t1');
  });

  it('mãe vai para revisão com evidência em todos os critérios (modal)', async () => {
    const reviewTask = mock(
      async (_o: string, _t: string, _i: TaskSubmission) =>
        taskFixture({ status: 'in_review' }),
    );
    panel({ ...fake(), reviewTask } as ChatApi, 't1');
    fireEvent.click(await screen.findByText(T('taskReview')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    expect(
      await within(dlg).findByText(T('taskSubmitErrRequired')),
    ).toBeTruthy();
    expect(reviewTask).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByLabelText(T('taskSubmitSummary')), {
      target: { value: 'pronto' },
    });
    for (const c of [
      'Página responde em mobile',
      'Lighthouse ≥ 90',
      'PR aberto no GitHub',
    ])
      fireEvent.change(
        within(dlg).getByLabelText(
          T('taskSubmitEvidenceFor', { criterion: c }),
        ),
        { target: { value: `ev ${c}` } },
      );
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    await waitFor(() => expect(reviewTask).toHaveBeenCalled());
    expect(reviewTask.mock.calls[0]?.[2]).toEqual({
      summary: 'pronto',
      evidence: [
        { criterionId: 't1-c1', text: 'ev Página responde em mobile' },
        { criterionId: 't1-c2', text: 'ev Lighthouse ≥ 90' },
        { criterionId: 't1-c3', text: 'ev PR aberto no GitHub' },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('pessoa responsável conclui a própria tarefa; quem não é o responsável não vê "Concluir"', async () => {
    const completeTask = mock(
      async (_o: string, _t: string, _i: TaskSubmission) =>
        taskFixture({ status: 'done' }),
    );
    const api = { ...fake(), completeTask } as ChatApi;
    const { unmount } = panel(api, 't1');
    await screen.findByText(T('taskReview'));
    expect(screen.queryByText(T('taskComplete'))).toBeNull();
    unmount();
    panel(api, 't9');
    fireEvent.click(await screen.findByText(T('taskComplete')));
    const dlg = await screen.findByRole('dialog');
    expect(
      within(dlg).getByRole('heading', { name: T('taskSubmitCompleteTitle') }),
    ).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(T('taskSubmitSummary')), {
      target: { value: 'ok' },
    });
    for (const c of ['Planilha revisada', 'Aprovação registrada'])
      fireEvent.change(
        within(dlg).getByLabelText(
          T('taskSubmitEvidenceFor', { criterion: c }),
        ),
        { target: { value: 'feito' } },
      );
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    await waitFor(() => expect(completeTask).toHaveBeenCalled());
    expect(completeTask.mock.calls[0]?.[1]).toBe('t9');
  });

  it('erro do servidor na revisão aparece no modal', async () => {
    const { ApiError } = await import('../chat/api');
    panel(
      {
        ...fake(),
        reviewTask: async () => {
          throw new ApiError(403, 'forbidden');
        },
      } as ChatApi,
      't1',
    );
    fireEvent.click(await screen.findByText(T('taskReview')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('taskSubmitSummary')), {
      target: { value: 'x' },
    });
    for (const t of within(dlg).getAllByRole('textbox'))
      fireEvent.change(t, { target: { value: 'x' } });
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    expect(await within(dlg).findByText(T('taskErrForbidden'))).toBeTruthy();
  });

  it('cancelar pede confirmação num diálogo pequeno', async () => {
    const cancelTask = mock(async () => taskFixture({ status: 'canceled' }));
    panel({ ...fake(), cancelTask } as ChatApi, 't1');
    fireEvent.click(await screen.findByText(T('taskCancel')));
    const dlg = await screen.findByRole('alertdialog');
    expect(cancelTask).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByText(T('taskCancelConfirm')));
    await waitFor(() => expect(cancelTask).toHaveBeenCalled());
  });

  it('adicionar subtarefa cria uma tarefa filha da aberta', async () => {
    const createTask = mock(async (_o: string, _i: TaskInput) => taskFixture());
    panel({ ...fake(), createTask } as ChatApi, 't1');
    const input = await screen.findByLabelText(T('taskSubtaskAdd'));
    fireEvent.change(input, { target: { value: 'Revisar acessibilidade' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0]?.[1]).toMatchObject({
      title: 'Revisar acessibilidade',
      parentTaskId: 't1',
      assignee: { kind: 'agent', id: 'a3' },
    });
  });

  it('faixas: impedida, verificando e "com impedimento"', async () => {
    const { unmount } = panel(fake(), 't4');
    expect(await screen.findByText(`⚠ ${T('taskBannerBlocked')}`)).toBeTruthy();
    unmount();
    const verifying = agentFixture({
      id: 'a2',
      handle: 'revisor',
      activity: { state: 'working', taskId: 't3' },
    });
    const { unmount: u2 } = panel(fake(), 't3', { agents: [verifying] });
    expect(
      await screen.findByText(`⏳ ${T('taskBannerVerifying')}`),
    ).toBeTruthy();
    u2();
    const api = {
      ...fake(),
      task: async () => ({
        task: taskFixture({ status: 'in_progress', hasBlockedChild: true }),
        events: [],
      }),
    } as ChatApi;
    panel(api, 't1');
    expect(
      await screen.findByText(`⚠ ${T('taskBannerChildBlocked')}`),
    ).toBeTruthy();
  });

  it('origem tem "Ver conversa"; tarefa sem canal diz que foi criada em Tarefas', async () => {
    const onSeeConversation = mock((_: string) => {});
    const { unmount } = panel(fake(), 't1', { onSeeConversation });
    fireEvent.click(await screen.findByText(T('taskOriginSee')));
    expect(onSeeConversation).toHaveBeenCalledWith('c2');
    unmount();
    panel(fake(), 't9');
    expect(await screen.findByText(T('taskOriginNone'))).toBeTruthy();
  });

  it('tarefa de time mostra que o líder distribui', async () => {
    panel(fake(), 't8', {
      teams: [
        {
          id: 'tm1',
          kind: 'general' as const,
          envInstructions: '',
          repoUrl: null,
          baseBranch: null,
          gitCredentialCliId: null,
          name: 'Time Dev',
          description: '',
          avatar: null,
          leader: { id: 'a1', handle: 'yardie', name: 'Yardie' },
          members: [],
          activeTasks: 0,
        },
      ],
    });
    expect(
      await screen.findByText(T('taskAssigneeLeader', { name: 'Yardie' })),
    ).toBeTruthy();
  });
});

describe('R5: aba Atividade com eventos de execução (taskId)', () => {
  it('mostra o histórico, as mensagens do agente e a execução ao vivo', async () => {
    const feed: TaskFeed = {
      t1: {
        messages: [
          {
            id: 'mm1',
            channelId: '' as string,
            body: 'Rodando o build',
            hop: 0,
            createdAt: new Date().toISOString(),
            clientId: null,
            author: {
              kind: 'agent',
              id: 'a3',
              name: 'Renato Augusto',
              handle: 'teste',
              avatar: null,
            },
            runId: 'r1',
            taskId: 't1',
          },
        ],
        runs: {
          r1: {
            id: 'r1',
            agentId: 'a3',
            channelId: '',
            triggerMessageId: 'x',
            status: 'running',
            errorCode: null,
            taskId: 't1',
            reason: 'task',
          },
        },
      },
    };
    panel(
      fake(),
      't1',
      {
        view: 'activity',
        agents: [agentFixture({ id: 'a3', name: 'Renato Augusto' })],
      },
      feed,
    );
    expect(await screen.findByText(T('taskEvent_created'))).toBeTruthy();
    expect(screen.getByText('Rodando o build')).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp(T('taskActivityWorking', { name: 'Renato Augusto' })),
      ),
    ).toBeTruthy();
  });
});
