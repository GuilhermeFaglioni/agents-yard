import { describe, expect, it } from 'bun:test';
import type { MessageDTO, RunDTO } from '../chat/types';
import { liveRunOf, type TaskFeed, trackTaskFeed } from './taskFeed';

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
  it('acompanha a execução e expõe a que está ativa', () => {
    let f: TaskFeed = {};
    f = trackTaskFeed(f, { type: 'run.updated', run: run() });
    expect(liveRunOf(f, 't1')?.id).toBe('r1');
    f = trackTaskFeed(f, { type: 'run.updated', run: run({ status: 'done' }) });
    expect(liveRunOf(f, 't1')).toBeUndefined();
    expect(f.t1?.runs.r1?.status).toBe('done');
  });
  it('run.updated sem taskId não entra', () => {
    const f: TaskFeed = {};
    expect(
      trackTaskFeed(f, { type: 'run.updated', run: run({ taskId: null }) }),
    ).toBe(f);
  });
});
