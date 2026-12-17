import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { normalizeTasksSearch, TasksView } from './TasksPage';

// docs/specs/passo-12/11-paleta-de-comandos.md (GUI-26, R10)

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

describe('Nova tarefa por parâmetro (A10)', () => {
  it('A10: /tasks?new=1 é aceito pela rota e abre o modal "Nova tarefa"; fechar avisa a página', async () => {
    expect(normalizeTasksSearch({ new: '1' })).toEqual({ new: '1' });
    expect(normalizeTasksSearch({ new: 1, task: 't1' })).toEqual({
      new: '1',
      task: 't1',
    });
    expect(normalizeTasksSearch({ new: 'x' })).toEqual({});
    const onCreatingDone = mock(() => {});
    render(
      <Harness>
        <TasksView
          api={createFakeChat().api}
          orgId="o1"
          memberId="m1"
          isOwner
          onOpen={() => {}}
          startCreating
          onCreatingDone={onCreatingDone}
        />
      </Harness>,
    );
    const dialog = await screen.findByRole('dialog', { name: T('taskNew') });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: T('taskNew') })).toBeNull();
    expect(onCreatingDone).toHaveBeenCalledTimes(1);
  });
});
