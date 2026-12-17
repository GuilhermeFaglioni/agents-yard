import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { TaskBoard } from '../components/TaskBoard';
import { Harness, T } from '../testShell';
import { ChannelEmpty } from './ChannelPage';

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

describe('GUI-27: estados vazios que ensinam o fluxo', () => {
  it('A11: canal vazio explica menção, tarefa e aprovação', () => {
    render(
      <Harness shell={false}>
        <ChannelEmpty name="geral" onNewTask={() => {}} />
      </Harness>,
    );
    const how = screen.getByRole('list', { name: T('channelHowTitle') });
    for (const key of [
      'channelHowMention',
      'channelHowTask',
      'channelHowApproval',
    ])
      expect(within(how).getByText(T(key))).toBeTruthy();
  });

  it('A11: quadro sem nenhuma tarefa (sem filtro) mostra o título e como uma tarefa termina, nas duas visões', () => {
    for (const view of ['status', 'assignee'] as const) {
      const r = render(
        <Harness shell={false}>
          <TaskBoard
            tasks={[]}
            view={view}
            emptyHint
            selectedId={null}
            onSelect={() => {}}
            isVerifying={() => false}
          />
        </Harness>,
      );
      expect(screen.getByText(T('tasksEmptyTitle'))).toBeTruthy();
      expect(screen.getByText(T('tasksEmptyHow'))).toBeTruthy();
      r.unmount();
    }
    // carregando: não mostra o estado vazio
    render(
      <Harness shell={false}>
        <TaskBoard
          tasks={[]}
          view="status"
          emptyHint
          loading
          selectedId={null}
          onSelect={() => {}}
          isVerifying={() => false}
        />
      </Harness>,
    );
    expect(screen.queryByText(T('tasksEmptyTitle'))).toBeNull();
    cleanup();
    // com filtro ativo (sem emptyHint) a lista vazia não diz que não há tarefas
    render(
      <Harness shell={false}>
        <TaskBoard
          tasks={[]}
          view="status"
          selectedId={null}
          onSelect={() => {}}
          isVerifying={() => false}
        />
      </Harness>,
    );
    expect(screen.queryByText(T('tasksEmptyTitle'))).toBeNull();
  });
});
