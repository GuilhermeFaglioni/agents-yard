import type { MessageAuthor, MessageDTO, RunDTO, ServerEvent } from './types';

export type ChatMessage = MessageDTO & {
  status: 'sent' | 'sending' | 'failed';
};

export type RunView = RunDTO & { delta: string };

export type ChannelState = {
  messages: ChatMessage[];
  runs: Record<string, RunView>;
};

export const emptyChannelState: ChannelState = { messages: [], runs: {} };

export type ChannelAction =
  | { type: 'loaded'; messages: MessageDTO[]; runs: RunDTO[] }
  | { type: 'older'; messages: MessageDTO[] }
  | {
      type: 'optimistic';
      clientId: string;
      body: string;
      author: MessageAuthor;
      createdAt: string;
    }
  | { type: 'sendFailed'; clientId: string }
  | { type: 'retry'; clientId: string }
  | { type: 'posted'; message: MessageDTO; runs: RunDTO[] }
  | { type: 'event'; event: ServerEvent }
  | { type: 'expireRun'; runId: string };

const byTime = (a: ChatMessage, b: ChatMessage) =>
  a.createdAt === b.createdAt
    ? a.id.localeCompare(b.id)
    : a.createdAt.localeCompare(b.createdAt);

/** Insere/substitui uma mensagem confirmada, casando a otimista por clientId e evitando duplicata por id. */
function upsert(messages: ChatMessage[], incoming: MessageDTO): ChatMessage[] {
  const confirmed: ChatMessage = { ...incoming, status: 'sent' };
  const idx = messages.findIndex(
    (m) =>
      m.id === incoming.id ||
      (incoming.clientId !== null && m.clientId === incoming.clientId),
  );
  if (idx === -1) return [...messages, confirmed].sort(byTime);
  const next = [...messages];
  next[idx] = confirmed;
  return next.sort(byTime);
}

function putRun(
  runs: Record<string, RunView>,
  run: RunDTO,
): Record<string, RunView> {
  return {
    ...runs,
    [run.id]: { ...run, delta: runs[run.id]?.delta ?? '' },
  };
}

function setStatus(
  state: ChannelState,
  clientId: string,
  status: ChatMessage['status'],
): ChannelState {
  return {
    ...state,
    messages: state.messages.map((m) =>
      m.clientId === clientId && m.status !== 'sent' ? { ...m, status } : m,
    ),
  };
}

export function channelReducer(
  state: ChannelState,
  action: ChannelAction,
): ChannelState {
  switch (action.type) {
    case 'loaded': {
      const pending = state.messages.filter((m) => m.status !== 'sent');
      let messages: ChatMessage[] = action.messages.map((m) => ({
        ...m,
        status: 'sent',
      }));
      for (const p of pending) {
        if (!messages.some((m) => m.clientId === p.clientId)) messages.push(p);
      }
      messages = messages.sort(byTime);
      let runs: Record<string, RunView> = {};
      for (const r of action.runs) runs = putRun({ ...runs }, r);
      for (const r of Object.values(runs)) {
        const prev = state.runs[r.id];
        if (prev) runs[r.id] = { ...r, delta: prev.delta };
      }
      return { messages, runs };
    }
    case 'older': {
      let messages = state.messages;
      for (const m of action.messages) {
        if (!messages.some((x) => x.id === m.id))
          messages = [...messages, { ...m, status: 'sent' as const }];
      }
      return { ...state, messages: [...messages].sort(byTime) };
    }
    case 'optimistic': {
      if (state.messages.some((m) => m.clientId === action.clientId))
        return state;
      const message: ChatMessage = {
        id: `local-${action.clientId}`,
        channelId: '',
        body: action.body,
        hop: 0,
        createdAt: action.createdAt,
        clientId: action.clientId,
        author: action.author,
        runId: null,
        status: 'sending',
      };
      return { ...state, messages: [...state.messages, message].sort(byTime) };
    }
    case 'sendFailed':
      return setStatus(state, action.clientId, 'failed');
    case 'retry':
      return setStatus(state, action.clientId, 'sending');
    case 'posted': {
      let runs = state.runs;
      for (const r of action.runs) runs = putRun(runs, r);
      return { messages: upsert(state.messages, action.message), runs };
    }
    case 'event': {
      const e = action.event;
      if (e.type === 'message.created')
        return { ...state, messages: upsert(state.messages, e.message) };
      if (e.type === 'run.updated')
        return { ...state, runs: putRun(state.runs, e.run) };
      const run = state.runs[e.runId];
      if (!run) return state;
      return {
        ...state,
        runs: {
          ...state.runs,
          [run.id]: { ...run, delta: run.delta + e.text },
        },
      };
    }
    case 'expireRun': {
      const run = state.runs[action.runId];
      if (!run || run.status !== 'done') return state;
      const { [action.runId]: _removed, ...runs } = state.runs;
      return { ...state, runs };
    }
  }
}

/** Execuções a mostrar como indicador (ordem estável por id). */
export function indicators(state: ChannelState): RunView[] {
  return Object.values(state.runs).sort((a, b) => a.id.localeCompare(b.id));
}
