import type { CliToolInput, McpServerInput } from '../chat/api';
import type {
  ApprovalDTO,
  CliToolDTO,
  McpAuth,
  McpServerDTO,
  TaskDTO,
  TeamDTO,
} from '../chat/types';
import { isActive } from '../tasks/model';

/** Variável secreta do formulário. `existing` = já salva no servidor (valor nunca chega ao navegador). */
export type SecretRow = {
  id: string;
  name: string;
  value: string;
  existing: boolean;
  swapping: boolean;
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Cabeçalho HTTP: token RFC 7230 (ex.: `X-API-Key`), como no servidor. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export type SecretsPatch =
  | { kind: 'keep' }
  | { kind: 'set'; env: Record<string, string> }
  | { kind: 'error'; reason: 'name' | 'duplicate' | 'value' };

/**
 * O servidor substitui o registro inteiro quando recebe `env`/`headers`. Sem mudança, nada é reenviado;
 * com mudança, todos os valores precisam estar preenchidos (os "definido" não voltam ao navegador).
 */
export function secretsPatch(
  rows: SecretRow[],
  originalNames: string[],
): SecretsPatch {
  const changed =
    rows.length !== originalNames.length ||
    rows.some(
      (r) => !r.existing || r.swapping || !originalNames.includes(r.name),
    );
  if (!changed) return { kind: 'keep' };
  if (rows.some((r) => !ENV_NAME.test(r.name.trim())))
    return { kind: 'error', reason: 'name' };
  const names = rows.map((r) => r.name.trim());
  if (new Set(names).size !== names.length)
    return { kind: 'error', reason: 'duplicate' };
  if (rows.some((r) => r.value === ''))
    return { kind: 'error', reason: 'value' };
  return {
    kind: 'set',
    env: Object.fromEntries(rows.map((r) => [r.name.trim(), r.value])),
  };
}

/** Divide argumentos por espaço respeitando aspas simples e duplas. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const m of input.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}

export type McpDraft = {
  name: string;
  transport: 'http' | 'stdio';
  url: string;
  auth: McpAuth;
  trusted: boolean;
  headerName: string;
  headerValue: string;
  /** Edição: o usuário clicou em "Trocar" e vai digitar o novo valor. */
  headerSwap: boolean;
  command: string;
  args: string;
  env: SecretRow[];
  clientId: string;
  clientSecret: string;
};
export type McpErrors = Partial<
  Record<'name' | 'url' | 'command' | 'header' | 'headerName' | 'env', true>
>;

const MCP_NAME = /^(?!yard$)[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/i;

const isHttpUrl = (raw: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
};

export function validateMcpDraft(
  d: McpDraft,
  ctx: { editing: boolean; headerSet: boolean; originalNames?: string[] },
): McpErrors {
  const e: McpErrors = {};
  if (!MCP_NAME.test(d.name.trim())) e.name = true;
  if (d.transport === 'http') {
    if (!isHttpUrl(d.url.trim())) e.url = true;
    if (d.auth === 'header') {
      const keeping = ctx.editing && ctx.headerSet && !d.headerSwap;
      if (!d.headerName.trim()) e.header = true;
      else if (!HEADER_NAME.test(d.headerName.trim())) e.headerName = true;
      if (!keeping && !d.headerValue) e.header = true;
    }
  } else {
    if (!d.command.trim()) e.command = true;
    if (secretsPatch(d.env, ctx.originalNames ?? []).kind === 'error')
      e.env = true;
  }
  return e;
}

export function buildMcpBody(
  d: McpDraft,
  ctx: { editing: boolean; original: Pick<McpServerDTO, 'secretNames'> | null },
): McpServerInput {
  const body: McpServerInput = {
    name: d.name.trim(),
    transport: d.transport,
    auth: d.transport === 'http' ? d.auth : 'none',
    trusted: d.trusted,
  };
  if (d.transport === 'http') {
    body.url = d.url.trim();
    if (d.auth === 'header') {
      const sameHeader =
        ctx.editing &&
        !d.headerSwap &&
        d.headerName.trim() === ctx.original?.secretNames[0];
      if (!sameHeader) body.headers = { [d.headerName.trim()]: d.headerValue };
    }
    if (d.auth === 'oauth') {
      if (d.clientId.trim()) body.oauthClientId = d.clientId.trim();
      if (d.clientSecret) body.oauthClientSecret = d.clientSecret;
    }
  } else {
    body.command = d.command.trim();
    body.args = splitArgs(d.args);
    const patch = secretsPatch(d.env, ctx.original?.secretNames ?? []);
    if (patch.kind === 'set') body.env = patch.env;
  }
  return body;
}

export type CliDraft = {
  name: string;
  command: string;
  description: string;
  trusted: boolean;
  env: SecretRow[];
};
export type CliErrors = Partial<Record<'name' | 'command' | 'env', true>>;

/** O servidor aceita só um executável sem argumentos, sem espaços nem operadores de shell. */
const CLI_COMMAND = /^[A-Za-z0-9_.+-]+$/;

export function validateCliDraft(
  d: CliDraft,
  originalNames: string[] = [],
): CliErrors {
  const e: CliErrors = {};
  if (!d.name.trim()) e.name = true;
  if (!CLI_COMMAND.test(d.command.trim())) e.command = true;
  if (secretsPatch(d.env, originalNames).kind === 'error') e.env = true;
  return e;
}

export function buildCliBody(
  d: CliDraft,
  ctx: { original: Pick<CliToolDTO, 'envNames'> | null },
): CliToolInput {
  const body: CliToolInput = {
    name: d.name.trim(),
    command: d.command.trim(),
    description: d.description.trim(),
    trusted: d.trusted,
  };
  const patch = secretsPatch(d.env, ctx.original?.envNames ?? []);
  if (patch.kind === 'set') body.env = patch.env;
  return body;
}

/** MCP OAuth só é utilizável conectado; os demais não dependem de autorização. */
export const mcpUsable = (m: McpServerDTO) =>
  m.auth !== 'oauth' || m.oauthStatus === 'connected';
/** `unknown` (sem resposta do runner) não bloqueia; só "ausente" é certo. */
export const cliUsable = (c: Pick<CliToolDTO, 'availability'>) =>
  c.availability !== 'missing';

export type RepoErrors = { repoUrl?: true; baseBranch?: true };

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const branchOk = (ref: string) =>
  BRANCH.test(ref) &&
  ref.length <= 255 &&
  !ref.includes('..') &&
  !ref.includes('//') &&
  !ref.includes('@{') &&
  !ref.endsWith('/') &&
  !ref.endsWith('.') &&
  !ref.endsWith('.lock') &&
  !ref.split('/').some((p) => p.startsWith('.') || p.endsWith('.lock'));

/** Espelha a validação do servidor: http/https/ssh/git, sem credencial embutida nem host com hífen. */
export function validateGitRepo(
  repoUrl: string,
  baseBranch: string,
): RepoErrors {
  const e: RepoErrors = {};
  const raw = repoUrl.trim();
  let ok = false;
  try {
    const u = new URL(raw);
    ok =
      ['http:', 'https:', 'ssh:', 'git:'].includes(u.protocol) &&
      !!u.hostname &&
      !u.hostname.startsWith('-') &&
      !u.password &&
      (!u.username || (u.protocol === 'ssh:' && u.username === 'git'));
  } catch {
    ok = false;
  }
  if (!ok) e.repoUrl = true;
  if (!branchOk(baseBranch.trim())) e.baseBranch = true;
  return e;
}

export type Worktree = {
  /** Pasta e sufixo da branch: primeiros 12 caracteres da tarefa raiz. */
  id: string;
  taskId: string;
  title: string;
  branch: string;
};

/** Um worktree por tarefa raiz ativa do time (subtarefas reutilizam o da raiz). */
export function activeWorktrees(
  team: Pick<TeamDTO, 'id'>,
  tasks: TaskDTO[],
): Worktree[] {
  return tasks
    .filter(
      (t) =>
        t.assignee.kind === 'team' &&
        t.assignee.id === team.id &&
        !t.parentTaskId &&
        isActive(t.status),
    )
    .map((t) => ({
      id: t.id.slice(0, 12),
      taskId: t.id,
      title: t.title,
      branch: `yard/${t.id.slice(0, 12)}`,
    }));
}

/** O servidor guarda `mcp__<servidor>__<ferramenta>` em `detail`. A ponte interna `yard` não é externa. */
/** Mensagem de conector como texto simples (passo 15 · 07, R17): sem negrito e só com o texto dos links. */
export function plainConnectorText(value: string): string {
  return value
    .replace(/\[([^\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1')
    .replace(/\*\*(\S(?:[^\n]*?\S)?)\*\*/g, '$1');
}

export function parseMcpApproval(
  a: Pick<ApprovalDTO, 'detail'> &
    Partial<Pick<ApprovalDTO, 'toolName' | 'mcpElicitation'>>,
): { server: string; tool: string; elicitation: boolean } | null {
  if (a.mcpElicitation)
    return {
      server: a.mcpElicitation.serverName,
      tool: a.mcpElicitation.toolName ?? '',
      elicitation: true,
    };
  const value = a.toolName?.startsWith('mcp__') ? a.toolName : a.detail;
  const m = /^mcp__([A-Za-z0-9][A-Za-z0-9.-]*)__(.+)$/.exec(value);
  if (!m || m[1] === 'yard') return null;
  return { server: m[1] as string, tool: m[2] as string, elicitation: false };
}
