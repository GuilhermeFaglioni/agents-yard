import { describe, expect, it } from 'bun:test';
import { classifyWhatsappAttention } from './attention';

// WhatsApp · fatia 3 · A1 (R4): classificador barato de mensagens que precisam do dono.
describe('classifyWhatsappAttention', () => {
  it('A1: pergunta direta', () => {
    expect(classifyWhatsappAttention('Você vem no sábado?')).toEqual([
      'question',
    ]);
    expect(
      classifyWhatsappAttention('Consegue me ligar depois, por favor'),
    ).toEqual(['question']);
  });
  it('A1: reclamação, prazo e orçamento', () => {
    expect(
      classifyWhatsappAttention('O pedido chegou quebrado, que absurdo'),
    ).toEqual(['complaint']);
    expect(
      classifyWhatsappAttention('Preciso disso até amanhã, é urgente'),
    ).toEqual(['deadline']);
    expect(
      classifyWhatsappAttention('Pode me mandar um orçamento? Quanto custa?'),
    ).toEqual(['question', 'quote']);
  });
  it('A1: conversa comum não é marcada', () => {
    for (const text of [
      'Bom dia!',
      'ok',
      'Valeu, até mais',
      'kkkk',
      'Cheguei em casa',
    ])
      expect(classifyWhatsappAttention(text)).toEqual([]);
  });
});
