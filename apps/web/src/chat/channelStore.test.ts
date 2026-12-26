import { describe, expect, it } from 'bun:test';
import type { ChatApi, MessagesPage, PostResult } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime, RealtimeHandlers } from './realtime';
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
    expect(t.store.getState().flash.r1).toBe('done');
    const timer = t.timers.find((x) => x.live && x.ms === 3000);
    expect(timer).toBeDefined();
    timer?.fn();
    expect(t.store.getState().flash.r1).toBeUndefined();
    expect(t.store.getState().runs.r1?.status).toBe('done');
  });

  it('A2: run done que chega pelo POST não acende o efeito (só run.updated)', async () => {
    const t = setup('c1');
    t.store.start();
    t.store.send('oi');
    t.posts[0]?.resolve({ message: msg(), runs: [run('done')] });
    await tick();
    expect(t.store.getState().runs.r1?.status).toBe('done');
    expect(t.store.getState().flash.r1).toBeUndefined();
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

describe('anexos (passo-15/03)', () => {
  it('A11: a falha mantém os anexos e tentar de novo os reenvia com o mesmo clientId', async () => {
    const sent: { clientId: string; files?: File[] }[] = [];
    let fail = true;
    const store = createChannelStore({
      api: {
        messages: async () => ({ messages: [], runs: [] }),
        post: async (_o: string, _c: string, input: (typeof sent)[number]) => {
          sent.push(input);
          if (fail) throw new Error('rede');
          return {
            message: msg({ clientId: input.clientId, body: '' }),
            runs: [],
          };
        },
      } as unknown as ChatApi,
      realtime: { connect: () => () => {} },
      orgId: 'o1',
      channelId: 'c1',
      author: me,
    });
    store.start();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    store.send('', [{ file, kind: 'image', url: 'blob:1' }]);
    await tick();
    const failed = store.getState().messages[0];
    expect(failed?.status).toBe('failed');
    expect(failed?.attachments).toMatchObject([
      { name: 'a.png', mediaType: 'image/png', url: 'blob:1' },
    ]);
    fail = false;
    store.retry(failed?.clientId ?? '');
    await tick();
    expect(sent.map(({ files }) => files)).toEqual([[file], [file]]);
    expect(sent[1]?.clientId).toBe(sent[0]?.clientId as string);
    expect(store.getState().messages.map((m) => m.status)).toEqual(['sent']);
    store.stop();
  });

  it('A11: sair do canal libera as prévias do que falhou, antes ou depois da saída', async () => {
    const revoked: string[] = [];
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => revoked.push(url);
    try {
      let reject = () => {};
      const store = createChannelStore({
        api: {
          messages: async () => ({ messages: [], runs: [] }),
          post: () =>
            new Promise((_, no) => {
              reject = () => no(new Error('rede'));
            }),
        } as unknown as ChatApi,
        realtime: { connect: () => () => {} },
        orgId: 'o1',
        channelId: 'c1',
        author: me,
      });
      store.start();
      const file = new File(['x'], 'a.png', { type: 'image/png' });
      store.send('', [{ file, kind: 'image', url: 'blob:1' }]);
      reject();
      await tick();
      expect(revoked).toEqual([]);
      store.send('', [{ file, kind: 'image', url: 'blob:2' }]);
      store.stop();
      expect(revoked).toEqual(['blob:1']);
      reject();
      await tick();
      expect(revoked).toEqual(['blob:1', 'blob:2']);
    } finally {
      URL.revokeObjectURL = original;
    }
  });
});
