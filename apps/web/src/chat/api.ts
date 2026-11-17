import type {
  ApprovalDTO,
  MessageDTO,
  QuestionDTO,
  RunDTO,
  StepDTO,
} from './types';

/** Erro HTTP com o status (a UI distingue 403 e 409 dos cartões). */
export class ApiError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export type Me = {
  user: { id: string; name: string; email: string };
  orgs: { id: string; name: string; slug: string }[];
};
export type ChannelSummary = { id: string; name: string };
export type ChannelAgent = {
  id: string;
  name: string;
  handle: string;
  avatar: unknown | null;
};
export type ChannelMembers = {
  members: { id: string; name: string }[];
  agents: ChannelAgent[];
};
export type MessagesPage = {
  messages: MessageDTO[];
  runs: RunDTO[];
  steps?: StepDTO[];
  approvals?: ApprovalDTO[];
  questions?: QuestionDTO[];
};
export type PostResult = { message: MessageDTO; runs: RunDTO[] };

/** Camada HTTP (contrato §7). Testes usam fakes desta interface. */
export interface ChatApi {
  me(): Promise<Me>;
  channels(orgId: string): Promise<ChannelSummary[]>;
  members(orgId: string, channelId: string): Promise<ChannelMembers>;
  messages(
    orgId: string,
    channelId: string,
    opts?: { before?: string; limit?: number },
  ): Promise<MessagesPage>;
  post(
    orgId: string,
    channelId: string,
    input: { body: string; clientId: string },
  ): Promise<PostResult>;
  /** §7: 403 not_allowed; 409 already_decided | expired. */
  decideApproval(
    orgId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ): Promise<ApprovalDTO>;
  /** §7: 409 already_answered | expired. */
  answerQuestion(
    orgId: string,
    questionId: string,
    answer: string,
  ): Promise<QuestionDTO>;
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) throw new ApiError(res.status);
  return (await res.json()) as T;
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const fetchApi: ChatApi = {
  me: () => getJson('/api/me'),
  channels: async (orgId) =>
    (
      await getJson<{ channels: ChannelSummary[] }>(
        `/api/orgs/${orgId}/channels`,
      )
    ).channels,
  members: (orgId, channelId) =>
    getJson(`/api/orgs/${orgId}/channels/${channelId}/members`),
  messages: (orgId, channelId, opts = {}) => {
    const q = new URLSearchParams();
    if (opts.before) q.set('before', opts.before);
    if (opts.limit) q.set('limit', String(opts.limit));
    const qs = q.size ? `?${q}` : '';
    return getJson(`/api/orgs/${orgId}/channels/${channelId}/messages${qs}`);
  },
  post: (orgId, channelId, input) =>
    getJson(`/api/orgs/${orgId}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  decideApproval: async (orgId, approvalId, decision) =>
    (
      await getJson<{ approval: ApprovalDTO }>(
        `/api/orgs/${orgId}/approvals/${approvalId}/decision`,
        postJson({ decision }),
      )
    ).approval,
  answerQuestion: async (orgId, questionId, answer) =>
    (
      await getJson<{ question: QuestionDTO }>(
        `/api/orgs/${orgId}/questions/${questionId}/answer`,
        postJson({ answer }),
      )
    ).question,
};
