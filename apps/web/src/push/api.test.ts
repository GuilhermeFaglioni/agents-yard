import { afterEach, describe, expect, it, mock } from 'bun:test';
import { ApiError } from '../chat/api';
import { fetchPushApi } from './api';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const calls: { url: string; init?: RequestInit | undefined }[] = [];
const respond = (status: number, body?: unknown) => {
  calls.length = 0;
  globalThis.fetch = mock(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
};
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/x';
const dto = {
  subscription: {
    endpoint: ENDPOINT,
    locale: 'pt-BR',
    prefs: { approval: true, blocked: true, done: false, preview: true },
  },
};

describe('API de push da web (spec passo-12/16, A12)', () => {
  it('A12: lê a configuração do servidor', async () => {
    respond(200, { enabled: false, publicKey: null });
    expect(await fetchPushApi.config()).toEqual({
      enabled: false,
      publicKey: null,
    });
    expect(calls[0]?.url).toBe('/api/push/config');
  });

  it('A12: lê a inscrição deste dispositivo; 404 vira null', async () => {
    respond(200, dto);
    expect(await fetchPushApi.get('o1', ENDPOINT)).toEqual(dto.subscription);
    expect(calls[0]?.url).toBe(
      `/api/orgs/o1/push/subscription?endpoint=${encodeURIComponent(ENDPOINT)}`,
    );
    respond(404, { error: { code: 'not_found' } });
    expect(await fetchPushApi.get('o1', ENDPOINT)).toBeNull();
  });

  it('A12: salva (PUT), apaga (DELETE) e envia teste (POST) com o endpoint', async () => {
    respond(200, dto);
    const body = {
      subscription: { endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } },
      locale: 'pt-BR' as const,
      prefs: { done: false },
    };
    expect(await fetchPushApi.save('o1', body)).toEqual(dto.subscription);
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(body);
    respond(204);
    await fetchPushApi.remove('o1', ENDPOINT);
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      endpoint: ENDPOINT,
    });
    respond(200, { ok: true });
    await fetchPushApi.test('o1', ENDPOINT);
    expect(calls[0]?.url).toBe('/api/orgs/o1/push/test');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('A12: erro do servidor vira ApiError com o código', async () => {
    respond(503, { error: { code: 'push_disabled' } });
    const error = await fetchPushApi.test('o1', ENDPOINT).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('push_disabled');
  });
});
