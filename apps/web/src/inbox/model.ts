/** GUI-62: chaves de cache e formatação da caixa de atendimento. */
import type { InboxFilter } from './types';

export const inboxKeys = {
  all: (orgId: string) => ['inbox', orgId] as const,
  list: (orgId: string, filter: InboxFilter) =>
    ['inbox', orgId, 'list', filter] as const,
  metrics: (orgId: string) => ['inbox', orgId, 'metrics'] as const,
  members: (orgId: string) => ['inbox', orgId, 'members'] as const,
  notes: (orgId: string, conversationId: string) =>
    ['inbox', orgId, 'notes', conversationId] as const,
};

export const INBOX_FILTERS: readonly InboxFilter[] = [
  'open',
  'waiting',
  'resolved',
  'mine',
  'overdue',
];
/** Prazos oferecidos na tela (minutos). */
export const INBOX_SLA_OPTIONS = [5, 15, 30, 60, 120, 240, 480, 1440] as const;

/** Duração curta e legível: "4 min", "1 h 20 min", "2 d". */
export function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** Situação do prazo em relação a agora: quanto falta ou há quanto venceu. */
export function deadlineState(dueAt: string | null, now = Date.now()) {
  if (!dueAt) return null;
  const diff = new Date(dueAt).getTime() - now;
  return diff <= 0
    ? { overdue: true, label: formatDuration(-diff) }
    : { overdue: false, label: formatDuration(diff) };
}
