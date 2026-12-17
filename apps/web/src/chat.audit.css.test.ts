import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import i18n from './i18n';

/** Lê o CSS sem comentários (eles grudariam no seletor seguinte). */
const read = (f: string) =>
  readFileSync(`${import.meta.dir}/${f}`, 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
const chat = read('chat.css');
const shell = read('shell.css');
const both = `${chat}\n${shell}`;

/** Corpo de cada regra `sel { … }` (seletor exato, sem combinadores extras). */
const rules = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
  return [
    ...css.matchAll(new RegExp(`(?:^|[}\\s,])${esc}\\s*\\{([^}]*)\\}`, 'g')),
  ].map((m) => m[1] ?? '');
};
/** Blocos `@media (max-width: 767px) { … }` (chaves balanceadas). */
const mobileBlocks = (css: string) => {
  const out: string[] = [];
  let i = css.indexOf('@media (max-width: 767px)');
  while (i >= 0) {
    const start = css.indexOf('{', i);
    let depth = 0;
    let j = start;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    out.push(css.slice(start + 1, j));
    i = css.indexOf('@media (max-width: 767px)', j);
  }
  return out.join('\n');
};
const mobile = mobileBlocks(both);
const ruleWith = (css: string, sel: string) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === sel))
    .map((m) => m[2] ?? '')
    .join('\n');

describe('passo 12 · 07: CSS e textos da auditoria do chat', () => {
  it('A1: no celular o título do canal encolhe com reticências e a pilha/contagem somem', () => {
    const h2 = ruleWith(mobile, '.ay-chead h2');
    expect(h2).toMatch(/min-width:\s*0/);
    expect(h2).toMatch(/text-overflow:\s*ellipsis/);
    expect(ruleWith(mobile, '.ay-chead .ay-stack')).toMatch(/display:\s*none/);
    expect(ruleWith(mobile, '.ay-chead .ay-members')).toMatch(
      /display:\s*none/,
    );
  });

  it('A7: sem animação de carga; só a última mensagem anima com --ay-dur-enter', () => {
    for (const body of rules(shell, '.ay-main'))
      expect(body).not.toMatch(/animation/);
    for (const body of [...rules(chat, '.ay-msg'), ...rules(shell, '.ay-msg')])
      expect(body).not.toMatch(/animation/);
    const last = ruleWith(both, '.ay-col > .ay-msg:last-of-type');
    expect(last).toMatch(/animation:[^;]*var\(--ay-dur-enter\)/);
  });

  it('A8: alvos de 44 px e campos de 16 px no celular', () => {
    for (const sel of [
      '.ay-card .ay-btn',
      '.ay-run-failure > button',
      '.ay-offsee',
      '.ay-msg-status button',
      '.ay-comp .ay-btn',
    ])
      expect(ruleWith(mobile, sel)).toMatch(/min-height:\s*44px/);
    for (const sel of ['.ay-comp textarea', '.ay-card-input'])
      expect(ruleWith(mobile, sel)).toMatch(/font-size:\s*1rem/);
  });

  it('A9: textos novos nas duas línguas, sem "servidor/server" nem "log"', () => {
    for (const lang of ['pt-BR', 'en-US'] as const) {
      const tr = i18n.getResourceBundle(lang, 'translation') as Record<
        string,
        string
      >;
      for (const k of [
        'channelErrorBody',
        'runLog',
        'runLogHide',
        'runRetryFailed',
        'runLogFailed',
      ]) {
        expect(tr[k]?.trim().length ?? 0).toBeGreaterThan(0);
        expect(tr[k]).not.toMatch(/servidor|server|\blog\b/i);
      }
    }
  });

  it('A10: detalhe do cartão em superfície rebaixada e .ay-error declarado uma vez em chat.css', () => {
    const detail = rules(chat, '.ay-card-detail').join('\n');
    expect(detail).toMatch(/background:\s*var\(--ay-surface-2\)/);
    expect(detail).not.toMatch(/background:\s*var\(--ay-surface\)\s*;/);
    expect(chat.match(/(^|\n)\.ay-error\s*\{/g)?.length).toBe(1);
  });
});
