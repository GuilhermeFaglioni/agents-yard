import { describe, expect, it } from 'bun:test';
import { passo9routines } from './passo9routines';
import { passo9timezone } from './passo9timezone';

describe('i18n das rotinas (passo 9 · 04)', () => {
  it('PT-BR e EN-US têm as mesmas chaves, sem valor vazio', () => {
    const pt = Object.keys(passo9routines['pt-BR']).sort();
    const en = Object.keys(passo9routines['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo9routines[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
  });

  it('fuso horário: PT-BR e EN-US com as mesmas chaves, sem valor vazio', () => {
    expect(Object.keys(passo9timezone['en-US']).sort()).toEqual(
      Object.keys(passo9timezone['pt-BR']).sort(),
    );
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const v of Object.values(passo9timezone[lang]))
        expect(v.length).toBeGreaterThan(0);
  });
});
