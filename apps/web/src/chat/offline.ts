import type { ChannelAgent } from './api';
import type { ChannelState } from './reducer';

/**
 * Agentes "offline" (wireframe 05 §7): a execução mais recente do agente falhou com `machine_offline`.
 * Não há presença de máquina no cliente; esta é a única fonte confiável. Ordem = ordem de chegada no estado.
 */
export function offlineAgents(
  state: Pick<ChannelState, 'runs'>,
  agents: ChannelAgent[],
): ChannelAgent[] {
  const latest = new Map<string, { failedOffline: boolean }>();
  for (const run of Object.values(state.runs))
    latest.set(run.agentId, {
      failedOffline:
        run.status === 'failed' && run.errorCode === 'machine_offline',
    });
  return agents.filter((a) => latest.get(a.id)?.failedOffline);
}
