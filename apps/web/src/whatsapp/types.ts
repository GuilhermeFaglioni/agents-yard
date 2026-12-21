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
  /** GUI-54: quem responde e até onde os agentes chegam. */
  ownerKind: WhatsappOwnerKind;
  ownerAgentId: string | null;
  agentAccess: WhatsappAgentAccess;
};
export type WhatsappOwnerKind = 'none' | 'me' | 'agent';
export type WhatsappAgentAccess = 'none' | 'approval' | 'auto';
export type WhatsappOutboxDTO = {
  id: string;
  conversationId: string;
  kind: 'text' | 'read';
  body: string;
  status:
    | 'pending_approval'
    | 'scheduled'
    | 'sending'
    | 'sent'
    | 'failed'
    | 'canceled';
  origin: 'member' | 'agent';
  agentId: string | null;
  approvalId: string | null;
  scheduledAt: string;
  sentAt: string | null;
  errorCode: string | null;
};
export type WhatsappConversationPatch = {
  ownerKind?: WhatsappOwnerKind;
  ownerAgentId?: string | null;
  agentAccess?: WhatsappAgentAccess;
  contactNotes?: string | null;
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
    contactNotes?: string | null;
    messages: WhatsappMessageDTO[];
  }>;
  markRead(orgId: string, conversationId: string): Promise<void>;
  /** GUI-54: dono, acesso e memória do contato. */
  updateConversation(
    orgId: string,
    conversationId: string,
    patch: WhatsappConversationPatch,
  ): Promise<WhatsappConversationDTO>;
  send(
    orgId: string,
    conversationId: string,
    input: { text: string; scheduledAt?: string },
  ): Promise<WhatsappOutboxDTO>;
  outbox(orgId: string, conversationId: string): Promise<WhatsappOutboxDTO[]>;
  cancelOutbox(orgId: string, outboxId: string): Promise<void>;
  agents(orgId: string): Promise<{ id: string; name: string }[]>;
};
/** Aviso do servidor (R10): só ids; a tela revalida. */
export type WhatsappServerEvent = {
  type: 'whatsapp.updated';
  conversationId: string | null;
};
