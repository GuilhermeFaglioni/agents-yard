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
  /** GUI-55: conversa privada nunca vai ao modelo. */
  isPrivate: boolean;
};
export type WhatsappAttention = 'question' | 'complaint' | 'deadline' | 'quote';
export type WhatsappDigestDTO = {
  date: string;
  timeZone: string;
  digestHour: number;
  ready: boolean;
  totals: {
    conversations: number;
    received: number;
    sent: number;
    needsYou: number;
  };
  conversations: {
    id: string;
    title: string;
    isGroup: boolean;
    received: number;
    sent: number;
    unanswered: boolean;
    lastAt: string;
    attention: {
      messageId: string;
      reasons: WhatsappAttention[];
      preview: string;
      at: string;
    }[];
  }[];
};
export type WhatsappOwnerKind = 'none' | 'me' | 'agent';
export type WhatsappAgentAccess = 'none' | 'approval' | 'auto';
export type WhatsappOutboxDTO = {
  id: string;
  conversationId: string;
  kind: 'text' | 'read' | 'media';
  body: string;
  media?: {
    kind: 'image' | 'video' | 'audio' | 'document';
    mime: string;
    fileName: string;
    size: number;
  } | null;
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
  isPrivate?: boolean;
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
  /** GUI-55: motivos do classificador (servidores antigos não mandam). */
  attention?: WhatsappAttention[];
  /** GUI-56: arquivo baixado no servidor e transcrição do áudio (servidores antigos não mandam). */
  media?: {
    status: 'none' | 'pending' | 'stored' | 'failed' | 'too_large';
    mime: string | null;
    fileName: string | null;
    size: number | null;
  } | null;
  transcript?: string | null;
  transcriptStatus?: 'pending' | 'done' | 'failed' | 'unavailable' | null;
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
  /** Passo 15 · 08: decide o pedido do envio que espera aprovação. */
  decideApproval(
    orgId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ): Promise<void>;
  cancelOutbox(orgId: string, outboxId: string): Promise<void>;
  agents(orgId: string): Promise<{ id: string; name: string }[]>;
  /** GUI-56: arquivo pela tela (base64), com legenda opcional. */
  sendMedia(
    orgId: string,
    conversationId: string,
    input: { fileName: string; mime: string; data: string; caption?: string },
  ): Promise<WhatsappOutboxDTO>;
  /** GUI-56: busca por assunto e por palavra, inclusive no texto dos áudios. */
  search(orgId: string, query: string): Promise<WhatsappSearchHit[]>;
  /** GUI-56: endereço do arquivo de uma mensagem. */
  mediaUrl(orgId: string, messageId: string): string;
  /** GUI-55: resumo do dia e hora em que ele fica pronto. */
  digest(orgId: string, date?: string): Promise<WhatsappDigestDTO>;
  setDigestHour(orgId: string, digestHour: number): Promise<void>;
};
export type WhatsappSearchHit = {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  fromMe: boolean;
  senderName: string | null;
  kind: WhatsappMessageKind;
  snippet: string;
  fromTranscript: boolean;
  sentAt: string;
  score: number | null;
  match: 'semantic' | 'text';
};
/** Aviso do servidor (R10): só ids; a tela revalida. */
export type WhatsappServerEvent = {
  type: 'whatsapp.updated';
  conversationId: string | null;
};
