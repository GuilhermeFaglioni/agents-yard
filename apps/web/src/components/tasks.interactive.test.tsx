import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import {
  ApiError,
  type ChatApi,
  type TaskInput,
  type TaskPatch,
} from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { emptyChannelState } from '../chat/reducer';
import type { MessageDTO } from '../chat/types';
import i18n from '../i18n';
import { TasksView } from '../pages/TasksPage';
import { eventFixture, taskFixture } from '../tasks/fixtures';
import { applyTaskEvent, pendingKey } from '../tasks/taskCache';
import { usePendingCount } from '../tasks/usePending';
import { MessageList } from './MessageList';
import { TaskForm } from './TaskForm';
import { TaskPanel, TaskPanelView } from './TaskPanel';

// react-dom decide os eventos ao ser importado: o RTL só pode carregar depois do DOM registrado.
const { act, cleanup, fireEvent, render, renderHook, waitFor, within } =
  await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
const wrap = (el: React.ReactElement, qc = new QueryClient()) => (
  <QueryClientProvider client={qc}>
    <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
  </QueryClientProvider>
);
const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
];
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submitForm = () =>
  fireEvent.submit(screen.getByRole('form', { hidden: true }));

describe('TaskForm: validação, submissão e erro', () => {
  it('vazio: mostra erros de título e critério e não envia', async () => {
    const onSubmit = mock(async (_: TaskInput) => {});
    render(
      wrap(
        <TaskForm
          channelId="c1"
          agents={agents}
          onSubmit={onSubmit}
          onClose={() => {}}
        />,
      ),
    );
    submitForm();
    expect(
      (await screen.findAllByRole('alert')).map((a) => a.textContent),
    ).toEqual(
      expect.arrayContaining([T('taskErrTitle'), T('taskErrCriteriaMin')]),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('descrição longa demais mostra o erro da descrição', async () => {
    render(
      wrap(
        <TaskForm
          channelId="c1"
          agents={agents}
          onSubmit={async () => {}}
          onClose={() => {}}
        />,
      ),
    );
    type(T('taskTitle'), 'x');
    type(T('taskCriterionN', { n: 1 }), 'c');
    type(T('taskDescription'), 'a'.repeat(20_001));
    submitForm();
    expect(
      (await screen.findAllByRole('alert')).map((a) => a.textContent),
    ).toContain(T('taskErrTooLong'));
  });

  it('envia com o primeiro agente como responsável padrão e fecha', async () => {
    const onSubmit = mock(async (_: TaskInput) => {});
    const onClose = mock(() => {});
    render(
      wrap(
        <TaskForm
          channelId="c1"
          agents={agents}
          initial={{ sourceMessageId: 'm1' }}
          onSubmit={onSubmit}
          onClose={onClose}
        />,
      ),
    );
    type(T('taskTitle'), '  Ajustar login ');
    type(T('taskCriterionN', { n: 1 }), 'passa');
    fireEvent.click(screen.getByText(T('taskCriterionAdd')));
    type(T('taskCriterionN', { n: 2 }), 'documentado');
    submitForm();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      channelId: 'c1',
      title: 'Ajustar login',
      criteria: ['passa', 'documentado'],
      assigneeAgentId: 'a1',
      sourceMessageId: 'm1',
    });
  });

  it('agentes que chegam depois da abertura: responsável vira o primeiro', async () => {
    const onSubmit = mock(async (_: TaskInput) => {});
    const props = { channelId: 'c1', onSubmit, onClose: () => {} };
    const { rerender } = render(wrap(<TaskForm {...props} agents={[]} />));
    expect(screen.getByText(T('taskNoAgents'))).toBeTruthy();
    expect(
      (screen.getByText(T('taskCreate')) as HTMLButtonElement).disabled,
    ).toBe(true);
    rerender(wrap(<TaskForm {...props} agents={agents} />));
    expect(screen.queryByText(T('taskNoAgents'))).toBeNull();
    type(T('taskTitle'), 'x');
    type(T('taskCriterionN', { n: 1 }), 'c');
    submitForm();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0].assigneeAgentId).toBe('a1');
  });

  it('erro do servidor aparece e o formulário continua aberto', async () => {
    const onClose = mock(() => {});
    render(
      wrap(
        <TaskForm
          channelId="c1"
          agents={agents}
          onSubmit={async () => {
            throw new ApiError(400, 'agent_not_in_channel');
          }}
          onClose={onClose}
        />,
      ),
    );
    type(T('taskTitle'), 'x');
    type(T('taskCriterionN', { n: 1 }), 'c');
    submitForm();
    expect(await screen.findByText(T('taskErrAgentNotInChannel'))).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('modo edição: critérios com id preservado, novos sem id, removidos somem', async () => {
    const onSubmitEdit = mock(async (_: unknown) => {});
    render(
      wrap(
        <TaskForm
          channelId="c1"
          agents={[]}
          initial={{
            title: 'T',
            description: 'D',
            criteria: [
              { id: 'c1', text: 'um' },
              { id: 'c2', text: 'dois' },
            ],
          }}
          onSubmitEdit={onSubmitEdit}
          onClose={() => {}}
        />,
      ),
    );
    expect(screen.queryByText(T('taskAssignee'))).toBeNull();
    type(T('taskCriterionN', { n: 1 }), 'um editado');
    fireEvent.click(screen.getByLabelText(T('taskCriterionRemove', { n: 2 })));
    fireEvent.click(screen.getByText(T('taskCriterionAdd')));
    type(T('taskCriterionN', { n: 2 }), 'novo');
    submitForm();
    await waitFor(() => expect(onSubmitEdit).toHaveBeenCalled());
    expect(onSubmitEdit.mock.calls[0]?.[0]).toEqual({
      title: 'T',
      description: 'D',
      criteria: [{ id: 'c1', text: 'um editado' }, { text: 'novo' }],
    });
  });
});

describe('TaskPanelView: comentar e cancelar', () => {
  it('comentar em tarefa blocked envia o texto e limpa a caixa', async () => {
    const onComment = mock(async (_: string) => {});
    render(
      wrap(
        <TaskPanelView
          task={taskFixture({ status: 'blocked' })}
          events={[]}
          onComment={onComment}
          onCancel={() => {}}
        />,
      ),
    );
    const box = screen.getByLabelText(
      T('taskCommentBlocked'),
    ) as HTMLTextAreaElement;
    const send = screen.getByText(T('taskSendComment')) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(box, { target: { value: '  aqui o token ' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(onComment).toHaveBeenCalledWith('aqui o token'));
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('cancelar chama onCancel; Editar só com onEdit e tarefa aberta', () => {
    const onCancel = mock(() => {});
    const onEdit = mock(() => {});
    const { unmount } = render(
      wrap(
        <TaskPanelView
          task={taskFixture()}
          events={[]}
          onComment={() => {}}
          onCancel={onCancel}
          onEdit={onEdit}
        />,
      ),
    );
    fireEvent.click(screen.getByText(T('taskCancel')));
    expect(onCancel).toHaveBeenCalled();
    fireEvent.click(screen.getByText(T('taskEdit')));
    expect(onEdit).toHaveBeenCalled();
    unmount();
    render(
      wrap(
        <TaskPanelView
          task={taskFixture({ status: 'done' })}
          events={[]}
          onComment={() => {}}
          onCancel={() => {}}
          onEdit={onEdit}
        />,
      ),
    );
    expect(screen.queryByText(T('taskEdit'))).toBeNull();
  });
});

const apiWith = (over: Partial<ChatApi>): ChatApi => ({
  ...createFakeChat().api,
  ...over,
});

describe('TaskPanel §7: editar', () => {
  const detail = {
    task: taskFixture({ status: 'in_progress' }),
    events: [eventFixture({ seq: 1, kind: 'created' })],
  };
  it('criador vê Editar, salva com ids preservados e o painel mostra o novo texto', async () => {
    const updateTask = mock(async (_o: string, _t: string, p: TaskPatch) =>
      taskFixture({ title: p.title ?? '' }),
    );
    const api = apiWith({ task: async () => detail, updateTask });
    render(wrap(<TaskPanel api={api} orgId="o1" taskId="t1" memberId="m1" />));
    fireEvent.click(await screen.findByText(T('taskEdit')));
    expect(
      (screen.getByLabelText(T('taskTitle')) as HTMLInputElement).value,
    ).toBe('Revisar o README');
    type(T('taskTitle'), 'Novo título');
    submitForm();
    await waitFor(() => expect(updateTask).toHaveBeenCalled());
    expect(updateTask.mock.calls[0]?.[2]).toEqual({
      title: 'Novo título',
      description: 'Ver **links** quebrados',
      criteria: [
        { id: 'c1', text: 'Sem links quebrados' },
        { id: 'c2', text: 'Seção de instalação revisada' },
      ],
    });
    expect(await screen.findByText('Novo título')).toBeTruthy();
  });
  it('não-criador sem ser dono não vê Editar; dono vê', async () => {
    const api = apiWith({ task: async () => detail });
    const { unmount } = render(
      wrap(<TaskPanel api={api} orgId="o1" taskId="t1" memberId="outro" />),
    );
    await screen.findByText(T('taskCancel'));
    expect(screen.queryByText(T('taskEdit'))).toBeNull();
    unmount();
    render(
      wrap(
        <TaskPanel api={api} orgId="o1" taskId="t1" memberId="outro" isOwner />,
      ),
    );
    expect(await screen.findByText(T('taskEdit'))).toBeTruthy();
  });
  it('task_active e task_closed mostram o erro no formulário', async () => {
    for (const [code, key] of [
      ['task_active', 'taskErrActive'],
      ['task_closed', 'taskErrClosed'],
    ] as const) {
      const api = apiWith({
        task: async () => detail,
        updateTask: async () => {
          throw new ApiError(409, code);
        },
      });
      const { unmount } = render(
        wrap(<TaskPanel api={api} orgId="o1" taskId="t1" memberId="m1" />),
      );
      fireEvent.click(await screen.findByText(T('taskEdit')));
      submitForm();
      expect(await screen.findByText(T(key))).toBeTruthy();
      unmount();
    }
  });
});

describe('TasksView: abas e filtro', () => {
  it('aba "Minhas pendências" e filtro por canal refazem a consulta com o filtro', async () => {
    const tasks = mock(async (_o: string, _f?: unknown) => [taskFixture()]);
    const api = apiWith({
      tasks,
      channels: async () => [
        {
          id: 'c1',
          name: 'geral',
          topic: '',
          chiefAgentId: null,
          agentsAlwaysReply: false,
          createdAt: '',
        },
      ],
    });
    render(wrap(<TasksView api={api} orgId="o1" onOpen={() => {}} />));
    await screen.findByText('Revisar o README');
    expect(tasks.mock.calls.at(-1)?.[1]).toEqual({});
    fireEvent.click(screen.getByRole('tab', { name: T('tasksTabMine') }));
    await waitFor(() =>
      expect(tasks.mock.calls.at(-1)?.[1]).toEqual({ mine: true }),
    );
    expect(
      screen
        .getByRole('tab', { name: T('tasksTabMine') })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await screen.findByText('#geral');
    fireEvent.change(screen.getByLabelText(T('tasksFilterChannel')), {
      target: { value: 'c1' },
    });
    await waitFor(() =>
      expect(tasks.mock.calls.at(-1)?.[1]).toEqual({
        channelId: 'c1',
        mine: true,
      }),
    );
  });
});

describe('contador da barra lateral', () => {
  it('conta "minhas pendências" e acompanha eventos ao vivo', async () => {
    const qc = new QueryClient();
    const blocked = taskFixture({ status: 'blocked' });
    const api = apiWith({ tasks: async () => [blocked] });
    const { result } = renderHook(() => usePendingCount(api, 'o1'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    expect(result.current).toBe(0);
    await waitFor(() => expect(result.current).toBe(1));
    act(() => {
      applyTaskEvent(
        qc,
        'o1',
        {
          type: 'task.updated',
          task: taskFixture({
            id: 't2',
            status: 'in_review',
            createdBy: { kind: 'member', id: 'm1', name: 'Ana' },
            updatedAt: '2026-01-01T11:00:00.000Z',
          }),
        },
        'm1',
      );
    });
    await waitFor(() => expect(result.current).toBe(2));
    act(() => {
      applyTaskEvent(
        qc,
        'o1',
        {
          type: 'task.updated',
          task: {
            ...blocked,
            status: 'done',
            updatedAt: '2026-01-01T12:00:00.000Z',
          },
        },
        'm1',
      );
    });
    await waitFor(() => expect(result.current).toBe(1));
    expect(qc.getQueryData(pendingKey('o1'))).toBeDefined();
  });
});

describe('MessageList: âncora e "Transformar em tarefa"', () => {
  const person: MessageDTO = {
    id: 'm1',
    channelId: 'c1',
    body: 'faça isso',
    hop: 0,
    createdAt: '2026-01-01T10:00:00.000Z',
    clientId: null,
    author: { kind: 'member', id: 'u1', name: 'Gui' },
    runId: null,
  };
  const anchor: MessageDTO = {
    ...person,
    id: 'm2',
    body: 'Tarefa: Revisar',
    createdAt: '2026-01-01T10:00:01.000Z',
    author: { kind: 'system' },
    taskId: 't1',
  };
  const agentMsg: MessageDTO = {
    ...person,
    id: 'm3',
    body: 'feito',
    createdAt: '2026-01-01T10:00:05.000Z',
    runId: 'r1',
    author: {
      kind: 'agent',
      id: 'a2',
      name: 'Revisor',
      handle: 'revisor',
      avatar: null,
    },
  };
  const state = {
    ...emptyChannelState,
    tasks: { t1: taskFixture() },
    messages: [person, anchor, agentMsg].map((m) => ({
      ...m,
      status: 'sent' as const,
    })),
    runs: {
      r1: {
        id: 'r1',
        agentId: 'a2',
        channelId: 'c1',
        triggerMessageId: 'm2',
        status: 'done' as const,
        errorCode: null,
        reason: 'task' as const,
        taskId: 't1',
        delta: '',
      },
    },
  };
  const list = (onMakeTask = mock(() => {})) => {
    render(
      wrap(
        <MessageList
          state={state}
          agents={agents}
          lang="pt-BR"
          onRetry={() => {}}
          onNearTop={async () => false}
          onDecide={() => {}}
          onAnswer={() => {}}
          onMakeTask={onMakeTask}
        />,
      ),
    );
    return onMakeTask;
  };
  it('renderiza só o cartão da âncora, sem a linha "Sistema: Tarefa: …"', () => {
    list();
    expect(screen.queryByText(/Tarefa: Revisar$/)).toBeNull();
    expect(screen.getByText('Revisar o README')).toBeTruthy();
  });
  it('o menu ⋯ existe só na mensagem real (não no bloco de execução) e abre por teclado/clique', () => {
    const onMakeTask = list();
    const triggers = screen.getAllByLabelText(T('messageActions'));
    expect(triggers).toHaveLength(1);
    const trigger = triggers[0] as HTMLButtonElement;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menuitem')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('menuitem')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(
      screen.getByRole('menuitem', { name: T('taskFromMessage') }),
    );
    expect(onMakeTask).toHaveBeenCalledTimes(1);
    expect(
      (onMakeTask.mock.calls[0] as unknown as [{ id: string }])[0].id,
    ).toBe('m1');
  });
});
