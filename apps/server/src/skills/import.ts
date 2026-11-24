import { inflateRawSync } from 'node:zlib';

const TOTAL_LIMIT = 1024 * 1024;
const FILE_LIMIT = 256 * 1024;
const SKILL_LIMIT = 64 * 1024;
const ENTRY_LIMIT = 100;
const ZIP_LIMIT = 10 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  'md',
  'txt',
  'json',
  'yaml',
  'yml',
  'toml',
  'csv',
  'xml',
  'html',
  'css',
  'js',
  'ts',
  'py',
  'sh',
]);

export type ImportedSkill = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
  files: { path: string; content: string }[];
};

function fail(message: string): never {
  throw new Error(message);
}

function parseSkillMarkdown(markdown: string) {
  const match = markdown.match(
    /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)([\s\S]*)$/,
  );
  if (!match) fail('SKILL.md requires YAML front matter');
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const field = line.match(/^(name|description|when_to_use):\s*(.*?)\s*$/);
    if (!field || fields.has(field[1]!)) fail('Invalid SKILL.md front matter');
    let value = field[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    if (!value || /[\[\]{}&*!|>@`]/.test(value))
      fail('Invalid SKILL.md front matter');
    fields.set(field[1]!, value);
  }
  const name = fields.get('name');
  const whenToUse = fields.get('description') ?? fields.get('when_to_use');
  if (
    !name ||
    name.length > 200 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
    !whenToUse ||
    whenToUse.length > 2000
  )
    fail('SKILL.md requires a valid name and description');
  return {
    name: name as string,
    whenToUse: whenToUse as string,
    instructionsMarkdown: match[2] ?? '',
  };
}

function safePath(raw: string): string {
  const path = raw.replaceAll('\\', '/');
  if (
    !path ||
    path.startsWith('/') ||
    /^[A-Za-z]:/.test(path) ||
    path.includes('\0')
  )
    fail('Unsafe ZIP path');
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..'))
    fail('Unsafe ZIP path');
  return parts.join('/');
}

function decodeText(data: Buffer): string {
  if (data.includes(0)) fail('Skill files must be UTF-8 text');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return fail('Skill files must be UTF-8 text');
  }
}

export function importSkillZip(input: Uint8Array): ImportedSkill {
  const zip = Buffer.from(input);
  if (zip.length > ZIP_LIMIT) fail('ZIP exceeds 10 MiB');
  if (zip.length < 22) fail('Invalid ZIP');
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (
    eocd < 0 ||
    zip.readUInt16LE(eocd + 4) !== 0 ||
    zip.readUInt16LE(eocd + 6) !== 0
  )
    fail('Invalid or multi-disk ZIP');
  const count = zip.readUInt16LE(eocd + 10);
  const centralSize = zip.readUInt32LE(eocd + 12);
  const centralOffset = zip.readUInt32LE(eocd + 16);
  if (!count || count > ENTRY_LIMIT || centralOffset + centralSize > eocd)
    fail('Invalid ZIP entry count or directory');
  const entries: { path: string; data: Buffer }[] = [];
  const seen = new Set<string>();
  let cursor = centralOffset;
  let total = 0;
  let skillMd: string | undefined;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > zip.length || zip.readUInt32LE(cursor) !== 0x02014b50)
      fail('Invalid ZIP central directory');
    const madeBy = zip.readUInt16LE(cursor + 4);
    const flags = zip.readUInt16LE(cursor + 8);
    const method = zip.readUInt16LE(cursor + 10);
    const crc = zip.readUInt32LE(cursor + 16);
    const compressed = zip.readUInt32LE(cursor + 20);
    const expanded = zip.readUInt32LE(cursor + 24);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const extraLength = zip.readUInt16LE(cursor + 30);
    const commentLength = zip.readUInt16LE(cursor + 32);
    const external = zip.readUInt32LE(cursor + 38);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > zip.length || flags & (1 | 0x40 | 0x2000))
      fail('Encrypted ZIP entries are not allowed');
    const rawName = decodeText(
      zip.subarray(cursor + 46, cursor + 46 + nameLength),
    );
    const isDirectory = rawName.endsWith('/');
    const path = safePath(isDirectory ? rawName.slice(0, -1) : rawName);
    const unix = madeBy >>> 8 === 3;
    const mode = external >>> 16;
    const kind = mode & 0o170000;
    if (
      unix &&
      kind &&
      kind !== 0o100000 &&
      !(isDirectory && kind === 0o040000)
    )
      fail('ZIP links and special files are not allowed');
    if (isDirectory) {
      cursor = end;
      continue;
    }
    const key = path.normalize('NFC').toLocaleLowerCase('en-US');
    if (seen.has(key)) fail('Duplicate ZIP path');
    seen.add(key);
    const extension = path.split('.').at(-1)?.toLowerCase();
    if (!extension || !TEXT_EXTENSIONS.has(extension))
      fail('Unsupported skill file type');
    const isSkill = path.toLowerCase() === 'skill.md';
    if (isSkill && path !== 'SKILL.md')
      fail('SKILL.md path must use canonical casing');
    if (expanded > (isSkill ? SKILL_LIMIT : FILE_LIMIT))
      fail('Skill file exceeds its size limit');
    total += expanded;
    if (total > TOTAL_LIMIT) fail('Skill files exceed 1 MiB in total');
    if (compressed === 0 ? expanded !== 0 : expanded / compressed > 20)
      fail('ZIP expansion ratio exceeds 20:1');
    if (
      localOffset + 30 > zip.length ||
      zip.readUInt32LE(localOffset) !== 0x04034b50
    )
      fail('Invalid ZIP local header');
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const localFlags = zip.readUInt16LE(localOffset + 6);
    const localMethod = zip.readUInt16LE(localOffset + 8);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressed > zip.length) fail('Invalid ZIP data bounds');
    const localName = decodeText(
      zip.subarray(localOffset + 30, localOffset + 30 + localNameLength),
    );
    if (localName !== rawName || localFlags !== flags || localMethod !== method)
      fail('Inconsistent ZIP entry headers');
    const compressedData = zip.subarray(dataStart, dataStart + compressed);
    let data: Buffer;
    try {
      if (method === 0) data = Buffer.from(compressedData);
      else if (method === 8)
        data = inflateRawSync(compressedData, { maxOutputLength: expanded });
      else fail('Unsupported ZIP compression method');
    } catch {
      return fail('Invalid compressed ZIP entry');
    }
    if (data.length !== expanded) fail('ZIP size mismatch');
    // CRC32 is checked by the decompressor's framing only for some formats; ZIP records it independently.
    if (crc32(data) !== crc) fail('ZIP checksum mismatch');
    const content = decodeText(data);
    if (isSkill) skillMd = content;
    else entries.push({ path, data });
    cursor = end;
  }
  if (!skillMd) fail('ZIP must contain SKILL.md at its root');
  return {
    ...parseSkillMarkdown(skillMd),
    files: entries.map(({ path, data }) => ({
      path,
      content: decodeText(data),
    })),
  };
}

export function importSkillDirectory(
  input: { path: string; content: Uint8Array }[],
): ImportedSkill {
  if (!input.length || input.length > ENTRY_LIMIT)
    fail('Skill directory must contain 1 to 100 files');
  const seen = new Set<string>();
  const files: ImportedSkill['files'] = [];
  let total = 0;
  let skillMarkdown: string | undefined;
  for (const entry of input) {
    const path = safePath(entry.path);
    const key = path.normalize('NFC').toLocaleLowerCase('en-US');
    if (seen.has(key)) fail('Duplicate skill file path');
    seen.add(key);
    const extension = path.split('.').at(-1)?.toLowerCase();
    if (!extension || !TEXT_EXTENSIONS.has(extension))
      fail('Unsupported skill file type');
    const isSkill = path.toLowerCase() === 'skill.md';
    if (isSkill && path !== 'SKILL.md')
      fail('SKILL.md path must use canonical casing');
    const bytes = Buffer.from(entry.content);
    if (bytes.length > (isSkill ? SKILL_LIMIT : FILE_LIMIT))
      fail('Skill file exceeds its size limit');
    total += bytes.length;
    if (total > TOTAL_LIMIT) fail('Skill files exceed 1 MiB in total');
    const content = decodeText(bytes);
    if (isSkill) skillMarkdown = content;
    else files.push({ path, content });
  }
  if (!skillMarkdown) fail('Directory must contain SKILL.md at its root');
  return { ...parseSkillMarkdown(skillMarkdown), files };
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
