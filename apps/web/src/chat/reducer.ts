import {
  type ApprovalDTO,
  type AttachmentDTO,
  isMigrationConflict,
  isTaskEvent,
  isTeamEvent,
  type MessageAuthor,
  type MessageDTO,
  type QuestionDTO,
  type RunDTO,
  type ServerEvent,
  type StepDTO,
  type TaskDTO,
} from './types';

export type ChatMessage = MessageDTO & {
  status: 'sent' | 'sending' | 'failed';
};

export type RunView = RunDTO & { delta: string };

export type ChannelState = {
  messages: ChatMessage[];
  runs: Record<string, RunView>;
  /** Deltas que chegaram antes de o run ser conhecido, por runId. */
  pendingDeltas: Record<string, string>;
  /** Passos (tool_call/tool_result) por runId, ordenados por seq. */
  steps: Record<string, StepDTO[]>;
  approvals: Record<string, ApprovalDTO>;
  questions: Record<string, QuestionDTO>;
  /** Erro da última ação num cartão (aprovação/pergunta), por id. */
  cardErrors: Record<string, 'forbidden' | 'failed' | 'ruleLimit'>;
  /** Estado visual efêmero do avatar após terminar (3 s): `done` ou `blocked`, por runId. */
  flash: Record<string, 'done' | 'blocked'>;
  /** Tarefas do canal por id (cartão na conversa, passo 4). */
  tasks: Record<string, TaskDTO>;
};

export const emptyChannelState: ChannelState = {
  messages: [],
  runs: {},
  pendingDeltas: {},
  steps: {},
  approvals: {},
  questions: {},
  cardErrors: {},
  flash: {},
  tasks: {},
};

export type ChannelAction =
  | {
      type: 'loaded';
      messages: MessageDTO[];
      runs: RunDTO[];
      steps?: StepDTO[];
      approvals?: ApprovalDTO[];
      questions?: QuestionDTO[];
    }
  | { type: 'tasksLoaded'; tasks: TaskDTO[] }
  | {
      type: 'cardError';
      id: string;
      error: 'forbidden' | 'failed' | 'ruleLimit';
    }
  | { type: 'older'; messages: MessageDTO[] }
  | {
      type: 'optimistic';
      clientId: string;
      channelId: string;
      body: string;
      author: MessageAuthor;
      createdAt: string;
      attachments?: AttachmentDTO[];
    }
  | { type: 'sendFailed'; clientId: string }
  | { type: 'retry'; clientId: string }
  | { type: 'posted'; message: MessageDTO; runs: RunDTO[] }
  | { type: 'event'; event: ServerEvent }
  | { type: 'clearFlash'; runId: string };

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

const isWaiting = (status: RunDTO['status']) =>
  status === 'waiting_approval' ||
  status === 'waiting_input' ||
  status === 'waiting_agents' ||
  status === 'waiting_human';

const rank = (status: RunDTO['status']) =>
  status === 'queued'
    ? 0
    : status === 'running'
      ? 1
      : isWaiting(status)
        ? 2
        : 3;

/** Mescla passos por (runId, seq), ordenados por seq. */
function mergeSteps(
  current: Record<string, StepDTO[]>,
  incoming: StepDTO[],
): Record<string, StepDTO[]> {
  const next = { ...current };
  for (const st of incoming) {
    const list = next[st.runId] ?? [];
    if (list.some((x) => x.seq === st.seq)) continue;
    // Repetição do mesmo passo (retomada após aprovação): mesmo toolUseId, outro seq.
    if (
      st.toolUseId &&
      list.some((x) => x.kind === st.kind && x.toolUseId === st.toolUseId)
    )
      continue;
    next[st.runId] = [...list, st].sort((a, b) => a.seq - b.seq);
  }
  return next;
}

const resolvedApproval = (s: ApprovalDTO['status']) => s !== 'pending';
const resolvedQuestion = (s: QuestionDTO['status']) => s !== 'pending';

function mergeApprovals(
  current: Record<string, ApprovalDTO>,
  incoming: ApprovalDTO[],
) {
  const next = { ...current };
  for (const a of incoming) {
    const prev = next[a.id];
    if (prev && resolvedApproval(prev.status)) continue;
    next[a.id] = a;
  }
  return next;
}

function mergeQuestions(
  current: Record<string, QuestionDTO>,
  incoming: QuestionDTO[],
) {
  const next = { ...current };
  for (const q of incoming) {
    const prev = next[q.id];
    if (prev && resolvedQuestion(prev.status)) continue;
    next[q.id] = q;
  }
  return next;
}

type RunsPart = Pick<ChannelState, 'runs' | 'pendingDeltas'>;

/**
 * Status monotônico (queued < running < terminal). Única regressão aceita:
 * running → queued vindo de run.updated (retentativa, contrato §3), que limpa o delta.
 */
function putRun(part: RunsPart, run: RunDTO, retry = false): RunsPart {
  const prev = part.runs[run.id];
  const { [run.id]: pending, ...pendingDeltas } = part.pendingDeltas;
  const newer =
    prev?.updatedAt && run.updatedAt
      ? run.updatedAt.localeCompare(prev.updatedAt)
      : 0;
  // O servidor decide: evento mais antigo nunca vale; mais novo vale mesmo se "regride" (retentativa/retomada).
  if (prev && newer < 0) return part;
  if (prev && newer > 0)
    return {
      runs: {
        ...part.runs,
        [run.id]: {
          ...run,
          delta:
            run.status === 'queued' || isWaiting(run.status) ? '' : prev.delta,
        },
      },
      pendingDeltas: part.pendingDeltas,
    };
  if (!prev) {
    return {
      runs: { ...part.runs, [run.id]: { ...run, delta: pending ?? '' } },
      pendingDeltas,
    };
  }
  const resumed = isWaiting(prev.status) && rank(run.status) < 2;
  if (rank(prev.status) === 3 || rank(run.status) < rank(prev.status)) {
    const retried =
      (retry && prev.status === 'running' && run.status === 'queued') ||
      resumed;
    if (!retried) return part;
    return {
      runs: { ...part.runs, [run.id]: { ...run, delta: '' } },
      pendingDeltas: part.pendingDeltas,
    };
  }
  return {
    runs: {
      ...part.runs,
      [run.id]: { ...run, delta: isWaiting(run.status) ? '' : prev.delta },
    },
    pendingDeltas: part.pendingDeltas,
  };
}

const lastStepFailed = (steps: StepDTO[] | undefined) => {
  const results = (steps ?? []).filter((x) => x.kind === 'tool_result');
  return results[results.length - 1]?.ok === false;
};

/** putRun + o efeito visual de 3 s quando a execução acaba de terminar (nunca para a carga inicial). */
function applyRunEvent(state: ChannelState, run: RunDTO): ChannelState {
  const before = state.runs[run.id];
  const part = putRun(state, run, true);
  const after = part.runs[run.id];
  const next = { ...state, ...part };
  if (
    !after ||
    after === before ||
    rank(after.status) < 3 ||
    (before && rank(before.status) === 3)
  )
    return next;
  const bad = after.status === 'failed' || lastStepFailed(state.steps[run.id]);
  if (after.status === 'canceled') return next;
  return {
    ...next,
    flash: { ...state.flash, [run.id]: bad ? 'blocked' : 'done' },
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

/** O updatedAt mais novo vence; igual ou ausente, o evento recente substitui. */
function putTasks(
  current: Record<string, TaskDTO>,
  incoming: TaskDTO[],
): Record<string, TaskDTO> {
  const next = { ...current };
  for (const t of incoming) {
    const prev = next[t.id];
    if (prev && prev.updatedAt.localeCompare(t.updatedAt) > 0) continue;
    next[t.id] = t;
  }
  return next;
}

function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _drop, ...rest } = rec;
  return rest;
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
      // O GET devolve as execuções da página (fatia 06). Fallback: run conhecido que não veio
      // no GET mas cuja resposta (`runId`) veio é dado como concluído.
      for (const m of action.messages) {
        const r = m.runId ? part.runs[m.runId] : undefined;
        // run listado pelo GET está ativo agora: a mensagem pode ser a intermediária
        // de uma pausa (§3), não a final.
        if (r && rank(r.status) < 3 && !action.runs.some((x) => x.id === r.id))
          part = putRun(part, { ...r, status: 'done' });
      }
      return {
        ...state,
        ...part,
        messages,
        steps: mergeSteps(state.steps, action.steps ?? []),
        approvals: mergeApprovals(state.approvals, action.approvals ?? []),
        questions: mergeQuestions(state.questions, action.questions ?? []),
        // Cartão já resolvido não carrega erro antigo.
        cardErrors: Object.fromEntries(
          Object.entries(state.cardErrors).filter(
            ([id]) =>
              !(action.approvals ?? []).some(
                (a) => a.id === id && a.status !== 'pending',
              ) &&
              !(action.questions ?? []).some(
                (q) => q.id === id && q.status !== 'pending',
              ),
          ),
        ),
      };
    }
    case 'tasksLoaded':
      return { ...state, tasks: putTasks(state.tasks, action.tasks) };
    case 'cardError':
      return {
        ...state,
        cardErrors: { ...state.cardErrors, [action.id]: action.error },
      };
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
        ...(action.attachments?.length
          ? { attachments: action.attachments }
          : {}),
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
      return {
        ...state,
        ...part,
        messages: upsert(state.messages, action.message),
      };
    }
    case 'event': {
      const e = action.event;
      if (isTeamEvent(e) || isMigrationConflict(e)) return state; // vai para o cache da org, não para o canal
      if (isTaskEvent(e))
        // task.event só alimenta a linha do tempo (cache do painel); o cartão usa task.updated
        return e.type === 'task.updated'
          ? { ...state, tasks: putTasks(state.tasks, [e.task]) }
          : state;
      if (e.type === 'message.created') {
        const messages = upsert(state.messages, e.message);
        const r = e.message.runId ? state.runs[e.message.runId] : undefined;
        if (r && rank(r.status) < 3 && e.message.author.kind === 'agent')
          return {
            ...state,
            messages,
            runs: { ...state.runs, [r.id]: { ...r, delta: '' } },
          };
        return { ...state, messages };
      }
      if (e.type === 'run.step')
        return { ...state, steps: mergeSteps(state.steps, [e.step]) };
      if (e.type === 'approval.updated')
        return {
          ...state,
          approvals: mergeApprovals(state.approvals, [e.approval]),
          cardErrors: omit(state.cardErrors, e.approval.id),
        };
      if (e.type === 'question.updated')
        return {
          ...state,
          questions: mergeQuestions(state.questions, [e.question]),
          cardErrors: omit(state.cardErrors, e.question.id),
        };
      if (e.type === 'run.updated') return applyRunEvent(state, e.run);
      if (e.type !== 'run.delta') return state;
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
    case 'clearFlash': {
      if (!state.flash[action.runId]) return state;
      return { ...state, flash: omit(state.flash, action.runId) };
    }
  }
}
