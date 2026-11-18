import { describe, expect, it } from 'bun:test';
import { taskFixture } from '../tasks/fixtures';
import type { ChatApi } from './api';
import { fetchApi } from './api';
import { createChannelStore } from './channelStore';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent } from './types';

const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
];
const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const person: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: t(0),
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const anchor: MessageDTO = {
  ...person,
  id: 'm2',
  body: 'Tarefa: Revisar o README',
  createdAt: t(1),
  author: { kind: 'system' },
  taskId: 't1',
};
const later: MessageDTO = {
  ...person,
  id: 'm9',
  body: 'depois',
  createdAt: t(40),
};
const run = (over: Partial<RunDTO>): RunDTO => ({
  id: 'r1',
  agentId: 'a2',
  channelId: 'c1',
  triggerMessageId: 'm2',
  status: 'running',
  errorCode: null,
  reason: 'task',
  taskId: 't1',
  ...over,
});
const apply = (...events: ServerEvent[]) =>
  events.reduce(
    (s, event) => channelReducer(s, { type: 'event', event }),
    emptyChannelState,
  );

describe('A2: task.updated no estado do canal', () => {
  it('guarda a tarefa e a atualiza ao vivo (status e motivo do impedimento)', () => {
    let s = apply({ type: 'task.updated', task: taskFixture() });
    expect(s.tasks.t1?.status).toBe('in_progress');
    s = channelReducer(s, {
      type: 'event',
      event: {
        type: 'task.updated',
        task: taskFixture({
          status: 'blocked',
          updatedAt: t(30),
          blocker: { reason: 'sem acesso', needs: 'token', by: 'agent' },
        }),
      },
    });
    expect(s.tasks.t1?.status).toBe('blocked');
    expect(s.tasks.t1?.blocker?.reason).toBe('sem acesso');
  });
  it('evento mais antigo não regride a tarefa', () => {
    const s = apply(
      {
        type: 'task.updated',
        task: taskFixture({ status: 'done', updatedAt: t(9) }),
      },
      {
        type: 'task.updated',
        task: taskFixture({ status: 'open', updatedAt: t(2) }),
      },
    );
    expect(s.tasks.t1?.status).toBe('done');
  });
  it('carga das tarefas do canal', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'tasksLoaded',
      tasks: [taskFixture(), taskFixture({ id: 't2' })],
    });
    expect(Object.keys(s.tasks)).toEqual(['t1', 't2']);
  });
});

describe('A4: cartão → blocos task/verify, ao vivo e na recarga', () => {
  const rowsOf = (s: ReturnType<typeof apply>) =>
    buildRows(s, agents, 'pt-BR').map((r) => r.key);
  const verify = run({
    id: 'r2',
    agentId: 'a1',
    reason: 'verify',
    // gatilho diferente da âncora: ainda assim fica junto do cartão
    triggerMessageId: 'm9',
  });
  const body = (id: string, at: number, runId: string): MessageDTO => ({
    ...person,
    id,
    createdAt: t(at),
    runId,
    body: `texto ${id}`,
    author: {
      kind: 'agent',
      id: runId === 'r1' ? 'a2' : 'a1',
      name: 'x',
      handle: 'x',
      avatar: null,
    },
  });
  it('âncora vira linha de cartão com taskId; blocos logo abaixo, antes da mensagem seguinte', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'message.created', message: anchor },
      { type: 'task.updated', task: taskFixture() },
      { type: 'run.updated', run: run({}) },
      { type: 'message.created', message: later },
      { type: 'message.created', message: body('m3', 20, 'r1') },
      { type: 'run.updated', run: verify },
      { type: 'message.created', message: body('m4', 30, 'r2') },
    );
    const rows = buildRows(s, agents, 'pt-BR');
    expect(rows.map((r) => r.key)).toEqual([
      'm1',
      'm2',
      'run:r1',
      'run:r2',
      'm9',
    ]);
    expect(rows[1]?.taskId).toBe('t1');
    expect(rows[2]?.badge).toEqual({ kind: 'task' });
    expect(rows[3]?.badge).toEqual({ kind: 'verify' });
  });
  it('ordem igual na recarga (sem ordem de chegada dos eventos)', () => {
    const live = apply(
      { type: 'message.created', message: person },
      { type: 'message.created', message: anchor },
      { type: 'run.updated', run: run({}) },
      { type: 'message.created', message: body('m3', 20, 'r1') },
      { type: 'run.updated', run: verify },
      { type: 'message.created', message: body('m4', 30, 'r2') },
      { type: 'message.created', message: later },
    );
    const reloaded = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        later,
        body('m4', 30, 'r2'),
        body('m3', 20, 'r1'),
        anchor,
        person,
      ],
      runs: [run({ status: 'done' }), { ...verify, status: 'done' }],
    });
    expect(rowsOf(reloaded)).toEqual(rowsOf(live));
  });
  it('nova tentativa (reprovação): cartão → task → verify → task → verify', () => {
    const r = (id: string, reason: 'task' | 'verify') =>
      run({
        id,
        reason,
        status: 'done',
        agentId: reason === 'task' ? 'a2' : 'a1',
      });
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        person,
        anchor,
        body('m3', 10, 'r1'),
        body('m4', 20, 'r2'),
        body('m5', 30, 'r3'),
        body('m6', 40, 'r4'),
      ],
      runs: [
        r('r1', 'task'),
        r('r2', 'verify'),
        r('r3', 'task'),
        r('r4', 'verify'),
      ],
    });
    expect(rowsOf(s)).toEqual([
      'm1',
      'm2',
      'run:r1',
      'run:r2',
      'run:r3',
      'run:r4',
    ]);
  });
});

describe('store: tarefas do canal', () => {
  it('carrega as tarefas ao iniciar e aplica task.updated do próprio canal', async () => {
    let emit: (e: ServerEvent) => void = () => {};
    const api = {
      messages: async () => ({ messages: [], runs: [] }),
      tasks: async () => [taskFixture()],
    } as unknown as ChatApi;
    const store = createChannelStore({
      api,
      realtime: {
        connect: (_o, h) => {
          emit = h.onEvent;
          return () => {};
        },
      },
      orgId: 'o1',
      channelId: 'c1',
      author: { kind: 'member', id: 'm1', name: 'Ana' },
    });
    store.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().tasks.t1?.status).toBe('in_progress');
    emit({
      type: 'task.updated',
      task: taskFixture({ status: 'in_review', updatedAt: t(5) }),
    });
    expect(store.getState().tasks.t1?.status).toBe('in_review');
    emit({
      type: 'task.updated',
      task: taskFixture({ id: 'x', channelId: 'outro', updatedAt: t(5) }),
    });
    expect(store.getState().tasks.x).toBeUndefined();
    store.stop();
  });
});

describe('cliente tipado de tarefas', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock = (body: unknown, status = 200) => {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, ...(init ? { init } : {}) });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  };
  it('lista com filtros na query', async () => {
    mock({ tasks: [taskFixture()] });
    const r = await fetchApi.tasks('o1', { channelId: 'c1', mine: true });
    expect(r).toHaveLength(1);
    expect(calls.at(-1)?.url).toBe('/api/orgs/o1/tasks?channelId=c1&mine=1');
  });
  it('detalhe, criar, comentar e cancelar', async () => {
    mock({ task: taskFixture(), events: [] });
    expect((await fetchApi.task('o1', 't1')).events).toEqual([]);
    expect(calls.at(-1)?.url).toBe('/api/orgs/o1/tasks/t1');
    mock({ task: taskFixture() }, 201);
    await fetchApi.createTask('o1', {
      originChannelId: 'c1',
      title: 'x',
      criteria: ['a'],
      assignee: { kind: 'agent', id: 'a2' },
    });
    expect(calls.at(-1)?.url).toBe('/api/orgs/o1/tasks');
    expect(JSON.parse(String(calls.at(-1)?.init?.body)).criteria).toEqual([
      'a',
    ]);
    mock({ task: taskFixture() });
    await fetchApi.commentTask('o1', 't1', 'oi');
    expect(calls.at(-1)?.url).toBe('/api/orgs/o1/tasks/t1/comments');
    expect(JSON.parse(String(calls.at(-1)?.init?.body))).toEqual({
      body: 'oi',
    });
    await fetchApi.cancelTask('o1', 't1');
    expect(calls.at(-1)?.url).toBe('/api/orgs/o1/tasks/t1/cancel');
  });
  it('erro do servidor carrega o código', async () => {
    mock({ error: { code: 'agent_not_in_channel' } }, 400);
    const err = await fetchApi
      .createTask('o1', {
        originChannelId: 'c1',
        title: 'x',
        criteria: ['a'],
        assignee: { kind: 'agent', id: 'z' },
      })
      .catch((e) => e);
    expect(err.code).toBe('agent_not_in_channel');
  });
});
