import type { QueryClient } from '@tanstack/react-query';
import type { GoalEvent } from '../chat/types';

export const agentGoalsKey = (orgId: string, agentId: string) =>
  ['agentGoals', orgId, agentId] as const;

/** GUI-29 · `agent.goal.updated`: revalida só os objetivos do agente citado. */
export function applyGoalEvent(
  qc: QueryClient,
  orgId: string,
  event: GoalEvent,
): void {
  void qc.invalidateQueries({
    queryKey: agentGoalsKey(orgId, event.agentId),
  });
}
