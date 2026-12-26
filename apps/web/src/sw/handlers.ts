/**
 * Handlers do service worker (spec passo-12/16, R3, R11, R12). `src/sw.ts` só chama
 * `registerServiceWorker(self, …)`; os testes passam um `self` falso.
 */
import {
  activate,
  type CacheStorageLike,
  fromPrecache,
  install,
  networkFirst,
  type PrecacheEntry,
  precacheUrls,
  type RequestInfoLike,
  routeFor,
  SHELL_URL,
} from './cache';
import { buildNotification, parsePayload, safeUrl } from './notification';

export type ClientLike = {
  url: string;
  focused?: boolean;
  visibilityState?: string;
  focus(): Promise<ClientLike | null>;
  postMessage(message: unknown): void;
};

type ExtendableEvent = { waitUntil(p: Promise<unknown>): void };
type Listener = (event: never) => void;

export type SwScope = {
  location: { origin: string };
  caches: CacheStorageLike;
  fetch: (request: never) => Promise<Response>;
  addEventListener(type: string, listener: Listener): void;
  skipWaiting(): Promise<void>;
  registration: {
    showNotification(title: string, options: unknown): Promise<void>;
  };
  clients: {
    claim(): Promise<void>;
    matchAll(options: {
      type: 'window';
      includeUncontrolled: boolean;
    }): Promise<readonly ClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
};

/** Janela que recebe o toque: a focada, senão a visível, senão a primeira. */
export function pickClient(
  clients: readonly ClientLike[],
): ClientLike | undefined {
  return (
    clients.find((c) => c.focused) ??
    clients.find((c) => c.visibilityState === 'visible') ??
    clients[0]
  );
}

/** Foca a janela do app e pede a navegação ao roteador (sem recarregar); sem janela, abre uma nova. */
async function openTarget(scope: SwScope, url: unknown) {
  const origin = scope.location.origin;
  const target = safeUrl(url, origin);
  const all = await scope.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  const client = pickClient(
    all.filter((c) => {
      try {
        return new URL(c.url).origin === origin;
      } catch {
        return false;
      }
    }),
  );
  if (!client) {
    await scope.clients.openWindow(target);
    return;
  }
  const focused = (await client.focus()) ?? client;
  const path = target.slice(origin.length) || '/';
  focused.postMessage({ type: 'ay-navigate', url: path });
}

export function registerServiceWorker(
  scope: SwScope,
  { entries }: { entries: readonly PrecacheEntry[] },
) {
  const origin = scope.location.origin;
  const precached = new Set(precacheUrls(entries));
  // bind: o fetch do WorkerGlobalScope chamado fora do self lança "Illegal invocation".
  const fetchFn = scope.fetch.bind(scope) as unknown as (
    r: RequestInfoLike | Request,
  ) => Promise<Response>;
  const deps = { caches: scope.caches, entries, fetch: fetchFn };

  scope.addEventListener('install', ((event: ExtendableEvent) => {
    event.waitUntil(
      install({
        caches: scope.caches,
        entries,
        origin,
        skipWaiting: () => scope.skipWaiting(),
      }),
    );
  }) as Listener);

  scope.addEventListener('activate', ((event: ExtendableEvent) => {
    event.waitUntil(
      activate({
        caches: scope.caches,
        entries,
        claim: () => scope.clients.claim(),
      }),
    );
  }) as Listener);

  scope.addEventListener('fetch', ((event: {
    request: RequestInfoLike;
    respondWith(p: Promise<Response>): void;
  }) => {
    const request = event.request;
    const route = routeFor(request, origin, precached);
    if (route === 'network') return;
    if (route === 'shell')
      event.respondWith(
        fromPrecache(new URL(SHELL_URL, origin).href, request, deps),
      );
    else if (route === 'precache')
      event.respondWith(
        fromPrecache(
          new URL(new URL(request.url).pathname, origin).href,
          request,
          deps,
        ),
      );
    else
      event.respondWith(
        networkFirst(request as Request, {
          caches: scope.caches,
          fetch: fetchFn,
        }),
      );
  }) as Listener);

  scope.addEventListener('push', ((
    event: ExtendableEvent & { data?: { json(): unknown } | null },
  ) => {
    let raw: unknown = null;
    try {
      raw = event.data?.json() ?? null;
    } catch {
      raw = null;
    }
    const n = buildNotification(parsePayload(raw));
    event.waitUntil(scope.registration.showNotification(n.title, n.options));
  }) as Listener);

  scope.addEventListener('notificationclick', ((
    event: ExtendableEvent & {
      notification: { data?: { url?: unknown } | null; close(): void };
    },
  ) => {
    event.notification.close();
    event.waitUntil(openTarget(scope, event.notification.data?.url));
  }) as Listener);
}
