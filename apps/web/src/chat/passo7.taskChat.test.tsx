import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { MessageList } from '../components/MessageList';
import { taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO } from './types';

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

const base: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const done: MessageDTO = {
  ...base,
  id: 'm2',
  body: 'Tarefa concluída: Revisar o README',
  createdAt: '2026-01-01T10:30:00.000Z',
  author: { kind: 'system' },
  taskId: 't1',
  taskRef: { id: 't1', status: 'done' },
};

const stateWith = (status: 'in_progress' | 'done' | 'blocked' | 'canceled') => {
  let s = channelReducer(emptyChannelState, {
    type: 'loaded',
    messages: [base, done],
    runs: [],
    steps: [],
    approvals: [],
    questions: [],
  });
  s = channelReducer(s, {
    type: 'tasksLoaded',
    // modo "só ao concluir": o card aparece na conclusão (taskRef)
    tasks: [taskFixture({ status, channelDisplay: 'done' })],
  });
  return s;
};

describe('cartão de conclusão (taskRef)', () => {
  it('a linha carrega taskRef e não vira balão de texto', () => {
    const rows = buildRows(stateWith('done'), [], 'pt-BR');
    const row = rows.find((r) => r.message.id === 'm2');
    expect(row?.taskRef).toEqual({ id: 't1', status: 'done' });
  });
  it.each([
    ['done', 'taskStatusDone'],
    ['blocked', 'taskStatusBlocked'],
    ['canceled', 'taskStatusCanceled'],
  ] as const)('%s desenha o cartão com o status do taskRef', (status, key) => {
    const s = stateWith('in_progress'); // tarefa em cache ainda "velha"
    const msg = { ...done, taskRef: { id: 't1', status } };
    const state = {
      ...s,
      messages: [base, msg].map((m) => ({ ...m, status: 'sent' as const })),
    };
    render(
      <Harness shell={false}>
        <MessageList
          state={state}
          agents={[]}
          lang="pt-BR"
          onRetry={() => {}}
          onNearTop={async () => false}
          onDecide={() => {}}
          onAnswer={() => {}}
        />
      </Harness>,
    );
    const card = screen.getByTestId('task-card');
    expect(card.getAttribute('data-status')).toBe(status);
    expect(within(card).getByText(T(key))).toBeTruthy();
    expect(screen.queryByText(/Tarefa concluída:/)).toBeNull();
  });
});

describe('cartão com Atividade', () => {
  it('MessageList entrega o slot de atividade ao cartão da tarefa', () => {
    render(
      <Harness shell={false}>
        <MessageList
          state={stateWith('in_progress')}
          agents={[]}
          lang="pt-BR"
          onRetry={() => {}}
          onNearTop={async () => false}
          onDecide={() => {}}
          onAnswer={() => {}}
          renderTaskActivity={(id) => <i data-testid="act">{id}</i>}
        />
      </Harness>,
    );
    expect(
      within(screen.getByTestId('task-card')).getByTestId('act').textContent,
    ).toBe('t1');
  });
});
