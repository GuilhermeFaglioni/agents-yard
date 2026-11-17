import type { MessageAuthor, MessageDTO, RunDTO, ServerEvent } from './types';

export type ChatMessage = MessageDTO & {
  status: 'sent' | 'sending' | 'failed';
};

export type RunView = RunDTO & { delta: string };

export type ChannelState = {
  messages: ChatMessage[];
  runs: Record<string, RunView>;
  /** Deltas que chegaram antes de o run ser conhecido, por runId. */
  pendingDeltas: Record<string, string>;
};

export const emptyChannelState: ChannelState = {
  messages: [],
  runs: {},
  pendingDeltas: {},
};

export type ChannelAction =
  | { type: 'loaded'; messages: MessageDTO[]; runs: RunDTO[] }
  | { type: 'older'; messages: MessageDTO[] }
  | {
      type: 'optimistic';
      clientId: string;
      channelId: string;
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

const rank = (status: RunDTO['status']) =>
  status === 'queued' ? 0 : status === 'running' ? 1 : 2;

type RunsPart = Pick<ChannelState, 'runs' | 'pendingDeltas'>;

/**
 * Status monotônico (queued < running < terminal). Única regressão aceita:
 * running → queued vindo de run.updated (retentativa, contrato §3), que limpa o delta.
 */
function putRun(part: RunsPart, run: RunDTO, retry = false): RunsPart {
  const prev = part.runs[run.id];
  const { [run.id]: pending, ...pendingDeltas } = part.pendingDeltas;
  if (!prev) {
    return {
      runs: { ...part.runs, [run.id]: { ...run, delta: pending ?? '' } },
      pendingDeltas,
    };
  }
  if (rank(prev.status) === 2 || rank(run.status) < rank(prev.status)) {
    const retried =
      retry && prev.status === 'running' && run.status === 'queued';
    if (!retried) return part;
    return {
      runs: { ...part.runs, [run.id]: { ...run, delta: '' } },
      pendingDeltas: part.pendingDeltas,
    };
  }
  return {
    runs: { ...part.runs, [run.id]: { ...run, delta: prev.delta } },
    pendingDeltas: part.pendingDeltas,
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
      let messages = state.messages;
      for (const m of action.messages) messages = upsert(messages, m);
      let part: RunsPart = state;
      for (const r of action.runs) part = putRun(part, r);
      // O GET não devolve runs `done` (§7): um run que terminou enquanto o WS estava
      // fora só é visível pela resposta do agente (`runId`). Concluir esse run aqui.
      for (const m of action.messages) {
        const r = m.runId ? part.runs[m.runId] : undefined;
        if (r && rank(r.status) < 2)
          part = putRun(part, { ...r, status: 'done' });
      }
      return { ...part, messages };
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
        channelId: action.channelId,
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
      let part: RunsPart = state;
      for (const r of action.runs) part = putRun(part, r);
      return { ...part, messages: upsert(state.messages, action.message) };
    }
    case 'event': {
      const e = action.event;
      if (e.type === 'message.created')
        return { ...state, messages: upsert(state.messages, e.message) };
      if (e.type === 'run.updated')
        return { ...state, ...putRun(state, e.run, true) };
      const run = state.runs[e.runId];
      if (!run)
        return {
          ...state,
          pendingDeltas: {
            ...state.pendingDeltas,
            [e.runId]: (state.pendingDeltas[e.runId] ?? '') + e.text,
          },
        };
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
      if (run?.status !== 'done') return state;
      const { [action.runId]: _removed, ...runs } = state.runs;
      return { ...state, runs };
    }
  }
}

/** Execuções a mostrar como indicador (ordem estável por id). */
export function indicators(state: ChannelState): RunView[] {
  return Object.values(state.runs).sort((a, b) => a.id.localeCompare(b.id));
}
