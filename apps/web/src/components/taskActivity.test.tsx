import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import type { StepDTO, TaskRunDTO } from '../chat/types';
import { taskRunsKey } from '../tasks/taskRuns';
import { Harness, T } from '../testShell';
import { TaskActivity } from './TaskActivity';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
];
const step = (runId: string, seq: number, summary: string): StepDTO => ({
  runId,
  channelId: 'c1',
  seq,
  kind: 'tool_call',
  toolUseId: `u${seq}`,
  name: 'Bash',
  summary,
  ok: null,
  createdAt: '2026-01-01T10:00:00.000Z',
});
const run = (id: string, over: Partial<TaskRunDTO> = {}): TaskRunDTO => ({
  id,
  agentId: 'a1',
  channelId: null,
  triggerMessageId: 'm1',
  status: 'done',
  errorCode: null,
  reason: 'task',
  taskId: 'root',
  parentRunId: null,
  task: null,
  updatedAt: '2026-01-01T10:00:00.000Z',
  steps: [],
  ...over,
});
const runs: TaskRunDTO[] = [
  run('r1', { steps: [step('r1', 1, 'npm test'), step('r1', 2, 'ls')] }),
  run('r2', { taskId: 'sub', agentId: 'a2', reason: 'verify' }),
  run('r3', { taskId: 'sub', reason: 'child_done' }),
];

function mount(
  data: () => TaskRunDTO[],
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  let calls = 0;
  const api = {
    taskRuns: async () => {
      calls++;
      return { rootTaskId: 'root', runs: data() };
    },
  } as unknown as ChatApi;
  render(
    <Harness qc={qc} shell={false}>
      <TaskActivity
        api={api}
        orgId="o1"
        taskId="root"
        agents={agents}
        titles={{ root: 'Landing', sub: 'Hero' }}
      />
    </Harness>,
  );
  return { qc, calls: () => calls };
}

describe('TaskActivity', () => {
  it('fechado por padrão: "Atividade · N execuções"', async () => {
    mount(() => runs);
    const sum = await screen.findByText(T('taskActivityCount', { count: 3 }));
    expect(sum.closest('details')?.hasAttribute('open')).toBe(false);
  });
  it('sem execuções não renderiza nada', async () => {
    const { calls } = mount(() => []);
    await waitFor(() => expect(calls()).toBe(1));
    expect(document.querySelector('.ay-activity-dd')).toBeNull();
  });
  it('aberto: agrupa por tarefa, com agente, papel e passos expansíveis', async () => {
    mount(() => runs);
    const sum = await screen.findByText(T('taskActivityCount', { count: 3 }));
    fireEvent.click(sum);
    expect(screen.getByText('Landing')).toBeTruthy();
    expect(screen.getByText(/Hero/)).toBeTruthy();
    expect(screen.getByText(T('taskRole_working'))).toBeTruthy();
    expect(screen.getByText(T('taskRole_verifying'))).toBeTruthy();
    expect(screen.getByText(T('taskRole_reviewing'))).toBeTruthy();
    expect(screen.getByText('Revisor')).toBeTruthy();
    expect(screen.getByText(T('stepsCount', { count: 2 }))).toBeTruthy();
  });
  it('atualiza ao vivo quando a consulta é invalidada', async () => {
    let data = runs;
    const { qc } = mount(() => data);
    fireEvent.click(
      await screen.findByText(T('taskActivityCount', { count: 3 })),
    );
    data = [
      ...runs,
      run('r4', { taskId: 'sub', reason: 'verify', status: 'running' }),
    ];
    await act(async () => {
      await qc.invalidateQueries({ queryKey: taskRunsKey('o1', 'root') });
    });
    expect(
      await screen.findByText(T('taskActivityCount', { count: 4 })),
    ).toBeTruthy();
  });
});
