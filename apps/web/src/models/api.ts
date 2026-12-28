/** API dos provedores de IA (docs/specs/passo-15/02-provedores-de-ia.md). A chave nunca volta do servidor. */
import { ApiError } from '../chat/api';

export type ModelProviderKind =
  | 'anthropic'
  | 'claude_subscription'
  | 'anthropic_compatible'
  | 'openai_compatible'
  | 'jev'
  | 'chatgpt_subscription';
/** Uma linha da "Conta por computador" (spec passo 15 · 04). `code` só vai para o dono. */
export type ModelProviderLogin = {
  machineId: string;
  machineName: string;
  online: boolean;
  /** O Codex está instalado no computador. */
  codex: boolean;
  status: 'disconnected' | 'pending' | 'connected' | 'failed';
  email: string | null;
  plan: string | null;
  /** Código do motivo da falha (`code_expired`, `timeout`…); a tela traduz. */
  message: string | null;
  code?: { url: string; userCode: string; expiresAt: string };
};
export type ModelProvider = {
  id: string;
  name: string;
  kind: ModelProviderKind;
  baseUrl: string | null;
  model: string | null;
  hasKey: boolean;
  serves: { agents: boolean; decisions: boolean };
  agentCount: number;
  /** Só `chatgpt_subscription`: uma entrada por computador da organização. */
  logins?: ModelProviderLogin[];
};
export type Decision = {
  mode: 'env' | 'rules' | 'provider';
  providerId: string | null;
  model: string | null;
  minConfidence: number;
  timeoutMs: number;
};
export type ModelSettings = {
  agentProviderId: string | null;
  decision: Decision;
};
export type ModelsData = {
  providers: ModelProvider[];
  settings: ModelSettings;
  /** Provedor da decisão nas variáveis do servidor; `null` = só regras. */
  decisionFromEnv: string | null;
};
export type ProviderFields = {
  name?: string;
  key?: string;
  baseUrl?: string;
  model?: string | null;
};
export type TestInput = Omit<ProviderFields, 'name'> & {
  id?: string;
  kind?: ModelProviderKind;
  decision?: boolean;
};
export type TestResult =
  | { ok: true; latencyMs: number; answer?: string; confidence?: number }
  | {
      ok: false;
      reason:
        | 'http'
        | 'timeout'
        | 'network'
        | 'invalid_response'
        | 'private_address';
      status?: number;
      detail?: string;
    };
export type ModelsApi = {
  load(orgId: string): Promise<ModelsData>;
  create(
    orgId: string,
    input: ProviderFields & { name: string; kind: ModelProviderKind },
  ): Promise<ModelProvider>;
  update(
    orgId: string,
    id: string,
    patch: ProviderFields,
  ): Promise<ModelProvider>;
  remove(orgId: string, id: string): Promise<void>;
  test(orgId: string, input: TestInput): Promise<TestResult>;
  saveSettings(
    orgId: string,
    patch: { agentProviderId?: string | null; decision?: Partial<Decision> },
  ): Promise<ModelSettings>;
  startLogin(
    orgId: string,
    providerId: string,
    machineId: string,
  ): Promise<ModelProviderLogin>;
  cancelLogin(
    orgId: string,
    providerId: string,
    machineId: string,
  ): Promise<void>;
  logout(orgId: string, providerId: string, machineId: string): Promise<void>;
};

export const modelsKey = (orgId: string) => ['models', orgId];

/** Enquanto houver login aguardando, a tela busca de novo a cada 5 s (o evento pode se perder). */
export const LOGIN_POLL_MS = 5000;
export const modelsRefetchInterval = (data: ModelsData | undefined) =>
  data?.providers.some((p) => p.logins?.some((l) => l.status === 'pending'))
    ? LOGIN_POLL_MS
    : false;

async function call<T>(
  orgId: string,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const res = await fetch(`/api/orgs/${encodeURIComponent(orgId)}${path}`, {
    credentials: 'include',
    method,
    ...(method === 'GET'
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
        }),
  });
  if (!res.ok) {
    const error = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(res.status, error?.error?.code, error?.error?.message);
  }
  return (await res.json()) as T;
}
const one = (id: string) => `/model-providers/${encodeURIComponent(id)}`;
const loginPath = (id: string, machineId: string) =>
  `${one(id)}/logins/${encodeURIComponent(machineId)}`;

export const fetchModelsApi: ModelsApi = {
  load: (orgId) => call(orgId, '/model-providers'),
  create: async (orgId, input) =>
    (
      await call<{ provider: ModelProvider }>(
        orgId,
        '/model-providers',
        'POST',
        input,
      )
    ).provider,
  update: async (orgId, id, patch) =>
    (await call<{ provider: ModelProvider }>(orgId, one(id), 'PATCH', patch))
      .provider,
  remove: async (orgId, id) => {
    await call(orgId, one(id), 'DELETE');
  },
  test: async (orgId, input) =>
    (
      await call<{ result: TestResult }>(
        orgId,
        '/model-providers/test',
        'POST',
        input,
      )
    ).result,
  saveSettings: async (orgId, patch) =>
    (
      await call<{ settings: ModelSettings }>(
        orgId,
        '/model-settings',
        'PATCH',
        patch,
      )
    ).settings,
  startLogin: async (orgId, id, machineId) =>
    (
      await call<{ login: ModelProviderLogin }>(
        orgId,
        loginPath(id, machineId),
        'POST',
      )
    ).login,
  cancelLogin: async (orgId, id, machineId) => {
    await call(orgId, `${loginPath(id, machineId)}/pending`, 'DELETE');
  },
  logout: async (orgId, id, machineId) => {
    await call(orgId, loginPath(id, machineId), 'DELETE');
  },
};
