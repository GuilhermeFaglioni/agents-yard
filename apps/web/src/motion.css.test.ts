// Passo 12 · 08 (GUI-23): sistema de motion. Testes estáticos sobre o CSS real.
import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const webDir = import.meta.dir;
const uiDir = `${import.meta.dir}/../../../packages/ui/src/styles`;
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const files = [
  ...readdirSync(webDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => `${webDir}/${f}`),
  ...readdirSync(uiDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => `${uiDir}/${f}`),
];
const read = (p: string) => strip(readFileSync(p, 'utf8'));
const tokens = read(`${uiDir}/tokens.css`);
const shell = read(`${webDir}/shell.css`);
const pages = read(`${webDir}/pages.css`);
const settings = read(`${webDir}/settings.css`);

type Decl = { file: string; prop: string; value: string };
const decls = (prop: RegExp): Decl[] =>
  files.flatMap((file) => {
    const out: Decl[] = [];
    const re = new RegExp(
      `(^|[\\s;{])(${prop.source})\\s*:\\s*([^;{}]+);`,
      'g',
    );
    for (const m of read(file).matchAll(re)) {
      out.push({
        file: file.split('/').pop() ?? file,
        prop: m[2] ?? '',
        value: (m[m.length - 1] ?? '').replace(/\s+/g, ' ').trim(),
      });
    }
    return out;
  });
// duração literal acima de 0,01 ms (0s de atraso e as regras de movimento reduzido não contam)
const hasLiteral = (v: string) =>
  [...v.matchAll(/(?:^|[\s,(])(\d*\.?\d+)(ms|s)\b/g)].some(
    (m) => Number.parseFloat(m[1] ?? '0') * (m[2] === 's' ? 1000 : 1) > 0.01,
  );
const ms = (v: string) =>
  v.endsWith('ms') ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
const rootBlock = tokens.match(/:root\s*{([\s\S]*?)\n}/)?.[1] ?? '';
const reduced =
  tokens.match(
    /@media \(prefers-reduced-motion: reduce\)\s*{([\s\S]*?)\n}/,
  )?.[1] ?? '';

describe('passo 12 · 08: sistema de motion', () => {
  it('A1: tokens de duração ≤ 300 ms e curvas definidas', () => {
    for (const name of [
      'fast',
      '',
      'slow',
      'enter',
      'exit',
      'page',
      'panel',
      'rail',
    ]) {
      const tok = `--ay-dur${name ? `-${name}` : ''}`;
      const v = rootBlock.match(new RegExp(`${tok}:\\s*([^;]+);`))?.[1]?.trim();
      expect(v, tok).toBeDefined();
      expect(ms(v ?? '999s'), tok).toBeLessThanOrEqual(300);
    }
    for (const ease of [
      '--ay-ease',
      '--ay-ease-out',
      '--ay-ease-in',
      '--ay-ease-in-out',
    ]) {
      expect(rootBlock).toMatch(new RegExp(`${ease}:\\s*cubic-bezier`));
    }
  });

  it('A2: transições e animações finitas só com tokens de duração', () => {
    const bad = [
      ...decls(/transition(-duration)?/),
      ...decls(/animation(-duration)?/).filter(
        (d) => !/\binfinite\b/.test(d.value),
      ),
    ].filter((d) => hasLiteral(d.value));
    expect(bad).toEqual([]);
  });

  it('A3: nenhuma transition: all', () => {
    const all = decls(/transition(-property)?/).filter((d) =>
      /(^|[\s,])all\b/.test(d.value),
    );
    expect(all).toEqual([]);
  });

  it('A4: movimento reduzido zera tokens, animações e transições', () => {
    for (const tok of rootBlock.matchAll(/(--ay-dur[\w-]*):/g)) {
      expect(reduced, tok[1]).toMatch(new RegExp(`${tok[1]}:\\s*0m?s`));
    }
    expect(reduced).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(reduced).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });

  it('A5: lista longa: só a última mensagem anima; cartões a partir do 13º não animam', () => {
    expect(shell).toMatch(
      /\.ay-col > \.ay-msg:last-of-type\s*{[^}]*animation:\s*ay-msg-in/,
    );
    const msg = shell.match(/\n\.ay-msg\s*{([^}]*)}/)?.[1] ?? '';
    expect(msg).not.toMatch(/animation/);
    expect(pages).toMatch(
      /\.ay-tk:nth-child\(n \+ 13\)\s*{[^}]*animation:\s*none/,
    );
    expect(pages).toMatch(
      /\.ay-ac-wrap:nth-child\(n \+ 13\) \.ay-ac\s*{[^}]*animation:\s*none/,
    );
  });

  it('A7: a barra de progresso acompanha a mudança de valor', () => {
    const bar = shell.match(/\n\.ay-bar i\s*{([^}]*)}/)?.[1] ?? '';
    expect(bar).toMatch(/transition:\s*width var\(--ay-dur-slow\)/);
    expect(bar).toMatch(/animation:\s*ay-fill var\(--ay-dur-slow\)/);
  });

  it('A8: caixa de seleção e opção confirmam a marcação; interruptor com token', () => {
    expect(pages).toMatch(
      /\.ay-chk input:checked\s*{[^}]*animation:\s*ay-check var\(--ay-dur\)/,
    );
    expect(settings).toMatch(
      /\.ay-rd input:checked\s*{[^}]*animation:\s*ay-check var\(--ay-dur\)/,
    );
    expect(shell).toMatch(/@keyframes ay-check/);
    const sw = [...shell.matchAll(/\.ay-switch::after\s*{([^}]*)}/g)]
      .map((m) => m[1])
      .join('');
    expect(sw).toMatch(/transition:[^;]*var\(--ay-dur/);
  });

  it('A9: docs/design/motion.md documenta tokens, exceções, medição e divergências', () => {
    const doc = `${import.meta.dir}/../../../docs/design/motion.md`;
    expect(existsSync(doc)).toBe(true);
    const text = readFileSync(doc, 'utf8');
    for (const part of [
      '--ay-dur-exit',
      'prefers-reduced-motion',
      '## Exceções',
      '## Medição',
      '## Divergências',
    ]) {
      expect(text).toContain(part);
    }
  });
});
