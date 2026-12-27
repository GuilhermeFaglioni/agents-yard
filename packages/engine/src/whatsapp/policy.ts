/**
 * WhatsApp · fatia 2 (docs/specs/whatsapp/02-envio-e-agente.md, R2, R3 e R10). Política pura de
 * envio de agente: decide se a mensagem sai direto, pede aprovação ou é recusada.
 */
export type WhatsappAgentAccess = 'none' | 'approval' | 'auto';
export type WhatsappOwnerKind = 'none' | 'me' | 'agent';

export type WhatsappSendLimits = { perMinute: number; perDay: number };
export const DEFAULT_WHATSAPP_SEND_LIMITS: WhatsappSendLimits = {
  perMinute: 6,
  perDay: 200,
};

export type WhatsappSendDecision =
  | { decision: 'deny'; code: 'not_allowed' | 'private' | 'rate_limited' }
  | {
      decision: 'ask';
      code: 'group' | 'first_contact' | 'sensitive' | 'approval';
      risk: 'medium' | 'high';
    }
  | { decision: 'allow' };

/** Assuntos que nunca saem sem o dono ver (R10.5). Barato de propósito: na dúvida, pede aprovação. */
const SENSITIVE =
  /\b(pix|pagamento|pagar|paguei|boleto|transfer[eê]ncia|transferir|dep[oó]sito|cart[aã]o|cr[eé]dito|d[ií]vida|empr[eé]stimo|dinheiro|reais|r\$|senha|c[oó]digo de (verifica[cç][aã]o|acesso|seguran[cç]a)|cpf|rg|documento|endere[cç]o|contrato|assinatura|assinar|advogad[oa]|processo|jur[ií]dic[oa]|m[eé]dic[oa]|exame|diagn[oó]stico|rem[eé]dio|sa[uú]de|hospital|password|payment|bank|contract|lawyer|address)\b/iu;

export function isSensitiveWhatsappText(text: string) {
  return SENSITIVE.test(text.normalize('NFC'));
}

export function whatsappSendPolicy(input: {
  conversation: {
    agentAccess: WhatsappAgentAccess;
    ownerKind: WhatsappOwnerKind;
    ownerAgentId: string | null;
    isGroup: boolean;
    isPrivate?: boolean;
  };
  agentId: string;
  /** Já existe alguma mensagem nossa nesta conversa (enviada pelo celular ou pela fila). */
  hasPriorOutgoing: boolean;
  text: string;
  usage: { lastMinute: number; lastDay: number };
  limits: WhatsappSendLimits;
}): WhatsappSendDecision {
  const { conversation } = input;
  if (conversation.isPrivate) return { decision: 'deny', code: 'private' };
  if (conversation.agentAccess === 'none')
    return { decision: 'deny', code: 'not_allowed' };
  if (
    input.usage.lastMinute >= input.limits.perMinute ||
    input.usage.lastDay >= input.limits.perDay
  )
    return { decision: 'deny', code: 'rate_limited' };
  if (conversation.isGroup)
    return { decision: 'ask', code: 'group', risk: 'medium' };
  // Automático nesta conversa e para este agente: o dono já liberou o contato, mesmo na primeira resposta.
  const released =
    conversation.agentAccess === 'auto' &&
    conversation.ownerKind === 'agent' &&
    conversation.ownerAgentId === input.agentId;
  if (!input.hasPriorOutgoing && !released)
    return { decision: 'ask', code: 'first_contact', risk: 'high' };
  if (isSensitiveWhatsappText(input.text))
    return { decision: 'ask', code: 'sensitive', risk: 'high' };
  if (!released) return { decision: 'ask', code: 'approval', risk: 'medium' };
  return { decision: 'allow' };
}

/** R6: atraso de digitação, 40 ms por caractere entre 1 e 8 s. */
export function whatsappTypingDelayMs(text: string) {
  return Math.min(8000, Math.max(1000, Array.from(text).length * 40));
}
