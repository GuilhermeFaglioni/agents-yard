import type { AgentState } from '@agents-yard/ui';
import type { ChannelAgent } from './api';
import type { ChannelState, ChatMessage, RunView } from './reducer';
import { agentStateFor, runErrorText } from './runState';
import type { ApprovalDTO, QuestionDTO, StepDTO } from './types';

const statusKeyFor = (s: AgentState): string | undefined =>
  (
    ({
      running: 'agentRunning',
      typing: 'agentTyping',
      done: 'agentDone',
      waiting: 'agentWaiting',
      paused: 'agentCanceled',
      blocked: 'agentFailed',
    }) as Partial<Record<AgentState, string>>
  )[s];

export type ListRow = {
  /** Estável entre a linha em formação e a mensagem final (mesmo nó no DOM). */
  key: string;
  message: ChatMessage;
  /** Estado do avatar (R7); só faz sentido para autor agente. */
  avatarState: AgentState;
  /** Chave i18n do estado acessível do avatar (nunca visível como linha). */
  statusKey?: string | undefined;
  /** Erro legível (failed/canceled), mostrado no corpo com role="alert". */
  errorText?: string | undefined;
  /** Linha ainda em formação (sem mensagem final). */
  live: boolean;
  /** Execução da linha (viva ou final); passos e cartões só vão nela (R3–R5). */
  runId?: string | undefined;
  runStatus?: RunView['status'] | undefined;
  steps: StepDTO[];
  approvals: ApprovalDTO[];
  questions: QuestionDTO[];
};

/**
 * Monta as linhas da lista (R6): cada execução é UMA linha do agente — a parcial
 * enquanto ativa, a mensagem final depois (mesma `key`), nunca as duas.
 */
export function buildRows(
  state: ChannelState,
  agents: ChannelAgent[],
  lang: 'pt-BR' | 'en-US',
): ListRow[] {
  const runMessages = new Map<string, ChatMessage[]>();
  for (const m of state.messages)
    if (m.runId)
      runMessages.set(m.runId, [...(runMessages.get(m.runId) ?? []), m]);
  const lastOf = (runId: string) => {
    const list = runMessages.get(runId);
    return list?.[list.length - 1];
  };
  /** Terminal sem linha viva: a última mensagem assume `run:<id>` (R1). */
  const needsLive = (r: RunView) =>
    !runMessages.has(r.id) || r.status !== 'done';
  const liveRuns = Object.values(state.runs)
    .filter(needsLive)
    .sort((a, b) => a.id.localeCompare(b.id));
  // A linha viva vem depois da última mensagem da execução, ou do gatilho.
  const anchored = new Map<string, RunView[]>();
  for (const r of liveRuns) {
    const anchor = lastOf(r.id)?.id ?? r.triggerMessageId;
    anchored.set(anchor, [...(anchored.get(anchor) ?? []), r]);
  }
  const ids = new Set(state.messages.map((m) => m.id));

  const extras = (runId: string | undefined) => ({
    steps: runId ? (state.steps[runId] ?? []) : [],
    approvals: runId
      ? Object.values(state.approvals)
          .filter((a) => a.runId === runId)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [],
    questions: runId
      ? Object.values(state.questions)
          .filter((q) => q.runId === runId)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [],
  });

  const liveRow = (run: RunView, anchor: ChatMessage | undefined): ListRow => {
    const agent = agents.find((a) => a.id === run.agentId);
    const { state: avatarState, queued } = agentStateFor(
      run.status,
      run.delta.length > 0,
    );
    const errorText =
      run.status === 'failed'
        ? runErrorText(run.errorCode, lang)
        : run.status === 'canceled'
          ? runErrorText('canceled', lang)
          : undefined;
    return {
      key: `run:${run.id}`,
      live: true,
      runId: run.id,
      runStatus: run.status,
      ...extras(run.id),
      avatarState,
      statusKey: queued ? 'queued' : statusKeyFor(avatarState),
      errorText,
      message: {
        id: `run-${run.id}`,
        channelId: run.channelId,
        body: run.delta,
        hop: 0,
        createdAt:
          (anchor ?? state.messages[state.messages.length - 1])?.createdAt ??
          '',
        clientId: null,
        author: {
          kind: 'agent',
          id: run.agentId,
          name: agent?.name ?? '…',
          handle: agent?.handle ?? '',
          avatar: agent?.avatar ?? null,
        },
        runId: run.id,
        status: 'sent',
      },
    };
  };

  const rows: ListRow[] = [];
  for (const m of state.messages) {
    const run = m.runId ? state.runs[m.runId] : undefined;
    const isFinal =
      m.runId !== null &&
      lastOf(m.runId)?.id === m.id &&
      !(run && needsLive(run));
    rows.push({
      key: isFinal ? `run:${m.runId}` : (m.clientId ?? m.id),
      live: false,
      message: m,
      runId: isFinal ? (m.runId ?? undefined) : undefined,
      runStatus: isFinal ? run?.status : undefined,
      ...extras(isFinal ? (m.runId ?? undefined) : undefined),
      avatarState: isFinal && run?.status === 'done' ? 'done' : 'idle',
      statusKey: isFinal && run?.status === 'done' ? 'agentDone' : undefined,
    });
    for (const r of anchored.get(m.id) ?? []) rows.push(liveRow(r, m));
  }
  for (const r of liveRuns) {
    const anchor = lastOf(r.id)?.id ?? r.triggerMessageId;
    if (!ids.has(anchor)) rows.push(liveRow(r, undefined));
  }
  return rows;
}
