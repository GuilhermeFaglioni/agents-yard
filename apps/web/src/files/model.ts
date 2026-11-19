import type { FileRoot } from '../chat/types';

/** Contrato do passo 7 §3/§5: uploads e leituras de até 10 MiB. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** O visualizador de texto mostra só o início de arquivos grandes. */
export const PREVIEW_TEXT_BYTES = 200 * 1024;

export const rootParam = (r: FileRoot): string =>
  r.kind === 'workspace' ? 'workspace' : `${r.kind}:${r.id}`;

export function parseRootParam(s: string | undefined): FileRoot | null {
  if (s === 'workspace') return { kind: 'workspace' };
  const m = /^(team|agent):(.+)$/.exec(s ?? '');
  return m ? { kind: m[1] as 'team' | 'agent', id: m[2] as string } : null;
}

export const joinPath = (dir: string, name: string) =>
  dir ? `${dir}/${name}` : name;
export const parentPath = (p: string) =>
  p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

const READ_ONLY = new Set(['.git', 'node_modules', '.cache']);
/** `.git`, `node_modules` e `.cache` (em qualquer nível) são somente leitura (§3). */
export const isReadOnlyPath = (p: string) =>
  p.split('/').some((s) => READ_ONLY.has(s));

/** Nome de arquivo/pasta digitado pelo usuário: um segmento, sem `/`, `\` nem `.`/`..`. */
export const isValidName = (n: string) =>
  !!n.trim() && !/[/\\\0]/.test(n) && n !== '.' && n !== '..';
/** Pasta de destino digitada (relativa à raiz; vazio = raiz). */
export const isValidDir = (d: string) =>
  d === '' ||
  (!d.startsWith('/') &&
    !d.includes('\\') &&
    d.split('/').every((s) => s !== '' && s !== '.' && s !== '..'));

export type PreviewKind = 'markdown' | 'image' | 'text' | 'binary';
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};
const TEXT_EXT = new Set(
  'txt json jsonc ts tsx js jsx mjs cjs css scss html htm yml yaml toml log csv tsv sh bash zsh py go rs sql xml env lock conf ini gitignore mdx rb java kt c h cpp hpp php lua'.split(
    ' ',
  ),
);
const TEXT_NAMES = new Set(
  'head config dockerfile makefile license readme description packed-refs'.split(
    ' ',
  ),
);
const ext = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';

export function previewKind(name: string): PreviewKind {
  const e = ext(name);
  if (e === 'md' || e === 'markdown') return 'markdown';
  if (e in IMAGE_MIME) return 'image';
  if (TEXT_EXT.has(e) || (!e && TEXT_NAMES.has(name.toLowerCase())))
    return 'text';
  return 'binary';
}
export const imageMime = (name: string) =>
  IMAGE_MIME[ext(name)] ?? 'application/octet-stream';

export type LinkPart = { text: string } | { path: string; text: string };

const WORKSPACE_PATH =
  /(?<![\w./:-])(?:\/(?:[^\s/]+\/)*?orgs\/[^/\s]+\/)?workspace\/([\w@.+-]+(?:\/[\w@.+-]+)*)/g;

/**
 * Caminhos do workspace citados no texto (`workspace/…` ou absoluto dentro da pasta da organização).
 * Devolve as partes na ordem; as que têm `path` viram link (caminho relativo à raiz do workspace).
 */
export function splitWorkspacePaths(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let last = 0;
  for (const m of text.matchAll(WORKSPACE_PATH)) {
    const rel = (m[1] as string).replace(/\.+$/, '');
    if (!rel || rel.split('/').some((s) => s === '.' || s === '..')) continue;
    const full = m[0].slice(0, m[0].length - (m[1] as string).length) + rel;
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ path: rel, text: full });
    last = at + full.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length ? parts : [{ text }];
}

export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function encodeBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export const decodeUtf8 = (b64: string) =>
  new TextDecoder().decode(decodeBase64(b64));
