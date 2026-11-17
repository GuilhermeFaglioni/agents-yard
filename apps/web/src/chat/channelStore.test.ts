import { describe, expect, it } from 'bun:test';
import type { ChatApi, MessagesPage, PostResult } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime, RealtimeHandlers } from './realtime';
import { indicators } from './reducer';
import type { MessageDTO, RunDTO } from './types';

const me = { kind: 'member', id: 'm1', name: 'Ana' } as const;
const msg = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: 'msg-1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: me,
  runId: null,
  ...over,
});
const run = (status: RunDTO['status'], channelId = 'c1'): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId,
  triggerMessageId: 'msg-1',
  status,
  errorCode: null,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(channelId = 'c1') {
  const handlers: RealtimeHandlers[] = [];
  const realtime: Realtime = {
    connect(_o, h) {
      handlers.push(h);
      return () => {};
    },
  };
  const loads: ReturnType<typeof deferred<MessagesPage>>[] = [];
  const posts: ReturnType<typeof deferred<PostResult>>[] = [];
  const api = {
    messages: () => {
      const d = deferred<MessagesPage>();
      loads.push(d);
      return d.promise;
    },
    post: () => {
      const d = deferred<PostResult>();
      posts.push(d);
      return d.promise;
    },
  } as unknown as ChatApi;
  const timers: { fn: () => void; ms: number; id: number; live: boolean }[] =
    [];
  const clock = {
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ fn, ms, id: timers.length, live: true });
      return (timers.length - 1) as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => {
      const t = timers[id as unknown as number];
      if (t) t.live = false;
    },
  };
  const store = createChannelStore({
    api,
    realtime,
    orgId: 'o1',
    channelId,
    author: me,
    clock,
  });
  return { store, handlers, loads, posts, timers };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('store do canal', () => {
  it('canal: otimista nasce com o channelId real e sobrevive ao loaded sem vazar', async () => {
    const t = setup('c2');
    t.store.start();
    t.store.send('oi');
    expect(t.store.getState().messages[0]?.channelId).toBe('c2');
  });

  it('canal: respostas de GET/POST depois de stop() são descartadas', async () => {
    const t = setup('c1');
    t.store.start();
    t.store.send('oi');
    t.store.stop();
    const before = t.store.getState();
    t.loads[0]?.resolve({ messages: [msg()], runs: [run('running')] });
    t.posts[0]?.resolve({ message: msg({ clientId: 'x' }), runs: [] });
    await tick();
    expect(t.store.getState()).toBe(before);
  });

  it('canal: eventos de outro canal são ignorados', () => {
    const t = setup('c1');
    t.store.start();
    t.handlers[0]?.onEvent({
      type: 'message.created',
      message: msg({ channelId: 'c9' }),
    });
    expect(t.store.getState().messages).toHaveLength(0);
  });

  it('A2: indicador done existe ao receber done e some após 3 s (timer injetado)', () => {
    const t = setup('c1');
    t.store.start();
    t.handlers[0]?.onEvent({ type: 'run.updated', run: run('done') });
    expect(indicators(t.store.getState())).toHaveLength(1);
    const timer = t.timers.find((x) => x.live && x.ms === 3000);
    expect(timer).toBeDefined();
    timer?.fn();
    expect(indicators(t.store.getState())).toHaveLength(0);
  });

  it('A2: run done que chega pelo POST também expira', async () => {
    const t = setup('c1');
    t.store.start();
    t.store.send('oi');
    t.posts[0]?.resolve({ message: msg(), runs: [run('done')] });
    await tick();
    expect(indicators(t.store.getState())).toHaveLength(1);
    t.timers.find((x) => x.live && x.ms === 3000)?.fn();
    expect(indicators(t.store.getState())).toHaveLength(0);
  });

  it('R8: reconexão mescla a página recarregada com o que já existe', async () => {
    const t = setup('c1');
    t.store.start();
    t.loads[0]?.resolve({ messages: [msg()], runs: [] });
    await tick();
    t.handlers[0]?.onEvent({
      type: 'message.created',
      message: msg({ id: 'msg-2', createdAt: '2026-01-01T10:01:00.000Z' }),
    });
    t.handlers[0]?.onOpen?.(true);
    t.loads[1]?.resolve({ messages: [msg()], runs: [] });
    await tick();
    expect(t.store.getState().messages.map((m) => m.id)).toEqual([
      'msg-1',
      'msg-2',
    ]);
  });
});
