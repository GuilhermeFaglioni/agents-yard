import { createHash } from 'node:crypto';
import { normalize } from 'node:path';

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sorted(item)]),
    );
  }
  return value;
}

function canonicalCommand(command: string) {
  let quote: "'" | '"' | '`' | null = null;
  let escaped = false;
  let result = '';
  let pendingSpace = false;
  for (const char of command.replace(/^[ \t]+|[ \t]+$/g, '')) {
    if (escaped) {
      if (pendingSpace && result) result += ' ';
      pendingSpace = false;
      result += char;
      escaped = false;
      continue;
    }
    if (char === '\\' && quote !== "'") {
      if (pendingSpace && result) result += ' ';
      pendingSpace = false;
      result += char;
      escaped = true;
      continue;
    }
    if (quote) {
      result += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      if (pendingSpace && result) result += ' ';
      pendingSpace = false;
      quote = char;
      result += char;
    } else if (char === ' ' || char === '\t') pendingSpace = true;
    else {
      if (pendingSpace && result) result += ' ';
      pendingSpace = false;
      result += char;
    }
  }
  return result;
}

function normalizeTarget(tool: string, target: unknown) {
  if (tool === 'Bash' && typeof target === 'string')
    return { command: canonicalCommand(target) };
  if (target === null || typeof target !== 'object' || Array.isArray(target))
    return target;
  const input = target as Record<string, unknown>;
  if (tool === 'Bash')
    return {
      command: canonicalCommand(
        typeof input.command === 'string' ? input.command : '',
      ),
    };
  const normalized = { ...input };
  const pathFields = ['path', 'file_path', 'notebook_path', 'base_path'];
  for (const field of pathFields) {
    const value = normalized[field];
    if (typeof value === 'string') normalized[field] = normalize(value);
  }
  if (tool === 'Read' || tool === 'Glob' || tool === 'Grep') {
    return sorted(normalized);
  }
  if (tool === 'Write') {
    const path = normalized.file_path ?? normalized.path;
    const content = normalized.content;
    return { path, content };
  }
  if (tool === 'Edit') {
    return {
      path: normalized.file_path ?? normalized.path,
      old_string: normalized.old_string,
      new_string: normalized.new_string,
    };
  }
  return sorted(normalized);
}

/** Stable SHA-256 identity for an action; object key order is irrelevant. */
export function actionHash(tool: string, target: unknown): string {
  const canonical = JSON.stringify(
    sorted({ tool, target: normalizeTarget(tool, target) }),
  );
  return createHash('sha256').update(canonical).digest('hex');
}
