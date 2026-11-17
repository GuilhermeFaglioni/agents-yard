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

function credential(path: string, home: string, runnerHome: string) {
  const roots = ['.ssh', '.aws', '.config/gcloud', '.claude'].map((x) =>
    resolve(home, x),
  );
  return (
    roots.some((x) => inside(path, x)) ||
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
): Decision {
  if (!value || value === '-' || /^[a-z][a-z\d+.-]*:\/\//i.test(value))
    return 'allow';
  if (/^~[^/]/.test(value)) return 'ask';
  const path = resolvePath(value, cwd, home);
  if (credential(path, home, runnerHome)) return 'deny';
  if (
    /^\.env(?:\.|$)/.test(value.replace(/\/$/, '').split('/').at(-1) ?? '') &&
    !inside(path, cwd)
  )
    return 'deny';
  if (write && inside(path, resolve(cwd, '.claude'))) return 'deny';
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
const word = (x: ParseEntry | undefined) => (typeof x === 'string' ? x : '');
const splitOps = new Set([';', '&&', '||', '|', '|&', '&', '\n']);
const redirs = new Set(['>', '>>', '<', '&>', '&>>', '>&', '<&', '<>']);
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
const allowRead = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'rg',
  'find',
  'tree',
  'stat',
  'file',
  'diff',
  'cmp',
  'sort',
  'uniq',
  'cut',
  'tr',
  'jq',
  'echo',
  'printf',
  'pwd',
  'true',
  'false',
  'test',
  'basename',
  'dirname',
  'realpath',
  'which',
]);
const allowWrite = new Set([
  'mkdir',
  'touch',
  'cp',
  'mv',
  'rm',
  'tee',
  'sed',
  'awk',
  'chmod',
  'tar',
  'zip',
  'unzip',
]);
const gitAllowed = new Set([
  'status',
  'diff',
  'log',
  'show',
  'add',
  'commit',
  'restore',
  'reset',
  'checkout',
  'switch',
  'branch',
  'stash',
  'init',
  'rev-parse',
  'fetch',
  'pull',
  'merge',
  'rebase',
  'tag',
]);
const packageTools = new Set(['bun', 'npm', 'pnpm', 'yarn']);
const packageCommands = new Set([
  'run',
  'test',
  'install',
  'i',
  'ci',
  'add',
  'remove',
  'build',
]);
const goCommands = new Set(['build', 'test', 'run', 'vet', 'fmt', 'mod']);
const cargoCommands = new Set(['build', 'test', 'run', 'check', 'fmt']);
const compilers = new Set([
  'make',
  'tsc',
  'biome',
  'eslint',
  'prettier',
  'vitest',
  'jest',
  'pytest',
]);
const recursiveRm = (args: string[]) =>
  args.some(
    (a) =>
      a === '-r' ||
      a === '-R' ||
      a === '--recursive' ||
      (/^-[^-]/.test(a) && /r/i.test(a.slice(1))),
  );

function commandDecision(
  entries: ParseEntry[],
  cwd: string,
  home: string,
  runnerHome: string,
): Decision {
  const tokens = entries.filter(
    (x) => !isOp(x) || !splitOps.has(opOf(x) ?? ''),
  );
  const words = tokens
    .filter((x) => typeof x === 'string')
    .map((x) => x as string);
  if (!words.length) return 'allow';
  const executable = words[0] ?? '';
  const cmd = executable.split('/').at(-1) ?? executable;
  const args = words.slice(1);

  // Fixed denials take precedence over opaque syntax and the allowlist.
  if (blockedNames.has(cmd) || /^mkfs/.test(cmd)) return 'deny';
  if (cmd === 'git' && args.includes('push')) {
    const i = args.indexOf('push');
    const push = args.slice(i + 1);
    const forbidden = new Set([
      '--force',
      '-f',
      '--force-with-lease',
      '--mirror',
      '--all',
      '--delete',
      '-d',
    ]);
    if (
      push.some(
        (x) => forbidden.has(x) || x.startsWith('+') || x.startsWith(':'),
      )
    )
      return 'deny';
    if (
      push.some((x) =>
        [
          'main',
          'master',
          'HEAD:main',
          'HEAD:master',
          'refs/heads/main',
          'refs/heads/master',
        ].includes(x),
      )
    )
      return 'deny';
    if (push.filter((x) => !x.startsWith('-')).length < 2) return 'deny';
  }
  if (cmd === 'rm' && recursiveRm(args)) {
    const operands = args.filter((x) => !x.startsWith('-'));
    if (
      operands.some(
        (x) =>
          x === '/' ||
          x === '~' ||
          x === '..' ||
          pathDecision(x, cwd, home, runnerHome) === 'ask',
      )
    )
      return 'deny';
  }
  if (cmd === 'ln') return 'deny';
  if (cmd === 'cp' && args.some((x) => x === '-s' || x === '--symbolic-link')) {
    const operands = args.filter((x) => !x.startsWith('-'));
    if (
      operands.some(
        (x) => pathDecision(x, cwd, home, runnerHome, true) !== 'allow',
      )
    )
      return 'deny';
  }

  let decision: Decision = 'allow';
  const executableIndex = tokens.findIndex((x) => typeof x === 'string');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined) continue;
    if (isOp(token) && redirs.has(opOf(token) ?? '')) {
      const dest = word(tokens[i + 1]);
      decision = merge(
        decision,
        pathDecision(dest, cwd, home, runnerHome, opOf(token) !== '<'),
      );
      continue;
    }
    if (isOp(token)) {
      if (opOf(token) === 'glob') {
        const pattern = String((token as { pattern?: unknown }).pattern ?? '');
        decision = merge(decision, 'ask');
        decision = merge(
          decision,
          pathDecision(pattern, cwd, home, runnerHome),
        );
      }
      continue;
    }
    if (i === executableIndex) continue;
    const value = token as string;
    if (value.startsWith('-')) {
      const eq = value.indexOf('=');
      if (eq >= 0 && value.slice(eq + 1))
        decision = merge(
          decision,
          pathDecision(value.slice(eq + 1), cwd, home, runnerHome),
        );
      const joined = /^-([Co])(.+)$/.exec(value);
      if (joined?.[2])
        decision = merge(
          decision,
          pathDecision(joined[2], cwd, home, runnerHome),
        );
    } else {
      const pathValue = value.startsWith('@') ? value.slice(1) : value;
      if (pathValue)
        decision = merge(
          decision,
          pathDecision(pathValue, cwd, home, runnerHome, allowWrite.has(cmd)),
        );
    }
  }

  if (
    args.some((x) =>
      ['-c', '--config', '-C', '--git-dir', '--work-tree'].includes(x),
    ) &&
    cmd === 'git'
  )
    return merge(decision, 'ask');
  if (cmd === 'git') {
    const sub = args.find((x) => !x.startsWith('-'));
    if (
      !sub ||
      args.includes('-c') ||
      args.includes('-C') ||
      args.includes('--git-dir') ||
      args.includes('--work-tree') ||
      sub === 'config' ||
      sub === 'clone' ||
      sub === 'push' ||
      !gitAllowed.has(sub)
    )
      return merge(decision, 'ask');
    if (sub === 'reset' && args.includes('--hard'))
      return merge(decision, 'ask');
  } else if (allowRead.has(cmd) || allowWrite.has(cmd)) {
    if (
      cmd === 'find' &&
      args.some(
        (x) =>
          ['-exec', '-execdir', '-ok', '-delete'].includes(x) ||
          x.startsWith('-fprint'),
      )
    )
      return merge(decision, 'ask');
    if (cmd === 'cp' && args.some((x) => x === '-s' || x === '--symbolic-link'))
      return merge(decision, 'ask');
    if (
      cmd === 'tar' &&
      args.some((x) => x === '-C' || x === '--directory' || x.startsWith('-C'))
    )
      return merge(decision, 'ask');
  } else if (packageTools.has(cmd)) {
    if (
      !packageCommands.has(args[0] ?? '') ||
      args.some((x) => x === '-g' || x === '--global')
    )
      return merge(decision, 'ask');
  } else if (cmd === 'node' || cmd === 'python' || cmd === 'python3') {
    if (args.some((x) => ['-e', '--eval', '-p', '--print', '-c'].includes(x)))
      return merge(decision, 'ask');
    if (!args[0] || args[0].startsWith('-')) return merge(decision, 'ask');
  } else if (cmd === 'pip') {
    if (args[0] !== 'install' || !args.includes('--target'))
      return merge(decision, 'ask');
    const target = args[args.indexOf('--target') + 1] ?? '';
    decision = merge(
      decision,
      pathDecision(target, cwd, home, runnerHome, true),
    );
  } else if (cmd === 'go') {
    if (!goCommands.has(args[0] ?? '')) return merge(decision, 'ask');
  } else if (cmd === 'cargo') {
    if (!cargoCommands.has(args[0] ?? '')) return merge(decision, 'ask');
  } else if (!compilers.has(cmd)) return merge(decision, 'ask');
  return decision;
}

function bashDecision(
  command: string,
  cwd: string,
  home: string,
  runnerHome: string,
): Decision {
  const prepared = command.replace(/\\\r?\n/g, ' ');
  if (prepared.includes('~') && /(?:^|\s)~[^/\s]+/.test(prepared)) return 'ask';
  if (
    /\b(?:sudo|su|doas|mkfs[^\s]*|shutdown|reboot|halt|launchctl|crontab|osascript)\b/.test(
      prepared,
    )
  )
    return 'deny';
  try {
    const parsed = parse(prepared, (key) => ({
      variable: key,
    })) as ParseEntry[];
    if (parsed.some((x) => typeof x === 'object' && x !== null && !('op' in x)))
      return 'ask';
    let decision: Decision = 'allow';
    let group: ParseEntry[] = [];
    for (const entry of parsed) {
      if (isOp(entry) && splitOps.has(opOf(entry) ?? '')) {
        if (group.length)
          decision = merge(
            decision,
            commandDecision(group, cwd, home, runnerHome),
          );
        group = [];
      } else group.push(entry);
    }
    if (group.length)
      decision = merge(decision, commandDecision(group, cwd, home, runnerHome));
    // Scan only active shell syntax; quoted literal dollars and comments inside strings are data.
    let quote = '';
    let escaped = false;
    let opaque = false;
    for (let i = 0; i < prepared.length; i++) {
      const ch = prepared[i] ?? '';
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && quote !== "'") {
        escaped = true;
        continue;
      }
      if (quote === "'") {
        if (ch === "'") quote = '';
        continue;
      }
      if (quote === '"') {
        if (ch === '"') quote = '';
        else if (ch === '$' || ch === '`') opaque = true;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (
        ['$', '`', '{', '}', '(', ')', '#', '*', '?', '['].includes(ch) ||
        (ch === '<' && prepared[i + 1] === '(') ||
        (ch === '>' && prepared[i + 1] === '(')
      )
        opaque = true;
    }
    if (quote || escaped) opaque = true;
    const keywords = new Set([
      'if',
      'then',
      'elif',
      'else',
      'fi',
      'for',
      'while',
      'until',
      'do',
      'done',
      'case',
      'esac',
      'function',
      'alias',
      'eval',
      'exec',
      'source',
      'builtin',
      'command',
      'env',
      'nohup',
      'nice',
      'time',
      'timeout',
      'xargs',
      'sh',
      'bash',
      'zsh',
      'dash',
      'fish',
    ]);
    if (
      parsed
        .filter((x): x is string => typeof x === 'string')
        .some((x) => keywords.has(x)) ||
      opaque
    ) {
      decision = merge(decision, 'ask');
    }
    if (/\\/.test(prepared) && !/\\\r?\n/.test(command))
      decision = merge(decision, 'ask');
    return decision;
  } catch {
    return 'ask';
  }
}

export function evaluate(
  tool: string,
  input: unknown,
  workdir: string,
  home: string,
): Evaluation {
  const data = rec(input);
  const cwd = resolve(workdir);
  const workdirParent = dirname(cwd);
  const runnerHome =
    basename(workdirParent) === 'agents'
      ? dirname(workdirParent)
      : resolve(home, '.agents-yard-runner');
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
      decision = merge(decision, pathDecision(p, cwd, home, runnerHome, write));
    const pattern = str(data.pattern);
    if (
      tool === 'Glob' &&
      pattern &&
      (pattern.includes('..') ||
        (pattern.includes('{') && pattern.includes('/')) ||
        pattern.startsWith('/') ||
        pattern.startsWith('~'))
    ) {
      decision = merge(decision, 'ask');
      decision = merge(decision, pathDecision(pattern, cwd, home, runnerHome));
    }
    if (tool === 'Grep') {
      const glob = str(data.glob);
      if (
        glob &&
        (glob.includes('..') ||
          glob.startsWith('/') ||
          glob.startsWith('~') ||
          glob.includes('/'))
      )
        decision = merge(decision, pathDecision(glob, cwd, home, runnerHome));
    }
    const normalizedPath = path ? resolvePath(path, cwd, home) : cwd;
    if (tool === 'Write')
      target = { path: normalizedPath, content: data.content };
    else if (tool === 'Edit')
      target = {
        path: normalizedPath,
        old_string: data.old_string,
        new_string: data.new_string,
      };
    else if (tool === 'Read' || tool === 'NotebookEdit')
      target = { path: normalizedPath };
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
    decision = command.trim()
      ? bashDecision(command, cwd, home, runnerHome)
      : 'ask';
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
  const title = `${tool}: ${(targetText || 'ação').slice(0, 120)}`;
  return {
    decision,
    title,
    detail: `Decisão ${decision} para ${tool}. ${reason}`,
    message: reason,
    target,
  };
}
