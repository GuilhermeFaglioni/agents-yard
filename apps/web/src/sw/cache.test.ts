import { describe, expect, it } from 'bun:test';
import {
  API_CACHE,
  API_CACHE_MAX,
  activate,
  install,
  isCacheableApiPath,
  networkFirst,
  precacheUrls,
  routeFor,
  shellCacheName,
} from './cache';
import { FakeCacheStorage, json } from './testing';

const ORIGIN = 'https://yard.example';
const precached = new Set(['/index.html', '/assets/app-1.js', '/icon-192.png']);
const req = (path: string, init: { method?: string; mode?: string } = {}) => ({
  url: `${ORIGIN}${path}`,
  method: init.method ?? 'GET',
  mode: init.mode ?? 'cors',
});

describe('rotas do service worker (spec passo-12/16)', () => {
  it('A3: navegação vai para o shell; /api e /hooks navegados vão para a rede', () => {
    expect(
      routeFor(req('/tasks?task=1', { mode: 'navigate' }), ORIGIN, precached),
    ).toBe('shell');
    expect(routeFor(req('/', { mode: 'navigate' }), ORIGIN, precached)).toBe(
      'shell',
    );
    expect(
      routeFor(req('/api/me', { mode: 'navigate' }), ORIGIN, precached),
    ).toBe('network');
    expect(
      routeFor(req('/hooks/r1', { mode: 'navigate' }), ORIGIN, precached),
    ).toBe('network');
  });
  it('A3: asset do precache vem do cache; dado recente usa NetworkFirst; o resto vai à rede', () => {
    expect(routeFor(req('/assets/app-1.js'), ORIGIN, precached)).toBe(
      'precache',
    );
    expect(routeFor(req('/api/orgs/o1/channels'), ORIGIN, precached)).toBe(
      'api',
    );
    expect(routeFor(req('/api/orgs/o1/files?root=w'), ORIGIN, precached)).toBe(
      'network',
    );
    expect(routeFor(req('/api/auth/get-session'), ORIGIN, precached)).toBe(
      'network',
    );
    expect(
      routeFor(
        req('/api/orgs/o1/channels', { method: 'POST' }),
        ORIGIN,
        precached,
      ),
    ).toBe('network');
    expect(
      routeFor(
        {
          url: 'https://outro.example/assets/app-1.js',
          method: 'GET',
          mode: 'cors',
        },
        ORIGIN,
        precached,
      ),
    ).toBe('network');
  });
  it('A3: lista fechada de dados recentes, nunca autenticação, arquivos nem tela', () => {
    for (const p of [
      '/api/me',
      '/api/orgs/o1/channels',
      '/api/orgs/o1/channels/c1/messages',
      '/api/orgs/o1/members',
      '/api/orgs/o1/agents',
      '/api/orgs/o1/agents/a1/goals',
      '/api/orgs/o1/teams',
      '/api/orgs/o1/tasks',
      '/api/orgs/o1/tasks/t1',
      '/api/orgs/o1/routines',
      '/api/orgs/o1/settings',
    ])
      expect([p, isCacheableApiPath(p)]).toEqual([p, true]);
    for (const p of [
      '/api/auth/get-session',
      '/api/orgs/o1/files',
      '/api/orgs/o1/channels/c1/attachments/a1',
      '/api/orgs/o1/files/content',
      '/api/orgs/o1/agents/a1/screen',
      '/api/orgs/o1/push/subscription',
      '/api/push/config',
      '/api/health',
    ])
      expect([p, isCacheableApiPath(p)]).toEqual([p, false]);
  });
  it('A3: precache normaliza as entradas do manifesto e o nome do cache muda com as revisões', () => {
    const entries = [
      { url: 'index.html', revision: 'a' },
      { url: 'assets/app-1.js', revision: null },
      '/icon-192.png',
    ];
    expect(precacheUrls(entries)).toEqual([
      '/index.html',
      '/assets/app-1.js',
      '/icon-192.png',
    ]);
    expect(
      precacheUrls([...entries, { url: 'icon-192.png', revision: 'x' }]),
    ).toEqual(['/index.html', '/assets/app-1.js', '/icon-192.png']);
    const name = shellCacheName(entries);
    expect(name.startsWith('ay-shell-')).toBe(true);
    expect(shellCacheName(entries)).toBe(name);
    expect(
      shellCacheName([
        { url: 'index.html', revision: 'b' },
        ...entries.slice(1),
      ]),
    ).not.toBe(name);
  });
  it('A3: install guarda o precache e chama skipWaiting; activate apaga caches antigos e assume os clientes', async () => {
    const caches = new FakeCacheStorage();
    const entries = [{ url: 'index.html', revision: '1' }];
    const old = await caches.open('ay-shell-velho');
    await old.addAll([`${ORIGIN}/index.html`]);
    await caches.open(API_CACHE);
    await caches.open('outro-app');
    let skipped = false;
    await install({
      caches,
      entries,
      origin: ORIGIN,
      skipWaiting: async () => {
        skipped = true;
      },
    });
    const current = shellCacheName(entries);
    expect([...(await caches.open(current)).entries.keys()]).toEqual([
      `${ORIGIN}/index.html`,
    ]);
    expect(skipped).toBe(true);
    let claimed = false;
    await activate({
      caches,
      entries,
      claim: async () => {
        claimed = true;
      },
    });
    expect((await caches.keys()).sort()).toEqual(
      [API_CACHE, current, 'outro-app'].sort(),
    );
    expect(claimed).toBe(true);
  });
});

describe('NetworkFirst dos dados recentes (spec passo-12/16)', () => {
  const request = () => new Request(`${ORIGIN}/api/orgs/o1/channels`);
  it('A4: 200 JSON entra no cache e volta sem rede', async () => {
    const caches = new FakeCacheStorage();
    const online = await networkFirst(request(), {
      caches,
      fetch: async () => json({ channels: [1] }),
    });
    expect(await online.json()).toEqual({ channels: [1] });
    const offline = await networkFirst(request(), {
      caches,
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(offline.status).toBe(200);
    expect(await offline.json()).toEqual({ channels: [1] });
  });
  it('A4: 401, 500, HTML e no-store não entram no cache', async () => {
    for (const res of [
      json({ error: 'x' }, 401),
      json({ error: 'x' }, 500),
      new Response('<html>', { headers: { 'content-type': 'text/html' } }),
      json({ ok: 1 }, 200, { 'cache-control': 'no-store' }),
    ]) {
      const caches = new FakeCacheStorage();
      const got = await networkFirst(request(), {
        caches,
        fetch: async () => res,
      });
      expect(got.status).toBe(res.status);
      expect((await caches.open(API_CACHE)).entries.size).toBe(0);
    }
  });
  it('A4: sem rede e sem cache devolve 503 offline em JSON', async () => {
    const res = await networkFirst(request(), {
      caches: new FakeCacheStorage(),
      fetch: async () => {
        throw new TypeError('offline');
      },
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: 'offline', message: 'Offline' },
    });
  });
  it('A4: poda as entradas mais antigas acima do limite', async () => {
    const caches = new FakeCacheStorage();
    const cache = await caches.open(API_CACHE);
    for (let i = 0; i < API_CACHE_MAX; i++)
      await cache.put(`${ORIGIN}/api/orgs/o1/tasks/${i}`, json({ i }));
    await networkFirst(request(), {
      caches,
      fetch: async () => json({ fresh: true }),
    });
    expect(cache.entries.size).toBe(API_CACHE_MAX);
    expect(cache.entries.has(`${ORIGIN}/api/orgs/o1/tasks/0`)).toBe(false);
    expect(cache.entries.has(`${ORIGIN}/api/orgs/o1/channels`)).toBe(true);
  });
});
