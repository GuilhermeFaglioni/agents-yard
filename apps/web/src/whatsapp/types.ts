/** WhatsApp · fatia 1 (GUI-50): contratos de `/api/orgs/:orgId/whatsapp*`. */
export type WhatsappState =
  | 'unconfigured'
  | 'none'
  | 'disconnected'
  | 'connecting'
  | 'connected';
export type WhatsappStatusDTO = {
  state: WhatsappState;
  phoneJid: string | null;
  profileName: string | null;
};
export type WhatsappConnectDTO =
  | { connected: true }
  | { connected: false; qr: string | null; pairingCode: string | null };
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
export type WhatsappConversationDTO = {
  id: string;
  jid: string;
  title: string | null;
  isGroup: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
};
export type WhatsappMessageDTO = {
  id: string;
  conversationId: string;
  providerMessageId: string;
  fromMe: boolean;
  senderJid: string | null;
  senderName: string | null;
  kind: WhatsappMessageKind;
  body: string;
  status: WhatsappMessageStatus | null;
  sentAt: string;
  editedAt: string | null;
  deletedAt: string | null;
};
export type WhatsappApi = {
  status(orgId: string): Promise<WhatsappStatusDTO>;
  connect(orgId: string): Promise<WhatsappConnectDTO>;
  logout(orgId: string): Promise<void>;
  conversations(orgId: string): Promise<WhatsappConversationDTO[]>;
  messages(
    orgId: string,
    conversationId: string,
  ): Promise<{
    conversation: WhatsappConversationDTO;
    messages: WhatsappMessageDTO[];
  }>;
  markRead(orgId: string, conversationId: string): Promise<void>;
};
/** Aviso do servidor (R10): só ids; a tela revalida. */
export type WhatsappServerEvent = {
  type: 'whatsapp.updated';
  conversationId: string | null;
};
