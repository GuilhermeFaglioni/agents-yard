import { describe, expect, it } from 'bun:test';
import { passo12onboarding } from './passo12onboarding';

describe('i18n da GUI-27 (onboarding e templates)', () => {
  it('A12: PT-BR e EN-US têm as mesmas chaves e nenhum valor vazio', () => {
    const pt = Object.keys(passo12onboarding['pt-BR']).sort();
    const en = Object.keys(passo12onboarding['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo12onboarding[lang]))
        expect([k, typeof v === 'string' && v.trim().length > 0]).toEqual([
          k,
          true,
        ]);
  });
});
