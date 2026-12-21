import type {
  WhatsappEvent,
  WhatsappIncomingMessage,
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

/** Prefere o JID de telefone quando a mensagem traz também o `@lid`. */
function pickJid(primary: unknown, alternate: unknown) {
  const a = str(primary);
  const b = str(alternate);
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

/** Tipo e texto de uma mensagem crua (`WookMessageRaw`). */
export function readContent(raw: unknown): {
  kind: WhatsappMessageKind;
  body: string;
} {
  if (!isObj(raw)) return { kind: 'other', body: '' };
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
  const { kind, body } = readContent(data.message);
  return {
    jid,
    id,
    fromMe,
    isGroup,
    senderJid: fromMe ? null : isGroup ? strOrNull(key.participant) : jid,
    senderName: fromMe ? null : strOrNull(data.pushName),
    kind,
    body,
    sentAt,
    status: mapStatus(data.status),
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
          body: readContent(data.editedMessage).body,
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
        const jid = pickJid(item.remoteJid, item.remoteLid);
        const name = str(item.pushName).trim().slice(0, 200);
        return jid && name && !ignoredJid(jid)
          ? [{ type: 'contact', jid, name }]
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
