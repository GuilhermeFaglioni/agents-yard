import { describe, expect, it } from 'bun:test';
import type { ClientLike, SwScope } from './handlers';
import { pickClient, registerServiceWorker } from './handlers';
import { FakeCacheStorage, json } from './testing';

const ORIGIN = 'https://yard.example';
type Listener = (event: Record<string, unknown>) => void;

function fakeScope(windows: ClientLike[] = []) {
  const listeners = new Map<string, Listener>();
  const shown: Array<{ title: string; options: unknown }> = [];
  const opened: string[] = [];
  const caches = new FakeCacheStorage();
  const scope: SwScope = {
    location: { origin: ORIGIN },
    caches,
    fetch: async () => json({ ok: true }),
    addEventListener: ((type: string, fn: Listener) =>
      void listeners.set(type, fn)) as SwScope['addEventListener'],
    skipWaiting: async () => {},
    registration: {
      showNotification: async (title: string, options: unknown) =>
        void shown.push({ title, options }),
    },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
  };
  const dispatch = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    listeners.get(type)?.({
      ...event,
      waitUntil: (p: Promise<unknown>) => waits.push(p),
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
    });
    await Promise.all(waits);
    return responded;
  };
  return { scope, listeners, shown, opened, caches, dispatch };
}

function windowClient(url: string, extra: Partial<ClientLike> = {}) {
  const posted: unknown[] = [];
  let focused = 0;
  const client: ClientLike = {
    url,
    focused: false,
    visibilityState: 'hidden',
    focus: async () => {
      focused++;
      return client;
    },
    postMessage: (m: unknown) => void posted.push(m),
    ...extra,
  };
  return { client, posted, focusCount: () => focused };
}

describe('handlers do service worker (spec passo-12/16)', () => {
  it('A10: registra install, activate, fetch, push e notificationclick', () => {
    const f = fakeScope();
    registerServiceWorker(f.scope, { entries: [] });
    expect([...f.listeners.keys()].sort()).toEqual(
      ['activate', 'fetch', 'install', 'notificationclick', 'push'].sort(),
    );
  });
  it('A10: push mostra a notificação dentro de waitUntil', async () => {
    const f = fakeScope();
    registerServiceWorker(f.scope, { entries: [] });
    await f.dispatch('push', {
      data: {
        json: () => ({
          v: 1,
          kind: 'done',
          tag: 'done:t1',
          url: '/tasks?task=t1',
          locale: 'en-US',
          title: 'Site',
        }),
      },
    });
    expect(f.shown).toHaveLength(1);
    expect(f.shown[0]).toMatchObject({
      title: 'Delivered',
      options: { tag: 'done:t1', data: { url: '/tasks?task=t1' } },
    });
  });
  it('A10: push sem dados ou com JSON quebrado ainda mostra a genérica', async () => {
    const f = fakeScope();
    registerServiceWorker(f.scope, { entries: [] });
    await f.dispatch('push', { data: null });
    await f.dispatch('push', {
      data: {
        json: () => {
          throw new SyntaxError('x');
        },
      },
    });
    expect(f.shown.map((s) => s.title)).toEqual(['Agents Yard', 'Agents Yard']);
  });
  it('fetch de /api chama o fetch do escopo com this = self (senão o navegador dá Illegal invocation)', async () => {
    const f = fakeScope();
    // Como o fetch real do WorkerGlobalScope: chamado fora do self, lança TypeError.
    f.scope.fetch = function (this: unknown) {
      if (this !== f.scope)
        return Promise.reject(new TypeError('Illegal invocation'));
      return Promise.resolve(json({ ok: true }));
    } as SwScope['fetch'];
    registerServiceWorker(f.scope, { entries: [] });
    const res = await f.dispatch('fetch', {
      request: { url: `${ORIGIN}/api/me`, method: 'GET', mode: 'cors' },
    });
    expect(res?.status).toBe(200);
  });

  it('A3: fetch de navegação responde com o index.html do precache', async () => {
    const f = fakeScope();
    const entries = [{ url: 'index.html', revision: '1' }];
    registerServiceWorker(f.scope, { entries });
    await f.dispatch('install', {});
    const res = await f.dispatch('fetch', {
      // Bun não constrói Request com mode navigate: um objeto com url/method/mode basta ao handler
      request: { url: `${ORIGIN}/tasks`, method: 'GET', mode: 'navigate' },
    });
    expect(await res?.text()).toBe(`body of ${ORIGIN}/index.html`);
  });
  it('A11: toque foca a janela já aberta e pede a navegação dentro do app', async () => {
    const a = windowClient(`${ORIGIN}/channels/c9`);
    const b = windowClient(`${ORIGIN}/settings`, {
      visibilityState: 'visible',
    });
    const f = fakeScope([a.client, b.client]);
    registerServiceWorker(f.scope, { entries: [] });
    let closed = false;
    await f.dispatch('notificationclick', {
      notification: {
        data: { url: '/tasks?task=t1' },
        close: () => {
          closed = true;
        },
      },
    });
    expect(closed).toBe(true);
    expect(b.focusCount()).toBe(1);
    expect(b.posted).toEqual([{ type: 'ay-navigate', url: '/tasks?task=t1' }]);
    expect(a.focusCount()).toBe(0);
    expect(f.opened).toEqual([]);
  });
  it('A11: sem janela aberta, abre uma nova na URL; URL de outra origem vira /', async () => {
    const f = fakeScope([windowClient('https://outro.example/').client]);
    registerServiceWorker(f.scope, { entries: [] });
    await f.dispatch('notificationclick', {
      notification: { data: { url: '/tasks?task=t1' }, close() {} },
    });
    await f.dispatch('notificationclick', {
      notification: { data: { url: 'https://evil.example' }, close() {} },
    });
    expect(f.opened).toEqual([`${ORIGIN}/tasks?task=t1`, `${ORIGIN}/`]);
  });
  it('A11: pickClient prefere a focada, depois a visível, depois a primeira', () => {
    const c = (o: Partial<ClientLike>) => windowClient(`${ORIGIN}/`, o).client;
    const hidden = c({});
    const visible = c({ visibilityState: 'visible' });
    const focused = c({ focused: true, visibilityState: 'visible' });
    expect(pickClient([hidden, visible, focused])).toBe(focused);
    expect(pickClient([hidden, visible])).toBe(visible);
    expect(pickClient([hidden])).toBe(hidden);
    expect(pickClient([])).toBeUndefined();
  });
});
