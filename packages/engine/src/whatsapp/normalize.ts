import type {
  WhatsappEvent,
  WhatsappIncomingMessage,
  WhatsappMediaMeta,
  WhatsappMessageKind,
  WhatsappMessageStatus,
} from './types';

/** R5: transforma o corpo de um webhook do whatsmiau em eventos do domínio. Nunca lança. */
export const WHATSAPP_BODY_MAX = 8000;

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : null;

const isPhoneJid = (jid: string) => jid.endsWith('@s.whatsapp.net');
const ignoredJid = (jid: string) =>
  !jid ||
  jid === 'status@broadcast' ||
  jid.endsWith('@newsletter') ||
  jid.endsWith('@broadcast');

const isGroupJid = (jid: string) => jid.endsWith('@g.us');

/**
 * Prefere o JID de telefone quando a mensagem traz também o `@lid`. Grupo (`@g.us`) sempre vence,
 * em qualquer dos dois campos: o alternativo de um grupo nunca vira a conversa.
 */
function pickJid(primary: unknown, alternate: unknown) {
  const a = str(primary);
  const b = str(alternate);
  if (isGroupJid(a)) return a;
  if (isGroupJid(b)) return b;
  if (!isPhoneJid(a) && isPhoneJid(b)) return b;
  return a || b;
}

function mapStatus(value: unknown): WhatsappMessageStatus | null {
  switch (str(value).toUpperCase()) {
    case 'PENDING':
      return 'pending';
    case 'SERVER_ACK':
    case 'SENT':
      return 'sent';
    case 'DELIVERY_ACK':
    case 'DELIVERED':
      return 'delivered';
    case 'READ':
    case 'PLAYED':
      return 'read';
    case 'ERROR':
    case 'FAILED':
      return 'failed';
    default:
      return null;
  }
}

function toDate(seconds: unknown, fallback: unknown): Date | null {
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0)
    return new Date(seconds * 1000);
  if (typeof seconds === 'string' && /^\d+$/.test(seconds))
    return new Date(Number(seconds) * 1000);
  const parsed = typeof fallback === 'string' ? new Date(fallback) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
}

const clip = (text: string) => text.slice(0, WHATSAPP_BODY_MAX);

/** Envelopes que só carregam outra mensagem em `.message`. */
const WRAPPER_KEYS = [
  'deviceSentMessage',
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
];
/** Chaves de protocolo ou sincronização: sozinhas, não são conteúdo para o usuário. */
const INTERNAL_KEYS = new Set([
  'protocolMessage',
  'senderKeyDistributionMessage',
  'messageContextInfo',
  'contextInfo',
  'messageSecret',
  'deviceListMetadata',
  'deviceListMetadataVersion',
  'fastRatchetKeySenderKeyDistributionMessage',
  'encReactionMessage',
]);

/** Desembrulha `deviceSentMessage`, `ephemeralMessage`, `viewOnce*` e `editedMessage`. */
function unwrap(raw: Obj): Obj {
  let current = raw;
  for (let depth = 0; depth < 5; depth++) {
    const wrapper = WRAPPER_KEYS.find((key) => isObj(current[key]));
    if (!wrapper) return current;
    const inner = (current[wrapper] as Obj).message;
    if (!isObj(inner)) return current;
    current = inner;
  }
  return current;
}

/** Mensagem sem nada que o usuário veja: `{}` ou só chaves de protocolo. */
function isEmptyContent(raw: unknown) {
  if (!isObj(raw)) return true;
  const content = unwrap(raw);
  return Object.keys(content).every(
    (key) => INTERNAL_KEYS.has(key) || WRAPPER_KEYS.includes(key),
  );
}

/** Tipo e texto de uma mensagem crua (`WookMessageRaw`). */
export function readContent(rawMessage: unknown): {
  kind: WhatsappMessageKind;
  body: string;
  media?: WhatsappMediaMeta;
} {
  if (!isObj(rawMessage)) return { kind: 'other', body: '' };
  const raw = unwrap(rawMessage);
  const content = readKindAndBody(raw);
  const key = MEDIA_KEYS[content.kind];
  if (key && isObj(raw[key]))
    content.media = readMedia(raw[key] as Obj, content.kind);
  return content;
}

const MEDIA_KEYS: Partial<Record<WhatsappMessageKind, string>> = {
  image: 'imageMessage',
  video: 'videoMessage',
  audio: 'audioMessage',
  document: 'documentMessage',
  sticker: 'stickerMessage',
};
const num = (value: unknown) => {
  const n =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n === 'number' && Number.isFinite(n) && n >= 0)
    return Math.round(n);
  if (isObj(n) && typeof n.low === 'number') return n.low >>> 0;
  return null;
};
/** GUI-56 (R1): tipo, nome e tamanho do arquivo; nunca o conteúdo nem a URL cifrada. */
function readMedia(node: Obj, kind: WhatsappMessageKind): WhatsappMediaMeta {
  const mime = strOrNull(node.mimetype);
  return {
    mime: mime ? mime.split(';')[0]!.trim().toLowerCase().slice(0, 120) : null,
    fileName: strOrNull(node.fileName)?.slice(0, 200) ?? null,
    size: num(node.fileLength),
    voice: kind === 'audio' && node.ptt === true,
  };
}

function readKindAndBody(raw: Obj): {
  kind: WhatsappMessageKind;
  body: string;
  media?: WhatsappMediaMeta;
} {
  if (typeof raw.conversation === 'string')
    return { kind: 'text', body: clip(raw.conversation) };
  const ext = raw.extendedTextMessage;
  if (isObj(ext) && typeof ext.text === 'string')
    return { kind: 'text', body: clip(ext.text) };
  const caption = (key: string) =>
    isObj(raw[key]) ? str((raw[key] as Obj).caption) : '';
  if (isObj(raw.imageMessage))
    return { kind: 'image', body: clip(caption('imageMessage')) };
  if (isObj(raw.videoMessage))
    return { kind: 'video', body: clip(caption('videoMessage')) };
  if (isObj(raw.audioMessage)) return { kind: 'audio', body: '' };
  if (isObj(raw.documentMessage)) {
    const doc = raw.documentMessage as Obj;
    return {
      kind: 'document',
      body: clip(str(doc.caption) || str(doc.fileName) || str(doc.title)),
    };
  }
  if (isObj(raw.stickerMessage)) return { kind: 'sticker', body: '' };
  if (isObj(raw.locationMessage)) {
    const loc = raw.locationMessage as Obj;
    return { kind: 'location', body: clip(str(loc.name) || str(loc.address)) };
  }
  if (isObj(raw.contactMessage))
    return {
      kind: 'contact',
      body: clip(str((raw.contactMessage as Obj).displayName)),
    };
  if (isObj(raw.pollCreationMessage))
    return {
      kind: 'poll',
      body: clip(str((raw.pollCreationMessage as Obj).name)),
    };
  if (isObj(raw.reactionMessage))
    return {
      kind: 'reaction',
      body: clip(str((raw.reactionMessage as Obj).text)),
    };
  return { kind: 'other', body: '' };
}

function readMessage(
  data: unknown,
  fallbackDate: unknown,
): WhatsappIncomingMessage | null {
  if (!isObj(data) || !isObj(data.key)) return null;
  const key = data.key;
  const jid = pickJid(key.remoteJid, key.remoteLid);
  const id = str(key.id);
  if (ignoredJid(jid) || !id) return null;
  const sentAt = toDate(data.messageTimestamp, fallbackDate);
  if (!sentAt) return null;
  const isGroup = jid.endsWith('@g.us');
  const fromMe = key.fromMe === true;
  // Sincronização e protocolo (`message: {}`, `messageType: "unknown"`) não são conversa.
  if (isEmptyContent(data.message)) return null;
  const { kind, body, media } = readContent(data.message);
  if (kind === 'other' && !body && str(data.messageType) === 'unknown')
    return null;
  return {
    jid,
    id,
    fromMe,
    isGroup,
    senderJid: fromMe
      ? null
      : isGroup
        ? strOrNull(
            pickJid(
              key.participant,
              key.participantAlt ?? key.participantPn ?? key.participantLid,
            ),
          )
        : jid,
    senderName: fromMe ? null : strOrNull(data.pushName),
    kind,
    body,
    sentAt,
    status: mapStatus(data.status),
    ...(media ? { media } : {}),
  };
}

export function normalizeWhatsappWebhook(payload: unknown): WhatsappEvent[] {
  if (!isObj(payload)) return [];
  const event = str(payload.event).toLowerCase().replace(/_/g, '.');
  const data = payload.data;
  const dateTime = payload.date_time;
  switch (event) {
    case 'messages.upsert': {
      const message = readMessage(data, dateTime);
      return message ? [{ type: 'message', history: false, message }] : [];
    }
    case 'messages.set': {
      if (!Array.isArray(data)) return [];
      return data.flatMap((item): WhatsappEvent[] => {
        const message = readMessage(item, dateTime);
        return message ? [{ type: 'message', history: true, message }] : [];
      });
    }
    case 'messages.update': {
      if (!isObj(data)) return [];
      const jid = pickJid(data.remoteJid, data.remoteLid);
      const id = str(data.keyId) || str(data.messageId);
      const status = mapStatus(data.status);
      return jid && id && status && !ignoredJid(jid)
        ? [{ type: 'status', jid, id, status }]
        : [];
    }
    case 'messages.edited': {
      if (!isObj(data) || !isObj(data.key)) return [];
      const jid = pickJid(data.key.remoteJid, data.key.remoteLid);
      const id = str(data.key.id);
      const editedAt = toDate(data.messageTimestamp, dateTime) ?? new Date();
      if (!jid || !id || ignoredJid(jid)) return [];
      return [
        {
          type: 'edit',
          jid,
          id,
          body: readContent(
            isObj(data.editedMessage) && isObj(data.editedMessage.message)
              ? data.editedMessage.message
              : data.editedMessage,
          ).body,
          editedAt,
        },
      ];
    }
    case 'messages.delete': {
      if (!isObj(data)) return [];
      const jid = pickJid(data.remoteJid, data.remoteLid);
      const id = str(data.id);
      return jid && id && !ignoredJid(jid) ? [{ type: 'delete', jid, id }] : [];
    }
    case 'contacts.upsert': {
      const list = Array.isArray(data) ? data : isObj(data) ? [data] : [];
      return list.flatMap((item): WhatsappEvent[] => {
        if (!isObj(item)) return [];
        const jid = pickJid(
          str(item.remoteJid) || str(item.jid) || str(item.id),
          item.remoteLid ?? item.lid,
        );
        // Nome salvo na agenda vence o nome público (pushName/notify).
        const saved = [item.fullName, item.name, item.verifiedName]
          .map((value) => str(value).trim())
          .find(Boolean);
        const first = [str(item.firstName).trim(), str(item.lastName).trim()]
          .filter(Boolean)
          .join(' ');
        const savedName = saved || first;
        const pushName = [item.pushName, item.notify]
          .map((value) => str(value).trim())
          .find(Boolean);
        const name = (savedName || pushName || '').slice(0, 200);
        return jid && name && !ignoredJid(jid) && !isGroupJid(jid)
          ? [
              {
                type: 'contact',
                jid,
                name,
                source: savedName ? 'saved' : 'push',
              },
            ]
          : [];
      });
    }
    case 'connection.update': {
      if (!isObj(data)) return [];
      const raw = str(data.state).toLowerCase();
      const state =
        raw === 'open'
          ? 'connected'
          : raw === 'connecting'
            ? 'connecting'
            : raw === 'close' || raw === 'closed'
              ? 'disconnected'
              : null;
      if (!state) return [];
      return [
        {
          type: 'connection',
          state,
          phoneJid: state === 'connected' ? strOrNull(data.wuid) : null,
          profileName:
            state === 'connected' ? strOrNull(data.profileName) : null,
        },
      ];
    }
    default:
      return [];
  }
}
