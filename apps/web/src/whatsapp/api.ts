import type {
  WhatsappApi,
  WhatsappConversationDTO,
  WhatsappOutboxDTO,
  WhatsappSearchHit,
} from './types';

class WhatsappHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}
async function request<T>(
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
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
  updateConversation: async (orgId, conversationId, patch) =>
    (
      await request<{ conversation: WhatsappConversationDTO }>(
        `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}`,
        'PATCH',
        patch,
      )
    ).conversation,
  send: async (orgId, conversationId, input) =>
    (
      await request<{ outbox: WhatsappOutboxDTO }>(
        `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}/messages`,
        'POST',
        input,
      )
    ).outbox,
  outbox: async (orgId, conversationId) =>
    (
      await request<{ outbox: WhatsappOutboxDTO[] }>(
        `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}/outbox`,
      )
    ).outbox,
  cancelOutbox: async (orgId, outboxId) => {
    await request(
      `${base(orgId)}/outbox/${encodeURIComponent(outboxId)}`,
      'DELETE',
    );
  },
  decideApproval: async (orgId, approvalId, decision) => {
    await request(
      `/api/orgs/${encodeURIComponent(orgId)}/approvals/${encodeURIComponent(approvalId)}/decision`,
      'POST',
      { decision },
    );
  },
  agents: async (orgId) =>
    (
      await request<{ agents: { id: string; name: string }[] }>(
        `/api/orgs/${encodeURIComponent(orgId)}/agents`,
      )
    ).agents.map(({ id, name }) => ({ id, name })),
  sendMedia: async (orgId, conversationId, input) =>
    (
      await request<{ outbox: WhatsappOutboxDTO }>(
        `${base(orgId)}/conversations/${encodeURIComponent(conversationId)}/media`,
        'POST',
        input,
      )
    ).outbox,
  search: async (orgId, query) =>
    (
      await request<{ results: WhatsappSearchHit[] }>(
        `${base(orgId)}/search?q=${encodeURIComponent(query)}`,
      )
    ).results,
  mediaUrl: (orgId, messageId) =>
    `${base(orgId)}/messages/${encodeURIComponent(messageId)}/media`,
  digest: (orgId, date) =>
    request(
      `${base(orgId)}/digest${date ? `?date=${encodeURIComponent(date)}` : ''}`,
    ),
  setDigestHour: async (orgId, digestHour) => {
    await request(`${base(orgId)}/settings`, 'PATCH', { digestHour });
  },
};
