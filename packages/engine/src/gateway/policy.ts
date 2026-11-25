import { realpathSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  normalize,
  resolve,
  sep,
} from 'node:path';
import { type ParseEntry, parse } from 'shell-quote';

export type Decision = 'allow' | 'ask' | 'deny';
export type Evaluation = {
  decision: Decision;
  title: string;
  detail: string;
  message: string;
  target: unknown;
};

const severity: Record<Decision, number> = { allow: 0, ask: 1, deny: 2 };
const merge = (a: Decision, b: Decision): Decision =>
  severity[a] >= severity[b] ? a : b;
const rec = (x: unknown): Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const inside = (path: string, base: string) => {
  const b = normalize(base);
  return path === b || path.startsWith(`${b}${sep}`);
};

function resolvePath(value: string, cwd: string, home: string) {
  const expanded =
    value === '~'
      ? home
      : value.startsWith('~/')
        ? `${home}${value.slice(1)}`
        : value;
  return normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
}

export function resolvePhysicalPath(path: string): string | null {
  const missing: string[] = [];
  let candidate = path;
  while (true) {
    try {
      return resolve(realpathSync(candidate), ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null;
      const parent = dirname(candidate);
      if (parent === candidate) return normalize(path);
      missing.push(basename(candidate));
      candidate = parent;
    }
  }
}

function credential(path: string, home: string, runnerHome: string) {
  // Mesma lista do denyRead do sandbox (contratos §4, Bash item 1).
  const roots = [
    '.ssh',
    '.aws',
    '.config/gcloud',
    '.config/gh',
    '.config/glab-cli',
    '.config/stripe',
    '.claude',
    '.vercel',
    '.supabase',
    '.fly',
    'Library/Application Support/com.vercel.cli',
    '.gnupg',
    '.netrc',
    '.npmrc',
    '.pypirc',
    '.docker',
    '.kube',
    '.gitconfig',
    '.git-credentials',
  ].map((x) => resolve(home, x));
  const runnerSecrets = ['config.json', 'git', 'run'].flatMap((x) => [
    resolve(runnerHome, x),
    resolve(home, '.agents-yard-runner', x),
  ]);
  return (
    roots.some((x) => inside(path, x)) ||
    runnerSecrets.some((x) => inside(path, x)) ||
    path === resolve(home, '.agents-yard-runner') ||
    (inside(path, resolve(home, '.agents-yard-runner')) &&
      !inside(path, resolve(home, '.agents-yard-runner/agents')) &&
      /(?:config|settings|token|credential|secret|\.env)/i.test(
        path.slice(resolve(home, '.agents-yard-runner').length),
      )) ||
    path === runnerHome ||
    (inside(path, runnerHome) &&
      !inside(path, resolve(runnerHome, 'agents')) &&
      /(?:config|settings|token|credential|secret|\.env)/i.test(
        path.slice(runnerHome.length),
      )) ||
    path === '/etc/shadow' ||
    path === '/etc/sudoers'
  );
}

function pathDecision(
  value: string,
  cwd: string,
  home: string,
  runnerHome: string,
  write = false,
  readOnlyPaths: string[] = [],
  sharedPaths: string[] = [],
  sessionSkillsRoot?: string,
): Decision {
  if (!value || value === '-') return 'allow';
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return 'ask';
  if (/^~[^/]/.test(value)) return 'ask';
  const requestedPath = resolvePath(value, cwd, home);
  const path = resolvePhysicalPath(requestedPath);
  if (!path) return 'ask';
  if (sessionSkillsRoot) {
    const lexicalSkillsRoot = resolve(sessionSkillsRoot);
    const resolvedSkillsRoot = resolvePhysicalPath(lexicalSkillsRoot);
    if (
      resolvedSkillsRoot &&
      (inside(requestedPath, lexicalSkillsRoot) ||
        inside(requestedPath, resolvedSkillsRoot)) &&
      inside(path, resolvedSkillsRoot)
    )
      return write ? 'deny' : 'allow';
  }
  if (
    credential(requestedPath, home, runnerHome) ||
    credential(path, home, runnerHome)
  )
    return 'deny';
  const components = [value, path].flatMap((part) =>
    part.replace(/[\\/]+$/, '').split(/[\\/]+/),
  );
  if (components.some((part) => /^\.env/.test(part)) && !inside(path, cwd))
    return 'deny';
  if (write && inside(path, resolve(cwd, '.claude'))) return 'deny';
  if (
    readOnlyPaths.some((base) => {
      const resolvedBase = resolvePhysicalPath(resolve(base));
      return resolvedBase ? inside(path, resolvedBase) : false;
    })
  )
    return write ? 'deny' : 'allow';
  if (
    sharedPaths.some((base) => {
      const resolvedBase = resolvePhysicalPath(resolve(base));
      return resolvedBase ? inside(path, resolvedBase) : false;
    })
  )
    return 'allow';
  if (value === '..' || value === '~') return 'ask';
  return inside(path, cwd) ? 'allow' : 'ask';
}

function opOf(x: ParseEntry): string | null {
  return typeof x === 'object' && x !== null && 'op' in x
    ? String((x as { op: string }).op)
    : null;
}
function isOp(x: ParseEntry): boolean {
  return opOf(x) !== null;
}
const blockedNames = new Set([
  'sudo',
  'su',
  'doas',
  'shutdown',
  'reboot',
  'halt',
  'launchctl',
  'crontab',
  'osascript',
]);
const splitOps = new Set([';', '&&', '||', '|', '|&', '&', '\n']);
const fixedPushFlags = new Set([
  '--force',
  '-f',
  '--force-with-lease',
  '--mirror',
  '--all',
  '--delete',
  '-d',
]);

function fixedBashDeny(
  command: string,
  cwd: string,
  home: string,
  runnerHome: string,
) {
  if (
    /\b(?:sudo|su|doas|mkfs[^\s]*|shutdown|reboot|halt|launchctl|crontab|osascript)\b/.test(
      command,
    )
  )
    return true;
  try {
    const parsed = parse(command.replace(/\\\r?\n/g, ' '), (key) => ({
      variable: key,
    })) as ParseEntry[];
    let group: string[] = [];
    const groups: string[][] = [];
    for (const entry of parsed) {
      if (isOp(entry) && splitOps.has(opOf(entry) ?? '')) {
        if (group.length) groups.push(group);
        group = [];
      } else if (typeof entry === 'string') group.push(entry);
    }
    if (group.length) groups.push(group);
    for (const words of groups) {
      if (
        words.some((value) => {
          const name = value.split('/').at(-1) ?? value;
          return blockedNames.has(name) || /^mkfs/.test(name);
        })
      )
        return true;
      if (
        words.some(
          (value) => {
            const candidates = new Set([value]);
            if (value.startsWith('-') && !value.startsWith('--'))
              for (let index = 2; index < value.length; index++)
                candidates.add(value.slice(index));
            for (let index = 0; index < value.length; index++)
              if (value[index] === '=' || value[index] === '@')
                candidates.add(value.slice(index + 1));
            return [...candidates].some((candidate) =>
              pathDecision(candidate, cwd, home, runnerHome) === 'deny',
            );
          },
        )
      )
        return true;
      const gitIndex = words.findIndex(
        (value) => (value.split('/').at(-1) ?? value) === 'git',
      );
      if (gitIndex < 0) continue;
      const pushIndex = words.findIndex(
        (value, index) => index > gitIndex && value === 'push',
      );
      if (pushIndex < 0) continue;
      const args = words.slice(pushIndex + 1);
      if (
        args.some(
          (value) =>
            fixedPushFlags.has(value) ||
            value.startsWith('--force-with-lease=') ||
            value === '--force-if-includes' ||
            /^-[^-]*[fd]/.test(value) ||
            value.startsWith('+') ||
            value.startsWith(':'),
        )
      )
        return true;
      const refs = args.filter((value) => !value.startsWith('-'));
      if (refs.length < 2) return true;
      if (
        refs.some((value) => {
          const target = value.includes(':')
            ? value.slice(value.lastIndexOf(':') + 1)
            : value;
          return (
            target === 'main' ||
            target === 'master' ||
            target.endsWith('/main') ||
            target.endsWith('/master')
          );
        })
      )
        return true;
    }
    return false;
  } catch {
    return /\b(?:sudo|su|doas|mkfs[^\s]*|shutdown|reboot|halt|launchctl|crontab|osascript)\b/.test(
      command,
    );
  }
}

const MAX_ALTERNATIVES = 64;

/** Expande `{a,b}`; acima de 64 alternativas devolve `['..']` (vira `ask`), sem explodir. */
function expandAlternatives(pattern: string): string[] {
  const all = expandAll(pattern, MAX_ALTERNATIVES + 1);
  return all.length > MAX_ALTERNATIVES ? ['..'] : all;
}

function expandAll(pattern: string, budget: number): string[] {
  const start = pattern.indexOf('{');
  if (start < 0) return [pattern];
  let depth = 0;
  let end = -1;
  for (let index = start; index < pattern.length; index++) {
    if (pattern[index] === '{') depth++;
    else if (pattern[index] === '}' && --depth === 0) {
      end = index;
      break;
    }
  }
  if (end < 0) return [pattern];
  const body = pattern.slice(start + 1, end);
  const choices: string[] = [];
  let part = '';
  depth = 0;
  for (const char of body) {
    if (char === '{') depth++;
    if (char === '}' && depth > 0) depth--;
    if (char === ',' && depth === 0) {
      choices.push(part);
      part = '';
    } else part += char;
  }
  choices.push(part);
  if (choices.length < 2) return [pattern];
  const out: string[] = [];
  for (const choice of choices) {
    if (out.length >= budget) break;
    out.push(
      ...expandAll(
        `${pattern.slice(0, start)}${choice}${pattern.slice(end + 1)}`,
        budget - out.length,
      ),
    );
  }
  return out.slice(0, budget);
}

function containsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0');
  if (Array.isArray(value)) return value.some(containsNul);
  if (value !== null && typeof value === 'object')
    return Object.entries(value).some(
      ([key, item]) => key.includes('\0') || containsNul(item),
    );
  return false;
}

export function evaluate(
  tool: string,
  input: unknown,
  workdir: string,
  home: string,
  context: {
    readOnlyPaths?: string[];
    sharedPaths?: string[];
    runnerHome?: string;
    sessionSkillsRoot?: string;
  } = {},
): Evaluation {
  if (
    tool.includes('\0') ||
    workdir.includes('\0') ||
    home.includes('\0') ||
    containsNul(input)
  ) {
    const message =
      'A entrada contém um byte NUL e não pode ser processada com segurança.';
    return {
      decision: 'deny',
      title: `${tool}: entrada inválida`,
      detail: message,
      message,
      target: input,
    };
  }
  const data = rec(input);
  const resolvedHome = resolvePhysicalPath(resolve(home)) ?? resolve(home);
  const cwd = resolvePhysicalPath(resolve(workdir)) ?? resolve(workdir);
  const readOnlyPaths = context.readOnlyPaths ?? [];
  const sharedPaths = context.sharedPaths ?? [];
  const sessionSkillsRoot = context.sessionSkillsRoot;
  const workdirParent = dirname(cwd);
  const cwdParts = resolve(cwd).split(sep);
  const orgsIndex = cwdParts.lastIndexOf('orgs');
  const inferredRunnerHome =
    orgsIndex >= 0 &&
    ['agents', 'teams'].includes(cwdParts[orgsIndex + 2] ?? '')
      ? cwdParts.slice(0, orgsIndex).join(sep) || sep
      : basename(workdirParent) === 'agents'
        ? dirname(workdirParent)
        : resolve(resolvedHome, '.agents-yard-runner');
  const runnerHome = context.runnerHome
    ? resolve(context.runnerHome)
    : inferredRunnerHome;
  let target: unknown =
    tool === 'Bash' ? { command: str(data.command) } : input;
  let decision: Decision = 'deny';
  let reason =
    'Esta ferramenta não está disponível nesta versão. Use as ferramentas disponíveis no turno.';
  if (tool === 'ask_user') {
    decision = 'allow';
    reason = 'A pergunta será enviada à pessoa que iniciou a execução.';
  } else if (
    ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'NotebookEdit'].includes(tool)
  ) {
    const write = ['Edit', 'Write', 'NotebookEdit'].includes(tool);
    const path = str(
      data.file_path ?? data.path ?? data.notebook_path ?? data.base_path,
    );
    const paths = path ? [path] : ['Glob', 'Grep'].includes(tool) ? [cwd] : [];
    decision = paths.length ? 'allow' : 'ask';
    for (const p of paths)
      decision = merge(
        decision,
        pathDecision(
          p,
          cwd,
          resolvedHome,
          runnerHome,
          write,
          readOnlyPaths,
          sharedPaths,
          sessionSkillsRoot,
        ),
      );
    const pattern = str(data.pattern);
    if (tool === 'Glob' && pattern)
      for (const alternative of expandAlternatives(pattern))
        decision = merge(
          decision,
          pathDecision(
            alternative,
            cwd,
            resolvedHome,
            runnerHome,
            false,
            readOnlyPaths,
            sharedPaths,
            sessionSkillsRoot,
          ),
        );
    if (tool === 'Grep') {
      const glob = str(data.glob);
      if (glob)
        for (const alternative of expandAlternatives(glob))
          decision = merge(
            decision,
            pathDecision(
              alternative,
              cwd,
              resolvedHome,
              runnerHome,
              false,
              readOnlyPaths,
              sharedPaths,
              sessionSkillsRoot,
            ),
          );
    }
    const normalizedPath = path ? resolvePath(path, cwd, resolvedHome) : cwd;
    if (tool === 'Write')
      target = { path: normalizedPath, content: data.content };
    else if (tool === 'Edit')
      target = {
        path: normalizedPath,
        old_string: data.old_string,
        new_string: data.new_string,
      };
    else if (tool === 'Read') target = { path: normalizedPath };
    else if (tool === 'NotebookEdit')
      target = {
        path: normalizedPath,
        cell_id: data.cell_id,
        cell_type: data.cell_type,
        new_source: data.new_source,
      };
    else if (tool === 'Glob' || tool === 'Grep')
      target = { path: normalizedPath, pattern: data.pattern, glob: data.glob };
    reason =
      decision === 'allow'
        ? 'Acesse apenas os arquivos da pasta do agente.'
        : decision === 'ask'
          ? 'Peça aprovação para acessar esse caminho ou use um arquivo dentro da pasta do agente.'
          : 'Não leia nem altere credenciais ou configurações protegidas; use uma alternativa segura dentro da pasta do agente.';
  } else if (tool === 'Bash') {
    const command = str(data.command);
    // Só é "dentro do sandbox" o formato exato que o CLI manda para um Bash sandboxed:
    // chaves conhecidas e dangerouslyDisableSandbox ausente ou `false`. Qualquer outra coisa
    // (string "true", 1, chave desconhecida ou aninhada) é tratada como fora do sandbox.
    const knownBashKeys = new Set([
      'command',
      'description',
      'timeout',
      'run_in_background',
      'dangerouslyDisableSandbox',
    ]);
    const sandboxed =
      Object.keys(data).every((key) => knownBashKeys.has(key)) &&
      (data.dangerouslyDisableSandbox === undefined ||
        data.dangerouslyDisableSandbox === false);
    decision = !sandboxed
      ? fixedBashDeny(command, cwd, resolvedHome, runnerHome)
        ? 'deny'
        : 'ask'
      : 'allow';
    reason =
      decision === 'allow'
        ? 'Continue com comandos dentro da pasta do agente.'
        : decision === 'ask'
          ? 'Peça aprovação para esta ação ou escolha uma alternativa limitada à pasta do agente.'
          : 'Não execute esta ação; use uma alternativa segura que não altere o sistema nem acesse credenciais.';
  }
  const targetText =
    tool === 'Bash'
      ? str(rec(target).command).replace(/\s+/g, ' ').trim()
      : str(rec(target).path ?? rec(target).url);
  const action = targetText || JSON.stringify(target) || tool;
  const detail =
    tool === 'Bash'
      ? str(rec(target).command)
      : str(rec(target).path ?? rec(target).url) || action;
  const title =
    `${tool === 'Bash' ? 'Rodar fora do sandbox' : 'Acessar fora da pasta'}: ${action}`.slice(
      0,
      120,
    );
  return {
    decision,
    title,
    detail,
    message: reason,
    target,
  };
}
