import { describe, expect, it } from 'bun:test';
import { passo8 } from '../i18n/passo8';

describe('i18n do passo 8', () => {
  it('PT-BR e EN-US têm exatamente as mesmas chaves, sem valor vazio', () => {
    const pt = Object.keys(passo8['pt-BR']).sort();
    const en = Object.keys(passo8['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo8[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
  });
  it('o texto de CLI nunca diz que a credencial entra no ambiente do Bash', () => {
    for (const lang of ['pt-BR', 'en-US'] as const) {
      const text = JSON.stringify(passo8[lang]);
      expect(text).not.toMatch(/ambiente do Bash dos agentes/i);
      expect(text).not.toMatch(/into the Bash environment/i);
    }
  });
});
