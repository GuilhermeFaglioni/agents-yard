import type { QueryClient } from '@tanstack/react-query';
import type { RuleEvent } from '../chat/types';

export const agentRulesKey = (orgId: string, agentId: string) =>
  ['agentRules', orgId, agentId] as const;

/** `agent.rule.updated`: revalida só as regras do agente citado. */
export function applyRuleEvent(
  qc: QueryClient,
  orgId: string,
  event: RuleEvent,
): void {
  void qc.invalidateQueries({
    queryKey: agentRulesKey(orgId, event.agentId),
  });
}
