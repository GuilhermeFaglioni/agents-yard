import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { passo10 } from './i18n/passo10';

const tokens = readFileSync(
  resolve(import.meta.dir, '../../../packages/ui/src/styles/tokens.css'),
  'utf8',
);
const css = readFileSync(resolve(import.meta.dir, 'screen.css'), 'utf8');

const tokenOf = (body: string, name: string) =>
  new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body)?.[1] ?? '';
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
// dark = primeiro bloco com --ay-bg; light = o do tema claro
const dark =
  /:root\[data-theme="dark"\][^{]*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';
const light =
  /:root\[data-theme="light"\][^{]*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';

describe('A42 · tokens e CSS', () => {
  for (const [name, body] of [
    ['escuro', dark],
    ['claro', light],
  ] as const) {
    it(`A42: --ay-fg-subtle ≥ 4.5:1 sobre bg, surface e surface-2 no tema ${name}`, () => {
      const fg = tokenOf(body, '--ay-fg-subtle');
      for (const bg of ['--ay-bg', '--ay-surface', '--ay-surface-2'])
        expect(ratio(fg, tokenOf(body, bg))).toBeGreaterThanOrEqual(4.5);
    });
    it(`A42: --ay-danger ≥ 4.5:1 sobre bg, surface e surface-2 no tema ${name}`, () => {
      const fg = tokenOf(body, '--ay-danger');
      for (const bg of ['--ay-bg', '--ay-surface', '--ay-surface-2'])
        expect(ratio(fg, tokenOf(body, bg))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('A42: screen.css só usa tokens (nenhum hex solto, nenhum rgb literal)', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/rgba?\(/);
  });

  it('A42: bottom sheet no mobile ≤ 767px, barra que quebra linha, foco 2px e alvos ≥ 32px', () => {
    expect(css).toMatch(/@media \(max-width: 767px\)/);
    expect(css).toMatch(/\.ay-deskbar[^{]*\{[^}]*flex-wrap/s);
    expect(css).toMatch(/\.ay-sheet-modal|bottom sheet/i);
    expect(css).toMatch(/min-height:\s*32px/);
    expect(css).toMatch(/:focus-visible[^{]*\{[^}]*2px/s);
  });

  it('A42: no mobile o painel Tela entra no fluxo, abaixo da conversa (não cobre a tela)', () => {
    const mobile =
      /@media \(max-width: 767px\)\s*\{([\s\S]*)$/.exec(css)?.[1] ?? '';
    const rule =
      /\.ay-sidepanel:has\(\.ay-screen-wrap\)\s*\{([^}]*)\}/.exec(
        mobile,
      )?.[1] ?? '';
    expect(rule).toMatch(/position:\s*static/);
    expect(rule).not.toMatch(/position:\s*fixed/);
  });

  it('A42: a barra tem borda de perigo e texto --ay-fg', () => {
    expect(css).toMatch(/\.ay-deskbar\s*\{[^}]*color:\s*var\(--ay-fg\)/s);
    expect(css).toMatch(
      /\.ay-deskbar\s*\{[^}]*border-bottom:[^;]*var\(--ay-danger\)/s,
    );
  });

  it('A42: PT-BR e EN-US têm as mesmas chaves, sem valor vazio', () => {
    expect(Object.keys(passo10['en-US']).sort()).toEqual(
      Object.keys(passo10['pt-BR']).sort(),
    );
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo10[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
  });
});
