import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi, TaskInput } from '../chat/api';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { TasksView } from './TasksPage';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const base = () => createFakeChat().api;
const view = (
  api: ChatApi,
  over: Partial<Parameters<typeof TasksView>[0]> = {},
) =>
  render(
    <Harness>
      <TasksView
        api={api}
        orgId="o1"
        memberId="m1"
        isOwner
        onOpen={() => {}}
        {...over}
      />
    </Harness>,
  );

describe('R1/A1: barra de filtros e quadro', () => {
  it('Minhas pendências, ↳ Subtarefas e responsável refazem a consulta com o filtro certo', async () => {
    const tasks = mock(async (_o: string, _f?: unknown) => base().tasks('o1'));
    const api = { ...base(), tasks } as ChatApi;
    view(api);
    await screen.findByText('Landing do site');
    expect(tasks.mock.calls.at(-1)?.[1]).toEqual({});
    fireEvent.click(screen.getByRole('tab', { name: T('tasksFilterMine') }));
    await waitFor(() =>
      expect(tasks.mock.calls.at(-1)?.[1]).toEqual({ mine: true }),
    );
    fireEvent.click(screen.getByRole('tab', { name: T('tasksTabAll') }));
    fireEvent.click(screen.getByRole('button', { name: T('tasksSubtasks') }));
    await waitFor(() =>
      expect(tasks.mock.calls.at(-1)?.[1]).toEqual({ includeSubtasks: true }),
    );
    fireEvent.change(screen.getByLabelText(T('tasksFilterAssignee')), {
      target: { value: 'team:tm1' },
    });
    await waitFor(() =>
      expect(tasks.mock.calls.at(-1)?.[1]).toEqual({
        includeSubtasks: true,
        assignee: { kind: 'team', id: 'tm1' },
      }),
    );
  });

  it('subtarefas só viram cartões com o filtro; o quadro troca para "por responsável"', async () => {
    view(base());
    await screen.findByText('Landing do site');
    expect(screen.queryByText('Layout mobile')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('tasksSubtasks') }));
    expect(await screen.findByText('Layout mobile')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: T('tasksViewAssignee') }));
    expect(screen.getByRole('region', { name: 'Time Dev' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Yardie' })).toBeTruthy();
  });

  it('clicar no cartão chama onOpen sem mudar o cartão; o painel mostra a tarefa', async () => {
    const onOpen = mock((_: string | undefined) => {});
    const api = base();
    const { rerender } = view(api, { onOpen });
    const card = (await screen.findByText('Landing do site')).closest(
      'button',
    ) as HTMLElement;
    const before = card.textContent;
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith('t1');
    expect(card.textContent).toBe(before);
    rerender(
      <Harness>
        <TasksView
          api={api}
          orgId="o1"
          memberId="m1"
          isOwner
          openId="t1"
          onOpen={onOpen}
        />
      </Harness>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Landing do site' }),
    ).toBeTruthy();
    expect(
      screen.getByText(T('taskSubtasksCount', { done: 1, total: 3 })),
    ).toBeTruthy();
    expect(
      document.querySelector('aside.ay-sidepanel .ay-panel-body'),
    ).not.toBeNull();
  });

  it('erro mostra "Tentar de novo"; carregando mostra skeleton', async () => {
    let fail = true;
    const tasks = mock(async () => {
      if (fail) throw new ApiError(500);
      return [];
    });
    view({ ...base(), tasks } as ChatApi);
    expect(document.querySelector('.ay-skel')).not.toBeNull();
    const retry = await screen.findByText(new RegExp(T('retry')));
    fail = false;
    fireEvent.click(retry);
    // GUI-27 A11: sem tarefas e sem filtro, o quadro explica o que é uma tarefa
    expect(await screen.findByText(T('tasksEmptyTitle'))).toBeTruthy();
  });
});

describe('R2/A2: modal Nova tarefa', () => {
  const nextStep = () =>
    fireEvent.click(screen.getByRole('button', { name: T('taskWizNext') }));
  const open = async (api: ChatApi) => {
    view(api);
    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp(T('taskNew')) }),
    );
    return screen.findByRole('dialog');
  };
  it('abre como diálogo centrado e fecha com Esc', async () => {
    const dlg = await open(base());
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('cria tarefa para um time, com subtarefa para uma pessoa', async () => {
    const createTask = mock(
      async (_o: string, i: TaskInput) => (await base().tasks('o1'))[0]!,
    );
    const api = { ...base(), createTask } as ChatApi;
    await open(api);
    fireEvent.change(screen.getByLabelText(T('taskTitle')), {
      target: { value: 'Migrar' },
    });
    fireEvent.change(screen.getByLabelText(T('taskCriterionN', { n: 1 })), {
      target: { value: 'ok' },
    });
    nextStep();
    await within(screen.getByRole('dialog')).findByRole('option', {
      name: 'Time Dev',
    });
    fireEvent.change(screen.getByLabelText(T('taskAssignTo')), {
      target: { value: 'team:tm1' },
    });
    fireEvent.click(screen.getByText(T('taskSubtaskAddRow')));
    fireEvent.change(screen.getByLabelText(T('taskSubtaskRow', { n: 1 })), {
      target: { value: 'Backup' },
    });
    fireEvent.change(
      screen.getByLabelText(T('taskSubtaskAssignee', { n: 1 })),
      { target: { value: 'member:m1' } },
    );
    nextStep();
    nextStep();
    fireEvent.submit(screen.getByRole('form', { hidden: true }));
    await waitFor(() => expect(createTask).toHaveBeenCalled());
    expect(createTask.mock.calls[0]?.[1]).toEqual({
      channelDisplay: 'hidden',
      title: 'Migrar',
      criteria: ['ok'],
      assignee: { kind: 'team', id: 'tm1' },
      subtasks: [{ title: 'Backup', assignee: { kind: 'member', id: 'm1' } }],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('cria tarefa para uma pessoa e mostra o erro do servidor', async () => {
    const createTask = mock(async () => {
      throw new ApiError(403, 'forbidden');
    });
    await open({ ...base(), createTask } as ChatApi);
    fireEvent.change(screen.getByLabelText(T('taskTitle')), {
      target: { value: 'X' },
    });
    fireEvent.change(screen.getByLabelText(T('taskCriterionN', { n: 1 })), {
      target: { value: 'c' },
    });
    nextStep();
    await within(screen.getByRole('dialog')).findByRole('option', {
      name: T('assigneeMe', { name: 'Ana' }),
    });
    fireEvent.change(screen.getByLabelText(T('taskAssignTo')), {
      target: { value: 'member:m1' },
    });
    nextStep();
    nextStep();
    fireEvent.submit(screen.getByRole('form', { hidden: true }));
    expect(await screen.findByText(T('taskErrForbidden'))).toBeTruthy();
    expect(
      (createTask.mock.calls[0] as unknown as [string, TaskInput])[1].assignee,
    ).toEqual({
      kind: 'member',
      id: 'm1',
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('painel: aba lembrada e ocultar', () => {
  it('abas Detalhes/Atividade em tablist; ✕ oculta o painel', async () => {
    view(base(), { openId: 't1' });
    const list = await screen.findByRole('tablist', { name: T('panelLabel') });
    expect(within(list).getAllByRole('tab')).toHaveLength(2);
    await act(async () => {
      fireEvent.click(
        within(document.querySelector('.ay-panel-h') as HTMLElement).getByRole(
          'button',
          { name: T('panelHide') },
        ),
      );
    });
    expect(document.querySelector('.ay-app')?.getAttribute('data-panel')).toBe(
      'false',
    );
  });
});
