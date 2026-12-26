/** API dos tokens do servidor MCP (GUI-46, spec mcp/02). */
import { ApiError } from '../chat/api';

export type McpScope =
  | 'read'
  | 'tasks:create'
  | 'workflows:run'
  | 'approvals:decide';
export type McpToken = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
};
export type McpTokensApi = {
  list(orgId: string): Promise<McpToken[]>;
  create(
    orgId: string,
    body: { name: string; scopes: string[] },
  ): Promise<{ token: string; accessToken: McpToken }>;
  revoke(orgId: string, tokenId: string): Promise<void>;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(res.status, body?.error?.code, body?.error?.message);
  }
  return (await res.json()) as T;
}
const base = (orgId: string) =>
  `/api/orgs/${encodeURIComponent(orgId)}/mcp-tokens`;

export const fetchMcpTokensApi: McpTokensApi = {
  async list(orgId) {
    return (await request<{ tokens: McpToken[] }>(base(orgId))).tokens;
  },
  create(orgId, body) {
    return request(base(orgId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  async revoke(orgId, tokenId) {
    await request(`${base(orgId)}/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
    });
  },
};
