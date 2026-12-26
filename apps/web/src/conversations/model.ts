import type { ConversationDTO, ConversationStatus } from './types';

export const conversationsKey = (orgId: string, channelId: string) =>
  ['conversations', orgId, channelId] as const;

const STATUS_KEY = {
  active: 'convStatusActive',
  done: 'convStatusDone',
  stopped: 'convStatusStopped',
} as const;

const REASON_KEY: Record<string, string> = {
  max_rounds: 'convReasonMaxRounds',
  agreed: 'convReasonAgreed',
  objective_met: 'convReasonObjectiveMet',
  no_reply: 'convReasonNoReply',
  no_participants: 'convReasonNoParticipants',
  stopped_by_member: 'convReasonStopped',
  turn_failed: 'convReasonTurnFailed',
  turn_canceled: 'convReasonTurnCanceled',
};

/** Chave i18n do motivo de encerramento; motivo desconhecido não mostra nada. */
export const endedReasonKey = (reason: string | null): string | null =>
  reason ? (REASON_KEY[reason] ?? null) : null;

export type ConversationView = {
  statusKey: (typeof STATUS_KEY)[ConversationStatus];
  tone: 'info' | 'ok' | 'warn';
  active: boolean;
  /** Rodada exibida, limitada a `maxRounds` (nunca "11 de 10"). */
  round: number;
  maxRounds: number;
  reasonKey: string | null;
  next: { agentId: string; handle: string } | null;
};

/** View-model do cartão: tudo que a UI decide a partir do DTO, sem JSX. */
export function conversationView(c: ConversationDTO): ConversationView {
  const active = c.status === 'active';
  const nextP = active
    ? c.participants.find((p) => p.agentId === c.nextAgentId)
    : undefined;
  return {
    statusKey: STATUS_KEY[c.status],
    tone: active ? 'info' : c.status === 'done' ? 'ok' : 'warn',
    active,
    round: Math.min(c.round, c.maxRounds),
    maxRounds: c.maxRounds,
    reasonKey: active ? null : endedReasonKey(c.endedReason),
    next: nextP ? { agentId: nextP.agentId, handle: nextP.handle } : null,
  };
}

/** Conversas ativas sem cartão no chat (sem mensagem de abertura carregada) vão ao banner. */
export function bannerConversations(
  conversations: ConversationDTO[],
  loadedMessageIds: ReadonlySet<string>,
): ConversationDTO[] {
  return conversations.filter(
    (c) =>
      c.status === 'active' &&
      !(c.openingMessageId && loadedMessageIds.has(c.openingMessageId)),
  );
}
