/** Passo 12 · 25: espelho local do DTO de conversa entre agentes (contrato da fatia 4). */
export type ConversationStatus = 'active' | 'done' | 'stopped';

export type ConversationEndedReason =
  | 'max_rounds'
  | 'agreed'
  | 'objective_met'
  | 'no_reply'
  | 'no_participants'
  | 'stopped_by_member'
  | 'turn_failed'
  | 'turn_canceled';

export type ConversationDTO = {
  id: string;
  channelId: string;
  topic: string;
  objective: string | null;
  status: ConversationStatus;
  round: number;
  maxRounds: number;
  endedReason: string | null;
  participants: { agentId: string; handle: string; name: string }[];
  nextAgentId: string | null;
  startedByAgentId: string | null;
  openingMessageId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Formato que o servidor envia pelo websocket (realtime/browser.ts): o DTO completo. */
export type ConversationEvent = {
  type: 'conversation.updated';
  conversation: ConversationDTO;
};
