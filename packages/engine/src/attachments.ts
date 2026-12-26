import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { BrainTurnWire } from '@agents-yard/protocol';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from './queue';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md): imagens e PDFs enviados na conversa.
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** 5 MB em base64, o teto da API da Anthropic por imagem. */
export const MAX_IMAGE_BYTES = 3_932_160;
/** Acima disso a API recusa a imagem quando a conversa acumula muitas. */
export const MAX_IMAGE_SIDE = 2000;

type WireAttachment = NonNullable<BrainTurnWire['attachments']>[number];
export type AttachmentMediaType = WireAttachment['mediaType'];
export type AttachmentUpload = { name: string; content: Uint8Array };
export type AttachmentDTO = {
  id: string;
  name: string;
  mediaType: AttachmentMediaType;
  size: number;
  width: number | null;
  height: number | null;
};
export class AttachmentError extends Error {
  constructor(
    public readonly code:
      | 'attachment_type'
      | 'attachment_dimensions'
      | 'attachment_too_large'
      | 'attachment_count'
      | 'attachment_total',
    message: string,
  ) {
    super(message);
  }
}

type Inspected = {
  mediaType: AttachmentMediaType;
  width: number | null;
  height: number | null;
  locked: boolean;
};
const EXTENSIONS: Record<AttachmentMediaType, string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'application/pdf': ['pdf'],
};

/** Dimensões do JPEG, se ele tem os dados da imagem e o fim. Segue os blocos: o EXIF pode levar outra foto dentro. */
function jpegSize(b: Buffer): [number, number] | null {
  let size: [number, number] | null = null;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0–SOF15, menos DHT (C4), JPG (C8) e DAC (CC)
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker) &&
      at + 9 <= b.length
    )
      size = [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    if (marker === 0xda)
      return b.lastIndexOf(Buffer.from([0xff, 0xd9])) >=
        at + 2 + b.readUInt16BE(at + 2)
        ? size
        : null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

function webpSize(b: Buffer): [number, number] | null {
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8X' && b.length >= 30)
    return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (chunk === 'VP8L' && b.length >= 25) {
    const bits = b.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (chunk === 'VP8 ' && b.length >= 30)
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  return null;
}

/** Blocos do PNG e do WebP: tamanho, tipo e dados. Nulo se algum passar do fim do arquivo. */
function chunks(b: Buffer, start: number, kind: 'png' | 'webp') {
  const found: string[] = [];
  let at = start;
  while (at + 8 <= b.length) {
    const size = kind === 'png' ? b.readUInt32BE(at) : b.readUInt32LE(at + 4);
    const type = b.toString(
      'latin1',
      ...((kind === 'png' ? [at + 4, at + 8] : [at, at + 4]) as [
        number,
        number,
      ]),
    );
    at += kind === 'png' ? 12 + size : 8 + size;
    if (at > b.length) return null;
    found.push(type);
    if (type === 'IEND') break;
    if (kind === 'webp') at += size % 2;
  }
  return found;
}

function gifComplete(b: Buffer) {
  const table = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  let at = 13 + table(b[10] ?? 0);
  let image = false;
  while (at < b.length) {
    if (b[at] === 0x3b) return image;
    if (b[at] === 0x2c) {
      image = true;
      at += 11 + table(b[at + 9] ?? 0);
    } else if (b[at] === 0x21) at += 2;
    else return false;
    while (b[at]) at += 1 + (b[at] ?? 0);
    at += 1;
  }
  return false;
}

/**
 * O arquivo chega até o fim? Um cortado no caminho seria recusado pelo modelo e derrubaria o turno. Não decodifica:
 * confere só a estrutura.
 */
function complete(b: Buffer, mediaType: AttachmentMediaType) {
  switch (mediaType) {
    case 'image/png': {
      const found = chunks(b, 8, 'png');
      return Boolean(found?.includes('IDAT') && found.at(-1) === 'IEND');
    }
    case 'image/jpeg':
      return jpegSize(b) !== null;
    case 'image/gif':
      return gifComplete(b);
    case 'image/webp':
      return (
        b.readUInt32LE(4) + 8 <= b.length &&
        Boolean(
          chunks(b, 12, 'webp')?.some((type) =>
            ['VP8 ', 'VP8L', 'ANMF'].includes(type),
          ),
        )
      );
    case 'application/pdf': {
      // cada revisão termina em startxref e %%EOF; outra revisão começando depois do último está cortada
      const end = b.lastIndexOf('%%EOF');
      return (
        end > b.lastIndexOf('startxref') &&
        !/^%%EOF\s*(?:\d|xref)/.test(b.toString('latin1', end))
      );
    }
  }
}

/** Tipo e dimensões pelo conteúdo; o nome e o tipo declarado não contam. */
function detect(b: Buffer): Inspected | null {
  const image = (
    mediaType: AttachmentMediaType,
    size: [number, number] | null,
  ): Inspected | null =>
    size && size[0] > 0 && size[1] > 0 && complete(b, mediaType)
      ? { mediaType, width: size[0], height: size[1], locked: false }
      : null;
  const head = b.toString('latin1', 0, 16);
  if (head.startsWith('\x89PNG\r\n\x1a\n') && b.length >= 24)
    return image('image/png', [b.readUInt32BE(16), b.readUInt32BE(20)]);
  if (head.startsWith('\xff\xd8\xff')) return image('image/jpeg', jpegSize(b));
  if (/^GIF8[79]a/.test(head) && b.length >= 10)
    return image('image/gif', [b.readUInt16LE(6), b.readUInt16LE(8)]);
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP')
    return image('image/webp', webpSize(b));
  if (head.startsWith('%PDF-') && complete(b, 'application/pdf'))
    return {
      mediaType: 'application/pdf',
      width: null,
      height: null,
      // a chave do trailer aponta para um objeto; a palavra solta no texto não conta
      locked: /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(b.toString('latin1')),
    };
  return null;
}

/** Nome sem caminho, controle nem quebra de linha, com a extensão do tipo real. */
function safeName(value: string, mediaType: AttachmentMediaType) {
  const clean = value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[/\\:*?"<>|]+/g, '_')
    .trim();
  const [, base = '', extension = ''] =
    /^(.*?)(?:\.([A-Za-z0-9]{1,5}))?$/.exec(clean) ?? [];
  const known = EXTENSIONS[mediaType];
  const kept = known.includes(extension.toLowerCase()) ? extension : known[0];
  const stem = Array.from(base).slice(0, 90).join('').replace(/^\.+$/, '');
  return `${stem || 'anexo'}.${kept}`;
}

export function inspectAttachment(input: AttachmentUpload) {
  const content = Buffer.from(
    input.content.buffer,
    input.content.byteOffset,
    input.content.byteLength,
  );
  const found = detect(content);
  if (!found)
    throw new AttachmentError(
      'attachment_type',
      'Only PNG, JPEG, WebP, GIF and PDF files are accepted',
    );
  const limit =
    found.mediaType === 'application/pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  if (content.byteLength > limit)
    throw new AttachmentError(
      'attachment_too_large',
      'Attachment is too large',
    );
  if (Math.max(found.width ?? 0, found.height ?? 0) > MAX_IMAGE_SIDE)
    throw new AttachmentError(
      'attachment_dimensions',
      `Images can have at most ${MAX_IMAGE_SIDE} px per side`,
    );
  return {
    ...found,
    name: safeName(input.name, found.mediaType),
    size: content.byteLength,
    content,
  };
}

export function inspectAttachments(inputs: AttachmentUpload[]) {
  if (inputs.length > MAX_ATTACHMENTS)
    throw new AttachmentError(
      'attachment_count',
      `A message can have at most ${MAX_ATTACHMENTS} attachments`,
    );
  if (
    inputs.reduce((sum, { content }) => sum + content.byteLength, 0) >
    MAX_ATTACHMENTS_BYTES
  )
    throw new AttachmentError(
      'attachment_total',
      'Attachments exceed 15 MiB in total',
    );
  return inputs.map(inspectAttachment);
}

export async function insertAttachments(
  tx: Tx,
  messageId: string,
  files: ReturnType<typeof inspectAttachments>,
) {
  if (files.length)
    await tx.insert(schema.messageAttachments).values(
      files.map((file, position) => ({
        id: newId(),
        messageId,
        position,
        ...file,
      })),
    );
}

const metadata = {
  id: schema.messageAttachments.id,
  messageId: schema.messageAttachments.messageId,
  name: schema.messageAttachments.name,
  mediaType: schema.messageAttachments.mediaType,
  size: schema.messageAttachments.size,
  width: schema.messageAttachments.width,
  height: schema.messageAttachments.height,
  locked: schema.messageAttachments.locked,
};

/** Metadados dos anexos por mensagem, na ordem do envio. Nunca o conteúdo. */
export async function attachmentsOf(db: Db, messageIds: string[]) {
  const rows = messageIds.length
    ? await db
        .select(metadata)
        .from(schema.messageAttachments)
        .where(inArray(schema.messageAttachments.messageId, messageIds))
        .orderBy(asc(schema.messageAttachments.position))
    : [];
  const byMessage = new Map<string, typeof rows>();
  for (const row of rows)
    byMessage.set(row.messageId, [
      ...(byMessage.get(row.messageId) ?? []),
      row,
    ]);
  return byMessage;
}

export async function messageAttachmentDTOs(
  db: Db,
  messageId: string,
): Promise<AttachmentDTO[]> {
  return ((await attachmentsOf(db, [messageId])).get(messageId) ?? []).map(
    ({ messageId: _message, locked: _locked, mediaType, ...rest }) => ({
      ...rest,
      mediaType: mediaType as AttachmentMediaType,
    }),
  );
}

/** Conteúdo para download; nulo quando o anexo não é daquele canal e organização. */
export async function loadAttachment(
  db: Db,
  input: { orgId: string; channelId: string; attachmentId: string },
) {
  const [row] = await db
    .select({
      name: schema.messageAttachments.name,
      mediaType: schema.messageAttachments.mediaType,
      content: schema.messageAttachments.content,
    })
    .from(schema.messageAttachments)
    .innerJoin(
      schema.messages,
      eq(schema.messages.id, schema.messageAttachments.messageId),
    )
    .where(
      and(
        eq(schema.messageAttachments.id, input.attachmentId),
        eq(schema.messages.orgId, input.orgId),
        eq(schema.messages.channelId, input.channelId),
      ),
    );
  return row ?? null;
}

/** " (anexos: a.png, b.pdf)" para citar os arquivos ao lado do texto da mensagem. */
export const attachmentNote = (files: { name: string }[] | undefined) =>
  files?.length ? ` (anexos: ${files.map(({ name }) => name).join(', ')})` : '';

export type TurnAttachmentPlan = {
  selected: { id: string; inline: boolean }[];
  omitted: string[];
};

/**
 * Escolhe o que vai no turno: os da mensagem atual embutidos, os do contexto só como arquivo, dos mais novos para
 * os mais antigos, até o teto. `context` vem do mais antigo para o mais novo.
 */
export function planTurnAttachments(
  files: Awaited<ReturnType<typeof attachmentsOf>>,
  current: string | null,
  context: string[],
): TurnAttachmentPlan {
  const plan: TurnAttachmentPlan = { selected: [], omitted: [] };
  let total = 0;
  const order = [
    ...new Set([...(current ? [current] : []), ...[...context].reverse()]),
  ];
  for (const messageId of order)
    for (const file of files.get(messageId) ?? []) {
      if (total + file.size > MAX_ATTACHMENTS_BYTES) {
        plan.omitted.push(file.name);
        continue;
      }
      total += file.size;
      plan.selected.push({
        id: file.id,
        inline: messageId === current && !file.locked,
      });
    }
  return plan;
}

export async function loadTurnAttachments(
  db: Db,
  plan: TurnAttachmentPlan,
  allowInline: boolean,
): Promise<WireAttachment[]> {
  if (!plan.selected.length) return [];
  const rows = await db
    .select({
      id: schema.messageAttachments.id,
      name: schema.messageAttachments.name,
      mediaType: schema.messageAttachments.mediaType,
      content: schema.messageAttachments.content,
    })
    .from(schema.messageAttachments)
    .where(
      inArray(
        schema.messageAttachments.id,
        plan.selected.map(({ id }) => id),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return plan.selected.flatMap(({ id, inline }) => {
    const row = byId.get(id);
    return row
      ? [
          {
            id,
            name: row.name,
            mediaType: row.mediaType as AttachmentMediaType,
            contentBase64: Buffer.from(row.content).toString('base64'),
            inline: inline && allowInline,
          },
        ]
      : [];
  });
}
