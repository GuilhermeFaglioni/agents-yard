import { describe, expect, it, mock } from 'bun:test';
import { base64UrlToBytes, createPushBrowser, pushSupport } from './browser';

const KEY =
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';

describe('cliente de push do navegador (spec passo-12/16, A12)', () => {
  it('A12: suporte: completo é ok; iPhone sem instalar pede instalação; resto sem suporte', () => {
    const full = {
      serviceWorker: true,
      pushManager: true,
      notification: true,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130',
      standalone: false,
    };
    expect(pushSupport(full)).toBe('ok');
    expect(
      pushSupport({
        ...full,
        pushManager: false,
        notification: false,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1',
      }),
    ).toBe('ios');
    expect(pushSupport({ ...full, pushManager: false })).toBe('unsupported');
    expect(
      pushSupport({
        ...full,
        pushManager: false,
        userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)',
        standalone: true,
      }),
    ).toBe('unsupported');
  });

  it('A12: a chave pública VAPID (base64url) vira os 65 bytes do ponto P-256', () => {
    const bytes = base64UrlToBytes(KEY);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4);
  });

  it('A12: inscreve com userVisibleOnly e a chave do servidor; inscrição com outra chave é trocada', async () => {
    const toJSON = () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/new',
      keys: { p256dh: 'p', auth: 'a' },
    });
    const oldUnsubscribe = mock(async () => true);
    let current: unknown = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/old',
      options: { applicationServerKey: new Uint8Array([4, 1, 2]).buffer },
      unsubscribe: oldUnsubscribe,
      toJSON: () => ({ endpoint: 'old', keys: { p256dh: 'p', auth: 'a' } }),
    };
    const subscribe = mock(async (opts: unknown) => {
      current = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/new',
        options: opts,
        unsubscribe: async () => true,
        toJSON,
      };
      return current;
    });
    const browser = createPushBrowser({
      navigator: {
        userAgent: 'Chrome',
        serviceWorker: {
          ready: Promise.resolve({
            pushManager: {
              getSubscription: async () => current,
              subscribe,
            },
          }),
        },
      },
      PushManager: {},
      Notification: {
        permission: 'default',
        requestPermission: async () => 'granted',
      },
      matchMedia: () => ({ matches: false }),
    } as never);
    expect(browser.support()).toBe('ok');
    expect(browser.permission()).toBe('default');
    expect(await browser.requestPermission()).toBe('granted');
    const sub = await browser.subscribe(KEY);
    expect(oldUnsubscribe).toHaveBeenCalledTimes(1);
    const opts = subscribe.mock.calls[0]?.[0] as {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    };
    expect(opts.userVisibleOnly).toBe(true);
    expect([...opts.applicationServerKey]).toEqual([...base64UrlToBytes(KEY)]);
    expect(sub).toEqual(toJSON());
    expect(await browser.current()).toEqual(toJSON());
  });

  it('A12: inscrição já feita com a mesma chave é reaproveitada; cancelar desinscreve', async () => {
    const unsubscribe = mock(async () => true);
    const existing = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/same',
      options: { applicationServerKey: base64UrlToBytes(KEY).buffer },
      unsubscribe,
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/same',
        keys: { p256dh: 'p', auth: 'a' },
      }),
    };
    let current: typeof existing | null = existing;
    const subscribe = mock(async () => existing);
    const browser = createPushBrowser({
      navigator: {
        userAgent: 'Chrome',
        serviceWorker: {
          ready: Promise.resolve({
            pushManager: { getSubscription: async () => current, subscribe },
          }),
        },
      },
      PushManager: {},
      Notification: {
        permission: 'granted',
        requestPermission: async () => 'granted',
      },
      matchMedia: () => ({ matches: false }),
    } as never);
    const sub = await browser.subscribe(KEY);
    expect(sub.endpoint).toBe(existing.endpoint);
    expect(subscribe).not.toHaveBeenCalled();
    await browser.unsubscribe();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    current = null;
    expect(await browser.current()).toBeNull();
  });
});
