import { afterEach, expect, it } from 'bun:test';
import type { ChatApi } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime, RealtimeHandlers } from './realtime';
import type { RunDTO, ServerEvent } from './types';

// No navegador, chamar o setTimeout nativo com outro `this` lança "Illegal invocation".
// Era isso que interrompia o dispatch do `done` e deixava a tela em "executando".
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;
afterEach(() => {
  globalThis.setTimeout = realSet;
  globalThis.clearTimeout = realClear;
});

it('o relógio padrão não depende de `this` e o done chega à tela', async () => {
  globalThis.setTimeout = function (
    this: unknown,
    fn: () => void,
    ms?: number,
  ) {
    if (this !== undefined && this !== globalThis)
      throw new TypeError('Illegal invocation');
    return realSet(fn, ms);
  } as typeof setTimeout;
  globalThis.clearTimeout = function (this: unknown, id?: number) {
    if (this !== undefined && this !== globalThis)
      throw new TypeError('Illegal invocation');
    return realClear(id);
  } as typeof clearTimeout;
  const handlers: RealtimeHandlers[] = [];
  const realtime: Realtime = {
    connect(_o, h) {
      handlers.push(h);
      return () => {};
    },
  };
  const store = createChannelStore({
    api: {
      messages: async () => ({ messages: [], runs: [] }),
    } as unknown as ChatApi,
    realtime,
    orgId: 'o1',
    channelId: 'c1',
    author: { kind: 'member', id: 'u1', name: 'Gui' },
  });
  store.start();
  await new Promise((r) => realSet(r, 0));
  let notified = 0;
  store.subscribe(() => notified++);
  const run = (status: RunDTO['status'], updatedAt: string) =>
    ({
      id: 'r1',
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'm1',
      status,
      errorCode: null,
      updatedAt,
    }) as RunDTO;
  const emit = (e: ServerEvent) => handlers[0]?.onEvent(e);
  emit({
    type: 'run.updated',
    run: run('running', '2026-01-01T00:00:01.000Z'),
  });
  const before = notified;
  emit({ type: 'run.updated', run: run('done', '2026-01-01T00:00:02.000Z') });
  expect(notified).toBeGreaterThan(before);
  expect(store.getState().runs.r1?.status).toBe('done');
  store.stop();
});
