/** WhatsApp · fatia 1 (GUI-50): tipos do domínio, independentes do provedor. */
export type WhatsappMessageKind =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contact'
  | 'poll'
  | 'reaction'
  | 'other';
export type WhatsappMessageStatus =
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';
export type WhatsappConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected';

export type WhatsappIncomingMessage = {
  /** JID da conversa (contato ou grupo). */
  jid: string;
  /** Id da mensagem no WhatsApp. */
  id: string;
  fromMe: boolean;
  isGroup: boolean;
  senderJid: string | null;
  senderName: string | null;
  kind: WhatsappMessageKind;
  body: string;
  sentAt: Date;
  status: WhatsappMessageStatus | null;
  /** GUI-56: a mensagem traz um arquivo que o servidor baixa depois pelo provedor. */
  media?: WhatsappMediaMeta | null;
};

/** GUI-56: dados do arquivo como o webhook descreve (o conteúdo vem de `downloadMedia`). */
export type WhatsappMediaMeta = {
  mime: string | null;
  fileName: string | null;
  size: number | null;
  /** Nota de voz (PTT): ganha transcrição. */
  voice: boolean;
};
export type WhatsappMediaKind = 'image' | 'video' | 'audio' | 'document';

export type WhatsappEvent =
  | { type: 'message'; history: boolean; message: WhatsappIncomingMessage }
  | { type: 'status'; jid: string; id: string; status: WhatsappMessageStatus }
  | { type: 'edit'; jid: string; id: string; body: string; editedAt: Date }
  | { type: 'delete'; jid: string; id: string }
  | {
      type: 'contact';
      jid: string;
      name: string;
      /** `saved`: nome da agenda (padrão); `push`: nome público, que nunca sobrescreve um título. */
      source?: 'saved' | 'push';
    }
  | {
      type: 'connection';
      state: WhatsappConnectionState;
      phoneJid: string | null;
      profileName: string | null;
    };

export type WhatsappConnectResult =
  | { connected: true }
  | { connected: false; qr: string | null; pairingCode: string | null };

export type WhatsappGroupInfo = { jid: string; subject: string };

export type WhatsappProviderName = 'whatsmiau' | 'fake';

/** R1: o servidor só fala com o transporte por esta interface. */
export interface WhatsappProvider {
  readonly name: WhatsappProviderName;
  createInstance(input: {
    instanceName: string;
    webhookUrl: string;
  }): Promise<void>;
  connect(instanceName: string): Promise<WhatsappConnectResult>;
  status(instanceName: string): Promise<WhatsappConnectionState>;
  logout(instanceName: string): Promise<void>;
  remove(instanceName: string): Promise<void>;
  /** GUI-54 (R4): envia texto; `delayMs` mostra "digitando" antes. Devolve o id do WhatsApp. */
  sendText(
    instanceName: string,
    input: { jid: string; text: string; delayMs?: number },
  ): Promise<{ id: string }>;
  /** GUI-54 (R4): confirma a leitura das mensagens do contato no WhatsApp. */
  markRead(
    instanceName: string,
    input: { jid: string; ids: string[] },
  ): Promise<void>;
  /** GUI-56 (R2): baixa o arquivo de uma mensagem recebida ou enviada. */
  downloadMedia(
    instanceName: string,
    input: { jid: string; id: string; fromMe: boolean },
  ): Promise<{
    data: Uint8Array;
    mime: string | null;
    fileName: string | null;
  }>;
  /** Grupos em que a conta está, com o nome (assunto). */
  fetchGroups(instanceName: string): Promise<WhatsappGroupInfo[]>;
  /** Nome de um grupo; `null` se o provedor não o conhece. */
  groupInfo(
    instanceName: string,
    jid: string,
  ): Promise<WhatsappGroupInfo | null>;
  /** GUI-56 (R5): envia um arquivo (imagem, vídeo, áudio ou documento). Devolve o id do WhatsApp. */
  sendMedia(
    instanceName: string,
    input: {
      jid: string;
      kind: WhatsappMediaKind;
      mime: string;
      fileName: string;
      data: Uint8Array;
      caption?: string;
    },
  ): Promise<{ id: string }>;
}

export class WhatsappProviderError extends Error {
  override name = 'WhatsappProviderError';
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}
