import type { WhatsappApi, WhatsappConversationDTO } from './types';

class WhatsappHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}
async function request<T>(url: string, method = 'GET'): Promise<T> {
  const res = await fetch(url, { credentials: 'include', method });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new WhatsappHttpError(
      res.status,
      body?.error?.code,
      body?.error?.message ?? `HTTP ${res.status}`,
    );
  }
  return (await res.json()) as T;
}
const base = (orgId: string) =>
  `/api/orgs/${encodeURIComponent(orgId)}/whatsapp`;

export const fetchWhatsappApi: WhatsappApi = {
  status: (orgId) => request(base(orgId)),
  connect: (orgId) => request(`${base(orgId)}/connect`, 'POST'),
  logout: async (orgId) => {
    await request(`${base(orgId)}/logout`, 'POST');
  },
  conversations: async (orgId) =>
    (
      await request<{ conversations: WhatsappConversationDTO[] }>(
        `${base(orgId)}/conversations`,
      )
    ).conversations,
  messages: (orgId, conversationId) =>
    request(
      `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}/messages`,
    ),
  markRead: async (orgId, conversationId) => {
    await request(
      `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}/read`,
      'POST',
    );
  },
};
