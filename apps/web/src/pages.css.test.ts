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
  it('respeita prefers-reduced-motion e não usa cor solta (hex)', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hex).toEqual([]);
  });
});

const read = (f: string) => readFileSync(`${import.meta.dir}/${f}`, 'utf8');
describe('css: colisões, tokens e alvos', () => {
  it('stepper do NewAgentModal não colide com .ay-steps do chat', () => {
    expect(css).not.toMatch(/\.ay-steps\b/);
    expect(css).toMatch(/\.ay-stepper\b/);
    expect(read('components/NewAgentModal.tsx')).toContain('ay-stepper');
    expect(read('components/NewAgentModal.tsx')).not.toMatch(/ay-steps\b/);
  });
  it('chat.css sem bloco legado de taskcard, tokens inexistentes nem hex', () => {
    const chat = read('chat.css');
    expect(chat).not.toMatch(/\.ay-taskcard/);
    expect(chat).not.toMatch(/--ay-(border|radius|bg-elev)\b(?!-)/);
    expect(chat).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it('alvos ≥ 28px: icon-btn.sm e switch', () => {
    const shell = read('shell.css');
    const sm = shell.match(/\.ay-icon-btn\.sm\s*{([^}]*)}/)?.[1] ?? '';
    expect(sm).toMatch(/min-width:\s*28px/);
    expect(sm).toMatch(/min-height:\s*28px/);
    expect(shell).toMatch(/\.ay-switch::before\s*{[^}]*inset:\s*-4px/);
  });
});

describe('layout: a janela nunca rola; o corpo do painel rola', () => {
  const shell = read('shell.css');
  const sh = (sel: string) =>
    shell.match(
      new RegExp(`\\n${sel.replace(/\./g, '\\.')}\\s*{([^}]*)}`),
    )?.[1] ?? '';
  it('.ay-app e .ay-sheet têm linha minmax(0,1fr) e overflow hidden', () => {
    for (const s of ['.ay-app', '.ay-sheet']) {
      expect(sh(s)).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)/);
      expect(sh(s)).toMatch(/overflow:\s*hidden/);
    }
    expect(sh('html,\nbody,\n#root')).toMatch(/overflow:\s*hidden/);
  });
  it('corpo do painel: min-height:0, overflow-y:auto, sem rolagem horizontal, quebra texto longo', () => {
    const b = sh('.ay-panel-body');
    expect(b).toMatch(/min-height:\s*0/);
    expect(b).toMatch(/overflow-y:\s*auto/);
    expect(b).toMatch(/overflow-x:\s*hidden/);
    expect(b).toMatch(/overflow-wrap:\s*anywhere/);
    expect(sh('.ay-panel-in')).toMatch(/min-height:\s*0/);
  });
});
