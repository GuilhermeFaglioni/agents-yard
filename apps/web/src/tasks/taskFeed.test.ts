import { describe, expect, it } from 'bun:test';
import type { MessageDTO, RunDTO } from '../chat/types';
import {
  hydrateFeed,
  liveRunOf,
  type TaskFeed,
  trackTaskFeed,
} from './taskFeed';

const message = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: 'm1',
  channelId: '' as unknown as string, // o servidor entrega nulo
  body: 'Rodando o build',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
  runId: 'r1',
  taskId: 't1',
  ...over,
});
const run = (over: Partial<RunDTO> = {}): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: '',
  triggerMessageId: 'x',
  status: 'running',
  errorCode: null,
  taskId: 't1',
  reason: 'task',
  ...over,
});

describe('R5: atividade de execuções de tarefa (eventos com taskId)', () => {
  it('guarda mensagens da tarefa sem duplicar', () => {
    let f: TaskFeed = {};
    f = trackTaskFeed(f, { type: 'message.created', message: message() });
    f = trackTaskFeed(f, { type: 'message.created', message: message() });
    expect(f.t1?.messages).toHaveLength(1);
  });
  it('ignora mensagens sem taskId e eventos de outros tipos', () => {
    const f: TaskFeed = {};
    expect(
      trackTaskFeed(f, {
        type: 'message.created',
        message: message({ taskId: null }),
      }),
    ).toBe(f);
    expect(
      trackTaskFeed(f, {
        type: 'agent.activity',
        agentId: 'a1',
        activity: { state: 'idle' },
      }),
    ).toBe(f);
  });
  it('run.updated deixou de alimentar o feed (execuções vêm de GET /tasks/:id/runs)', () => {
    const f: TaskFeed = {};
    expect(trackTaskFeed(f, { type: 'run.updated', run: run() })).toBe(f);
  });
  it('expõe a execução ativa vinda do snapshot da tarefa', () => {
    const f = hydrateFeed({}, 't1', [], [run()]);
    expect(liveRunOf(f, 't1')?.id).toBe('r1');
    expect(
      liveRunOf(hydrateFeed({}, 't1', [], [run({ status: 'done' })]), 't1'),
    ).toBeUndefined();
  });
});
