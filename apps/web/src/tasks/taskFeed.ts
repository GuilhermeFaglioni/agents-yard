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
  'waiting_agents',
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

/**
 * Soma ao feed ao vivo o que o `GET /tasks/:id` entrega (`messages`, `runs`): quem abre a tarefa depois do
 * fato também vê a atividade. Ausência dos campos é tratada; o tempo real vence o snapshot (mesmo id).
 */
export function hydrateFeed(
  feed: TaskFeed,
  taskId: string,
  messages: MessageDTO[] | undefined,
  runs: RunDTO[] | undefined,
): TaskFeed {
  if (!messages?.length && !runs?.length) return feed;
  const cur = feed[taskId] ?? { messages: [], runs: {} };
  const seen = new Set(cur.messages.map((m) => m.id));
  const merged = [
    ...(messages ?? []).filter((m) => !seen.has(m.id)),
    ...cur.messages,
  ];
  const byId: Record<string, RunDTO> = {};
  for (const r of runs ?? []) byId[r.id] = r;
  return {
    ...feed,
    [taskId]: { messages: merged, runs: { ...byId, ...cur.runs } },
  };
}

/** Execução ainda em curso da tarefa (a mais recente), se houver. */
export function liveRunOf(feed: TaskFeed, taskId: string): RunDTO | undefined {
  const runs = Object.values(feed[taskId]?.runs ?? {}).filter((r) =>
    LIVE.has(r.status),
  );
  return runs[runs.length - 1];
}
