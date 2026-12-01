import type { AgentDTO, RunDTO, ServerEvent } from '../chat/types';

/** Ponto de estado do agente na lateral (README §4): trabalhando pulsa, aguardando âmbar, resto neutro. */
export type Dot = 'work' | 'wait' | 'idle' | 'off';
export type Presence = { dot: Dot; waiting: number };

const ACTIVE = new Set(['queued', 'running']);
const WAITING = new Set([
  'waiting_approval',
  'waiting_input',
  'waiting_agents',
  'waiting_human',
]);

/** Execuções abertas por id (só `run.updated` interessa). Terminais saem do mapa. */
export function trackRuns(
  runs: Record<string, RunDTO>,
  event: ServerEvent,
): Record<string, RunDTO> {
  if (event.type !== 'run.updated') return runs;
  const { run } = event;
  if (!ACTIVE.has(run.status) && !WAITING.has(run.status)) {
    if (!(run.id in runs)) return runs;
    const { [run.id]: _gone, ...rest } = runs;
    return rest;
  }
  return { ...runs, [run.id]: run };
}

/** Por agente: aguardando o humano (aprovação/pergunta) vence trabalhando; `waiting` conta as pendências. */
export function presenceByAgent(
  runs: Record<string, RunDTO>,
): Record<string, Presence> {
  const out: Record<string, Presence> = {};
  for (const r of Object.values(runs)) {
    const cur = out[r.agentId] ?? { dot: 'idle', waiting: 0 };
    if (r.status === 'waiting_approval' || r.status === 'waiting_input') {
      cur.waiting += 1;
      cur.dot = 'wait';
    } else if (
      cur.dot !== 'wait' &&
      (ACTIVE.has(r.status) || WAITING.has(r.status))
    )
      cur.dot = 'work';
    out[r.agentId] = cur;
  }
  return out;
}

/**
 * Estado da lateral (R4): `AgentDTO.activity` (snapshot + `agent.activity`) dá o ponto; as execuções ao vivo
 * aguardando o humano refinam a contagem de pendências. `waiting` sem execução conhecida vale 1.
 */
export function presenceFromAgents(
  agents: AgentDTO[],
  runs: Record<string, RunDTO>,
): Record<string, Presence> {
  const live = presenceByAgent(runs);
  const out: Record<string, Presence> = {};
  for (const a of agents) {
    const waiting = live[a.id]?.waiting ?? 0;
    const state = a.activity.state;
    if (state === 'waiting' || waiting > 0)
      out[a.id] = { dot: 'wait', waiting: Math.max(waiting, 1) };
    else
      out[a.id] = {
        dot:
          state === 'working' || live[a.id]?.dot === 'work'
            ? 'work'
            : state === 'offline'
              ? 'off'
              : 'idle',
        waiting: 0,
      };
  }
  return out;
}
