import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import type {
  BrainEvent,
  BrainTurn,
  ModelProviderLoginDTO,
} from '@agents-yard/engine';
import type {
  CliResult,
  FsDelete,
  FsList,
  FsMkdir,
  FsMove,
  FsRead,
  FsResult,
  FsWrite,
  GitWorktreeCreate,
  GitWorktreeRemove,
  GitWorktreeResult,
  HelloCapabilities,
  McpCall,
  McpResult,
  ProviderLoginUpdate,
} from '@agents-yard/protocol';
import { PROTOCOL_VERSION } from '@agents-yard/protocol';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { isAuthenticatedMcpHook } from '../mcp-call';
import type { EventReference } from '../realtime/events';

export interface RunnerSocket {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  data: Record<string, unknown>;
}
export type MachineHub = ReturnType<typeof createMachineHub>;
type Timers = {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};
type Pending = {
  socket: RunnerSocket;
  queue: BrainEvent[];
  wake: (() => void) | null;
  done: boolean;
  toolToken: string;
};
export type FileOperation =
  | Omit<FsList, 'id' | 'orgId'>
  | Omit<FsRead, 'id' | 'orgId'>
  | Omit<FsWrite, 'id' | 'orgId'>
  | Omit<FsDelete, 'id' | 'orgId'>
  | Omit<FsMkdir, 'id' | 'orgId'>
  | Omit<FsMove, 'id' | 'orgId'>;
type PendingCliCheck = {
  socket: RunnerSocket;
  resolve: (availability: CliResult['availability'] | null) => void;
  timeout: unknown;
};
type PendingFile = {
  socket: RunnerSocket;
  resolve(result: FsResult): void;
  reject(error: MachineFileError): void;
  timeout: unknown;
};
type PendingGit = {
  socket: RunnerSocket;
  resolve(result: GitWorktreeResult): void;
  reject(error: Error): void;
  timeout: unknown;
};
type ProviderRequestKind = 'login' | 'logout' | 'status';
type ProviderRequest = {
  id: string;
  socket: RunnerSocket;
  machineId: string;
  orgId: string;
  providerId: string;
  kind: ProviderRequestKind;
  generation: number;
  deadlineAt: number;
  timeout: unknown;
  initialResolvers: Array<(result: ProviderLoginOperationResult) => void>;
  initialSettled: boolean;
};
type ProviderLoginOperationResult =
  | { ok: true; login: ModelProviderLoginDTO }
  | {
      ok: false;
      code:
        | 'machine_offline'
        | 'codex_missing'
        | 'start_failed'
        | 'logout_failed';
    };
type PendingLoginCode = {
  machineId: string;
  machineName: string;
  orgId: string;
  providerId: string;
  requestId: string;
  code: NonNullable<ModelProviderLoginDTO['code']>;
};
export class MachineFileError extends Error {
  constructor(public readonly code: 'machine_offline') {
    super('Runner machine is offline');
  }
}
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MCP_CALL_TIMEOUT_MS = 30_000;
const MCP_ELICITATION_HUB_TIMEOUT_MS = 240_000;
const PROVIDER_LOGIN_TIMEOUT_MS = 15 * 60_000;
const PROVIDER_REQUEST_TIMEOUT_MS = 30_000;
const FRAME_MAX_BASE64 = 273068;
const EVIDENCE_MAX_BYTES = 1024 * 1024;
const PERMISSION_STATES = ['granted', 'denied', 'unknown'];
const END_REASONS = [
  'expired',
  'run_ended',
  'stopped_by_user',
  'disabled',
  'permissions_revoked',
  'idle',
  'closed_by_agent',
  'error',
];
const PROVIDER_MESSAGES = [
  'code_expired',
  'start_failed',
  'credential_failed',
  'account_unavailable',
  'timeout',
];
type MachineCtx = { orgId: string; machineId: string };
/** Destino dos frames de tela v11 (passo 10). Sempre recebe org e máquina autenticadas pelo hub. */
export interface ScreenFrameSink {
  started(
    ctx: MachineCtx,
    frame: { runId: string; agentId: string; startedAt: string },
  ): Promise<void> | void;
  ended(
    ctx: MachineCtx,
    frame: {
      runId: string;
      sessionKind: 'browser' | 'desktop';
      reason: string;
      endedAt: string;
    },
  ): Promise<void> | void;
  frame(
    ctx: MachineCtx,
    frame: Record<string, unknown> & {
      runId: string;
      sessionKind: 'browser' | 'desktop';
    },
  ): Promise<void> | void;
  tabs?(
    ctx: MachineCtx,
    frame: Record<string, unknown> & { runId: string; sessionKind: 'browser' },
  ): Promise<void> | void;
  navResult?(
    ctx: MachineCtx,
    frame: Record<string, unknown> & { runId: string },
  ): Promise<void> | void;
  controlAck(
    ctx: MachineCtx,
    frame: Record<string, unknown>,
  ): Promise<void> | void;
  permissions(
    ctx: MachineCtx,
    frame: { accessibility: string; screenRecording: string },
  ): Promise<void> | void;
  profileDeleted?(
    ctx: MachineCtx,
    frame: Record<string, unknown>,
  ): Promise<void> | void;
  evidenceUpload(
    ctx: MachineCtx,
    frame: {
      runId: string;
      seq: number;
      kind: 'browser' | 'desktop';
      mime: string;
      data: string;
    },
  ): Promise<{ evidenceId?: string; ok: boolean; code?: string }>;
}
function onlyKeys(
  v: Record<string, unknown>,
  required: string[],
  optional: string[] = [],
) {
  const keys = Object.keys(v);
  return (
    required.every((key) => key in v) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
}
function validCapabilities(v: unknown) {
  if (!isObject(v) || !exactKeys(v, ['browser', 'desktop'])) return false;
  const { browser, desktop } = v;
  return (
    isObject(browser) &&
    onlyKeys(browser, ['installed'], ['version']) &&
    typeof browser.installed === 'boolean' &&
    (browser.version === undefined || typeof browser.version === 'string') &&
    isObject(desktop) &&
    onlyKeys(
      desktop,
      ['platform', 'supported', 'accessibility', 'screenRecording'],
      ['hostApp'],
    ) &&
    ['darwin', 'linux', 'windows'].includes(String(desktop.platform)) &&
    typeof desktop.supported === 'boolean' &&
    (desktop.hostApp === undefined || typeof desktop.hostApp === 'string') &&
    PERMISSION_STATES.includes(String(desktop.accessibility)) &&
    PERMISSION_STATES.includes(String(desktop.screenRecording))
  );
}
const isKind = (v: unknown): v is 'browser' | 'desktop' =>
  v === 'browser' || v === 'desktop';
const errorEvent = (
  code: 'machine_offline' | 'crashed' | 'canceled' | 'protocol',
  message: string,
): BrainEvent => ({
  type: 'error',
  code,
  message,
  retryable: code === 'machine_offline' || code === 'crashed',
});
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((key) => key in v);
const brainErrorCodes = new Set([
  'machine_offline',
  'cli_missing',
  'cli_not_logged_in',
  'plan_limit',
  'session_lost',
  'timeout',
  'crashed',
  'canceled',
  'protocol',
  'empty_reply',
  'cli_env_conflict',
  'git_credentials_required',
  'git_operation_failed',
  'invalid_repo_url',
  'invalid_git_request',
  'unsafe_git_path',
  'provider_rejected',
  'unknown',
]);
function validEvent(v: unknown): v is BrainEvent {
  if (!isObject(v)) return false;
  if (v.type === 'session')
    return (
      exactKeys(v, ['type', 'sessionId']) && typeof v.sessionId === 'string'
    );
  if (v.type === 'text_delta')
    return exactKeys(v, ['type', 'text']) && typeof v.text === 'string';
  if (v.type === 'limit')
    return (
      exactKeys(v, ['type', 'resetsAt']) &&
      (v.resetsAt === null ||
        (typeof v.resetsAt === 'string' &&
          !Number.isNaN(Date.parse(v.resetsAt))))
    );
  if (v.type === 'usage')
    return (
      exactKeys(v, [
        'type',
        'source',
        'model',
        'inputTokens',
        'outputTokens',
        'cacheReadTokens',
        'cacheWriteTokens',
        'costUsd',
        'partial',
      ]) &&
      (v.source === 'plan' || v.source === 'api') &&
      typeof v.model === 'string' &&
      [
        'inputTokens',
        'outputTokens',
        'cacheReadTokens',
        'cacheWriteTokens',
      ].every((k) => Number.isInteger(v[k]) && Number(v[k]) >= 0) &&
      Number.isFinite(v.costUsd) &&
      typeof v.partial === 'boolean'
    );
  if (v.type === 'tool_call')
    return (
      exactKeys(v, ['type', 'toolUseId', 'name', 'input', 'origin']) &&
      typeof v.toolUseId === 'string' &&
      typeof v.name === 'string' &&
      (v.origin === 'cli' || v.origin === 'native')
    );
  if (v.type === 'tool_result')
    return (
      exactKeys(v, ['type', 'toolUseId', 'ok', 'output']) &&
      typeof v.toolUseId === 'string' &&
      typeof v.ok === 'boolean' &&
      typeof v.output === 'string' &&
      Buffer.byteLength(v.output, 'utf8') <= 16 * 1024
    );
  return false;
}
function validHello(f: Record<string, unknown>) {
  const ex = f.executors;
  if (!isObject(ex) || !isObject(ex.claude)) return false;
  const cl = ex.claude;
  const codex = ex.codex;
  return (
    validCapabilities(f.capabilities) &&
    f.type === 'hello' &&
    typeof f.token === 'string' &&
    f.token.length > 0 &&
    f.protocolVersion === PROTOCOL_VERSION &&
    typeof f.os === 'string' &&
    typeof f.arch === 'string' &&
    typeof f.runnerVersion === 'string' &&
    typeof cl.available === 'boolean' &&
    (cl.version === null || typeof cl.version === 'string') &&
    (codex === undefined ||
      (isObject(codex) &&
        exactKeys(codex, ['available', 'version']) &&
        typeof codex.available === 'boolean' &&
        (codex.version === null || typeof codex.version === 'string'))) &&
    Object.keys(f).every((k) =>
      [
        'type',
        'token',
        'protocolVersion',
        'os',
        'arch',
        'runnerVersion',
        'executors',
        'capabilities',
      ].includes(k),
    ) &&
    Object.keys(ex).every((k) => k === 'claude' || k === 'codex') &&
    exactKeys(cl, ['available', 'version'])
  );
}
function validProviderLoginUpdate(
  value: Record<string, unknown>,
): value is Record<string, unknown> & ProviderLoginUpdate {
  const allowedStatus = [
    'pending',
    'connected',
    'disconnected',
    'failed',
  ].includes(String(value.status));
  const bounded = (candidate: unknown, max: number) =>
    typeof candidate === 'string' &&
    candidate.length > 0 &&
    candidate.length <= max &&
    !candidate.split('').some((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127;
    });
  let validUrl = true;
  if (value.verificationUrl !== undefined) {
    try {
      const url = new URL(String(value.verificationUrl));
      validUrl =
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        bounded(value.verificationUrl, 2048);
    } catch {
      validUrl = false;
    }
  }
  return (
    value.type === 'provider.login.update' &&
    onlyKeys(
      value,
      ['type', 'id', 'orgId', 'providerId', 'status'],
      ['verificationUrl', 'userCode', 'email', 'plan', 'message'],
    ) &&
    bounded(value.id, 128) &&
    bounded(value.orgId, 200) &&
    bounded(value.providerId, 200) &&
    allowedStatus &&
    validUrl &&
    (value.userCode === undefined || bounded(value.userCode, 128)) &&
    (value.email === undefined ||
      (typeof value.email === 'string' &&
        bounded(value.email, 320) &&
        /^[^\s@]+@[^\s@]+$/u.test(value.email))) &&
    (value.plan === undefined || bounded(value.plan, 100)) &&
    (value.message === undefined ||
      (typeof value.message === 'string' &&
        PROVIDER_MESSAGES.includes(value.message))) &&
    (value.status !== 'pending' ||
      (value.verificationUrl !== undefined && value.userCode !== undefined))
  );
}
function maskProviderEmail(value: string | undefined) {
  if (!value) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return null;
  const local = value.slice(0, at);
  return `${local[0]}***@${value.slice(at + 1)}`;
}
export function createMachineHub({
  db,
  mcpCall,
  cliAuthorize,
  publishEvent,
  screen,
  clock = () => new Date(),
  timers = globalThis,
}: {
  screen?: ScreenFrameSink;
  db: Db;
  /** `isActive`: a chamada ainda espera resposta (sem prazo vencido, fim de turno ou queda da conexão). */
  mcpCall?: (
    call: McpCall,
    turn: BrainTurn,
    isActive: () => boolean,
  ) => Promise<McpResult> | McpResult;
  cliAuthorize?: (
    request: {
      runId: string;
      turnSeq: number;
      cliToolId: string;
      argv: string[];
      cwd: string;
      home: string;
    },
    turn: BrainTurn,
  ) => Promise<boolean> | boolean;
  publishEvent?: (event: EventReference) => Promise<void>;
  clock?: () => Date;
  timers?: Timers;
}) {
  const sockets = new Map<string, RunnerSocket>();
  const pending = new Map<string, Pending>();
  const pendingFiles = new Map<string, PendingFile>();
  const pendingGit = new Map<string, PendingGit>();
  const pendingCliChecks = new Map<string, PendingCliCheck>();
  const pendingProfiles = new Map<
    string,
    {
      socket: RunnerSocket;
      resolve(result: { ok: boolean; code?: string }): void;
      timeout: unknown;
    }
  >();
  const providerRequests = new Map<string, ProviderRequest>();
  const pendingProviderLogins = new Map<string, PendingLoginCode>();
  const providerGeneration = new Map<string, number>();
  const providerWrites = new Map<string, Promise<unknown>>();
  const helloTimers = new Map<RunnerSocket, unknown>();
  const heartbeatTimers = new Map<RunnerSocket, unknown>();
  const machineForSocket = new Map<RunnerSocket, string>();
  const orgForSocket = new Map<RunnerSocket, string>();
  const protocolForSocket = new Map<RunnerSocket, number>();
  const codexForSocket = new Map<
    RunnerSocket,
    { available: boolean; version: string | null }
  >();
  const activeTurns = new Map<string, BrainTurn>();
  const handshakeForSocket = new Map<
    RunnerSocket,
    { machineId: string; generation: number }
  >();
  const handshakeGeneration = new Map<string, number>();
  const closed = new WeakSet<RunnerSocket>();
  const lastTouch = new Map<string, number>();
  const fire = (p: Promise<unknown>) => {
    void p.catch(() => {});
  };
  const touch = (machineId: string) => {
    const now = clock().getTime();
    if (now - (lastTouch.get(machineId) ?? -Infinity) < 10_000) return;
    lastTouch.set(machineId, now);
    fire(
      db
        .update(schema.machines)
        .set({ lastSeenAt: new Date(now) })
        .where(eq(schema.machines.id, machineId)),
    );
  };
  const send = (s: RunnerSocket, f: unknown) => s.send(JSON.stringify(f));
  const providerKey = (providerId: string, machineId: string) =>
    `${providerId}\0${machineId}`;
  async function withProviderWrite<T>(key: string, work: () => Promise<T>) {
    const previous = providerWrites.get(key) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(work);
    providerWrites.set(key, current);
    try {
      return await current;
    } finally {
      if (providerWrites.get(key) === current) providerWrites.delete(key);
    }
  }
  const publishModelsUpdated = (orgId: string) => {
    if (publishEvent) fire(publishEvent({ type: 'models.updated', orgId }));
  };
  const resolveProviderRequest = (
    request: ProviderRequest,
    result: ProviderLoginOperationResult,
  ) => {
    if (request.initialSettled) return;
    request.initialSettled = true;
    for (const resolve of request.initialResolvers) resolve(result);
    request.initialResolvers = [];
  };
  const finishProviderRequest = (
    request: ProviderRequest,
    result: ProviderLoginOperationResult,
  ) => {
    timers.clearTimeout(request.timeout);
    if (providerRequests.get(request.id) === request)
      providerRequests.delete(request.id);
    resolveProviderRequest(request, result);
  };
  async function providerLoginDto(
    machineId: string,
    providerId: string,
    overrides: Partial<ModelProviderLoginDTO> = {},
  ): Promise<ModelProviderLoginDTO> {
    const [machine] = await db
      .select({ name: schema.machines.name })
      .from(schema.machines)
      .where(eq(schema.machines.id, machineId));
    const [stored] = await db
      .select()
      .from(schema.modelProviderLogins)
      .where(
        and(
          eq(schema.modelProviderLogins.providerId, providerId),
          eq(schema.modelProviderLogins.machineId, machineId),
        ),
      );
    return {
      machineId,
      machineName: machine?.name ?? machineId,
      online: isOnline(machineId),
      codex: codexAvailable(machineId),
      status:
        (stored?.status as ModelProviderLoginDTO['status'] | undefined) ??
        'disconnected',
      email: stored?.email ?? null,
      plan: stored?.plan ?? null,
      message: stored?.message ?? null,
      ...overrides,
    };
  }
  async function persistProviderStatus(
    request: ProviderRequest,
    update: ProviderLoginUpdate,
  ) {
    const key = providerKey(request.providerId, request.machineId);
    return withProviderWrite(key, async () => {
      if (providerGeneration.get(key) !== request.generation) return false;
      const [existing] = await db
        .select({ status: schema.modelProviderLogins.status })
        .from(schema.modelProviderLogins)
        .where(
          and(
            eq(schema.modelProviderLogins.providerId, request.providerId),
            eq(schema.modelProviderLogins.machineId, request.machineId),
            eq(schema.modelProviderLogins.orgId, request.orgId),
          ),
        );
      if (
        request.kind === 'status' &&
        update.status !== 'connected' &&
        update.message !== 'account_unavailable' &&
        existing?.status === 'connected'
      )
        return false;
      if (providerGeneration.get(key) !== request.generation) return false;
      await db
        .insert(schema.modelProviderLogins)
        .values({
          providerId: request.providerId,
          machineId: request.machineId,
          orgId: request.orgId,
          status: update.status as 'connected' | 'disconnected' | 'failed',
          email:
            update.status === 'connected'
              ? maskProviderEmail(update.email)
              : null,
          plan: update.status === 'connected' ? (update.plan ?? null) : null,
          message: update.message ?? null,
          updatedAt: clock(),
        })
        .onConflictDoUpdate({
          target: [
            schema.modelProviderLogins.providerId,
            schema.modelProviderLogins.machineId,
          ],
          set: {
            orgId: request.orgId,
            status: update.status as 'connected' | 'disconnected' | 'failed',
            email:
              update.status === 'connected'
                ? maskProviderEmail(update.email)
                : null,
            plan: update.status === 'connected' ? (update.plan ?? null) : null,
            message: update.message ?? null,
            updatedAt: clock(),
          },
        });
      publishModelsUpdated(request.orgId);
      return true;
    });
  }
  async function providerRequestTimeout(request: ProviderRequest) {
    if (providerRequests.get(request.id) !== request) return;
    const key = providerKey(request.providerId, request.machineId);
    const current = providerGeneration.get(key) === request.generation;
    if (request.kind === 'login' && current) {
      const timeoutGeneration = request.generation + 1;
      providerGeneration.set(key, timeoutGeneration);
      if (pendingProviderLogins.get(key)?.requestId === request.id)
        pendingProviderLogins.delete(key);
      finishProviderRequest(request, { ok: false, code: 'start_failed' });
      if (sockets.get(request.machineId) === request.socket)
        try {
          send(request.socket, {
            type: 'provider.login.cancel',
            id: request.id,
          });
        } catch {}
      try {
        await withProviderWrite(key, async () => {
          if (providerGeneration.get(key) !== timeoutGeneration) return;
          await db
            .insert(schema.modelProviderLogins)
            .values({
              providerId: request.providerId,
              machineId: request.machineId,
              orgId: request.orgId,
              status: 'failed',
              email: null,
              plan: null,
              message: 'timeout',
              updatedAt: clock(),
            })
            .onConflictDoUpdate({
              target: [
                schema.modelProviderLogins.providerId,
                schema.modelProviderLogins.machineId,
              ],
              set: {
                status: 'failed',
                email: null,
                plan: null,
                message: 'timeout',
                updatedAt: clock(),
              },
            });
          publishModelsUpdated(request.orgId);
        });
      } catch {
        // A consulta seguinte reconcilia o estado se o banco estiver indisponível.
      }
      return;
    }
    finishProviderRequest(request, {
      ok: false,
      code: request.kind === 'login' ? 'start_failed' : 'logout_failed',
    });
  }
  async function failProviderRequest(
    request: ProviderRequest,
    message: 'start_failed',
  ) {
    const key = providerKey(request.providerId, request.machineId);
    const current = providerGeneration.get(key) === request.generation;
    const failureGeneration = current ? request.generation + 1 : null;
    if (failureGeneration !== null)
      providerGeneration.set(key, failureGeneration);
    if (pendingProviderLogins.get(key)?.requestId === request.id)
      pendingProviderLogins.delete(key);
    finishProviderRequest(request, {
      ok: false,
      code: request.kind === 'login' ? 'start_failed' : 'logout_failed',
    });
    if (request.kind === 'login' && failureGeneration !== null) {
      try {
        await withProviderWrite(key, async () => {
          if (providerGeneration.get(key) !== failureGeneration) return;
          await db
            .insert(schema.modelProviderLogins)
            .values({
              providerId: request.providerId,
              machineId: request.machineId,
              orgId: request.orgId,
              status: 'failed',
              email: null,
              plan: null,
              message,
              updatedAt: clock(),
            })
            .onConflictDoUpdate({
              target: [
                schema.modelProviderLogins.providerId,
                schema.modelProviderLogins.machineId,
              ],
              set: {
                status: 'failed',
                email: null,
                plan: null,
                message,
                updatedAt: clock(),
              },
            });
          publishModelsUpdated(request.orgId);
        });
      } catch {
        // A queda ainda encerra a chamada mesmo se o banco estiver indisponível.
      }
    }
  }
  function sendProviderRequest(
    machineId: string,
    orgId: string,
    providerId: string,
    kind: ProviderRequestKind,
  ): Promise<ProviderLoginOperationResult> {
    const socket = sockets.get(machineId);
    if (!socket || closed.has(socket) || orgForSocket.get(socket) !== orgId)
      return Promise.resolve({ ok: false, code: 'machine_offline' });
    if (!codexForSocket.get(socket)?.available)
      return Promise.resolve({ ok: false, code: 'codex_missing' });
    const key = providerKey(providerId, machineId);
    const generation = (providerGeneration.get(key) ?? 0) + 1;
    providerGeneration.set(key, generation);
    const id = randomUUID();
    const timeoutMs =
      kind === 'login'
        ? PROVIDER_LOGIN_TIMEOUT_MS
        : PROVIDER_REQUEST_TIMEOUT_MS;
    return new Promise((resolve) => {
      const request: ProviderRequest = {
        id,
        socket,
        machineId,
        orgId,
        providerId,
        kind,
        generation,
        deadlineAt: clock().getTime() + timeoutMs,
        timeout: undefined,
        initialResolvers: [resolve],
        initialSettled: false,
      };
      request.timeout = timers.setTimeout(
        () => void providerRequestTimeout(request).catch(() => {}),
        timeoutMs,
      );
      providerRequests.set(id, request);
      try {
        send(socket, {
          type:
            kind === 'login'
              ? 'provider.login.start'
              : kind === 'logout'
                ? 'provider.logout'
                : 'provider.status',
          id,
          orgId,
          providerId,
        });
      } catch {
        void failProviderRequest(request, 'start_failed');
      }
    });
  }
  async function startProviderLogin(
    machineId: string,
    orgId: string,
    providerId: string,
  ): Promise<ProviderLoginOperationResult> {
    const key = providerKey(providerId, machineId);
    const socket = sockets.get(machineId);
    if (!socket || closed.has(socket) || orgForSocket.get(socket) !== orgId)
      return { ok: false, code: 'machine_offline' };
    if (!codexForSocket.get(socket)?.available)
      return { ok: false, code: 'codex_missing' };
    const code = pendingProviderLogins.get(key);
    if (code) {
      const login = await providerLoginDto(machineId, providerId, {
        status: 'pending',
        code: code.code,
      });
      return { ok: true, login };
    }
    const active = [...providerRequests.values()].find(
      (item) =>
        item.kind === 'login' &&
        item.machineId === machineId &&
        item.providerId === providerId &&
        item.socket === socket,
    );
    if (active)
      return new Promise((resolve) => active.initialResolvers.push(resolve));
    const [stored] = await db
      .select({ status: schema.modelProviderLogins.status })
      .from(schema.modelProviderLogins)
      .where(
        and(
          eq(schema.modelProviderLogins.providerId, providerId),
          eq(schema.modelProviderLogins.machineId, machineId),
          eq(schema.modelProviderLogins.orgId, orgId),
        ),
      );
    if (stored?.status === 'connected')
      return { ok: true, login: await providerLoginDto(machineId, providerId) };
    const stillActive = [...providerRequests.values()].find(
      (item) =>
        item.kind === 'login' &&
        item.machineId === machineId &&
        item.providerId === providerId &&
        item.socket === socket,
    );
    if (stillActive)
      return new Promise((resolve) =>
        stillActive.initialResolvers.push(resolve),
      );
    return sendProviderRequest(machineId, orgId, providerId, 'login');
  }
  async function cancelProviderLogin(
    machineId: string,
    orgId: string,
    providerId: string,
  ): Promise<ProviderLoginOperationResult> {
    const key = providerKey(providerId, machineId);
    const pendingCode = pendingProviderLogins.get(key);
    const request = pendingCode
      ? providerRequests.get(pendingCode.requestId)
      : [...providerRequests.values()].find(
          (item) =>
            item.kind === 'login' &&
            item.providerId === providerId &&
            item.machineId === machineId &&
            item.orgId === orgId,
        );
    if (!request)
      return { ok: true, login: await providerLoginDto(machineId, providerId) };
    if (request) {
      providerGeneration.set(key, request.generation + 1);
      if (sockets.get(machineId) === request.socket)
        try {
          send(request.socket, {
            type: 'provider.login.cancel',
            id: request.id,
          });
        } catch {}
      finishProviderRequest(request, { ok: false, code: 'start_failed' });
    }
    pendingProviderLogins.delete(key);
    const cancelGeneration = providerGeneration.get(key) ?? 0;
    await withProviderWrite(key, async () => {
      if (providerGeneration.get(key) !== cancelGeneration) return;
      await db
        .insert(schema.modelProviderLogins)
        .values({
          providerId,
          machineId,
          orgId,
          status: 'disconnected',
          email: null,
          plan: null,
          message: null,
          updatedAt: clock(),
        })
        .onConflictDoUpdate({
          target: [
            schema.modelProviderLogins.providerId,
            schema.modelProviderLogins.machineId,
          ],
          set: {
            status: 'disconnected',
            email: null,
            plan: null,
            message: null,
            updatedAt: clock(),
          },
        });
      publishModelsUpdated(orgId);
    });
    return { ok: true, login: await providerLoginDto(machineId, providerId) };
  }
  function logoutProvider(
    machineId: string,
    orgId: string,
    providerId: string,
  ) {
    return sendProviderRequest(machineId, orgId, providerId, 'logout');
  }
  function providerStatus(
    machineId: string,
    orgId: string,
    providerId: string,
  ) {
    return sendProviderRequest(machineId, orgId, providerId, 'status');
  }
  function getProviderLogin(machineId: string, providerId: string) {
    const entry = pendingProviderLogins.get(providerKey(providerId, machineId));
    if (!entry) return undefined;
    return {
      machineId,
      machineName: entry.machineName,
      online: isOnline(machineId),
      codex: codexAvailable(machineId),
      status: 'pending' as const,
      email: null,
      plan: null,
      message: null,
      code: entry.code,
    };
  }
  function synchronizeProviderStatuses(orgId: string, machineId: string) {
    void (async () => {
      const providers = await db
        .select({ id: schema.modelProviders.id })
        .from(schema.modelProviders)
        .where(
          and(
            eq(schema.modelProviders.orgId, orgId),
            eq(schema.modelProviders.kind, 'chatgpt_subscription'),
          ),
        )
        .orderBy(
          asc(schema.modelProviders.createdAt),
          asc(schema.modelProviders.id),
        );
      for (const provider of providers) {
        if (!isOnline(machineId) || !codexAvailable(machineId)) return;
        const loginInProgress = [...providerRequests.values()].some(
          (request) =>
            request.kind === 'login' &&
            request.machineId === machineId &&
            request.providerId === provider.id,
        );
        if (loginInProgress) continue;
        await providerStatus(machineId, orgId, provider.id);
      }
    })().catch(() => {});
  }
  async function handleProviderLoginUpdate(
    socket: RunnerSocket,
    frame: Record<string, unknown>,
  ) {
    if (!validProviderLoginUpdate(frame)) return;
    const request = providerRequests.get(frame.id);
    const orgId = orgForSocket.get(socket);
    if (
      !request ||
      request.socket !== socket ||
      !orgId ||
      orgId !== frame.orgId ||
      orgId !== request.orgId ||
      request.providerId !== frame.providerId ||
      machineForSocket.get(socket) !== request.machineId
    )
      return;
    const key = providerKey(request.providerId, request.machineId);
    if (providerGeneration.get(key) !== request.generation) {
      finishProviderRequest(request, { ok: false, code: 'start_failed' });
      return;
    }
    if (frame.status === 'pending') {
      if (request.kind !== 'login') return;
      const machine = await db
        .select({ name: schema.machines.name })
        .from(schema.machines)
        .where(eq(schema.machines.id, request.machineId));
      if (
        providerGeneration.get(key) !== request.generation ||
        providerRequests.get(request.id) !== request
      )
        return;
      const code = {
        url: frame.verificationUrl as string,
        userCode: frame.userCode as string,
        expiresAt: new Date(request.deadlineAt).toISOString(),
      };
      pendingProviderLogins.set(key, {
        machineId: request.machineId,
        machineName: machine[0]?.name ?? request.machineId,
        orgId: request.orgId,
        providerId: request.providerId,
        requestId: request.id,
        code,
      });
      resolveProviderRequest(request, {
        ok: true,
        login: {
          machineId: request.machineId,
          machineName: machine[0]?.name ?? request.machineId,
          online: true,
          codex: true,
          status: 'pending',
          email: null,
          plan: null,
          message: null,
          code,
        },
      });
      publishModelsUpdated(request.orgId);
      return;
    }
    const update = frame as ProviderLoginUpdate;
    await persistProviderStatus(request, update);
    if (providerGeneration.get(key) !== request.generation) {
      finishProviderRequest(request, { ok: false, code: 'start_failed' });
      return;
    }
    const loginEntry = pendingProviderLogins.get(key);
    if (loginEntry?.requestId === request.id) pendingProviderLogins.delete(key);
    const login = await providerLoginDto(request.machineId, request.providerId);
    const failedStart =
      request.kind === 'login' &&
      update.status === 'failed' &&
      !request.initialSettled;
    if (failedStart) {
      finishProviderRequest(request, { ok: false, code: 'start_failed' });
      return;
    }
    if (request.kind === 'logout' && update.status !== 'disconnected') {
      finishProviderRequest(request, { ok: false, code: 'logout_failed' });
      return;
    }
    finishProviderRequest(request, { ok: true, login });
  }
  async function fileOperation(
    orgId: string,
    operation: FileOperation,
  ): Promise<FsResult> {
    const machines = await db
      .select({ id: schema.machines.id })
      .from(schema.machines)
      .where(eq(schema.machines.orgId, orgId))
      .orderBy(asc(schema.machines.createdAt), asc(schema.machines.id));
    if (!machines.length) throw new MachineFileError('machine_offline');
    const machineId = machines[0]?.id;
    const socket = machineId ? sockets.get(machineId) : undefined;
    if (
      !machineId ||
      !socket ||
      closed.has(socket) ||
      orgForSocket.get(socket) !== orgId ||
      protocolForSocket.get(socket) !== PROTOCOL_VERSION
    )
      throw new MachineFileError('machine_offline');

    const id = randomUUID();
    return await new Promise<FsResult>((resolve, reject) => {
      const timeout = timers.setTimeout(() => {
        if (!pendingFiles.has(id)) return;
        pendingFiles.delete(id);
        reject(new MachineFileError('machine_offline'));
      }, 30_000);
      pendingFiles.set(id, { socket, resolve, reject, timeout });
      try {
        send(socket, { ...operation, id, orgId });
      } catch {
        timers.clearTimeout(timeout);
        pendingFiles.delete(id);
        reject(new MachineFileError('machine_offline'));
      }
    });
  }
  async function canonicalMachineId(orgId: string): Promise<string | null> {
    const [machine] = await db
      .select({ id: schema.machines.id })
      .from(schema.machines)
      .where(eq(schema.machines.orgId, orgId))
      .orderBy(asc(schema.machines.createdAt), asc(schema.machines.id));
    return machine?.id ?? null;
  }
  async function gitWorktreeOperation(
    orgId: string,
    operation:
      | Omit<GitWorktreeCreate, 'id' | 'orgId'>
      | Omit<GitWorktreeRemove, 'id' | 'orgId'>,
    requestedMachineId?: string,
  ): Promise<GitWorktreeResult> {
    const machines = await db
      .select({ id: schema.machines.id })
      .from(schema.machines)
      .where(eq(schema.machines.orgId, orgId))
      .orderBy(asc(schema.machines.createdAt), asc(schema.machines.id));
    const machineId = requestedMachineId ?? machines[0]?.id;
    const socket = machineId ? sockets.get(machineId) : undefined;
    if (
      !machineId ||
      !socket ||
      closed.has(socket) ||
      orgForSocket.get(socket) !== orgId ||
      protocolForSocket.get(socket) !== PROTOCOL_VERSION
    )
      throw new MachineFileError('machine_offline');
    const id = randomUUID();
    return await new Promise<GitWorktreeResult>((resolve, reject) => {
      const timeout = timers.setTimeout(() => {
        pendingGit.delete(id);
        reject(new MachineFileError('machine_offline'));
      }, 30_000);
      pendingGit.set(id, { socket, resolve, reject, timeout });
      try {
        send(socket, { ...operation, id, orgId });
      } catch {
        timers.clearTimeout(timeout);
        pendingGit.delete(id);
        reject(new MachineFileError('machine_offline'));
      }
    });
  }
  function gitWorktreeCreate(
    orgId: string,
    operation: Omit<GitWorktreeCreate, 'id' | 'orgId' | 'type'>,
    machineId?: string,
  ) {
    return gitWorktreeOperation(
      orgId,
      { ...operation, type: 'git.worktree.create' },
      machineId,
    );
  }
  async function gitWorktreeRemove(
    orgId: string,
    operation: Omit<GitWorktreeRemove, 'id' | 'orgId' | 'type'>,
    machineId?: string,
  ) {
    const [canonicalMachine] = await db
      .select({ id: schema.machines.id })
      .from(schema.machines)
      .where(eq(schema.machines.orgId, orgId))
      .orderBy(asc(schema.machines.createdAt), asc(schema.machines.id));
    const targetMachineId = machineId ?? canonicalMachine?.id ?? '';
    if (!targetMachineId) throw new MachineFileError('machine_offline');
    const retryAt = clock();
    await db
      .insert(schema.gitWorktreeCleanups)
      .values({
        orgId,
        machineId: targetMachineId,
        teamId: operation.teamId,
        rootTaskId: operation.rootTaskId,
        attempts: 1,
        retryAt,
      })
      .onConflictDoUpdate({
        target: [
          schema.gitWorktreeCleanups.orgId,
          schema.gitWorktreeCleanups.teamId,
          schema.gitWorktreeCleanups.rootTaskId,
        ],
        set: {
          machineId: targetMachineId,
          attempts: sql`${schema.gitWorktreeCleanups.attempts} + 1`,
          retryAt,
        },
      });
    try {
      const result = await gitWorktreeOperation(
        orgId,
        { ...operation, type: 'git.worktree.remove' },
        targetMachineId,
      );
      if (result.ok)
        await db
          .delete(schema.gitWorktreeCleanups)
          .where(
            and(
              eq(schema.gitWorktreeCleanups.orgId, orgId),
              eq(schema.gitWorktreeCleanups.teamId, operation.teamId),
              eq(schema.gitWorktreeCleanups.rootTaskId, operation.rootTaskId),
            ),
          );
      else
        await updateGitCleanupRetry(
          orgId,
          operation.teamId,
          operation.rootTaskId,
          targetMachineId,
        );
      return result;
    } catch (error) {
      throw error;
    }
  }
  async function updateGitCleanupRetry(
    orgId: string,
    teamId: string,
    rootTaskId: string,
    machineId: string,
  ) {
    const [row] = await db
      .select({ attempts: schema.gitWorktreeCleanups.attempts })
      .from(schema.gitWorktreeCleanups)
      .where(
        and(
          eq(schema.gitWorktreeCleanups.orgId, orgId),
          eq(schema.gitWorktreeCleanups.teamId, teamId),
          eq(schema.gitWorktreeCleanups.rootTaskId, rootTaskId),
          eq(schema.gitWorktreeCleanups.machineId, machineId),
        ),
      );
    if (!row) return;
    const attempts = row.attempts + 1;
    const retryAt = new Date(
      clock().getTime() + Math.min(60_000, 1_000 * 2 ** Math.min(attempts, 6)),
    );
    await db
      .update(schema.gitWorktreeCleanups)
      .set({ attempts, retryAt })
      .where(
        and(
          eq(schema.gitWorktreeCleanups.orgId, orgId),
          eq(schema.gitWorktreeCleanups.teamId, teamId),
          eq(schema.gitWorktreeCleanups.rootTaskId, rootTaskId),
          eq(schema.gitWorktreeCleanups.machineId, machineId),
        ),
      );
  }
  function retryPendingGitRemovals(orgId: string, machineId: string) {
    void (async () => {
      const rows = await db
        .select()
        .from(schema.gitWorktreeCleanups)
        .where(
          and(
            eq(schema.gitWorktreeCleanups.orgId, orgId),
            eq(schema.gitWorktreeCleanups.machineId, machineId),
            lte(schema.gitWorktreeCleanups.retryAt, clock()),
          ),
        );
      for (const operation of rows) {
        await updateGitCleanupRetry(
          orgId,
          operation.teamId,
          operation.rootTaskId,
          machineId,
        );
        try {
          const result = await gitWorktreeOperation(
            orgId,
            {
              type: 'git.worktree.remove',
              teamId: operation.teamId,
              rootTaskId: operation.rootTaskId,
            },
            machineId,
          );
          if (result.ok)
            await db
              .delete(schema.gitWorktreeCleanups)
              .where(
                and(
                  eq(schema.gitWorktreeCleanups.orgId, orgId),
                  eq(schema.gitWorktreeCleanups.teamId, operation.teamId),
                  eq(
                    schema.gitWorktreeCleanups.rootTaskId,
                    operation.rootTaskId,
                  ),
                ),
              );
        } catch {
          /* The durable row remains for the next backoff window. */
        }
      }
    })().catch(() => {});
  }
  async function cliCheck(
    machineId: string,
    command: string,
  ): Promise<'installed' | 'missing' | null> {
    const socket = sockets.get(machineId);
    if (
      !socket ||
      closed.has(socket) ||
      protocolForSocket.get(socket) !== PROTOCOL_VERSION
    )
      return null;
    const id = randomUUID();
    return await new Promise((resolve) => {
      const timeout = timers.setTimeout(() => {
        pendingCliChecks.delete(id);
        resolve(null);
      }, 10_000);
      pendingCliChecks.set(id, { socket, resolve, timeout });
      try {
        send(socket, { type: 'cli.check', id, command });
      } catch {
        timers.clearTimeout(timeout);
        pendingCliChecks.delete(id);
        resolve(null);
      }
    });
  }
  function sendToMachine(machineId: string, frame: unknown) {
    const socket = sockets.get(machineId);
    if (!socket || closed.has(socket)) return false;
    try {
      send(socket, frame);
      return true;
    } catch {
      return false;
    }
  }
  function isOnline(machineId: string) {
    const socket = sockets.get(machineId);
    return Boolean(socket && !closed.has(socket));
  }
  function codexAvailable(machineId: string) {
    const socket = sockets.get(machineId);
    return Boolean(socket && codexForSocket.get(socket)?.available);
  }
  function deleteBrowserProfile(
    machineId: string,
    agentId: string,
  ): Promise<{ ok: boolean; code?: string }> {
    const socket = sockets.get(machineId);
    if (!socket || closed.has(socket))
      return Promise.resolve({ ok: false, code: 'runner_offline' });
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timeout = timers.setTimeout(() => {
        pendingProfiles.delete(requestId);
        resolve({ ok: false, code: 'timeout' });
      }, 30_000);
      pendingProfiles.set(requestId, { socket, resolve, timeout });
      try {
        send(socket, { type: 'browser.profile.delete', requestId, agentId });
      } catch {
        timers.clearTimeout(timeout);
        pendingProfiles.delete(requestId);
        resolve({ ok: false, code: 'runner_offline' });
      }
    });
  }
  /** Pedidos de apagar perfil feitos com o runner off-line: o runner os consome ao reconectar. */
  function retryPendingProfileDeletions(machineId: string) {
    void (async () => {
      const rows = await db
        .select()
        .from(schema.profileDeletions)
        .where(eq(schema.profileDeletions.machineId, machineId));
      for (const row of rows) {
        await db
          .update(schema.profileDeletions)
          .set({ attempts: row.attempts + 1 })
          .where(eq(schema.profileDeletions.id, row.id));
        const result = await deleteBrowserProfile(machineId, row.agentId);
        if (result.ok)
          await db
            .delete(schema.profileDeletions)
            .where(eq(schema.profileDeletions.id, row.id));
      }
    })().catch(() => {});
  }
  const disarm = (s: RunnerSocket) => {
    const t = heartbeatTimers.get(s);
    if (t !== undefined) timers.clearTimeout(t);
    heartbeatTimers.delete(s);
  };
  const failSocketTurns = (s: RunnerSocket) => {
    for (const [id, p] of pending)
      if (p.socket === s) {
        p.queue.push(errorEvent('crashed', 'Runner disconnected'));
        p.done = true;
        p.wake?.();
        pending.delete(id);
        activeTurns.delete(id);
      }
    for (const [id, check] of pendingCliChecks) {
      if (check.socket !== s) continue;
      timers.clearTimeout(check.timeout);
      pendingCliChecks.delete(id);
      check.resolve(null);
    }
    for (const [id, operation] of pendingFiles) {
      if (operation.socket !== s) continue;
      timers.clearTimeout(operation.timeout);
      pendingFiles.delete(id);
      operation.reject(new MachineFileError('machine_offline'));
    }
    for (const [id, operation] of pendingProfiles) {
      if (operation.socket !== s) continue;
      timers.clearTimeout(operation.timeout);
      pendingProfiles.delete(id);
      operation.resolve({ ok: false, code: 'runner_offline' });
    }
    for (const [id, operation] of pendingGit) {
      if (operation.socket !== s) continue;
      timers.clearTimeout(operation.timeout);
      pendingGit.delete(id);
      operation.reject(new MachineFileError('machine_offline'));
    }
    for (const [id, operation] of providerRequests) {
      if (operation.socket !== s) continue;
      fire(failProviderRequest(operation, 'start_failed'));
    }
  };
  const clearHello = (s: RunnerSocket) => {
    const t = helloTimers.get(s);
    if (t !== undefined) timers.clearTimeout(t);
    helloTimers.delete(s);
  };
  const arm = (s: RunnerSocket) => {
    disarm(s);
    heartbeatTimers.set(
      s,
      timers.setTimeout(() => {
        closed.add(s);
        s.close(1001, 'Heartbeat timeout');
        clearHello(s);
        disarm(s);
        const m = machineForSocket.get(s);
        machineForSocket.delete(s);
        orgForSocket.delete(s);
        protocolForSocket.delete(s);
        codexForSocket.delete(s);
        if (m && sockets.get(m) === s) {
          sockets.delete(m);
          fire(
            db
              .update(schema.machines)
              .set({ online: false })
              .where(eq(schema.machines.id, m)),
          );
        }
        failSocketTurns(s);
      }, 60_000),
    );
  };
  function open(socket: RunnerSocket) {
    socket.data = socket.data ?? {};
    clearHello(socket);
    helloTimers.set(
      socket,
      timers.setTimeout(() => {
        if (!machineForSocket.has(socket)) {
          closed.add(socket);
          socket.close(1008);
          clearHello(socket);
        }
      }, 10_000),
    );
  }
  async function message(socket: RunnerSocket, data: unknown) {
    if (closed.has(socket)) return;
    const activeMachineId = machineForSocket.get(socket);
    if (activeMachineId && sockets.get(activeMachineId) !== socket) return;
    let raw: string;
    if (typeof data === 'string') {
      if (Buffer.byteLength(data, 'utf8') > MAX_FRAME_BYTES) {
        socket.close(1009);
        return;
      }
      raw = data;
    } else if (data instanceof ArrayBuffer) {
      if (data.byteLength > MAX_FRAME_BYTES) {
        socket.close(1009);
        return;
      }
      raw = new TextDecoder().decode(data);
    } else if (data instanceof Uint8Array) {
      if (data.byteLength > MAX_FRAME_BYTES) {
        socket.close(1009);
        return;
      }
      raw = new TextDecoder().decode(data);
    } else {
      raw = String(data);
      if (Buffer.byteLength(raw, 'utf8') > MAX_FRAME_BYTES) {
        socket.close(1009);
        return;
      }
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      socket.close(1008);
      return;
    }
    if (!isObject(value)) {
      socket.close(1008);
      return;
    }
    const frame = value;
    const machineId = machineForSocket.get(socket);
    if (!machineId) {
      if (handshakeForSocket.has(socket)) {
        closed.add(socket);
        clearHello(socket);
        socket.close(1008);
        return;
      }
      if (closed.has(socket) || !validHello(frame)) {
        socket.close(1008);
        return;
      }
      const hash = createHash('sha256')
        .update(frame.token as string)
        .digest();
      const candidates = await db.select().from(schema.machines);
      if (closed.has(socket)) return;
      const machine = candidates.find((m) => {
        const expected = Buffer.from(m.tokenHash, 'hex');
        return (
          expected.length === hash.length && timingSafeEqual(expected, hash)
        );
      });
      if (!machine) {
        socket.close(1008);
        return;
      }
      if (closed.has(socket)) return;
      const old = sockets.get(machine.id);
      const generation = (handshakeGeneration.get(machine.id) ?? 0) + 1;
      handshakeGeneration.set(machine.id, generation);
      handshakeForSocket.set(socket, { machineId: machine.id, generation });
      sockets.delete(machine.id);
      clearHello(socket);
      if (old && old !== socket) {
        closed.add(old);
        old.close(1000, 'Replaced by a new runner connection');
        clearHello(old);
        disarm(old);
        machineForSocket.delete(old);
        orgForSocket.delete(old);
        protocolForSocket.delete(old);
        codexForSocket.delete(old);
        failSocketTurns(old);
      }
      try {
        await db
          .update(schema.machines)
          .set({
            online: true,
            protocolVersion: frame.protocolVersion as number,
            capabilities: frame.capabilities,
            lastSeenAt: clock(),
          })
          .where(eq(schema.machines.id, machine.id));
      } catch {
        closed.add(socket);
        const shouldMarkOffline =
          handshakeGeneration.get(machine.id) === generation;
        if (shouldMarkOffline)
          handshakeGeneration.set(machine.id, generation + 1);
        handshakeForSocket.delete(socket);
        protocolForSocket.delete(socket);
        machineForSocket.delete(socket);
        orgForSocket.delete(socket);
        socket.close(1011);
        if (shouldMarkOffline) {
          try {
            await db
              .update(schema.machines)
              .set({ online: false })
              .where(eq(schema.machines.id, machine.id));
          } catch {
            /* failed handshake cleanup is best effort */
          }
        }
        return;
      }
      if (
        closed.has(socket) ||
        handshakeGeneration.get(machine.id) !== generation ||
        handshakeForSocket.get(socket)?.generation !== generation
      ) {
        handshakeForSocket.delete(socket);
        if (
          closed.has(socket) &&
          handshakeGeneration.get(machine.id) === generation &&
          !sockets.has(machine.id)
        ) {
          fire(
            db
              .update(schema.machines)
              .set({ online: false })
              .where(eq(schema.machines.id, machine.id)),
          );
        }
        return;
      }
      lastTouch.set(machine.id, clock().getTime());
      try {
        send(socket, {
          type: 'welcome',
          protocolVersion: PROTOCOL_VERSION,
          machineId: machine.id,
        });
      } catch {
        closed.add(socket);
        handshakeForSocket.delete(socket);
        socket.close(1011);
        fire(
          db
            .update(schema.machines)
            .set({ online: false })
            .where(eq(schema.machines.id, machine.id)),
        );
        return;
      }
      handshakeForSocket.delete(socket);
      sockets.set(machine.id, socket);
      machineForSocket.set(socket, machine.id);
      orgForSocket.set(socket, machine.orgId);
      protocolForSocket.set(socket, frame.protocolVersion as number);
      const executors = frame.executors as {
        codex?: { available: boolean; version: string | null };
      };
      codexForSocket.set(socket, {
        available: executors.codex?.available ?? false,
        version: executors.codex?.version ?? null,
      });
      arm(socket);
      retryPendingGitRemovals(machine.orgId, machine.id);
      retryPendingProfileDeletions(machine.id);
      if (executors.codex?.available)
        synchronizeProviderStatuses(machine.orgId, machine.id);
      return;
    }
    if (closed.has(socket) || sockets.get(machineId) !== socket) return;
    if (frame.type === 'hello') {
      await close(socket);
      socket.close(1008);
      return;
    }
    arm(socket);
    touch(machineId);
    if (frame.type === 'ping') {
      if (
        exactKeys(frame, ['type', 'ts']) &&
        typeof frame.ts === 'number' &&
        Number.isFinite(frame.ts)
      )
        send(socket, { type: 'pong', ts: frame.ts });
      return;
    }
    if (frame.type === 'provider.login.update') {
      await handleProviderLoginUpdate(socket, frame);
      return;
    }
    if (frame.type === 'event') {
      if (
        !exactKeys(frame, ['type', 'id', 'event']) ||
        typeof frame.id !== 'string' ||
        !validEvent(frame.event)
      )
        return;
      const p = pending.get(frame.id);
      if (p?.socket === socket && !p.done) {
        p.queue.push(frame.event);
        p.wake?.();
      }
      return;
    }
    if (frame.type === 'mcp.call') {
      const allowed = [
        'type',
        'id',
        'turnId',
        'toolToken',
        'kind',
        'name',
        'input',
        'workdir',
        'home',
      ];
      if (
        Object.keys(frame).some((key) => !allowed.includes(key)) ||
        typeof frame.id !== 'string' ||
        typeof frame.turnId !== 'string' ||
        typeof frame.toolToken !== 'string' ||
        !(
          typeof frame.kind === 'string' &&
          ['list', 'call', 'permission'].includes(frame.kind)
        ) ||
        typeof frame.workdir !== 'string' ||
        typeof frame.home !== 'string' ||
        (frame.name !== undefined && typeof frame.name !== 'string')
      )
        return;
      const p = pending.get(frame.turnId);
      const expected = Buffer.from(p?.toolToken ?? '');
      const actual = Buffer.from(frame.toolToken);
      if (
        !p ||
        p.socket !== socket ||
        p.done ||
        expected.length !== actual.length ||
        !timingSafeEqual(expected, actual)
      ) {
        send(socket, {
          type: 'mcp.result',
          id: frame.id,
          ok: false,
          error: { code: 'forbidden', message: 'Unknown or unauthorized turn' },
        });
        return;
      }
      const turn = activeTurns.get(frame.turnId);
      if (!turn) {
        send(socket, {
          type: 'mcp.result',
          id: frame.id,
          ok: false,
          error: { code: 'forbidden', message: 'Turn is no longer active' },
        });
        return;
      }
      if (
        screen &&
        frame.kind === 'call' &&
        typeof frame.name === 'string' &&
        frame.name.startsWith('browser_')
      ) {
        const orgId = orgForSocket.get(socket);
        if (orgId)
          await Promise.resolve(
            screen.started(
              { orgId, machineId },
              {
                runId: turn.runId,
                agentId: turn.agent.id,
                startedAt: clock().toISOString(),
              },
            ),
          ).catch(() => {});
      }
      let timeoutHandle: unknown;
      let answered = false;
      try {
        const authenticatedElicitation =
          frame.name === 'mcp__yard__elicitation' &&
          isAuthenticatedMcpHook(frame);
        const isActive = () =>
          !answered &&
          pending.get(frame.turnId as string) === p &&
          !p.done &&
          sockets.get(machineId) === socket;
        const timeout = new Promise<McpResult>((resolve) => {
          timeoutHandle = timers.setTimeout(
            () => {
              answered = true;
              resolve({
                type: 'mcp.result',
                id: frame.id as string,
                ok: false,
                error: {
                  code: 'timeout',
                  message: 'MCP tool request timed out',
                },
              });
            },
            authenticatedElicitation
              ? MCP_ELICITATION_HUB_TIMEOUT_MS
              : MCP_CALL_TIMEOUT_MS,
          );
        });
        const request = mcpCall
          ? Promise.resolve().then(() =>
              mcpCall(frame as unknown as McpCall, turn, isActive),
            )
          : Promise.resolve({
              type: 'mcp.result',
              id: frame.id,
              ok: false,
              error: {
                code: 'internal',
                message: 'MCP tool gateway is not configured',
              },
            } as McpResult);
        const result = await Promise.race([request, timeout]);
        answered = true;
        if (timeoutHandle !== undefined) timers.clearTimeout(timeoutHandle);
        if (
          pending.get(frame.turnId) === p &&
          !p.done &&
          sockets.get(machineId) === socket
        )
          send(socket, { ...result, type: 'mcp.result', id: frame.id });
      } catch {
        if (
          pending.get(frame.turnId) === p &&
          !p.done &&
          sockets.get(machineId) === socket
        )
          send(socket, {
            type: 'mcp.result',
            id: frame.id,
            ok: false,
            error: { code: 'internal', message: 'MCP tool request failed' },
          });
      } finally {
        if (timeoutHandle !== undefined) timers.clearTimeout(timeoutHandle);
      }
      return;
    }
    if (frame.type === 'cli.result') {
      if (
        !exactKeys(frame, ['type', 'id', 'availability']) ||
        typeof frame.id !== 'string' ||
        !['installed', 'missing'].includes(String(frame.availability))
      )
        return;
      const check = pendingCliChecks.get(frame.id);
      if (!check || check.socket !== socket) return;
      timers.clearTimeout(check.timeout);
      pendingCliChecks.delete(frame.id);
      check.resolve(frame.availability as 'installed' | 'missing');
      return;
    }
    if (frame.type === 'cli.authorize') {
      const valid =
        exactKeys(frame, [
          'type',
          'id',
          'runId',
          'turnSeq',
          'cliToolId',
          'argv',
          'cwd',
          'home',
        ]) &&
        typeof frame.id === 'string' &&
        typeof frame.runId === 'string' &&
        Number.isSafeInteger(frame.turnSeq) &&
        Number(frame.turnSeq) >= 0 &&
        typeof frame.cliToolId === 'string' &&
        Array.isArray(frame.argv) &&
        frame.argv.every(
          (arg) => typeof arg === 'string' && !arg.includes('\0'),
        ) &&
        typeof frame.cwd === 'string' &&
        !frame.cwd.includes('\0') &&
        typeof frame.home === 'string' &&
        frame.home.length > 0 &&
        isAbsolute(frame.home) &&
        !frame.home.includes('\0');
      const owner = [...activeTurns.entries()].find(([turnId, candidate]) => {
        const pendingTurn = pending.get(turnId);
        return (
          candidate.runId === frame.runId &&
          candidate.turnCtx?.turnSeq === frame.turnSeq &&
          candidate.turnCtx?.orgId === orgForSocket.get(socket) &&
          pendingTurn?.socket === socket &&
          !pendingTurn.done
        );
      });
      const turnId = owner?.[0];
      const turn = owner?.[1];
      const pendingOwner = turnId ? pending.get(turnId) : undefined;
      let allow = false;
      if (
        valid &&
        turn &&
        turn.cliTools?.some((tool) => tool.id === frame.cliToolId) &&
        cliAuthorize
      ) {
        try {
          allow = await cliAuthorize(
            {
              runId: frame.runId as string,
              turnSeq: frame.turnSeq as number,
              cliToolId: frame.cliToolId as string,
              argv: frame.argv as string[],
              cwd: frame.cwd as string,
              home: frame.home as string,
            },
            turn,
          );
        } catch {
          allow = false;
        }
      }
      if (closed.has(socket)) return;
      if (
        !turnId ||
        pending.get(turnId) !== pendingOwner ||
        pendingOwner?.done ||
        activeTurns.get(turnId) !== turn
      )
        allow = false;
      send(socket, {
        type: 'cli.authorized',
        id: typeof frame.id === 'string' ? frame.id : '',
        allow,
      });
      return;
    }
    if (frame.type === 'fs.result') {
      if (!validFsResult(frame)) return;
      const operation = pendingFiles.get(frame.id as string);
      if (!operation || operation.socket !== socket) return;
      timers.clearTimeout(operation.timeout);
      pendingFiles.delete(frame.id as string);
      operation.resolve(frame as unknown as FsResult);
      return;
    }
    if (frame.type === 'git.worktree.result') {
      if (!validGitWorktreeResult(frame)) return;
      const operation = pendingGit.get(frame.id);
      if (!operation || operation.socket !== socket) return;
      timers.clearTimeout(operation.timeout);
      pendingGit.delete(frame.id);
      operation.resolve(frame);
      return;
    }
    if (frame.type === 'agent.files_migration_conflict') {
      const orgId = orgForSocket.get(socket);
      if (
        !orgId ||
        !exactKeys(frame, ['type', 'agentId', 'legacyPath', 'activePath']) ||
        typeof frame.agentId !== 'string' ||
        typeof frame.legacyPath !== 'string' ||
        typeof frame.activePath !== 'string' ||
        !frame.legacyPath.startsWith('agents/') ||
        frame.legacyPath.includes('..') ||
        frame.activePath !== `orgs/${orgId}/agents/${frame.agentId as string}`
      )
        return;
      if (publishEvent)
        fire(
          publishEvent({
            type: 'agent.files_migration_conflict',
            orgId,
            agentId: frame.agentId,
            legacyPath: frame.legacyPath,
            activePath: frame.activePath,
          }),
        );
      return;
    }
    const screenOrg = orgForSocket.get(socket);
    if (
      screenOrg &&
      screen &&
      (String(frame.type).match(/^(screen\.|evidence\.|browser\.profile)/) ||
        frame.type === 'capabilities.updated')
    ) {
      const ctx = { orgId: screenOrg, machineId };
      const settle = (work: Promise<void> | void) =>
        Promise.resolve(work).catch(() => {});
      if (frame.type === 'screen.started') {
        if (
          !exactKeys(frame, [
            'type',
            'runId',
            'agentId',
            'sessionKind',
            'startedAt',
          ]) ||
          typeof frame.runId !== 'string' ||
          typeof frame.agentId !== 'string' ||
          frame.sessionKind !== 'browser' ||
          typeof frame.startedAt !== 'string'
        )
          return;
        await settle(
          screen.started(ctx, {
            runId: frame.runId,
            agentId: frame.agentId,
            startedAt: frame.startedAt,
          }),
        );
        return;
      }
      if (frame.type === 'screen.frame') {
        const placeholder = frame.placeholder;
        if (
          !onlyKeys(
            frame,
            [
              'type',
              'runId',
              'sessionKind',
              'seq',
              'ts',
              'width',
              'height',
              'mime',
            ],
            ['data', 'placeholder'],
          ) ||
          typeof frame.runId !== 'string' ||
          !isKind(frame.sessionKind) ||
          frame.mime !== 'image/jpeg' ||
          !Number.isFinite(frame.seq) ||
          !Number.isFinite(frame.ts) ||
          (placeholder !== undefined && placeholder !== 'sensitive_focus') ||
          (frame.data !== undefined &&
            (typeof frame.data !== 'string' ||
              frame.data.length > FRAME_MAX_BASE64)) ||
          (frame.data === undefined) === (placeholder === undefined)
        )
          return;
        await settle(screen.frame(ctx, frame as never));
        return;
      }
      if (frame.type === 'screen.tabs') {
        if (
          !exactKeys(frame, ['type', 'runId', 'sessionKind', 'tabs']) ||
          typeof frame.runId !== 'string' ||
          frame.sessionKind !== 'browser' ||
          !Array.isArray(frame.tabs) ||
          frame.tabs.length > 20 ||
          !frame.tabs.every(
            (tab) =>
              isObject(tab) &&
              exactKeys(tab, ['id', 'url', 'title', 'active']) &&
              typeof tab.id === 'string' &&
              Array.from(tab.id).length <= 64 &&
              typeof tab.url === 'string' &&
              Array.from(tab.url).length <= 2048 &&
              typeof tab.title === 'string' &&
              Array.from(tab.title).length <= 200 &&
              typeof tab.active === 'boolean',
          )
        )
          return;
        await settle(screen.tabs?.(ctx, frame as never));
        return;
      }
      if (frame.type === 'screen.nav.result') {
        if (
          !onlyKeys(
            frame,
            ['type', 'runId', 'controlEpoch', 'requestId', 'ok'],
            ['code'],
          ) ||
          typeof frame.runId !== 'string' ||
          !Number.isSafeInteger(frame.controlEpoch) ||
          (frame.controlEpoch as number) < 1 ||
          typeof frame.requestId !== 'string' ||
          frame.requestId.length < 1 ||
          frame.requestId.length > 64 ||
          typeof frame.ok !== 'boolean' ||
          (frame.code !== undefined &&
            (typeof frame.code !== 'string' ||
              ![
                'domain_not_allowed',
                'invalid_url',
                'tab_not_found',
                'last_tab',
                'tab_limit',
              ].includes(frame.code)))
        )
          return;
        await settle(screen.navResult?.(ctx, frame as never));
        return;
      }
      if (frame.type === 'screen.ended') {
        if (
          !exactKeys(frame, [
            'type',
            'runId',
            'sessionKind',
            'reason',
            'endedAt',
          ]) ||
          typeof frame.runId !== 'string' ||
          !isKind(frame.sessionKind) ||
          !END_REASONS.includes(String(frame.reason)) ||
          typeof frame.endedAt !== 'string'
        )
          return;
        await settle(
          screen.ended(ctx, {
            runId: frame.runId,
            sessionKind: frame.sessionKind,
            reason: frame.reason as string,
            endedAt: frame.endedAt,
          }),
        );
        return;
      }
      if (frame.type === 'screen.control.ack') {
        if (
          !onlyKeys(frame, ['type', 'runId', 'action', 'ok'], ['code']) ||
          typeof frame.runId !== 'string' ||
          !['take', 'release'].includes(String(frame.action)) ||
          typeof frame.ok !== 'boolean'
        )
          return;
        await settle(screen.controlAck(ctx, frame));
        return;
      }
      if (frame.type === 'screen.permissions') {
        if (
          !exactKeys(frame, ['type', 'accessibility', 'screenRecording']) ||
          !PERMISSION_STATES.includes(String(frame.accessibility)) ||
          !PERMISSION_STATES.includes(String(frame.screenRecording))
        )
          return;
        const [row] = await db
          .select({ capabilities: schema.machines.capabilities })
          .from(schema.machines)
          .where(eq(schema.machines.id, machineId));
        const current = (row?.capabilities ?? {}) as {
          desktop?: Record<string, unknown>;
        };
        await db
          .update(schema.machines)
          .set({
            capabilities: {
              ...current,
              desktop: {
                ...(current.desktop ?? {}),
                accessibility: frame.accessibility,
                screenRecording: frame.screenRecording,
              },
            },
          })
          .where(eq(schema.machines.id, machineId));
        await settle(
          screen.permissions(ctx, {
            accessibility: frame.accessibility as string,
            screenRecording: frame.screenRecording as string,
          }),
        );
        return;
      }
      if (frame.type === 'capabilities.updated') {
        if (
          !exactKeys(frame, ['type', 'capabilities']) ||
          !validCapabilities(frame.capabilities)
        )
          return;
        const capabilities = frame.capabilities as HelloCapabilities;
        await db
          .update(schema.machines)
          .set({ capabilities })
          .where(eq(schema.machines.id, machineId));
        await settle(
          screen.permissions(ctx, {
            accessibility: capabilities.desktop.accessibility,
            screenRecording: capabilities.desktop.screenRecording,
          }),
        );
        return;
      }
      if (frame.type === 'evidence.upload') {
        if (
          !exactKeys(frame, ['type', 'runId', 'seq', 'kind', 'mime', 'data']) ||
          typeof frame.runId !== 'string' ||
          !Number.isSafeInteger(frame.seq) ||
          !isKind(frame.kind) ||
          frame.mime !== 'image/jpeg' ||
          typeof frame.data !== 'string'
        )
          return;
        const stored = {
          type: 'evidence.stored',
          runId: frame.runId,
          seq: frame.seq,
          kind: frame.kind,
        };
        let outcome: { evidenceId?: string; ok: boolean; code?: string };
        if (Buffer.byteLength(frame.data, 'base64') > EVIDENCE_MAX_BYTES)
          outcome = { ok: false, code: 'evidence_limit' };
        else
          outcome = await screen
            .evidenceUpload(ctx, {
              runId: frame.runId,
              seq: frame.seq as number,
              kind: frame.kind,
              mime: frame.mime,
              data: frame.data,
            })
            .catch(() => ({ ok: false, code: 'evidence_limit' }));
        if (!closed.has(socket) && sockets.get(machineId) === socket)
          send(socket, {
            ...stored,
            evidenceId: outcome.evidenceId ?? '',
            ok: outcome.ok,
            ...(outcome.code ? { code: outcome.code } : {}),
          });
        return;
      }
      if (frame.type === 'browser.profile.deleted') {
        if (
          !onlyKeys(frame, ['type', 'requestId', 'ok'], ['code']) ||
          typeof frame.requestId !== 'string' ||
          typeof frame.ok !== 'boolean'
        )
          return;
        const pendingDelete = pendingProfiles.get(frame.requestId);
        if (!pendingDelete || pendingDelete.socket !== socket) return;
        timers.clearTimeout(pendingDelete.timeout);
        pendingProfiles.delete(frame.requestId);
        pendingDelete.resolve({
          ok: frame.ok,
          ...(typeof frame.code === 'string' ? { code: frame.code } : {}),
        });
        return;
      }
    }
    if (frame.type === 'result') {
      if (typeof frame.id !== 'string' || typeof frame.ok !== 'boolean') return;
      const p = pending.get(frame.id);
      if (!p || p.socket !== socket) return;
      let out: BrainEvent;
      if (frame.ok === true) {
        if (
          !exactKeys(frame, ['type', 'id', 'ok', 'text', 'sessionId']) ||
          typeof frame.text !== 'string' ||
          !(typeof frame.sessionId === 'string' || frame.sessionId === null)
        )
          return;
        out = { type: 'done', text: frame.text, sessionId: frame.sessionId };
      } else {
        if (
          !exactKeys(frame, ['type', 'id', 'ok', 'error']) ||
          !isObject(frame.error) ||
          !exactKeys(frame.error, ['code', 'message', 'retryable']) ||
          typeof frame.error.code !== 'string' ||
          !brainErrorCodes.has(frame.error.code) ||
          typeof frame.error.message !== 'string' ||
          typeof frame.error.retryable !== 'boolean'
        )
          return;
        out = {
          type: 'error',
          code: frame.error.code as never,
          message: frame.error.message,
          retryable: frame.error.retryable,
        };
      }
      p.queue.push(out);
      p.done = true;
      p.wake?.();
      pending.delete(frame.id);
      activeTurns.delete(frame.id);
    }
  }
  async function close(socket: RunnerSocket) {
    closed.add(socket);
    clearHello(socket);
    disarm(socket);
    const machineId = machineForSocket.get(socket);
    machineForSocket.delete(socket);
    orgForSocket.delete(socket);
    protocolForSocket.delete(socket);
    codexForSocket.delete(socket);
    if (!machineId || sockets.get(machineId) !== socket) return;
    sockets.delete(machineId);
    failSocketTurns(socket);
    try {
      await db
        .update(schema.machines)
        .set({ online: false })
        .where(eq(schema.machines.id, machineId));
    } catch {
      /* close cleanup is best effort */
    }
  }
  async function* request(
    machineId: string,
    turn: BrainTurn,
    signal: AbortSignal,
  ): AsyncIterable<BrainEvent> {
    const socket = sockets.get(machineId);
    if (!socket) {
      yield errorEvent('machine_offline', 'Runner machine is offline');
      return;
    }
    if (orgForSocket.get(socket) !== turn.orgId) {
      yield errorEvent(
        'machine_offline',
        'Runner machine belongs to a different organization',
      );
      return;
    }
    if ((protocolForSocket.get(socket) ?? 0) !== PROTOCOL_VERSION) {
      yield errorEvent(
        'machine_offline',
        'Runner protocol version does not support brain.turn',
      );
      return;
    }
    if (signal.aborted) {
      yield errorEvent('canceled', 'Turn canceled');
      return;
    }
    const id = randomUUID();
    const toolToken = turn.toolToken || randomBytes(32).toString('base64url');
    const { devWorktree: _devWorktree, ...publicTurn } = turn;
    const wireTurn = { ...publicTurn, toolToken };
    const state: Pending = {
      socket,
      queue: [],
      wake: null,
      done: false,
      toolToken,
    };
    pending.set(id, state);
    // os anexos só interessam ao envio: não ficam na memória durante o turno
    const { attachments: _attachments, ...activeTurn } = wireTurn;
    activeTurns.set(id, activeTurn);
    const abort = () => {
      if (state.done) return;
      try {
        if (sockets.get(machineId) === socket)
          send(socket, { type: 'cancel', id });
      } catch {}
      state.queue.push(errorEvent('canceled', 'Turn canceled'));
      state.done = true;
      pending.delete(id);
      activeTurns.delete(id);
      state.wake?.();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      try {
        send(socket, {
          type: 'request',
          id,
          op: 'brain.turn',
          turn: {
            orgId: turn.orgId,
            runId: turn.runId,
            ...(turn.turnCtx ? { turnSeq: turn.turnCtx.turnSeq } : {}),
            agent: turn.agent,
            sessionKey: turn.sessionKey,
            resumeSessionId: turn.resumeSessionId,
            systemPrompt: turn.systemPrompt,
            prompt: turn.prompt,
            rules: turn.rules ?? [],
            followUp: turn.followUp ?? { mode: 'live', intervalMinutes: 15 },
            cwd: turn.cwd,
            ...(turn.tools ? { tools: turn.tools } : {}),
            ...(turn.addDirs ? { addDirs: turn.addDirs } : {}),
            ...(turn.skills ? { skills: turn.skills } : {}),
            ...(turn.mcpServers ? { mcpServers: turn.mcpServers } : {}),
            ...(turn.env ? { env: turn.env } : {}),
            ...(turn.verify ? { verify: true } : {}),
            ...(turn.verifyRoots ? { verifyRoots: turn.verifyRoots } : {}),
            ...(turn.cliTools ? { cliTools: turn.cliTools } : {}),
            ...(turn.trustedTools ? { trustedTools: turn.trustedTools } : {}),
            ...(turn.provider ? { provider: turn.provider } : {}),
            ...(turn.attachments ? { attachments: turn.attachments } : {}),
            browser: turn.browser ?? { enabled: false, domains: [] },
            desktop: turn.desktop ?? { enabled: false, apps: [] },
            toolToken,
          },
        });
      } catch {
        state.queue.push(
          errorEvent('crashed', 'Failed to send runner request'),
        );
        state.done = true;
        pending.delete(id);
        activeTurns.delete(id);
      }
      while (!state.done || state.queue.length) {
        if (state.queue.length) {
          const event = state.queue.shift();
          if (event) yield event;
          continue;
        }
        await new Promise<void>((resolve) => {
          state.wake = resolve;
        });
        state.wake = null;
      }
    } finally {
      signal.removeEventListener('abort', abort);
      if (!state.done) {
        state.done = true;
        if (sockets.get(machineId) === socket) {
          try {
            send(socket, { type: 'cancel', id });
          } catch {}
        }
      }
      pending.delete(id);
      activeTurns.delete(id);
    }
  }
  return {
    open,
    message,
    close,
    request,
    fileOperation,
    cliCheck,
    canonicalMachineId,
    gitWorktreeCreate,
    gitWorktreeRemove,
    sendToMachine,
    isOnline,
    codexAvailable,
    getProviderLogin,
    startProviderLogin,
    cancelProviderLogin,
    logoutProvider,
    providerStatus,
    deleteBrowserProfile,
  };
}

function validGitWorktreeResult(
  value: Record<string, unknown>,
): value is Record<string, unknown> & GitWorktreeResult {
  if (
    typeof value.id !== 'string' ||
    value.type !== 'git.worktree.result' ||
    typeof value.ok !== 'boolean'
  )
    return false;
  if (value.ok)
    return (
      Object.keys(value).every((key) =>
        ['type', 'id', 'ok', 'path'].includes(key),
      ) &&
      (value.path === undefined || typeof value.path === 'string')
    );
  return (
    exactKeys(value, ['type', 'id', 'ok', 'error']) &&
    isObject(value.error) &&
    exactKeys(value.error, ['code', 'message', 'retryable']) &&
    typeof value.error.code === 'string' &&
    ['git_credentials_required', 'git_operation_failed', 'unknown'].includes(
      value.error.code,
    ) &&
    typeof value.error.message === 'string' &&
    typeof value.error.retryable === 'boolean'
  );
}

function validFsResult(
  value: Record<string, unknown>,
): value is Record<string, unknown> & FsResult {
  if (
    typeof value.id !== 'string' ||
    value.type !== 'fs.result' ||
    typeof value.ok !== 'boolean'
  )
    return false;
  if (value.ok) {
    return (
      Object.keys(value).every((key) =>
        ['type', 'id', 'ok', 'result'].includes(key),
      ) &&
      Object.keys(value).length >= 3 &&
      Object.keys(value).length <= 4
    );
  }
  return (
    exactKeys(value, ['type', 'id', 'ok', 'error']) &&
    isObject(value.error) &&
    exactKeys(value.error, ['code', 'message']) &&
    typeof value.error.code === 'string' &&
    [
      'machine_offline',
      'invalid_path',
      'not_found',
      'already_exists',
      'read_only',
      'too_large',
      'permission_denied',
      'internal',
    ].includes(value.error.code) &&
    typeof value.error.message === 'string'
  );
}
