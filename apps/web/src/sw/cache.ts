/**
 * Cache do service worker (spec passo-12/16, R3–R4): shell em precache e dados recentes em NetworkFirst.
 * Só funções puras ou com dependências injetadas, para testar com `bun test`.
 */

export type CacheLike = {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  addAll(urls: string[]): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(key: string | Request): Promise<boolean>;
};
export type CacheStorageLike = {
  open(name: string): Promise<CacheLike>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
};
export type PrecacheEntry = string | { url: string; revision?: string | null };
export type RequestInfoLike = { url: string; method: string; mode?: string };
export type Route = 'shell' | 'precache' | 'api' | 'network';

export const SHELL_PREFIX = 'ay-shell-';
export const API_CACHE = 'ay-api-v1';
export const API_CACHE_MAX = 200;
export const SHELL_URL = '/index.html';

/** Caminhos absolutos (`/x`), sem repetição, das entradas do manifesto do precache. */
export function precacheUrls(entries: readonly PrecacheEntry[]): string[] {
  const urls = entries.map((e) => {
    const url = typeof e === 'string' ? e : e.url;
    return url.startsWith('/') ? url : `/${url}`;
  });
  // O plugin repete os ícones do manifest; `Cache.addAll` rejeita URL duplicada.
  return [...new Set(urls)];
}

/** Nome do cache do shell: muda quando qualquer URL ou revisão muda (djb2 sobre a lista). */
export function shellCacheName(entries: readonly PrecacheEntry[]): string {
  const text = entries
    .map((e) => (typeof e === 'string' ? e : `${e.url}@${e.revision ?? ''}`))
    .join('|');
  let hash = 5381;
  for (let i = 0; i < text.length; i++)
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `${SHELL_PREFIX}${hash.toString(36)}`;
}

const API_DATA =
  /^\/api\/orgs\/[^/]+\/(channels|members|agents|teams|tasks|routines|settings)(\/[^?]*)?$/;
const NEVER = /\/(files|attachments|screen|browser-desktop|push|log)(\/|$)/;

/** Lista fechada de GETs de "dados recentes" guardados para abrir sem rede. Nunca autenticação. */
export function isCacheableApiPath(pathname: string): boolean {
  if (pathname === '/api/me') return true;
  return API_DATA.test(pathname) && !NEVER.test(pathname);
}

export function routeFor(
  request: RequestInfoLike,
  origin: string,
  precached: ReadonlySet<string>,
): Route {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'network';
  const backend =
    url.pathname.startsWith('/api/') || url.pathname.startsWith('/hooks/');
  if (request.mode === 'navigate') return backend ? 'network' : 'shell';
  if (precached.has(url.pathname)) return 'precache';
  if (url.pathname.startsWith('/api/') && isCacheableApiPath(url.pathname))
    return 'api';
  return 'network';
}

export async function install(deps: {
  caches: CacheStorageLike;
  entries: readonly PrecacheEntry[];
  origin: string;
  skipWaiting: () => Promise<void>;
}): Promise<void> {
  const cache = await deps.caches.open(shellCacheName(deps.entries));
  await cache.addAll(
    precacheUrls(deps.entries).map((p) => new URL(p, deps.origin).href),
  );
  await deps.skipWaiting();
}

export async function activate(deps: {
  caches: CacheStorageLike;
  entries: readonly PrecacheEntry[];
  claim: () => Promise<void>;
}): Promise<void> {
  const current = shellCacheName(deps.entries);
  for (const name of await deps.caches.keys())
    if (name.startsWith(SHELL_PREFIX) && name !== current)
      await deps.caches.delete(name);
  await deps.claim();
}

/** Responde do precache (cache primeiro); sem a entrada, vai à rede. */
export async function fromPrecache(
  key: string,
  request: RequestInfoLike,
  deps: {
    caches: CacheStorageLike;
    entries: readonly PrecacheEntry[];
    fetch: (r: RequestInfoLike) => Promise<Response>;
  },
): Promise<Response> {
  const cache = await deps.caches.open(shellCacheName(deps.entries));
  return (await cache.match(key)) ?? deps.fetch(request);
}

async function trim(cache: CacheLike, max: number) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - max)))
    await cache.delete(key);
}

const offline = () =>
  new Response(
    JSON.stringify({ error: { code: 'offline', message: 'Offline' } }),
    { status: 503, headers: { 'content-type': 'application/json' } },
  );

/**
 * NetworkFirst: a rede manda; 200 JSON (sem `no-store`) entra no cache; sem rede, devolve o cache ou 503.
 * Erros HTTP (401, 500…) passam adiante sem tocar no cache.
 */
export async function networkFirst(
  request: Request,
  deps: {
    caches: CacheStorageLike;
    fetch: (r: Request) => Promise<Response>;
  },
): Promise<Response> {
  const cache = await deps.caches.open(API_CACHE);
  let response: Response;
  try {
    response = await deps.fetch(request);
  } catch {
    return (await cache.match(request.url)) ?? offline();
  }
  const type = response.headers.get('content-type') ?? '';
  const noStore = /no-store/i.test(response.headers.get('cache-control') ?? '');
  if (
    response.status === 200 &&
    type.includes('application/json') &&
    !noStore
  ) {
    await cache.put(request.url, response.clone());
    await trim(cache, API_CACHE_MAX);
  }
  return response;
}
