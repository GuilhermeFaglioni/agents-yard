import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_WHATSAPP_SEND_LIMITS,
  isSensitiveWhatsappText,
  whatsappSendPolicy,
  whatsappTypingDelayMs,
} from './policy';

// WhatsApp · fatia 2 · A4 (R2, R3, R10): política de envio de agente.
const base = {
  conversation: {
    agentAccess: 'auto' as const,
    ownerKind: 'agent' as const,
    ownerAgentId: 'a1',
    isGroup: false,
  },
  agentId: 'a1',
  hasPriorOutgoing: true,
  text: 'Combinado, te vejo amanhã às 10h.',
  usage: { lastMinute: 0, lastDay: 0 },
  limits: DEFAULT_WHATSAPP_SEND_LIMITS,
};

describe('whatsappSendPolicy', () => {
  it('A4: conversa do agente com acesso automático envia direto', () => {
    expect(whatsappSendPolicy(base)).toEqual({ decision: 'allow' });
  });

  it('A4: fora da lista permitida e conversa privada são recusadas', () => {
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: { ...base.conversation, agentAccess: 'none' },
      }),
    ).toEqual({ decision: 'deny', code: 'not_allowed' });
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: { ...base.conversation, isPrivate: true },
      }),
    ).toEqual({ decision: 'deny', code: 'private' });
  });

  it('A3: limite por minuto ou por dia recusa', () => {
    expect(
      whatsappSendPolicy({ ...base, usage: { lastMinute: 6, lastDay: 6 } }),
    ).toEqual({ decision: 'deny', code: 'rate_limited' });
    expect(
      whatsappSendPolicy({ ...base, usage: { lastMinute: 0, lastDay: 200 } }),
    ).toEqual({ decision: 'deny', code: 'rate_limited' });
  });

  it('A10: no automático a primeira resposta sai direto; assunto sensível continua pedindo', () => {
    const first = { ...base, hasPriorOutgoing: false };
    expect(whatsappSendPolicy(first)).toEqual({ decision: 'allow' });
    expect(
      whatsappSendPolicy({ ...first, text: 'Te mando o pix' }),
    ).toMatchObject({ decision: 'ask', code: 'sensitive' });
    // automático, mas de outro agente: não foi este que o dono liberou
    expect(whatsappSendPolicy({ ...first, agentId: 'a2' })).toMatchObject({
      decision: 'ask',
      code: 'first_contact',
    });
  });

  it('A4: primeiro contato, grupo e assunto sensível pedem aprovação', () => {
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: { ...base.conversation, agentAccess: 'approval' },
        hasPriorOutgoing: false,
      }),
    ).toEqual({
      decision: 'ask',
      code: 'first_contact',
      risk: 'high',
    });
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: { ...base.conversation, isGroup: true },
      }),
    ).toMatchObject({ decision: 'ask', code: 'group' });
    expect(
      whatsappSendPolicy({ ...base, text: 'Me manda o Pix que eu confirmo' }),
    ).toEqual({ decision: 'ask', code: 'sensitive', risk: 'high' });
  });

  it('A4: acesso com aprovação, ou conversa de outro dono, pede aprovação', () => {
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: { ...base.conversation, agentAccess: 'approval' },
      }),
    ).toMatchObject({ decision: 'ask', code: 'approval' });
    expect(
      whatsappSendPolicy({
        ...base,
        conversation: {
          ...base.conversation,
          ownerKind: 'me',
          ownerAgentId: null,
        },
      }),
    ).toMatchObject({ decision: 'ask', code: 'approval' });
    expect(whatsappSendPolicy({ ...base, agentId: 'a2' })).toMatchObject({
      decision: 'ask',
      code: 'approval',
    });
  });

  it('R10: detector de assunto sensível não acusa conversa comum', () => {
    expect(isSensitiveWhatsappText('Bom dia! Tudo certo para sábado?')).toBe(
      false,
    );
    expect(isSensitiveWhatsappText('Qual sua senha do wifi?')).toBe(true);
    expect(isSensitiveWhatsappText('Vou pagar amanhã')).toBe(true);
  });

  it('R6: atraso de digitação fica entre 1 e 8 s', () => {
    expect(whatsappTypingDelayMs('oi')).toBe(1000);
    expect(whatsappTypingDelayMs('a'.repeat(100))).toBe(4000);
    expect(whatsappTypingDelayMs('a'.repeat(1000))).toBe(8000);
  });
});
