/**
 * WhatsApp · fatia 4 (docs/specs/whatsapp/04-midia-audio-busca.md, R1 a R4): onde os arquivos ficam,
 * como a nota de voz vira texto (whisper.cpp local) e o ciclo que baixa e transcreve.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { classifyWhatsappAttention } from './attention';
import { forgetWhatsappMessageIndex } from './search';
import type {
  WhatsappMediaKind,
  WhatsappMessageKind,
  WhatsappProvider,
} from './types';

/** Maior arquivo que o servidor baixa ou envia (16 MiB, limite de mídia comum do WhatsApp). */
export const WHATSAPP_MEDIA_MAX_BYTES = 16 * 1024 * 1024;
/** Tentativas de download antes de desistir. */
export const WHATSAPP_MEDIA_ATTEMPTS = 3;
const TRANSCRIPT_MAX = 8000;

/** R2: guarda os arquivos fora do banco. Chaves `org/mensagem`, só letras, números, `_` e `-`. */
export interface WhatsappMediaStore {
  put(key: string, data: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
}

const KEY = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}$/;
export function whatsappMediaKey(orgId: string, id: string) {
  const key = `${orgId}/${id}`;
  if (!KEY.test(key)) throw new Error('Invalid WhatsApp media key');
  return key;
}

/** Disco local (um volume do servidor no compose). */
export function createLocalWhatsappMediaStore(dir: string): WhatsappMediaStore {
  const root = resolve(dir);
  const pathOf = (key: string) => {
    if (!KEY.test(key)) throw new Error('Invalid WhatsApp media key');
    const path = resolve(root, key);
    if (!path.startsWith(root + sep))
      throw new Error('Invalid WhatsApp media key');
    return path;
  };
  return {
    async put(key, data) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(pathOf(key)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

/** Memória, para testes e para o modo demo. */
export function createMemoryWhatsappMediaStore() {
  const files = new Map<string, Uint8Array>();
  const store: WhatsappMediaStore & { files: typeof files } = {
    files,
    async put(key, data) {
      if (!KEY.test(key)) throw new Error('Invalid WhatsApp media key');
      files.set(key, data);
    },
    async get(key) {
      return files.get(key) ?? null;
    },
    async remove(key) {
      files.delete(key);
    },
  };
  return store;
}

/** R3: transcrição local; nenhuma implementação manda áudio para fora do servidor. */
export interface WhatsappTranscriber {
  readonly id: string;
  transcribe(input: { data: Uint8Array; mime: string | null }): Promise<string>;
}

function run(file: string, args: string[], timeoutMs: number) {
  return new Promise<void>((done, fail) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (error) => (error ? fail(error) : done()),
    );
  });
}

/**
 * whisper.cpp na máquina do servidor. O `ffmpeg` converte o áudio do WhatsApp (ogg/opus) para WAV 16 kHz
 * mono e o `whisper-cli` escreve o texto num arquivo temporário, apagado no fim.
 */
export function createWhisperCppTranscriber(options: {
  model: string;
  bin?: string;
  ffmpeg?: string;
  language?: string;
  threads?: number;
  timeoutMs?: number;
}): WhatsappTranscriber {
  const bin = options.bin ?? 'whisper-cli';
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  const timeoutMs = options.timeoutMs ?? 120_000;
  return {
    id: `whisper.cpp:${options.model.split('/').pop()}`,
    async transcribe({ data }) {
      const dir = await mkdtemp(join(tmpdir(), 'ay-whisper-'));
      try {
        const input = join(dir, 'in');
        const wav = join(dir, 'audio.wav');
        await writeFile(input, data);
        await run(
          ffmpeg,
          [
            '-nostdin',
            '-loglevel',
            'error',
            '-y',
            '-i',
            input,
            '-ar',
            '16000',
            '-ac',
            '1',
            '-c:a',
            'pcm_s16le',
            wav,
          ],
          timeoutMs,
        );
        await run(
          bin,
          [
            '-m',
            options.model,
            '-f',
            wav,
            '-l',
            options.language ?? 'pt',
            '-t',
            String(options.threads ?? 4),
            '-nt',
            '-np',
            '-otxt',
            '-of',
            join(dir, 'out'),
          ],
          timeoutMs,
        );
        return (await readFile(join(dir, 'out.txt'), 'utf8'))
          .replace(/\s+/g, ' ')
          .trim();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/** Transcritor de testes: devolve o texto registrado para os bytes, sem tocar processo nenhum. */
export function createFakeWhatsappTranscriber(
  text = (data: Uint8Array) => new TextDecoder().decode(data),
) {
  const calls: number[] = [];
  const transcriber: WhatsappTranscriber & {
    calls: number[];
    failNext(): void;
  } = {
    id: 'fake',
    calls,
    failNext() {
      fail = true;
    },
    async transcribe({ data }) {
      calls.push(data.byteLength);
      if (fail) {
        fail = false;
        throw new Error('fake transcriber failed');
      }
      return text(data);
    },
  };
  let fail = false;
  return transcriber;
}

/** Tipos com arquivo baixável (figurinha fica de fora: só mostra `[sticker]`). */
export const WHATSAPP_DOWNLOADABLE: readonly WhatsappMessageKind[] = [
  'image',
  'video',
  'audio',
  'document',
];
export const isWhatsappMediaKind = (kind: string): kind is WhatsappMediaKind =>
  (WHATSAPP_DOWNLOADABLE as readonly string[]).includes(kind);

/** Tipo de mídia aceito no envio, pelo MIME. */
export function whatsappMediaKindOf(mime: string): WhatsappMediaKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

/**
 * R2 e R3: baixa os arquivos pendentes, depois transcreve os áudios guardados. Devolve as conversas
 * tocadas por org e as mensagens que o classificador marcou com a transcrição (para o push).
 */
export async function processWhatsappMedia(deps: {
  db: Db;
  provider: WhatsappProvider;
  store: WhatsappMediaStore;
  transcriber?: WhatsappTranscriber | null;
  maxBytes?: number;
}) {
  const { db, provider, store } = deps;
  const maxBytes = deps.maxBytes ?? WHATSAPP_MEDIA_MAX_BYTES;
  const m = schema.whatsappMessages;
  const c = schema.whatsappConversations;
  const i = schema.whatsappInstances;
  const touched = new Map<string, Set<string>>();
  const touch = (orgId: string, conversationId: string) => {
    const set = touched.get(orgId) ?? new Set<string>();
    set.add(conversationId);
    touched.set(orgId, set);
  };
  const attention: {
    orgId: string;
    conversationId: string;
    messageId: string;
  }[] = [];

  // 1. Downloads.
  const pending = await db
    .select({
      message: m,
      jid: c.jid,
      instanceName: i.instanceName,
      status: i.status,
    })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .innerJoin(i, eq(i.orgId, m.orgId))
    .where(
      and(
        eq(m.mediaStatus, 'pending'),
        lt(m.mediaAttempts, WHATSAPP_MEDIA_ATTEMPTS),
      ),
    )
    .orderBy(asc(m.createdAt))
    .limit(10);
  for (const { message, jid, instanceName, status } of pending) {
    if (status !== 'connected') continue;
    const [claimed] = await db
      .update(m)
      .set({ mediaAttempts: sql`${m.mediaAttempts} + 1` })
      .where(
        and(
          eq(m.id, message.id),
          eq(m.mediaStatus, 'pending'),
          eq(m.mediaAttempts, message.mediaAttempts),
        ),
      )
      .returning({ attempts: m.mediaAttempts });
    if (!claimed) continue;
    const giveUp = (mediaStatus: 'failed' | 'too_large') =>
      db
        .update(m)
        .set({
          mediaStatus,
          transcriptStatus: sql`case when ${m.transcriptStatus} = 'pending' then 'unavailable' else ${m.transcriptStatus} end`,
        })
        .where(eq(m.id, message.id));
    try {
      const file = await provider.downloadMedia(instanceName, {
        jid,
        id: message.providerMessageId,
        fromMe: message.fromMe,
      });
      if (file.data.byteLength > maxBytes) {
        await giveUp('too_large');
      } else {
        const key = whatsappMediaKey(message.orgId, message.id);
        await store.put(key, file.data);
        await db
          .update(m)
          .set({
            mediaStatus: 'stored',
            mediaKey: key,
            mediaSize: file.data.byteLength,
            mediaMime:
              message.mediaMime ??
              file.mime?.split(';')[0]?.trim().toLowerCase() ??
              null,
            mediaFileName: message.mediaFileName ?? file.fileName,
          })
          .where(eq(m.id, message.id));
      }
    } catch (error) {
      if (claimed.attempts >= WHATSAPP_MEDIA_ATTEMPTS) await giveUp('failed');
      if (!(error instanceof Error && error.name === 'WhatsappProviderError'))
        console.error('whatsapp media download failed', error);
    }
    touch(message.orgId, message.conversationId);
  }

  // 2. Transcrições.
  const audios = await db
    .select({ message: m, isPrivate: c.isPrivate, isGroup: c.isGroup })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .where(and(eq(m.transcriptStatus, 'pending'), eq(m.mediaStatus, 'stored')))
    .orderBy(asc(m.createdAt))
    .limit(5);
  for (const { message, isPrivate, isGroup } of audios) {
    const data =
      deps.transcriber && message.mediaKey
        ? await store.get(message.mediaKey)
        : null;
    let transcript: string | null = null;
    let transcriptStatus: 'done' | 'failed' | 'unavailable' = 'unavailable';
    if (deps.transcriber && data) {
      try {
        transcript = (
          await deps.transcriber.transcribe({ data, mime: message.mediaMime })
        ).slice(0, TRANSCRIPT_MAX);
        transcriptStatus = 'done';
      } catch (error) {
        transcriptStatus = 'failed';
        console.error('whatsapp transcription failed', {
          messageId: message.id,
          error,
        });
      }
    }
    // GUI-55 (R4) com o texto do áudio: conversa privada nunca é classificada.
    const reasons =
      transcript && !message.fromMe && !isPrivate
        ? [
            ...new Set([
              ...(message.attention ?? []),
              ...classifyWhatsappAttention(transcript),
            ]),
          ]
        : (message.attention ?? []);
    const [saved] = await db
      .update(m)
      .set({ transcript, transcriptStatus, attention: reasons })
      .where(and(eq(m.id, message.id), eq(m.transcriptStatus, 'pending')))
      .returning({ id: m.id });
    if (!saved) continue;
    if (transcript) await forgetWhatsappMessageIndex(db, message.id);
    if (reasons.length > (message.attention ?? []).length && !isGroup)
      attention.push({
        orgId: message.orgId,
        conversationId: message.conversationId,
        messageId: message.id,
      });
    touch(message.orgId, message.conversationId);
  }

  return {
    touched: [...touched].map(([orgId, ids]) => ({
      orgId,
      conversationIds: [...ids],
    })),
    attention,
  };
}
