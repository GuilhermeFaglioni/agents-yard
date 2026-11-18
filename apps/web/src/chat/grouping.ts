import type { ChatMessage } from './reducer';
import type { ListRow } from './rows';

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

export type RowGroup = { key: string; rows: ListRow[] };

const solo = (r: ListRow) =>
  r.taskId !== undefined ||
  r.runId !== undefined ||
  r.activity ||
  r.live ||
  r.avatarState !== 'idle';

/** Como groupMessages, sobre linhas; linha ao vivo/com estado nunca agrupa; key = a da linha (estável). */
export function groupRows(rows: ListRow[]): RowGroup[] {
  const groups: RowGroup[] = [];
  for (const row of rows) {
    const group = groups[groups.length - 1];
    const prev = group?.rows[group.rows.length - 1];
    const m = row.message;
    const joins =
      group &&
      prev &&
      !solo(prev) &&
      !solo(row) &&
      authorKey(prev.message) === authorKey(m) &&
      Date.parse(m.createdAt) - Date.parse(prev.message.createdAt) <=
        GROUP_WINDOW_MS;
    if (joins) group.rows.push(row);
    else groups.push({ key: row.key, rows: [row] });
  }
  return groups;
}
