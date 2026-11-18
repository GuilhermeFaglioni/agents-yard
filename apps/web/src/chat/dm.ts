import type { QueryClient } from '@tanstack/react-query';
import { applyTeamEvent } from '../team/teamCache';
import type { ChannelSummary } from './api';
import type { MemberRef, ServerEvent } from './types';

export type DmEntry = {
  id: string;
  unread: number;
  dmWith: MemberRef;
};

/** DMs da lateral: só as que têm o outro participante (DM agente↔agente nunca vem em `GET /channels`). */
export const dmEntries = (list: ChannelSummary[]): DmEntry[] =>
  list.flatMap((c) =>
    c.kind === 'dm' && c.dmWith
      ? [{ id: c.id, unread: c.unread, dmWith: c.dmWith }]
      : [],
  );

export const channelEntries = (list: ChannelSummary[]) =>
  list.filter((c) => c.kind !== 'dm');

export type DmNotice = { channelId: string; from: MemberRef; preview: string };

/**
 * Eventos de DM do tempo real (§5): `channel.unread` atualiza o badge e `notification` vira toast —
 * ambos ignorados para a conversa que o usuário já está vendo (ela é marcada como lida ao ver).
 */
export function applyDmLive({
  event,
  qc,
  orgId,
  currentChannelId,
  notify,
}: {
  event: ServerEvent;
  qc: QueryClient;
  orgId: string;
  currentChannelId: string | null;
  notify: (n: DmNotice) => void;
}): void {
  if (event.type === 'channel.unread') {
    if (event.channelId === currentChannelId) return;
    applyTeamEvent(qc, orgId, event);
  } else if (event.type === 'notification' && event.kind === 'dm') {
    if (event.channelId === currentChannelId) return;
    notify({
      channelId: event.channelId,
      from: event.from,
      preview: event.preview,
    });
  }
}

/** "há 2 min" / "2 min ago": só minutos, horas e dias (a lista é de conversas recentes). */
export function relativeTime(
  iso: string | null,
  lang: string,
  now = Date.now(),
): string {
  if (!iso) return '';
  const mins = Math.max(
    0,
    Math.round((now - new Date(iso).getTime()) / 60_000),
  );
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (mins < 60) return rtf.format(-mins, 'minute');
  if (mins < 60 * 24) return rtf.format(-Math.round(mins / 60), 'hour');
  return rtf.format(-Math.round(mins / 1440), 'day');
}
