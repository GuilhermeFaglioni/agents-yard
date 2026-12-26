import {
  type WhatsappConnectionState,
  type WhatsappConnectResult,
  type WhatsappGroupInfo,
  type WhatsappProvider,
  WhatsappProviderError,
} from './types';

/** Eventos que a instância manda para o webhook (R5). */
export const WHATSAPP_WEBHOOK_EVENTS = [
  'MESSAGES_UPSERT',
  'MESSAGES_SET',
  'MESSAGES_UPDATE',
  'MESSAGES_EDITED',
  'MESSAGES_DELETE',
  'CONTACTS_UPSERT',
  'CONNECTION_UPDATE',
] as const;

export type WhatsmiauOptions = {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof globalThis.fetch;
  /** Tempo máximo de cada chamada, em ms. */
  timeoutMs?: number;
};

/** Resposta tolerante de grupo: `{id|jid, subject|name}`; sem nome, não serve. */
function readGroup(item: unknown, fallbackJid = ''): WhatsappGroupInfo | null {
  if (typeof item !== 'object' || item === null) return null;
  const node = item as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = node[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
  };
  const jid = pick('id', 'jid', 'remoteJid') || fallbackJid;
  const subject = pick('subject', 'name', 'title').slice(0, 200);
  return jid.endsWith('@g.us') && subject ? { jid, subject } : null;
}

/**
 * R1: adaptador HTTP do whatsmiau (Elastic License 2.0). Só fala com a imagem oficial pela
 * API; nenhum código dele entra no Agents Yard.
 */
export function createWhatsmiauProvider(
  options: WhatsmiauOptions,
): WhatsappProvider {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers: {
          apikey: options.apiKey,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new WhatsappProviderError('WhatsApp provider is unreachable');
    }
    const text = await response.text();
    if (!response.ok)
      throw new WhatsappProviderError(
        `WhatsApp provider answered ${response.status}`,
        response.status,
      );
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new WhatsappProviderError(
        'WhatsApp provider sent an invalid answer',
        response.status,
      );
    }
  }
  const id = (instanceName: string) => encodeURIComponent(instanceName);

  return {
    name: 'whatsmiau',
    async createInstance({ instanceName, webhookUrl }) {
      await call('POST', '/v1/instance/create', {
        instanceName,
        readMessages: false,
        alwaysOnline: false,
        rejectCall: false,
        groupsIgnore: false,
        syncFullHistory: false,
        webhook: {
          enabled: true,
          url: webhookUrl,
          base64: false,
          events: [...WHATSAPP_WEBHOOK_EVENTS],
        },
      });
    },
    async connect(instanceName): Promise<WhatsappConnectResult> {
      const res = await call<{
        connected?: boolean;
        base64?: string;
        pairingCode?: string;
      }>('GET', `/v1/instance/connect/${id(instanceName)}`);
      if (res.connected) return { connected: true };
      const qr =
        typeof res.base64 === 'string' &&
        res.base64.startsWith('data:image/png;base64,')
          ? res.base64
          : null;
      return {
        connected: false,
        qr,
        pairingCode:
          typeof res.pairingCode === 'string' && res.pairingCode
            ? res.pairingCode
            : null,
      };
    },
    async status(instanceName): Promise<WhatsappConnectionState> {
      const res = await call<{ state?: string; instance?: { state?: string } }>(
        'GET',
        `/v1/instance/connectionState/${id(instanceName)}`,
      );
      const state = res.state ?? res.instance?.state;
      if (state === 'open') return 'connected';
      if (state === 'connecting' || state === 'qr-code') return 'connecting';
      return 'disconnected';
    },
    async logout(instanceName) {
      await call('DELETE', `/v1/instance/logout/${id(instanceName)}`);
    },
    async remove(instanceName) {
      await call('DELETE', `/v1/instance/delete/${id(instanceName)}`);
    },
    async sendText(instanceName, { jid, text, delayMs }) {
      const res = await call<{ key?: { id?: unknown }; id?: unknown }>(
        'POST',
        `/v1/message/sendText/${id(instanceName)}`,
        {
          number: jid,
          text,
          ...(delayMs && delayMs > 0 ? { delay: Math.round(delayMs) } : {}),
        },
      );
      const messageId = res.key?.id ?? res.id;
      if (typeof messageId !== 'string' || !messageId)
        throw new WhatsappProviderError(
          'WhatsApp provider did not return a message id',
        );
      return { id: messageId };
    },
    // GUI-56: formato da Evolution API v2 (o whatsmiau diz seguir a mesma API). Conferir com a
    // instância real antes de usar o número: a documentação do whatsmiau não confirma estes dois.
    async downloadMedia(instanceName, { jid, id: messageId, fromMe }) {
      const res = await call<{
        base64?: unknown;
        mimetype?: unknown;
        fileName?: unknown;
      }>('POST', `/v1/chat/getBase64FromMediaMessage/${id(instanceName)}`, {
        message: { key: { id: messageId, remoteJid: jid, fromMe } },
        convertToMp4: false,
      });
      if (typeof res.base64 !== 'string' || !res.base64)
        throw new WhatsappProviderError(
          'WhatsApp provider did not return the media',
        );
      const raw = res.base64.replace(/^data:[^,]*,/, '');
      return {
        data: new Uint8Array(Buffer.from(raw, 'base64')),
        mime:
          typeof res.mimetype === 'string' && res.mimetype
            ? res.mimetype
            : null,
        fileName:
          typeof res.fileName === 'string' && res.fileName
            ? res.fileName
            : null,
      };
    },
    async sendMedia(
      instanceName,
      { jid, kind, mime, fileName, data, caption },
    ) {
      const res = await call<{ key?: { id?: unknown }; id?: unknown }>(
        'POST',
        `/v1/message/sendMedia/${id(instanceName)}`,
        {
          number: jid,
          mediatype: kind,
          mimetype: mime,
          fileName,
          media: Buffer.from(data).toString('base64'),
          ...(caption ? { caption } : {}),
        },
      );
      const messageId = res.key?.id ?? res.id;
      if (typeof messageId !== 'string' || !messageId)
        throw new WhatsappProviderError(
          'WhatsApp provider did not return a message id',
        );
      return { id: messageId };
    },
    async fetchGroups(instanceName) {
      const res = await call<unknown>(
        'GET',
        `/v1/group/fetchAllGroups/${id(instanceName)}`,
      );
      const list = Array.isArray(res) ? res : [];
      return list.flatMap((item) => {
        const info = readGroup(item);
        return info ? [info] : [];
      });
    },
    async groupInfo(instanceName, jid) {
      try {
        return readGroup(
          await call<unknown>(
            'GET',
            `/v1/group/findGroupInfos/${id(instanceName)}?groupJid=${encodeURIComponent(jid)}`,
          ),
          jid,
        );
      } catch (error) {
        if (error instanceof WhatsappProviderError && error.status === 404)
          return null;
        throw error;
      }
    },
    async markRead(instanceName, { jid, ids }) {
      if (!ids.length) return;
      await call('POST', `/v1/chat/markMessageAsRead/${id(instanceName)}`, {
        readMessages: ids.map((messageId) => ({
          remoteJid: jid,
          fromMe: false,
          id: messageId,
        })),
      });
    },
  };
}
