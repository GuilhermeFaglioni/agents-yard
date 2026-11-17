import type { AgentState } from '@agents-yard/ui';
import type { ChannelAgent } from './api';
import type { ChannelState, ChatMessage, RunView } from './reducer';
import { agentStateFor, runErrorText } from './runState';

export type ListRow = {
  /** Estável entre a linha em formação e a mensagem final (mesmo nó no DOM). */
  key: string;
  message: ChatMessage;
  /** Estado do avatar (R7); só faz sentido para autor agente. */
  avatarState: AgentState;
  /** Texto acessível do estado (nunca visível como linha). */
  ariaLabel?: string;
  /** Linha ainda em formação (sem mensagem final). */
  live: boolean;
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
  const finalRunIds = new Set(
    state.messages.flatMap((m) => (m.runId ? [m.runId] : [])),
  );
  const liveRuns = Object.values(state.runs)
    .filter((r) => !finalRunIds.has(r.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  const byTrigger = new Map<string, RunView[]>();
  for (const r of liveRuns)
    byTrigger.set(r.triggerMessageId, [
      ...(byTrigger.get(r.triggerMessageId) ?? []),
      r,
    ]);
  const ids = new Set(state.messages.map((m) => m.id));

  const liveRow = (run: RunView, anchor: ChatMessage | undefined): ListRow => {
    const agent = agents.find((a) => a.id === run.agentId);
    const { state: avatarState, queued } = agentStateFor(
      run.status,
      run.delta.length > 0,
    );
    const body =
      run.status === 'failed' || run.status === 'canceled'
        ? run.delta ||
          runErrorText(
            run.status === 'failed' ? run.errorCode : 'canceled',
            lang,
          )
        : run.delta;
    return {
      key: `run:${run.id}`,
      live: true,
      avatarState,
      ariaLabel: queued ? 'queued' : run.status,
      message: {
        id: `run-${run.id}`,
        channelId: run.channelId,
        body,
        hop: 0,
        createdAt:
          (anchor ?? state.messages[state.messages.length - 1])?.createdAt ??
          new Date().toISOString(),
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
    rows.push({
      key: m.runId ? `run:${m.runId}` : (m.clientId ?? m.id),
      live: false,
      message: m,
      avatarState: run?.status === 'done' ? 'done' : 'idle',
    });
    for (const r of byTrigger.get(m.id) ?? []) rows.push(liveRow(r, m));
  }
  for (const r of liveRuns)
    if (!ids.has(r.triggerMessageId)) rows.push(liveRow(r, undefined));
  return rows;
}
