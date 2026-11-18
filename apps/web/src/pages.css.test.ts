import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(`${import.meta.dir}/pages.css`, 'utf8');
const rule = (sel: string) =>
  css.match(new RegExp(`${sel.replace(/\./g, '\\.')}\\s*{([^}]*)}`))?.[1] ?? '';

describe('pages.css: rolagem só nas regiões; tokens', () => {
  it('colunas do quadro e passos do builder rolam sozinhos com min-height:0', () => {
    for (const region of ['.ay-colm-b', '.ay-stp']) {
      expect(rule(region)).toMatch(/overflow-y:\s*auto/);
      expect(rule(region)).toMatch(/min-height:\s*0/);
    }
    expect(rule('.ay-board')).toMatch(/min-height:\s*0/);
    expect(rule('.ay-board')).toMatch(/overflow-x:\s*auto/);
  });
  it('respeita prefers-reduced-motion e não usa cor solta (hex) fora do branco do avatar', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hex.filter((h) => h.toLowerCase() !== '#fff')).toEqual([]);
  });
});
