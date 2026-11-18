import { describe, expect, it } from 'bun:test';
import type { ChatApi } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime } from './realtime';

const realtime: Realtime = { connect: () => () => {} };
const me = { kind: 'member', id: 'm1', name: 'Ana' } as const;
const tick = () => new Promise((r) => setTimeout(r, 0));
const make = (messages: ChatApi['messages']) =>
  createChannelStore({
    api: { messages } as unknown as ChatApi,
    realtime,
    orgId: 'o1',
    channelId: 'c1',
    author: me,
  });

describe('status de carga do canal (estados do wireframe 01)', () => {
  it('começa em loading, vira ready e notifica quem escuta', async () => {
    const store = make(async () => ({ messages: [], runs: [] }));
    let calls = 0;
    store.subscribe(() => calls++);
    expect(store.getLoadStatus()).toBe('loading');
    store.start();
    await tick();
    expect(store.getLoadStatus()).toBe('ready');
    expect(calls).toBeGreaterThan(0);
  });

  it('falha de rede vira error; refresh() volta a carregar', async () => {
    let fail = true;
    const store = make(async () => {
      if (fail) throw new Error('rede');
      return { messages: [], runs: [] };
    });
    store.start();
    await tick();
    expect(store.getLoadStatus()).toBe('error');
    fail = false;
    store.refresh();
    expect(store.getLoadStatus()).toBe('loading');
    await tick();
    expect(store.getLoadStatus()).toBe('ready');
  });
});
