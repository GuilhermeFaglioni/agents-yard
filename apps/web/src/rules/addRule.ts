import type { ApprovalDTO } from '../chat/types';

/**
 * Pedido criado pela ferramenta `add_rule` (R10): o servidor manda `toolName` e `addRule` com o texto exato
 * guardado no pedido. O cartão só se baseia nesses campos; o título é só texto de exibição (nome de agente
 * com ":" tornaria qualquer parse de título ambíguo, e outra ferramenta poderia imitá-lo).
 */
export function parseAddRule(
  approval: Pick<ApprovalDTO, 'toolName' | 'addRule'>,
): { agent: string; text: string } | null {
  if (approval.toolName !== 'add_rule' || !approval.addRule) return null;
  return { agent: approval.addRule.agentName, text: approval.addRule.text };
}
