import type { QueryClient } from '@tanstack/react-query';
import type {
  WhatsappConversationDTO,
  WhatsappMessageKind,
  WhatsappServerEvent,
} from './types';

export const whatsappKeys = {
  all: (orgId: string) => ['whatsapp', orgId] as const,
  status: (orgId: string) => ['whatsapp', orgId, 'status'] as const,
  conversations: (orgId: string) =>
    ['whatsapp', orgId, 'conversations'] as const,
  messages: (orgId: string, conversationId: string) =>
    ['whatsapp', orgId, 'messages', conversationId] as const,
  outbox: (orgId: string, conversationId: string) =>
    ['whatsapp', orgId, 'outbox', conversationId] as const,
  agents: (orgId: string) => ['whatsapp', orgId, 'agents'] as const,
  digest: (orgId: string) => ['whatsapp', orgId, 'digest'] as const,
  search: (orgId: string, query: string) =>
    ['whatsapp', orgId, 'search', query] as const,
};

/** GUI-56: 16 MiB, o mesmo limite do servidor. */
export const WHATSAPP_UPLOAD_MAX = 16 * 1024 * 1024;
export const WHATSAPP_UPLOAD_ACCEPT =
  'image/jpeg,image/png,image/webp,image/gif,video/mp4,audio/ogg,audio/mpeg,audio/mp4,application/pdf,text/plain,text/csv,application/zip,.doc,.docx,.xls,.xlsx,.pptx';

/** Tamanho legível ("1,2 MB"). */
export function formatBytes(bytes: number, lang: string) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: unit ? 1 : 0 }).format(value)} ${units[unit]}`;
}

/** Arquivo do navegador em base64, sem o prefixo `data:`. */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onerror = () => fail(reader.error);
    reader.onload = () =>
      done(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.readAsDataURL(file);
  });
}

const KINDS: WhatsappMessageKind[] = [
  'text',
  'image',
  'video',
  'audio',
  'document',
  'sticker',
  'location',
  'contact',
  'poll',
  'reaction',
  'other',
];

/** O servidor guarda `[image]` quando a mensagem não tem texto; a tela traduz. */
export function previewLabel(
  preview: string | null,
  t: (key: string) => string,
) {
  if (!preview) return '';
  const match = /^\[([a-z]+)\]$/.exec(preview);
  if (match && KINDS.includes(match[1] as WhatsappMessageKind))
    return t(`whatsappKind_${match[1]}`);
  return preview;
}

/** Nome da conversa: título, ou o número do JID formatado. */
export function conversationName(
  conversation: Pick<WhatsappConversationDTO, 'title' | 'jid'>,
) {
  if (conversation.title) return conversation.title;
  const user = conversation.jid.split('@')[0] ?? conversation.jid;
  if (conversation.jid.endsWith('@g.us')) return user;
  return /^\d+$/.test(user) ? `+${user}` : user;
}

export function formatPhone(jid: string | null) {
  if (!jid) return '';
  const user = jid.split('@')[0]?.split(':')[0] ?? '';
  return /^\d+$/.test(user) ? `+${user}` : user;
}

/** Hora se for hoje; senão a data curta. */
export function formatWhen(iso: string | null, lang: string, now = new Date()) {
  if (!iso) return '';
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(
    lang,
    sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: '2-digit' },
  ).format(date);
}

/** R10: `whatsapp.updated` revalida status, lista e a conversa citada. */
export function applyWhatsappEvent(
  qc: QueryClient,
  orgId: string,
  event: WhatsappServerEvent,
) {
  void qc.invalidateQueries({ queryKey: whatsappKeys.status(orgId) });
  void qc.invalidateQueries({ queryKey: whatsappKeys.conversations(orgId) });
  void qc.invalidateQueries({ queryKey: whatsappKeys.digest(orgId) });
  if (event.conversationId) {
    void qc.invalidateQueries({
      queryKey: whatsappKeys.messages(orgId, event.conversationId),
    });
    void qc.invalidateQueries({
      queryKey: whatsappKeys.outbox(orgId, event.conversationId),
    });
  } else {
    void qc.invalidateQueries({ queryKey: ['whatsapp', orgId, 'messages'] });
    void qc.invalidateQueries({ queryKey: ['whatsapp', orgId, 'outbox'] });
  }
}

/** GUI-54 (R12): `datetime-local` em ISO; vazio ou passado vira envio imediato. */
export function scheduleToIso(value: string, now = new Date()) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() <= now.getTime())
    return undefined;
  return date.toISOString();
}
