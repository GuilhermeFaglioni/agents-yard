import type { ApprovalDTO } from '../chat/types';

const TITLE = /^Salvar regra para (.*?): ([\s\S]+)$/;

/**
 * Pedido criado pela ferramenta `add_rule` (R10): o título é "Salvar regra para <agente>: <texto>" e o texto
 * é exatamente o que será salvo. Usa `toolName` quando o servidor o envia; sem ele, reconhece pelo título.
 */
export function parseAddRule(
  approval: Pick<ApprovalDTO, 'title' | 'toolName'>,
): { agent: string; text: string } | null {
  if (approval.toolName && approval.toolName !== 'add_rule') return null;
  const m = TITLE.exec(approval.title);
  return m ? { agent: m[1] as string, text: m[2] as string } : null;
}
