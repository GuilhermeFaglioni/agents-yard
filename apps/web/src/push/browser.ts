/**
 * Cliente de push do navegador (spec passo-12/16, R13): suporte, permissão e inscrição no PushManager do
 * service worker. O ambiente (`window`) é injetável para testes.
 */

export type BrowserSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};
/** `ios`: iPhone/iPad fora do app instalado (o Safari só tem push na Tela de Início). */
export type PushSupport = 'ok' | 'ios' | 'unsupported';

export type PushBrowser = {
  support(): PushSupport;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  current(): Promise<BrowserSubscription | null>;
  /** Inscreve com a chave VAPID do servidor; reaproveita a inscrição já feita com a mesma chave. */
  subscribe(publicKey: string): Promise<BrowserSubscription>;
  unsubscribe(): Promise<void>;
};

export function pushSupport(env: {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  userAgent: string;
  standalone: boolean;
}): PushSupport {
  if (env.serviceWorker && env.pushManager && env.notification) return 'ok';
  const ios =
    /iPhone|iPad|iPod/.test(env.userAgent) ||
    (/Macintosh/.test(env.userAgent) && /Mobile/.test(env.userAgent));
  return ios && !env.standalone ? 'ios' : 'unsupported';
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type SubscriptionLike = {
  options?: { applicationServerKey?: ArrayBuffer | null };
  unsubscribe(): Promise<boolean>;
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
};
type PushManagerLike = {
  getSubscription(): Promise<SubscriptionLike | null>;
  subscribe(options: {
    userVisibleOnly: boolean;
    applicationServerKey: Uint8Array;
  }): Promise<SubscriptionLike>;
};
type WindowLike = {
  navigator: {
    userAgent: string;
    serviceWorker?: { ready: Promise<{ pushManager: PushManagerLike }> };
    standalone?: boolean;
  };
  PushManager?: unknown;
  Notification?: {
    permission: NotificationPermission;
    requestPermission(): Promise<NotificationPermission>;
  };
  matchMedia?: (query: string) => { matches: boolean };
};

const toPlain = (sub: SubscriptionLike): BrowserSubscription => {
  const json = sub.toJSON();
  return {
    endpoint: json.endpoint ?? '',
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  };
};
const sameBytes = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

const READY_TIMEOUT_MS = 10_000;

export function createPushBrowser(
  win: WindowLike = window as unknown as WindowLike,
): PushBrowser {
  // Sem service worker registrado (ex.: `vite dev`), `ready` nunca resolve: desiste depois de um tempo.
  const manager = async () => {
    const ready = win.navigator.serviceWorker?.ready;
    if (!ready) throw new Error('Service worker unavailable');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Service worker not ready')),
        READY_TIMEOUT_MS,
      );
    });
    try {
      return (await Promise.race([ready, timeout])).pushManager;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    support: () =>
      pushSupport({
        serviceWorker: !!win.navigator.serviceWorker,
        pushManager: !!win.PushManager,
        notification: !!win.Notification,
        userAgent: win.navigator.userAgent ?? '',
        standalone:
          win.navigator.standalone === true ||
          !!win.matchMedia?.('(display-mode: standalone)').matches,
      }),
    permission: () => win.Notification?.permission ?? 'denied',
    requestPermission: async () =>
      win.Notification ? win.Notification.requestPermission() : 'denied',
    current: async () => {
      const sub = await (await manager()).getSubscription();
      return sub ? toPlain(sub) : null;
    },
    subscribe: async (publicKey) => {
      const pm = await manager();
      const key = base64UrlToBytes(publicKey);
      const existing = await pm.getSubscription();
      if (existing) {
        if (sameBytes(existing.options?.applicationServerKey, key))
          return toPlain(existing);
        // Feita com outra chave VAPID (servidor trocou as chaves): o push service recusaria os envios.
        await existing.unsubscribe();
      }
      return toPlain(
        await pm.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        }),
      );
    },
    unsubscribe: async () => {
      const sub = await (await manager()).getSubscription();
      await sub?.unsubscribe();
    },
  };
}
