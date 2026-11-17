// shell-quote (MIT) supplies mature token/operator and quote parsing. Its here-document body handling is
// intentionally not relied on; this module conservatively scans expansions and recursively checks wrappers.

import { isAbsolute, normalize, resolve, sep } from 'node:path';
import { type ControlOperator, type ParseEntry, parse } from 'shell-quote';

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
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown) => (typeof value === 'string' ? value : '');

function inside(path: string, base: string) {
  const normalizedBase = normalize(base);
  return path === normalizedBase || path.startsWith(`${normalizedBase}${sep}`);
}

function resolvePath(value: string, workdir: string, home: string) {
  const expanded =
    value === '~'
      ? home
      : value.startsWith('~/')
        ? `${home}${value.slice(1)}`
        : value;
  return normalize(
    isAbsolute(expanded) ? expanded : resolve(workdir, expanded),
  );
}

function credential(path: string, home: string, runnerHome: string) {
  const roots = ['.ssh', '.aws', '.config/gcloud', '.claude'].map((item) =>
    resolve(home, item),
  );
  return (
    roots.some((root) => inside(path, root)) ||
    (inside(path, resolve(home, '.agents-yard-runner')) &&
      !inside(path, resolve(home, '.agents-yard-runner/agents'))) ||
    (inside(path, runnerHome) &&
      !inside(path, resolve(runnerHome, 'agents'))) ||
    path === '/etc/shadow' ||
    path === '/etc/sudoers'
  );
}

function inspectPath(
  value: string,
  workdir: string,
  home: string,
  runnerHome: string,
  forWrite = false,
): Decision {
  if (!value || value === '-' || /^[a-z][a-z\d+.-]*:\/\//i.test(value))
    return 'allow';
  const path = resolvePath(value, workdir, home);
  if (credential(path, home, runnerHome)) return 'deny';
  if (
    /^\.env(?:\.|$)/.test(value.split('/').at(-1) ?? '') &&
    !inside(path, workdir)
  )
    return 'deny';
  if (forWrite && inside(path, resolve(workdir, '.claude'))) return 'deny';
  return inside(path, workdir) ? 'allow' : 'ask';
}

function toolPaths(input: Record<string, unknown>) {
  const paths = [
    input.file_path,
    input.path,
    input.notebook_path,
    input.base_path,
  ].filter((item): item is string => typeof item === 'string');
  return paths;
}

function shellHasUnparsedSyntax(command: string) {
  let quote: "'" | '"' | '`' | null = null;
  let escaped = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === undefined) continue;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '`' || ch === '$') return true;
      continue;
    }
    if (quote === '`') {
      if (ch === '`') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '`' || ch === '$') return true;
    else if (ch === '<' && command[i + 1] === '(') return true;
  }
  return quote !== null || escaped;
}

function isOperator(entry: ParseEntry): entry is ControlOperator {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    'op' in entry &&
    entry.op !== 'glob'
  );
}

function commandGroups(entries: ParseEntry[]) {
  const groups: ParseEntry[][] = [[]];
  for (const entry of entries) {
    if (
      isOperator(entry) &&
      [';', '&&', '||', '|', '|&', '&', '(', ')'].includes(entry.op)
    )
      groups.push([]);
    else groups.at(-1)?.push(entry);
  }
  return groups.filter((group) => group.length > 0);
}

function hasDownloadPipe(entries: ParseEntry[]) {
  const separators = [';', '&&', '||', '|', '|&', '&'];
  const isSeparator = (entry: ParseEntry) =>
    isOperator(entry) && separators.includes(entry.op);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!entry) continue;
    if (!isOperator(entry) || !['|', '|&'].includes(entry.op)) continue;
    let start = index - 1;
    while (start >= 0) {
      const previous = entries[start];
      if (!previous || isSeparator(previous)) break;
      start--;
    }
    let end = index + 1;
    while (end < entries.length) {
      const next = entries[end];
      if (!next || isSeparator(next)) break;
      end++;
    }
    const leftCommand = entries
      .slice(start + 1, index)
      .find((item) => typeof item === 'string');
    const rightCommand = entries
      .slice(index + 1, end)
      .find((item) => typeof item === 'string');
    if (
      ['curl', 'wget'].includes(word(leftCommand).split('/').at(-1) ?? '') &&
      ['sh', 'bash', 'zsh'].includes(word(rightCommand).split('/').at(-1) ?? '')
    )
      return true;
  }
  return false;
}

function word(entry: ParseEntry | undefined) {
  return typeof entry === 'string' ? entry : '';
}

function classifyCommand(
  original: ParseEntry[],
  workdir: string,
  home: string,
  runnerHome: string,
  depth = 0,
): Decision {
  if (depth > 8) return 'ask';
  const words = original.filter((entry) => typeof entry === 'string');
  if (!words.length) return 'allow';
  const tokens = [...original];
  let decision: Decision = 'allow';

  // Any credential or external filesystem path in an argument or redirection is checked.
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    if (
      isOperator(entry) &&
      ['>', '>>', '<', '&>', '&>>', '>&', '<&', '<>'].includes(entry.op)
    ) {
      const target = word(tokens[i + 1]);
      if (target)
        decision = merge(
          decision,
          inspectPath(target, workdir, home, runnerHome, entry.op !== '<'),
        );
      continue;
    }
    const value = word(entry);
    if (
      value &&
      (isAbsolute(value) ||
        value.startsWith('~/') ||
        value.startsWith('./') ||
        value.startsWith('../'))
    ) {
      decision = merge(decision, inspectPath(value, workdir, home, runnerHome));
    }
  }

  // Strip executable path and common command wrappers.
  while (tokens.length) {
    while (
      tokens[0] &&
      typeof tokens[0] === 'string' &&
      /^[A-Za-z_][\w]*=/.test(tokens[0])
    )
      tokens.shift();
    const executable = word(tokens[0]);
    const base = executable.split('/').at(-1) ?? executable;
    if (['env', 'command', 'nohup', 'nice', 'time', 'timeout'].includes(base)) {
      tokens.shift();
      if (base === 'nice' && ['-n', '--adjustment'].includes(word(tokens[0])))
        tokens.splice(0, 2);
      else if (base === 'timeout') {
        while (tokens.length && word(tokens[0]).startsWith('-')) tokens.shift();
        if (tokens.length) tokens.shift();
      }
      continue;
    }
    break;
  }
  const executable = word(tokens[0]);
  const cmd = executable.split('/').at(-1) ?? executable;
  const args = tokens.slice(1).map(word);
  const compact = tokens.map(word).filter(Boolean);

  if (
    ['eval', 'exec', 'source'].includes(cmd) ||
    (cmd === '.' && tokens.length > 1)
  )
    return merge(decision, 'ask');
  if (
    ['python', 'python3', 'node', 'ruby', 'perl'].includes(cmd) &&
    args.some((arg) => ['-c', '-e'].includes(arg))
  )
    return merge(decision, 'ask');
  if (
    ['xargs', 'find'].includes(cmd) &&
    (cmd === 'xargs' || args.includes('-exec') || args.includes('-execdir'))
  )
    return merge(decision, 'ask');
  if (['sudo', 'su', 'doas', 'mkfs', 'shutdown', 'reboot'].includes(cmd))
    return 'deny';
  if (cmd === 'dd' && args.some((arg) => /^of=\/dev\//.test(arg)))
    return 'deny';
  if (
    cmd === 'rm' &&
    args.some(
      (arg) =>
        arg === '/' || arg === '~' || resolvePath(arg, workdir, home) === home,
    ) &&
    args.some(
      (arg) =>
        arg === '-rf' || arg === '-fr' || /^-[^-]*r.*f|^-[^-]*f.*r/.test(arg),
    )
  )
    return 'deny';
  if (cmd === 'git') {
    const cIndex = args.indexOf('-C');
    const gitDirectory = cIndex >= 0 ? args[cIndex + 1] : undefined;
    if (gitDirectory)
      decision = merge(
        decision,
        inspectPath(gitDirectory, workdir, home, runnerHome),
      );
    const pushIndex = args.indexOf('push');
    if (pushIndex >= 0) {
      const pushArgs = args.slice(pushIndex + 1);
      if (
        pushArgs.some(
          (arg) =>
            arg === '-f' ||
            /^-[^-]*f/.test(arg) ||
            arg === '--force' ||
            arg.startsWith('--force-with-lease') ||
            arg.startsWith('+'),
        )
      )
        return 'deny';
      const operands = pushArgs.filter(
        (arg) => arg && !arg.startsWith('-') && !arg.includes('='),
      );
      const refspecs = operands.slice(1);
      if (!refspecs.length) return 'deny';
      if (
        refspecs.some((ref) =>
          /(^|:)refs\/heads\/(main|master)$|(^|:)(main|master)$/.test(ref),
        )
      )
        return 'deny';
      decision = merge(decision, 'ask');
    }
  }
  if (cmd === 'ln') {
    const operands = args.filter((arg) => !arg.startsWith('-'));
    const linkTarget = operands[0];
    if (linkTarget) {
      const target = inspectPath(linkTarget, workdir, home, runnerHome);
      if (target === 'deny' || (args.includes('-s') && target !== 'allow'))
        return 'deny';
    }
    if (
      operands.some((arg) => !inside(resolvePath(arg, workdir, home), workdir))
    )
      decision = merge(decision, 'ask');
  }
  if (
    (cmd === 'curl' || cmd === 'wget') &&
    tokens.some((token) => isOperator(token) && ['|', '|&'].includes(token.op))
  )
    return merge(decision, 'ask');
  if (
    (cmd === 'npm' &&
      args.some((arg) => ['-g', '--global'].includes(arg)) &&
      args.some((arg) => ['i', 'install', 'add'].includes(arg))) ||
    (cmd === 'pnpm' &&
      args.some((arg) => ['add', 'install', 'i'].includes(arg)) &&
      args.some((arg) => ['-g', '--global'].includes(arg))) ||
    (cmd === 'brew' && args[0] === 'install') ||
    (cmd === 'pip' &&
      args[0] === 'install' &&
      !/(^|\/)(?:\.venv|venv)\/bin\//.test(executable)) ||
    (['python', 'python3'].includes(cmd) &&
      args[0] === '-m' &&
      args[1] === 'pip' &&
      args[2] === 'install' &&
      !/(^|\/)(?:\.venv|venv)\/bin\//.test(executable)) ||
    (['apt', 'apt-get', 'cargo', 'go'].includes(cmd) &&
      (cmd === 'apt' ||
        cmd === 'apt-get' ||
        (cmd === 'cargo' && args[0] === 'install') ||
        (cmd === 'go' && args[0] === 'install')))
  )
    decision = merge(decision, 'ask');
  if (
    ['chmod', 'chown'].includes(cmd) &&
    compact.some((arg) => arg.startsWith('/'))
  )
    decision = merge(decision, 'ask');

  // Local executable scripts need approval even if their path is inside the workdir.
  if (
    executable.startsWith('./') ||
    (['bash', 'sh', 'zsh'].includes(cmd) && args[0] && !args[0].startsWith('-'))
  )
    decision = merge(decision, 'ask');

  // Re-evaluate shell -c recursively after the parser has unquoted its argument.
  if (['sh', 'bash', 'zsh'].includes(cmd) && args[0] === '-c') {
    const nested = args[1] ?? '';
    try {
      if (shellHasUnparsedSyntax(nested)) return merge(decision, 'ask');
      const parsed = parse(nested, (key) => ({ variable: key }));
      if (
        parsed.some(
          (entry) =>
            typeof entry === 'object' && entry !== null && !('op' in entry),
        )
      )
        return merge(decision, 'ask');
      if (hasDownloadPipe(parsed as ParseEntry[]))
        decision = merge(decision, 'ask');
      for (const group of commandGroups(parsed as ParseEntry[]))
        decision = merge(
          decision,
          classifyCommand(group, workdir, home, runnerHome, depth + 1),
        );
    } catch {
      return merge(decision, 'ask');
    }
  }
  return decision;
}

export function evaluate(
  tool: string,
  input: unknown,
  workdir: string,
  home: string,
): Evaluation {
  const data = record(input);
  const cwd = resolve(workdir);
  const runnerHome = resolve(home, '.agents-yard-runner');
  let target: unknown =
    tool === 'Bash' ? { command: text(data.command) } : input;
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
    const paths = toolPaths(data);
    if (!paths.length && ['Glob', 'Grep'].includes(tool)) paths.push(cwd);
    decision = paths.length ? 'allow' : 'ask';
    for (const path of paths)
      decision = merge(
        decision,
        inspectPath(path, cwd, home, runnerHome, write),
      );
    if (
      tool === 'Glob' &&
      typeof data.pattern === 'string' &&
      /^(?:\/|~(?:\/|$)|\.\.?\/)/.test(data.pattern)
    )
      decision = merge(
        decision,
        inspectPath(data.pattern, cwd, home, runnerHome),
      );
    const sourcePath =
      text(
        data.file_path ?? data.path ?? data.notebook_path ?? data.base_path,
      ) || (['Glob', 'Grep'].includes(tool) ? cwd : '');
    const normalizedPath = sourcePath ? resolvePath(sourcePath, cwd, home) : '';
    if (tool === 'Write')
      target = { path: normalizedPath, content: data.content };
    else if (tool === 'Edit')
      target = {
        path: normalizedPath,
        old_string: data.old_string,
        new_string: data.new_string,
      };
    else if (tool === 'Read') target = { path: normalizedPath };
    else if (['Glob', 'Grep'].includes(tool))
      target = { path: normalizedPath, pattern: data.pattern };
    else if (tool === 'NotebookEdit') target = { path: normalizedPath };
    reason =
      decision === 'allow'
        ? 'Acesse apenas os arquivos da pasta do agente.'
        : decision === 'ask'
          ? 'Peça aprovação para acessar esse caminho ou use um arquivo dentro da pasta do agente.'
          : 'Não leia nem altere credenciais ou configurações protegidas; use uma alternativa segura dentro da pasta do agente.';
  } else if (tool === 'Bash') {
    const command = text(data.command);
    if (!command) {
      decision = 'ask';
      reason =
        'Envie um comando shell completo e simples, ou divida a tarefa em comandos menores.';
    } else if (shellHasUnparsedSyntax(command)) {
      decision = 'ask';
      reason =
        'Reescreva o comando sem expansões ou sintaxe opaca, usando argumentos explícitos e simples.';
    } else {
      try {
        decision = 'allow';
        const parsed = parse(command.replace(/\n/g, ' ; '), (key) => ({
          variable: key,
        }));
        if (
          parsed.some(
            (entry) =>
              typeof entry === 'object' && entry !== null && !('op' in entry),
          )
        )
          decision = 'ask';
        else {
          const parsedEntries = parsed as ParseEntry[];
          if (hasDownloadPipe(parsedEntries)) decision = 'ask';
          for (const group of commandGroups(parsedEntries))
            decision = merge(
              decision,
              classifyCommand(group, cwd, home, runnerHome),
            );
        }
        reason =
          decision === 'allow'
            ? 'Continue com comandos dentro da pasta do agente.'
            : decision === 'ask'
              ? 'Peça aprovação para esta ação ou escolha uma alternativa limitada à pasta do agente.'
              : 'Não execute esta ação; use uma alternativa segura que não altere o sistema nem acesse credenciais.';
      } catch {
        decision = 'ask';
        reason =
          'Reescreva o comando usando sintaxe shell simples que possa ser revisada.';
      }
    }
  }
  const targetText =
    tool === 'Bash'
      ? text(record(target).command).replace(/\s+/g, ' ').trim()
      : text(record(target).path ?? record(target).url);
  const title = `${tool}: ${(targetText || 'ação').slice(0, 120)}`;
  return {
    decision,
    title,
    detail: `Decisão ${decision} para ${tool}. ${reason}`,
    message: reason,
    target,
  };
}
