import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { fetchApi } from '../chat/api';
import type { TaskRunDTO } from '../chat/types';
import { applyTaskNotification } from './taskNotice';
import {
  applyTaskRunsEvent,
  groupRuns,
  roleOfRun,
  taskRunsKey,
} from './taskRuns';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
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

describe('GET /tasks/:id/runs', () => {
  it('chama o endpoint da árvore e devolve rootTaskId + runs', async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ rootTaskId: 'root', runs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    expect(await fetchApi.taskRuns?.('o1', 'sub')).toEqual({
      rootTaskId: 'root',
      runs: [],
    });
    expect(urls).toEqual(['/api/orgs/o1/tasks/sub/runs']);
  });
});

describe('papel e agrupamento', () => {
  it('task=trabalhando, verify=verificando, child_*=revisando', () => {
    expect(roleOfRun(run('a', { reason: 'task' }))).toBe('working');
    expect(roleOfRun(run('b', { reason: 'verify' }))).toBe('verifying');
    expect(roleOfRun(run('c', { reason: 'child_done' }))).toBe('reviewing');
  });
  it('agrupa por tarefa: raiz primeiro, subtarefas na ordem de aparição', () => {
    const groups = groupRuns('root', [
      run('r1', { taskId: 'subB' }),
      run('r2', { taskId: 'root' }),
      run('r3', { taskId: 'subA' }),
      run('r4', { taskId: 'subB' }),
    ]);
    expect(groups.map((g) => [g.taskId, g.runs.map((r) => r.id)])).toEqual([
      ['root', ['r2']],
      ['subB', ['r1', 'r4']],
      ['subA', ['r3']],
    ]);
  });
});

describe('task.runs.updated', () => {
  it('invalida só as consultas da árvore (raiz ou subtarefa)', () => {
    const qc = new QueryClient();
    qc.setQueryData(taskRunsKey('o1', 'root'), {
      rootTaskId: 'root',
      runs: [],
    });
    qc.setQueryData(taskRunsKey('o1', 'sub'), { rootTaskId: 'root', runs: [] });
    qc.setQueryData(taskRunsKey('o1', 'other'), {
      rootTaskId: 'other',
      runs: [],
    });
    applyTaskRunsEvent(qc, 'o1', {
      type: 'task.runs.updated',
      rootTaskId: 'root',
      taskId: 'sub',
      runId: 'r1',
    });
    const stale = (id: string) =>
      qc.getQueryState(taskRunsKey('o1', id))?.isInvalidated;
    expect(stale('root')).toBe(true);
    expect(stale('sub')).toBe(true);
    expect(stale('other')).toBe(false);
  });
});

describe('notification de tarefa', () => {
  const seen: unknown[] = [];
  const notify = (n: unknown) => seen.push(n);
  it('notificações de tarefa viram aviso; dm é ignorada', () => {
    seen.length = 0;
    for (const kind of [
      'task_done',
      'task_blocked',
      'task_cancelled',
      'task_due',
      'task_overdue',
    ] as const)
      expect(
        applyTaskNotification({
          event: {
            type: 'notification',
            kind,
            channelId: 'c1',
            taskId: 't1',
            title: 'X',
          },
          notify,
        }),
      ).toBe(true);
    expect(
      applyTaskNotification({
        event: {
          type: 'notification',
          kind: 'dm',
          channelId: 'c1',
          from: { kind: 'member', id: 'm', name: 'A' },
          preview: 'oi',
        },
        notify,
      }),
    ).toBe(false);
    expect(seen).toEqual([
      { kind: 'task_done', taskId: 't1', title: 'X' },
      { kind: 'task_blocked', taskId: 't1', title: 'X' },
      { kind: 'task_cancelled', taskId: 't1', title: 'X' },
      { kind: 'task_due', taskId: 't1', title: 'X' },
      { kind: 'task_overdue', taskId: 't1', title: 'X' },
    ]);
  });
});
