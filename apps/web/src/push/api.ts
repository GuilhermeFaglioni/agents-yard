/** API de notificações push da web (spec passo-12/16, R8 e R13). */
import { ApiError } from '../chat/api';

export type PushConfig = { enabled: boolean; publicKey: string | null };
export type PushPrefs = {
  approval: boolean;
  blocked: boolean;
  done: boolean;
  /** GUI-55: mensagens do WhatsApp que precisam de você (servidores antigos não mandam). */
  whatsapp?: boolean;
  preview: boolean;
};
export type PushLocale = 'pt-BR' | 'en-US';
export type PushSubscribeBody = {
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  locale: PushLocale;
  prefs?: Partial<PushPrefs>;
};
export type PushSubscriptionDTO = {
  endpoint: string;
  locale: string;
  prefs: PushPrefs;
};

export type PushApi = {
  config(): Promise<PushConfig>;
  /** Inscrição deste dispositivo para o membro atual; `null` se não houver (404). */
  get(orgId: string, endpoint: string): Promise<PushSubscriptionDTO | null>;
  save(orgId: string, body: PushSubscribeBody): Promise<PushSubscriptionDTO>;
  remove(orgId: string, endpoint: string): Promise<void>;
  test(orgId: string, endpoint: string): Promise<void>;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(res.status, body?.error?.code, body?.error?.message);
  }
  const text = res.status === 204 ? '' : await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const base = (orgId: string) => `/api/orgs/${encodeURIComponent(orgId)}/push`;

export const fetchPushApi: PushApi = {
  config: () => request<PushConfig>('/api/push/config'),
  get: async (orgId, endpoint) => {
    try {
      const res = await request<{ subscription: PushSubscriptionDTO }>(
        `${base(orgId)}/subscription?endpoint=${encodeURIComponent(endpoint)}`,
      );
      return res.subscription;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  save: async (orgId, body) =>
    (
      await request<{ subscription: PushSubscriptionDTO }>(
        `${base(orgId)}/subscription`,
        json('PUT', body),
      )
    ).subscription,
  remove: async (orgId, endpoint) => {
    await request(`${base(orgId)}/subscription`, json('DELETE', { endpoint }));
  },
  test: async (orgId, endpoint) => {
    await request(`${base(orgId)}/test`, json('POST', { endpoint }));
  },
};
