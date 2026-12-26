import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi, TaskInput, TaskPatch } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { DueTag } from './DueTag';
import { TaskBoard } from './TaskBoard';
import { TaskCard } from './TaskCard';
import { TaskForm } from './TaskForm';
import { TaskPanel } from './TaskPanel';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const H = 3_600_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const agents = [{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }];
const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });

const form = (over: Partial<Parameters<typeof TaskForm>[0]> = {}) =>
  render(
    <Harness shell={false}>
      <TaskForm inModal agents={agents} onClose={() => {}} {...over} />
    </Harness>,
  );
const fillBasics = () => {
  type(screen.getByLabelText(T('taskTitle')), 'Corrigir login');
  type(screen.getByLabelText(T('taskCriterionN', { n: 1 })), 'Funciona');
};

const nextStep = () =>
  fireEvent.click(screen.getByRole('button', { name: T('taskWizNext') }));
describe('A15 · prazo e lembrete no formulário da tarefa', () => {
  it('data, hora e lembrete: envia dueAt em ISO e o offset', async () => {
    const onSubmit = mock(async (_: TaskInput) => {});
    form({ onSubmit });
    fillBasics();
    nextStep();
    nextStep();
    type(screen.getByLabelText(T('taskDueDate')), '2026-11-30');
    type(screen.getByLabelText(T('taskDueTime')), '18:00');
    type(screen.getByLabelText(T('taskReminder')), '120');
    nextStep();
    fireEvent.click(screen.getByRole('button', { name: T('taskCreate') }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const input = onSubmit.mock.calls[0]?.[0] as TaskInput;
    expect(input.dueAt).toBe(new Date(2026, 10, 30, 18, 0).toISOString());
    expect(input.reminderOffsetMinutes).toBe(120);
  });
  it('sem data: não manda prazo nem lembrete; o lembrete fica desativado', async () => {
    const onSubmit = mock(async (_: TaskInput) => {});
    form({ onSubmit });
    fillBasics();
    nextStep();
    nextStep();
    expect(
      (screen.getByLabelText(T('taskReminder')) as HTMLSelectElement).disabled,
    ).toBe(true);
    nextStep();
    fireEvent.click(screen.getByRole('button', { name: T('taskCreate') }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    const input = onSubmit.mock.calls[0]?.[0] as TaskInput;
    expect('dueAt' in input).toBe(false);
    expect('reminderOffsetMinutes' in input).toBe(false);
  });
  it('explica o lembrete e o escalonamento', () => {
    form();
    fillBasics();
    nextStep();
    nextStep();
    expect(screen.getByText(T('taskDueHint'))).toBeTruthy();
  });
  it('edição: preenche o prazo salvo e persiste a mudança', async () => {
    const onSubmitEdit = mock(async (_: TaskPatch) => {});
    const dueAt = new Date(2026, 10, 30, 9, 30).toISOString();
    form({
      initial: {
        title: 'x',
        criteria: [{ id: 'c1', text: 'a' }],
        dueAt,
        reminderOffsetMinutes: 30,
      },
      onSubmitEdit,
    });
    expect(
      (screen.getByLabelText(T('taskDueDate')) as HTMLInputElement).value,
    ).toBe('2026-11-30');
    expect(
      (screen.getByLabelText(T('taskDueTime')) as HTMLInputElement).value,
    ).toBe('09:30');
    expect(
      (screen.getByLabelText(T('taskReminder')) as HTMLSelectElement).value,
    ).toBe('30');
    type(screen.getByLabelText(T('taskDueTime')), '10:00');
    fireEvent.click(screen.getByRole('button', { name: T('taskSave') }));
    await waitFor(() => expect(onSubmitEdit).toHaveBeenCalled());
    expect(onSubmitEdit.mock.calls[0]?.[0]).toMatchObject({
      dueAt: new Date(2026, 10, 30, 10, 0).toISOString(),
      reminderOffsetMinutes: 30,
    });
  });
  it('edição: limpar a data manda dueAt nulo', async () => {
    const onSubmitEdit = mock(async (_: TaskPatch) => {});
    form({
      initial: {
        title: 'x',
        criteria: [{ id: 'c1', text: 'a' }],
        dueAt: new Date(2026, 10, 30, 9, 30).toISOString(),
      },
      onSubmitEdit,
    });
    type(screen.getByLabelText(T('taskDueDate')), '');
    fireEvent.click(screen.getByRole('button', { name: T('taskSave') }));
    await waitFor(() => expect(onSubmitEdit).toHaveBeenCalled());
    expect(
      (onSubmitEdit.mock.calls[0]?.[0] as TaskPatch | undefined)?.dueAt,
    ).toBeNull();
  });
});

describe('A15 · selos de prazo', () => {
  it('vence em breve (âmbar) e atrasada (perigo); encerrada não mostra', () => {
    const { rerender } = render(
      <Harness shell={false}>
        <DueTag task={taskFixture({ dueAt: iso(H + 60_000) })} />
      </Harness>,
    );
    expect(
      screen.getByText(T('dueSoon', { n: 1, unit: T('dueUnit_h') })),
    ).toBeTruthy();
    expect(document.querySelector('.ay-tag.warn')).toBeTruthy();
    rerender(
      <Harness shell={false}>
        <DueTag task={taskFixture({ dueAt: iso(-3 * H - 60_000) })} />
      </Harness>,
    );
    expect(
      screen.getByText(T('dueOverdue', { n: 3, unit: T('dueUnit_h') })),
    ).toBeTruthy();
    expect(document.querySelector('.ay-tag.danger')).toBeTruthy();
    rerender(
      <Harness shell={false}>
        <DueTag task={taskFixture({ dueAt: iso(-H), status: 'done' })} />
      </Harness>,
    );
    expect(document.querySelector('.ay-tag')).toBeNull();
  });
  it('quadro, cartão da conversa e painel mostram o selo atrasada', async () => {
    const late = taskFixture({
      id: 'late',
      title: 'Atrasada',
      dueAt: iso(-2 * H),
      overdueAt: iso(-H),
    });
    render(
      <Harness shell={false}>
        <TaskBoard
          tasks={[late]}
          view="status"
          selectedId={null}
          onSelect={() => {}}
          isVerifying={() => false}
        />
      </Harness>,
    );
    expect(
      within(screen.getByTestId('board-card')).getByText(T('dueLate')),
    ).toBeTruthy();
    cleanup();
    render(
      <Harness shell={false}>
        <TaskCard task={late} />
      </Harness>,
    );
    expect(
      within(screen.getByTestId('task-card')).getByText(T('dueLate')),
    ).toBeTruthy();
  });
  it('o painel da tarefa tem a linha Prazo com o selo e a origem rotina', async () => {
    const base = createFakeChat().api;
    const api = {
      ...base,
      task: async () => ({
        task: taskFixture({
          dueAt: iso(2 * H),
          reminderOffsetMinutes: 60,
          originKind: 'routine',
        }),
        events: [],
      }),
    } as unknown as ChatApi;
    render(
      <Harness shell={false}>
        <TaskPanel
          api={api}
          orgId="o1"
          taskId="t1"
          view="details"
          memberId="m1"
          isOwner
          onOpenTask={() => {}}
        />
      </Harness>,
    );
    expect(await screen.findByText(T('taskDueRow'))).toBeTruthy();
    expect(
      screen.getByText(T('dueSoon', { n: 2, unit: T('dueUnit_h') })),
    ).toBeTruthy();
    expect(screen.getByText(T('taskDueReminderLine', { n: 60 }))).toBeTruthy();
    expect(screen.getByText(T('taskOriginRoutine'))).toBeTruthy();
  });
});
