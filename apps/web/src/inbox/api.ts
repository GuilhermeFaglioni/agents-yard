import type {
  InboxApi,
  InboxItemDTO,
  InboxMemberDTO,
  InboxNoteDTO,
} from './types';

class InboxHttpError extends Error {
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
    const data = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new InboxHttpError(
      res.status,
      data?.error?.code,
      data?.error?.message ?? `HTTP ${res.status}`,
    );
  }
  return (await res.json()) as T;
}
const base = (orgId: string) =>
  `/api/orgs/${encodeURIComponent(orgId)}/whatsapp`;
const item = (orgId: string, conversationId: string) =>
  `${base(orgId)}/inbox/${encodeURIComponent(conversationId)}`;

/** GUI-62: caixa de atendimento sobre as conversas do WhatsApp. */
export const fetchInboxApi: InboxApi = {
  list: (orgId, filter) =>
    request(`${base(orgId)}/inbox?filter=${encodeURIComponent(filter)}`),
  metrics: (orgId, days = 7) =>
    request(`${base(orgId)}/inbox/metrics?days=${days}`),
  members: async (orgId) =>
    (
      await request<{ members: InboxMemberDTO[] }>(
        `${base(orgId)}/inbox/members`,
      )
    ).members,
  update: async (orgId, conversationId, patch) =>
    (
      await request<{ item: InboxItemDTO }>(
        item(orgId, conversationId),
        'PATCH',
        patch,
      )
    ).item,
  notes: async (orgId, conversationId) =>
    (
      await request<{ notes: InboxNoteDTO[] }>(
        `${item(orgId, conversationId)}/notes`,
      )
    ).notes,
  addNote: async (orgId, conversationId, body) =>
    (
      await request<{ note: InboxNoteDTO }>(
        `${item(orgId, conversationId)}/notes`,
        'POST',
        { body },
      )
    ).note,
  deleteNote: async (orgId, conversationId, noteId) => {
    await request(
      `${item(orgId, conversationId)}/notes/${encodeURIComponent(noteId)}`,
      'DELETE',
    );
  },
  setResponseSla: async (orgId, minutes) => {
    await request(`${base(orgId)}/settings`, 'PATCH', {
      responseSlaMinutes: minutes,
    });
  },
};
