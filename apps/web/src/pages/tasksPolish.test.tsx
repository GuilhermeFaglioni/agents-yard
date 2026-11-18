import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { TaskCard } from '../components/TaskCard';
import { taskFixture } from '../tasks/fixtures';
import { isWaitingSubtasks } from '../tasks/model';
import { Harness, T } from '../testShell';
import { TasksView } from './TasksPage';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const panelAttr = () =>
  document.querySelector('.ay-app')?.getAttribute('data-panel');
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

describe('painel fechado até escolher', () => {
  it('abre fechado sem tarefa, mesmo com preferência salva "aberto"', async () => {
    localStorage.setItem('ay-panel-open:u1', 'true');
    view(createFakeChat().api);
    await screen.findByText('Landing do site');
    expect(panelAttr()).toBe('false');
  });
  it('selecionar abre; fechar (✕) limpa a seleção', async () => {
    const onOpen = mock((_: string | undefined) => {});
    const api = createFakeChat().api;
    const { rerender } = view(api, { onOpen });
    fireEvent.click(
      (await screen.findByText('Landing do site')).closest(
        'button',
      ) as HTMLElement,
    );
    expect(panelAttr()).toBe('true');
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
    await act(async () => {
      fireEvent.click(
        within(document.querySelector('.ay-panel-h') as HTMLElement).getByRole(
          'button',
          { name: T('panelHide') },
        ),
      );
    });
    await waitFor(() => expect(onOpen).toHaveBeenLastCalledWith(undefined));
  });
  it('deep link com tarefa abre o painel mesmo com preferência fechada', async () => {
    localStorage.setItem('ay-panel-open:u1', 'false');
    view(createFakeChat().api, { openId: 't1' });
    await waitFor(() => expect(panelAttr()).toBe('true'));
  });
});

describe('limite de linhas e rolagem do quadro', () => {
  it('motivo do impedimento no cartão usa clamp de 2 linhas', () => {
    const { container } = render(
      <Harness>
        <TaskCard
          task={taskFixture({
            status: 'blocked',
            blocker: { reason: 'x'.repeat(500), needs: '', by: 'agent' },
          })}
        />
      </Harness>,
    );
    expect(container.querySelector('.ay-taskcard-blocker .ay-clamp2')).not.toBe(
      null,
    );
  });
  it('CSS: clamp e quadro rola na horizontal dentro da região', () => {
    const css = readFileSync(`${import.meta.dir}/../pages.css`, 'utf8');
    expect(css).toMatch(/\.ay-clamp2\s*{[^}]*-webkit-line-clamp:\s*2/);
    expect(css).toMatch(/\.ay-tk-reason\s*{[^}]*-webkit-line-clamp:\s*2/);
    expect(css).toMatch(/\.ay-board\s*{[^}]*overflow-y:\s*hidden/);
    expect(css).toMatch(/\.ay-colm\s*{[^}]*min-width:\s*0/);
  });
});

describe('aguardando subtarefas', () => {
  const sub = (status: 'open' | 'done') => ({
    id: 's1',
    title: 'Filha',
    status,
    assignee: taskFixture().assignee,
  });
  it('só vale in_progress + filha aberta + sem execução ativa', () => {
    const t = taskFixture({ subtasks: [sub('open')] });
    expect(isWaitingSubtasks(t, false)).toBe(true);
    expect(isWaitingSubtasks(t, true)).toBe(false);
    expect(isWaitingSubtasks({ ...t, status: 'open' }, false)).toBe(false);
    expect(
      isWaitingSubtasks(taskFixture({ subtasks: [sub('done')] }), false),
    ).toBe(false);
    expect(isWaitingSubtasks(taskFixture(), false)).toBe(false);
  });
  it('mostra selo no cartão e faixa no painel', async () => {
    const api = createFakeChat().api;
    const waiting = taskFixture({
      id: 'tw',
      title: 'Mãe esperando',
      subtasks: [sub('open')],
    });
    const wrapped = {
      ...api,
      tasks: async () => [waiting],
      task: async () => ({ task: waiting, events: [] }),
    } as unknown as ChatApi;
    view(wrapped, { openId: 'tw' });
    const card = (await screen.findAllByTestId('board-card'))[0] as HTMLElement;
    expect(within(card).getByText(T('taskWaitingSubtasks'))).toBeTruthy();
    expect(
      await screen.findByText(new RegExp(T('taskBannerWaitingSubtasks'))),
    ).toBeTruthy();
  });
});
