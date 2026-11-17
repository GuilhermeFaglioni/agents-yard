import type { ChatMessage } from './reducer';

export type MessageGroup = { key: string; messages: ChatMessage[] };

export const GROUP_WINDOW_MS = 5 * 60 * 1000;

const authorKey = (m: ChatMessage) =>
  m.author.kind === 'system' ? 'system' : `${m.author.kind}:${m.author.id}`;

/** Agrupa mensagens seguidas do mesmo autor com até 5 min entre cada uma e a anterior. */
export function groupMessages(messages: ChatMessage[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  for (const m of messages) {
    const group = groups[groups.length - 1];
    const prev = group?.messages[group.messages.length - 1];
    const joins =
      group &&
      prev &&
      authorKey(prev) === authorKey(m) &&
      Date.parse(m.createdAt) - Date.parse(prev.createdAt) <= GROUP_WINDOW_MS;
    if (joins) group.messages.push(m);
    else groups.push({ key: m.id, messages: [m] });
  }
  return groups;
}
