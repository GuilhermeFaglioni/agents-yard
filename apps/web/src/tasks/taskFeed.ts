import type { MessageDTO, RunDTO, ServerEvent } from '../chat/types';

/** Atividade das execuções de tarefa, por tarefa (R5): mensagens do agente e estado das execuções. */
export type TaskFeed = Record<
  string,
  { messages: MessageDTO[]; runs: Record<string, RunDTO> }
>;

const LIVE = new Set([
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
]);

/** Eventos com `taskId` (entregues a quem pode ver a tarefa, mesmo sem canal) alimentam o feed. */
export function trackTaskFeed(feed: TaskFeed, event: ServerEvent): TaskFeed {
  if (event.type === 'message.created') {
    const { message } = event;
    const id = message.taskId;
    if (!id) return feed;
    const cur = feed[id] ?? { messages: [], runs: {} };
    if (cur.messages.some((m) => m.id === message.id)) return feed;
    return { ...feed, [id]: { ...cur, messages: [...cur.messages, message] } };
  }
  if (event.type === 'run.updated') {
    const { run } = event;
    const id = run.taskId;
    if (!id) return feed;
    const cur = feed[id] ?? { messages: [], runs: {} };
    return {
      ...feed,
      [id]: { ...cur, runs: { ...cur.runs, [run.id]: run } },
    };
  }
  return feed;
}

/** Execução ainda em curso da tarefa (a mais recente), se houver. */
export function liveRunOf(feed: TaskFeed, taskId: string): RunDTO | undefined {
  const runs = Object.values(feed[taskId]?.runs ?? {}).filter((r) =>
    LIVE.has(r.status),
  );
  return runs[runs.length - 1];
}
