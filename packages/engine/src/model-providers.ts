/**
 * Provedores de IA da organização (docs/specs/passo-15/02-provedores-de-ia.md): cadastro com chave cifrada, quem usa
 * cada um (agentes e camada de decisão) e o teste de conexão.
 */
import { type Db, newId, schema } from '@agents-yard/db';
import type { ModelProviderWire } from '@agents-yard/protocol';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  createAnthropicComplete,
  createInferenceLayer,
  createJevProvider,
  createLlmProvider,
  createOpenAiCompatibleComplete,
  InferenceHttpError,
  type InferenceLayer,
  type InferenceProvider,
  InvalidResponseError,
} from './inference';
import { assertPublicDestination, isPrivateAddress } from './mcp-oauth';
import { decryptSecret, encryptSecret } from './secrets';
import { TeamError } from './team-error';

export const MODEL_PROVIDER_KINDS = [
  'anthropic',
  'claude_subscription',
  'anthropic_compatible',
  'openai_compatible',
  'jev',
  'chatgpt_subscription',
] as const;
export type ModelProviderKind = (typeof MODEL_PROVIDER_KINDS)[number];

type Rule = {
  agents: boolean;
  decisions: boolean;
  /** Endereço e modelo informados pelo dono; nesse caso a chave é opcional (servidor local). */
  custom: boolean;
};
const RULES: Record<ModelProviderKind, Rule> = {
  anthropic: { agents: true, decisions: true, custom: false },
  claude_subscription: { agents: true, decisions: false, custom: false },
  anthropic_compatible: { agents: true, decisions: true, custom: true },
  openai_compatible: { agents: false, decisions: true, custom: true },
  jev: { agents: false, decisions: true, custom: false },
  chatgpt_subscription: { agents: true, decisions: false, custom: false },
};

export type ModelProviderLoginDTO = {
  machineId: string;
  machineName: string;
  online: boolean;
  codex: boolean;
  status: 'disconnected' | 'pending' | 'connected' | 'failed';
  email: string | null;
  plan: string | null;
  message: string | null;
  code?: { url: string; userCode: string; expiresAt: string };
};

export type ModelProviderDTO = {
  id: string;
  name: string;
  kind: ModelProviderKind;
  baseUrl: string | null;
  model: string | null;
  hasKey: boolean;
  serves: { agents: boolean; decisions: boolean };
  /** Agentes que usam este provedor agora, por escolha própria ou pelo padrão da org. */
  agentCount: number;
  /** Só para `chatgpt_subscription`: um estado por computador da organização. */
  logins?: ModelProviderLoginDTO[];
};
export type ModelProviderInput = {
  name: string;
  kind: ModelProviderKind;
  key?: string | undefined;
  baseUrl?: string | null | undefined;
  model?: string | null | undefined;
};
export type ModelProviderPatch = Omit<ModelProviderInput, 'name' | 'kind'> & {
  name?: string | undefined;
};
export type DecisionMode = 'env' | 'rules' | 'provider';
export type ModelSettingsDTO = {
  agentProviderId: string | null;
  decision: {
    mode: DecisionMode;
    providerId: string | null;
    model: string | null;
    minConfidence: number;
    timeoutMs: number;
  };
};
export type ModelSettingsPatch = {
  agentProviderId?: string | null | undefined;
  decision?:
    | {
        [K in keyof ModelSettingsDTO['decision']]?:
          | ModelSettingsDTO['decision'][K]
          | undefined;
      }
    | undefined;
};
export type ModelProviderTestInput = {
  /** Provedor salvo; os outros campos valem por cima dele (testar antes de salvar). */
  id?: string | undefined;
  kind?: ModelProviderKind | undefined;
  key?: string | undefined;
  baseUrl?: string | null | undefined;
  model?: string | null | undefined;
  /** Faz a pergunta de exemplo da camada de decisão em vez de só conferir a resposta. */
  decision?: boolean | undefined;
};
export type ModelProviderTestResult =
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
type Net = { fetch?: typeof fetch | undefined };
type Row = typeof schema.modelProviders.$inferSelect;
type Config = Pick<Row, 'baseUrl' | 'model'> & {
  kind: ModelProviderKind;
  key?: string | undefined;
};

const TEST_TIMEOUT_MS = 20_000;
const blank = (value: string | null | undefined) => value?.trim() || null;
const keyContext = (orgId: string, recordId: string) => ({
  orgId,
  table: 'model_providers',
  recordId,
  field: 'key_ciphertext',
});
const sealKey = (key: string, orgId: string, id: string) =>
  encryptSecret(key, process.env.SECRETS_KEY, keyContext(orgId, id));
const openKey = (row: Row) =>
  row.keyCiphertext
    ? decryptSecret<string>(
        row.keyCiphertext,
        process.env.SECRETS_KEY,
        keyContext(row.orgId, row.id),
      )
    : undefined;
/** `modelo[1m]` é uma marca do Claude Code para a janela maior; a API não conhece. */
const apiModel = (model: string | null) =>
  model?.replace(/\[1m\]$/, '') || undefined;

function normalizeUrl(kind: ModelProviderKind, value: string | null) {
  const invalid = () =>
    new TeamError(400, 'invalid_url', 'Invalid provider address');
  if (!value) throw invalid();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local =
    !host.includes('.') && !host.includes(':')
      ? true
      : /\.(localhost|local|internal)$/i.test(host) ||
        (/^[\d.]+$|:/.test(host) && isPrivateAddress(host));
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !local) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw invalid();
  const clean = url.toString().replace(/\/+$/, '');
  // O Claude Code acrescenta `/v1/messages` sozinho.
  return kind === 'anthropic_compatible' ? clean.replace(/\/v1$/, '') : clean;
}

function validConfig(
  kind: ModelProviderKind,
  input: {
    baseUrl?: string | null | undefined;
    model?: string | null | undefined;
  },
  hasKey: boolean,
) {
  const baseUrl = blank(input.baseUrl);
  const model = blank(input.model);
  if (kind === 'chatgpt_subscription') {
    if (baseUrl || hasKey)
      throw new TeamError(
        400,
        'invalid_body',
        'This provider does not accept a key or address',
      );
    return { baseUrl: null, model };
  }
  if (!RULES[kind].custom) {
    if (baseUrl)
      throw new TeamError(
        400,
        'invalid_body',
        'This provider has a fixed address',
      );
    if (!hasKey) throw new TeamError(400, 'key_required', 'Key is required');
    return {
      baseUrl: null,
      model: kind === 'claude_subscription' ? null : model,
    };
  }
  const url = normalizeUrl(kind, baseUrl);
  if (!model) throw new TeamError(400, 'model_required', 'Model is required');
  return { baseUrl: url, model };
}

async function loadRow(db: Db, orgId: string, id: string) {
  const [row] = await db
    .select()
    .from(schema.modelProviders)
    .where(
      and(
        eq(schema.modelProviders.orgId, orgId),
        eq(schema.modelProviders.id, id),
      ),
    );
  return row;
}

async function requireRow(db: Db, orgId: string, id: string) {
  const row = await loadRow(db, orgId, id);
  if (!row) throw new TeamError(404, 'not_found', 'Provider not found');
  return row;
}

async function assertNameFree(
  db: Db,
  orgId: string,
  name: string,
  exceptId?: string,
) {
  const [same] = await db
    .select({ id: schema.modelProviders.id })
    .from(schema.modelProviders)
    .where(
      and(
        eq(schema.modelProviders.orgId, orgId),
        eq(schema.modelProviders.name, name),
      ),
    );
  if (same && same.id !== exceptId)
    throw new TeamError(409, 'name_taken', 'Provider name is already taken');
}

/** Confere que o provedor é da org e serve para o uso pedido. */
export async function assertProviderServes(
  db: Db,
  orgId: string,
  id: string | null | undefined,
  use: 'agents' | 'decisions',
) {
  const row = id ? await loadRow(db, orgId, id) : undefined;
  if (!row || !RULES[row.kind as ModelProviderKind][use])
    throw new TeamError(
      400,
      'invalid_provider',
      `Provider cannot be used for ${use}`,
    );
  return row;
}

export async function listModelProviders(
  db: Db,
  orgId: string,
): Promise<ModelProviderDTO[]> {
  const [rows, usage, settings] = await Promise.all([
    db
      .select()
      .from(schema.modelProviders)
      .where(eq(schema.modelProviders.orgId, orgId))
      .orderBy(asc(schema.modelProviders.name)),
    db
      .select({
        mode: schema.agents.modelProviderMode,
        id: schema.agents.modelProviderId,
        total: sql<number>`count(*)::int`,
      })
      .from(schema.agents)
      .where(
        and(eq(schema.agents.orgId, orgId), isNull(schema.agents.deletedAt)),
      )
      .groupBy(schema.agents.modelProviderMode, schema.agents.modelProviderId),
    loadModelSettings(db, orgId),
  ]);
  const subscriptionIds = rows
    .filter((row) => row.kind === 'chatgpt_subscription')
    .map((row) => row.id);
  const [machines, logins] = subscriptionIds.length
    ? await Promise.all([
        db
          .select({ id: schema.machines.id, name: schema.machines.name })
          .from(schema.machines)
          .where(eq(schema.machines.orgId, orgId))
          .orderBy(asc(schema.machines.name), asc(schema.machines.id)),
        db
          .select()
          .from(schema.modelProviderLogins)
          .where(
            and(
              eq(schema.modelProviderLogins.orgId, orgId),
              inArray(schema.modelProviderLogins.providerId, subscriptionIds),
            ),
          ),
      ])
    : [[], []];
  return rows.map((row) => {
    const kind = row.kind as ModelProviderKind;
    const { agents, decisions } = RULES[kind];
    return {
      id: row.id,
      name: row.name,
      kind,
      baseUrl: row.baseUrl,
      model: row.model,
      hasKey: row.keyCiphertext !== null,
      serves: { agents, decisions },
      agentCount: usage
        .filter(
          (item) =>
            item.id === row.id ||
            (item.mode === 'default' && settings.agentProviderId === row.id),
        )
        .reduce((sum, item) => sum + item.total, 0),
      ...(kind === 'chatgpt_subscription'
        ? {
            logins: machines.map((machine) => {
              const login = logins.find(
                (item) =>
                  item.providerId === row.id && item.machineId === machine.id,
              );
              return {
                machineId: machine.id,
                machineName: machine.name,
                online: false,
                codex: false,
                status:
                  (login?.status as ModelProviderLoginDTO['status']) ??
                  'disconnected',
                email: login?.email ?? null,
                plan: login?.plan ?? null,
                message: login?.message ?? null,
              };
            }),
          }
        : {}),
    };
  });
}

const toDTO = async (db: Db, orgId: string, id: string) => {
  const found = (await listModelProviders(db, orgId)).find(
    (item) => item.id === id,
  );
  if (!found) throw new TeamError(404, 'not_found', 'Provider not found');
  return found;
};

export async function createModelProvider(
  db: Db,
  orgId: string,
  input: ModelProviderInput,
) {
  const key = blank(input.key);
  const config = validConfig(input.kind, input, key !== null);
  const name = input.name.trim();
  await assertNameFree(db, orgId, name);
  const id = newId();
  await db.insert(schema.modelProviders).values({
    id,
    orgId,
    name,
    kind: input.kind,
    ...config,
    keyCiphertext: key ? sealKey(key, orgId, id) : null,
  });
  return toDTO(db, orgId, id);
}

export async function updateModelProvider(
  db: Db,
  orgId: string,
  id: string,
  patch: ModelProviderPatch,
) {
  // Trava a linha: outra edição não pode trocar a chave ou o endereço entre a conferência e a escrita.
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(schema.modelProviders)
      .where(
        and(
          eq(schema.modelProviders.orgId, orgId),
          eq(schema.modelProviders.id, id),
        ),
      )
      .for('update');
    if (!row) throw new TeamError(404, 'not_found', 'Provider not found');
    const key = blank(patch.key);
    // A chave vai junto com o endereço a que pertence: outra edição pode ter trocado o endereço nesse meio-tempo.
    if (key && RULES[row.kind as ModelProviderKind].custom && !patch.baseUrl)
      throw new TeamError(400, 'invalid_url', 'A new key requires the address');
    const config = validConfig(
      row.kind as ModelProviderKind,
      {
        baseUrl: patch.baseUrl === undefined ? row.baseUrl : patch.baseUrl,
        model: patch.model === undefined ? row.model : patch.model,
      },
      key !== null || row.keyCiphertext !== null,
    );
    assertKeyStaysHome(row, config.baseUrl, key);
    const name = patch.name?.trim() ?? row.name;
    await assertNameFree(tx, orgId, name, id);
    await tx
      .update(schema.modelProviders)
      .set({
        name,
        ...config,
        ...(key ? { keyCiphertext: sealKey(key, orgId, id) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.modelProviders.id, id));
  });
  return toDTO(db, orgId, id);
}

/** A chave salva só vai para o endereço com que foi cadastrada. */
function assertKeyStaysHome(
  row: Row,
  baseUrl: string | null,
  key: string | null,
) {
  if (row.keyCiphertext && !key && baseUrl !== row.baseUrl)
    throw new TeamError(
      400,
      'key_required',
      'Changing the address requires the key again',
    );
}

export async function deleteModelProvider(db: Db, orgId: string, id: string) {
  await requireRow(db, orgId, id);
  await db.transaction(async (tx) => {
    await tx
      .update(schema.agents)
      .set({ modelProviderMode: 'default', modelProviderId: null, model: null })
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.modelProviderId, id),
        ),
      );
    await tx
      .update(schema.modelSettings)
      .set({ agentProviderId: null })
      .where(
        and(
          eq(schema.modelSettings.orgId, orgId),
          eq(schema.modelSettings.agentProviderId, id),
        ),
      );
    await tx
      .update(schema.modelSettings)
      .set({
        decisionMode: 'env',
        decisionProviderId: null,
        decisionModel: null,
      })
      .where(
        and(
          eq(schema.modelSettings.orgId, orgId),
          eq(schema.modelSettings.decisionProviderId, id),
        ),
      );
    await tx
      .delete(schema.modelProviders)
      .where(eq(schema.modelProviders.id, id));
  });
}

export async function loadModelSettings(
  db: Db,
  orgId: string,
): Promise<ModelSettingsDTO> {
  const [row] = await db
    .select()
    .from(schema.modelSettings)
    .where(eq(schema.modelSettings.orgId, orgId));
  return {
    agentProviderId: row?.agentProviderId ?? null,
    decision: {
      mode: (row?.decisionMode ?? 'env') as DecisionMode,
      providerId: row?.decisionProviderId ?? null,
      model: row?.decisionModel ?? null,
      minConfidence: row?.decisionMinConfidence ?? 0.6,
      timeoutMs: row?.decisionTimeoutMs ?? 4000,
    },
  };
}

export async function updateModelSettings(
  db: Db,
  orgId: string,
  patch: ModelSettingsPatch,
) {
  const current = await loadModelSettings(db, orgId);
  const wanted = patch.decision ?? {};
  const decision: ModelSettingsDTO['decision'] = {
    mode: wanted.mode ?? current.decision.mode,
    providerId:
      wanted.providerId === undefined
        ? current.decision.providerId
        : wanted.providerId,
    model: wanted.model === undefined ? current.decision.model : wanted.model,
    minConfidence: wanted.minConfidence ?? current.decision.minConfidence,
    timeoutMs: wanted.timeoutMs ?? current.decision.timeoutMs,
  };
  const agentProviderId =
    patch.agentProviderId === undefined
      ? current.agentProviderId
      : patch.agentProviderId;
  if (patch.agentProviderId)
    await assertProviderServes(db, orgId, patch.agentProviderId, 'agents');
  if (decision.mode === 'provider')
    await assertProviderServes(db, orgId, decision.providerId, 'decisions');
  const values = {
    agentProviderId,
    decisionMode: decision.mode,
    decisionProviderId:
      decision.mode === 'provider' ? decision.providerId : null,
    decisionModel: decision.mode === 'provider' ? blank(decision.model) : null,
    decisionMinConfidence: decision.minConfidence,
    decisionTimeoutMs: decision.timeoutMs,
    updatedAt: new Date(),
  };
  await db
    .insert(schema.modelSettings)
    .values({ orgId, ...values })
    .onConflictDoUpdate({ target: schema.modelSettings.orgId, set: values });
  return loadModelSettings(db, orgId);
}

/**
 * Conecta no endereço já conferido, para o DNS não mudar entre a conferência e a conexão. O certificado segue
 * validado para o nome original.
 */
export function pinnedRequest(
  url: string,
  address: string,
  init?: RequestInit,
): { url: string; init: BunFetchRequestInit } {
  const target = new URL(url);
  const headers = new Headers(init?.headers);
  headers.set('host', target.host);
  const serverName = target.hostname;
  target.hostname = address.includes(':') ? `[${address}]` : address;
  return {
    url: target.toString(),
    init: { ...init, headers, tls: { serverName } } as BunFetchRequestInit,
  };
}

/** Chamadas do servidor: sem redirecionamento e, com endereço informado, só para destino público. */
function guardedFetch(config: Config, net: Net): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const address = config.baseUrl
      ? await assertPublicDestination(new URL(url))
      : undefined;
    const target = address ? pinnedRequest(url, address, init) : { url, init };
    return (net.fetch ?? fetch)(target.url, {
      ...target.init,
      redirect: 'error',
    });
  }) as typeof fetch;
}

function complete(config: Config, net: Net) {
  const base = {
    model: apiModel(config.model),
    fetch: guardedFetch(config, net),
  };
  return config.kind === 'openai_compatible'
    ? createOpenAiCompatibleComplete({
        ...base,
        baseUrl: config.baseUrl ?? '',
        apiKey: config.key,
      })
    : createAnthropicComplete({
        ...base,
        apiKey: config.key ?? '',
        ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
      });
}

function inferenceProvider(config: Config, net: Net): InferenceProvider {
  return config.kind === 'jev'
    ? createJevProvider({
        apiKey: config.key ?? '',
        model: apiModel(config.model),
        fetch: guardedFetch(config, net),
      })
    : createLlmProvider({ id: config.kind, complete: complete(config, net) });
}

const SAMPLE = {
  state:
    'Tema: publicar a versão nova\n[@ana] Terminei a revisão. Bruno, pode publicar.',
  questions: [
    {
      id: 'next_speaker',
      kind: 'choice' as const,
      prompt: 'Quem deve falar em seguida?',
      options: ['ana', 'bruno'],
    },
  ],
};

/** Faz uma chamada real e mínima. O motivo da falha volta para a tela, sem a chave. */
export async function testModelProvider(
  db: Db,
  orgId: string,
  input: ModelProviderTestInput,
  net: Net = {},
): Promise<ModelProviderTestResult> {
  const row = input.id ? await requireRow(db, orgId, input.id) : undefined;
  const kind = (row?.kind ?? input.kind) as ModelProviderKind | undefined;
  if (!kind || !RULES[kind].decisions)
    throw new TeamError(
      400,
      'test_unavailable',
      'This provider is only checked when an agent runs',
    );
  const typed = blank(input.key);
  const { baseUrl, model } = validConfig(
    kind,
    {
      baseUrl: input.baseUrl === undefined ? row?.baseUrl : input.baseUrl,
      model: blank(input.model) ?? row?.model,
    },
    typed !== null || Boolean(row?.keyCiphertext),
  );
  if (row) assertKeyStaysHome(row, baseUrl, typed);
  const config: Config = {
    kind,
    baseUrl,
    model,
    key: typed ?? (row ? readableKey(row) : undefined),
  };
  const startedAt = Date.now();
  try {
    const signal = { timeoutMs: TEST_TIMEOUT_MS };
    if (!input.decision && kind !== 'jev') {
      await complete(config, net)('Responda apenas: ok', signal);
      return { ok: true, latencyMs: Date.now() - startedAt };
    }
    const { answers } = await inferenceProvider(config, net).infer({
      ...SAMPLE,
      ...signal,
    });
    const answer = answers[0];
    if (!answer?.choice) return { ok: false, reason: 'invalid_response' };
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      answer: answer.choice,
      confidence: answer.confidence,
    };
  } catch (error) {
    return failure(error, config.key);
  }
}

function readableKey(row: Row) {
  try {
    return openKey(row);
  } catch {
    throw new TeamError(409, 'key_unreadable', 'Saved key cannot be read');
  }
}

function failure(error: unknown, key?: string): ModelProviderTestResult {
  if (error instanceof InferenceHttpError) {
    const detail = key
      ? error.detail.replaceAll(key, '[redacted]')
      : error.detail;
    return {
      ok: false,
      reason: 'http',
      status: error.status,
      ...(detail ? { detail: detail.slice(0, 300) } : {}),
    };
  }
  if (error instanceof InvalidResponseError || error instanceof SyntaxError)
    return { ok: false, reason: 'invalid_response' };
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError')
    return { ok: false, reason: 'timeout' };
  if (error instanceof Error && error.message.includes('not public'))
    return { ok: false, reason: 'private_address' };
  return { ok: false, reason: 'network' };
}

export type AgentProvider =
  | {
      ok: true;
      provider: ModelProviderWire;
      model: string | null;
      /** Entra no hash da sessão: mudou o provedor, começa sessão nova. */
      identity: Record<string, string | null>;
    }
  | {
      ok: false;
      reason: 'provider_missing' | 'key_unreadable' | 'login_required';
    }
  | null;

/** Provedor do turno: escolha do agente, senão o padrão da org, senão `null` (login do computador). */
export async function resolveAgentProvider(
  db: Db,
  agent: Pick<
    typeof schema.agents.$inferSelect,
    'orgId' | 'model' | 'modelProviderMode' | 'modelProviderId' | 'machineId'
  >,
): Promise<AgentProvider> {
  if (agent.modelProviderMode === 'machine') return null;
  const own = agent.modelProviderMode === 'provider';
  const id = own
    ? agent.modelProviderId
    : (await loadModelSettings(db, agent.orgId)).agentProviderId;
  if (!id) return null;
  const row = await loadRow(db, agent.orgId, id);
  if (!row) return { ok: false, reason: 'provider_missing' };
  const kind = row.kind as ModelProviderWire['kind'];
  if (
    kind === 'chatgpt_subscription' &&
    (!agent.machineId ||
      !(
        await db
          .select({ status: schema.modelProviderLogins.status })
          .from(schema.modelProviderLogins)
          .where(
            and(
              eq(schema.modelProviderLogins.orgId, agent.orgId),
              eq(schema.modelProviderLogins.providerId, row.id),
              eq(schema.modelProviderLogins.machineId, agent.machineId),
              eq(schema.modelProviderLogins.status, 'connected'),
            ),
          )
      )[0])
  )
    return { ok: false, reason: 'login_required' };
  let key: string | undefined;
  try {
    key = openKey(row);
  } catch {
    console.error('model provider key cannot be read', { providerId: row.id });
    return { ok: false, reason: 'key_unreadable' };
  }
  const compatible = kind === 'anthropic_compatible';
  return {
    ok: true,
    provider: {
      kind,
      ...(kind === 'chatgpt_subscription' ? { id: row.id } : {}),
      ...(key ? { key } : {}),
      ...(row.baseUrl ? { baseUrl: row.baseUrl } : {}),
      ...((compatible || kind === 'chatgpt_subscription') && row.model
        ? { model: row.model }
        : {}),
    },
    // No padrão da assinatura, um modelo do Claude configurado no agente não serve para o Codex.
    model:
      (compatible || kind === 'chatgpt_subscription') && !own
        ? row.model
        : (agent.model ?? row.model),
    identity: { id: row.id, kind, baseUrl: row.baseUrl },
  };
}

/** Camada de decisão da org: o que está na tela; sem configuração, a camada do ambiente. */
export async function resolveInferenceLayer(
  db: Db,
  orgId: string,
  fromEnv?: InferenceLayer,
  net: Net = {},
): Promise<InferenceLayer | undefined> {
  const { decision } = await loadModelSettings(db, orgId);
  if (decision.mode === 'env') return fromEnv;
  if (decision.mode === 'rules' || !decision.providerId) return undefined;
  const row = await loadRow(db, orgId, decision.providerId);
  if (!row) return undefined;
  let key: string | undefined;
  try {
    key = openKey(row);
  } catch {
    console.error('model provider key cannot be read', { providerId: row.id });
    return undefined;
  }
  return createInferenceLayer({
    primary: inferenceProvider(
      {
        kind: row.kind as ModelProviderKind,
        baseUrl: row.baseUrl,
        model: decision.model ?? row.model,
        key,
      },
      net,
    ),
    minConfidence: decision.minConfidence,
    timeoutMs: decision.timeoutMs,
    onError: (error) =>
      console.warn('decision provider failed; using rules', {
        providerId: row.id,
        ...failure(error, key),
      }),
  });
}
