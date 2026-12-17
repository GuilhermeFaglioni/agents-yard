import type { AgentState } from '@agents-yard/ui';
import type { AgentActivity } from './types';

/** GUI-24: o que o agente está fazendo agora, como a pessoa vê. */
export type LiveState =
  | 'idle'
  | 'queued'
  | 'thinking'
  | 'typing'
  | 'tool'
  | 'approval'
  | 'question'
  | 'agents'
  | 'blocked'
  | 'offline';

/** Onde está o pedido de ajuda de um agente bloqueado. */
export type HelpTarget =
  | { kind: 'task'; id: string }
  | { kind: 'channel'; id: string };

export type Live = {
  state: LiveState;
  /** Estado do desenho do avatar (`@agents-yard/ui`). */
  avatar: AgentState;
  tool?: string;
  help?: HelpTarget;
  /** Servidor anterior à GUI-24 (sem `detail`): telas mantêm os rótulos antigos. */
  legacy?: boolean;
};

const AVATAR: Record<LiveState, AgentState> = {
  idle: 'idle',
  queued: 'typing',
  thinking: 'typing',
  typing: 'typing',
  agents: 'typing',
  tool: 'running',
  approval: 'waiting',
  question: 'waiting',
  blocked: 'blocked',
  offline: 'paused',
};

function stateOf(activity: AgentActivity): LiveState {
  if (activity.detail) return activity.detail;
  // servidor anterior à GUI-24: só o estado grosso
  if (activity.state === 'working') return 'thinking';
  if (activity.state === 'waiting') return 'approval';
  return activity.state;
}

/**
 * Estado vivo a partir de `AgentDTO.activity` (snapshot + `agent.activity`). `typing` vem dos deltas do
 * canal aberto: fora do canal o agente aparece pensando.
 */
export function liveStateOf(
  activity: AgentActivity,
  opts: { typing?: boolean } = {},
): Live {
  let state = stateOf(activity);
  if (opts.typing && (state === 'thinking' || state === 'tool'))
    state = 'typing';
  const live: Live = { state, avatar: AVATAR[state] };
  if (
    !activity.detail &&
    (activity.state === 'working' || activity.state === 'waiting')
  )
    live.legacy = true;
  if (state === 'tool' && activity.tool) live.tool = activity.tool;
  if (state === 'blocked') {
    if (activity.taskId) live.help = { kind: 'task', id: activity.taskId };
    else if (activity.channelId)
      live.help = { kind: 'channel', id: activity.channelId };
  }
  return live;
}

type Translate = (key: string, opts: Record<string, string>) => string;

/** Rótulo legível (não depende de cor) do estado vivo. */
export function liveLabel(t: Translate, live: Live): string {
  if (live.state === 'tool')
    return live.tool
      ? t('live_tool', { tool: live.tool })
      : t('live_toolAny', {});
  return t(`live_${live.state}`, {});
}

/** Ponto da lateral e dos cabeçalhos: cada valor tem forma própria no CSS (`.ay-st.<dot>`). */
export type LiveDot = 'idle' | 'work' | 'wait' | 'block' | 'off';

export function liveDot(live: Live): LiveDot {
  switch (live.state) {
    case 'idle':
      return 'idle';
    case 'offline':
      return 'off';
    case 'blocked':
      return 'block';
    case 'approval':
    case 'question':
      return 'wait';
    default:
      return 'work';
  }
}

/** Endereço do pedido de ajuda: a tarefa (com o `blocker.needs`) ou o canal da run. */
export function helpHref(help: HelpTarget | undefined): string | undefined {
  if (!help) return undefined;
  return help.kind === 'task'
    ? `/tasks?task=${encodeURIComponent(help.id)}`
    : `/channels/${encodeURIComponent(help.id)}`;
}
