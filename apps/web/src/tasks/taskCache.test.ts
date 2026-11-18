import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { TaskDTO, TaskEventDTO } from '../chat/types';
import { eventFixture, taskFixture } from './fixtures';
import {
  applyTaskEvent,
  pendingKey,
  taskDetailKey,
  tasksKey,
} from './taskCache';

type Detail = { task: TaskDTO; events: TaskEventDTO[] };

describe('R4: eventos de tarefa no cache', () => {
  it('task.updated atualiza a lista geral e o detalhe', () => {
    const qc = new QueryClient();
    qc.setQueryData(tasksKey('o1', {}), [taskFixture()]);
    qc.setQueryData<Detail>(taskDetailKey('o1', 't1'), {
      task: taskFixture(),
      events: [],
    });
    applyTaskEvent(
      qc,
      'o1',
      { type: 'task.updated', task: taskFixture({ status: 'done' }) },
      'm1',
    );
    expect(qc.getQueryData<TaskDTO[]>(tasksKey('o1', {}))?.[0]?.status).toBe(
      'done',
    );
    expect(
      qc.getQueryData<Detail>(taskDetailKey('o1', 't1'))?.task.status,
    ).toBe('done');
  });
  it('tarefa nova entra na lista; lista filtrada por canal ignora outro canal', () => {
    const qc = new QueryClient();
    qc.setQueryData(tasksKey('o1', {}), []);
    qc.setQueryData(tasksKey('o1', { channelId: 'c2' }), []);
    applyTaskEvent(
      qc,
      'o1',
      { type: 'task.updated', task: taskFixture() },
      'm1',
    );
    expect(qc.getQueryData<TaskDTO[]>(tasksKey('o1', {}))).toHaveLength(1);
    expect(
      qc.getQueryData<TaskDTO[]>(tasksKey('o1', { channelId: 'c2' })),
    ).toHaveLength(0);
  });
  it('"minhas pendências" ganha e perde a tarefa conforme status e criador', () => {
    const qc = new QueryClient();
    qc.setQueryData(pendingKey('o1'), []);
    const blocked = taskFixture({ status: 'blocked' });
    applyTaskEvent(qc, 'o1', { type: 'task.updated', task: blocked }, 'm1');
    expect(qc.getQueryData<TaskDTO[]>(pendingKey('o1'))).toHaveLength(1);
    applyTaskEvent(
      qc,
      'o1',
      { type: 'task.updated', task: { ...blocked, status: 'in_progress' } },
      'm1',
    );
    expect(qc.getQueryData<TaskDTO[]>(pendingKey('o1'))).toHaveLength(0);
    // criada por outra pessoa: não conta
    applyTaskEvent(
      qc,
      'o1',
      {
        type: 'task.updated',
        task: {
          ...blocked,
          createdBy: { kind: 'member', id: 'm9', name: 'Bia' },
        },
      },
      'm1',
    );
    expect(qc.getQueryData<TaskDTO[]>(pendingKey('o1'))).toHaveLength(0);
  });
  it('task.event acrescenta à linha do tempo (sem duplicar por seq)', () => {
    const qc = new QueryClient();
    qc.setQueryData<Detail>(taskDetailKey('o1', 't1'), {
      task: taskFixture(),
      events: [],
    });
    const event = eventFixture({ seq: 1, kind: 'started' });
    const ev = { type: 'task.event', taskId: 't1', event } as const;
    applyTaskEvent(qc, 'o1', ev, 'm1');
    applyTaskEvent(qc, 'o1', ev, 'm1');
    expect(qc.getQueryData<Detail>(taskDetailKey('o1', 't1'))?.events).toEqual([
      event,
    ]);
  });
});
