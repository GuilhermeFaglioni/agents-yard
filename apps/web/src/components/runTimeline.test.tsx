import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { TimelineItem } from '../chat/timeline';
import { passo12timeline } from '../i18n/passo12timeline';
import { Harness, T } from '../testShell';
import { RunTimeline } from './RunTimeline';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const cmd = (n: number): TimelineItem => ({
  key: `step:${n}`,
  kind: 'command',
  command: `echo ${n}`,
  ok: true,
  result: `${n}`,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => cmd(i + 1));

const view = (
  items: TimelineItem[],
  props: { live?: boolean; skeleton?: boolean } = {},
) => (
  <Harness shell={false}>
    <RunTimeline
      items={items}
      live={props.live ?? true}
      skeleton={props.skeleton}
    />
  </Harness>
);
const rows = (c: HTMLElement) => [...c.querySelectorAll('.ay-tl-item')];

describe('GUI-25 · componente da linha do tempo', () => {
  it('A3: 20 passos mostram os 8 últimos e "Mostrar 12 passos anteriores"; clicar expande todos', () => {
    const { container } = render(view(many(20)));
    expect(rows(container)).toHaveLength(8);
    expect(container.textContent).toContain('echo 20');
    expect(container.textContent).not.toContain('echo 12 ');
    const more = screen.getByRole('button', {
      name: T('timelineShowEarlier', { count: 12 }),
    });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-controls')).toBeTruthy();
    fireEvent.click(more);
    expect(rows(container)).toHaveLength(20);
    const less = screen.getByRole('button', { name: T('timelineHideEarlier') });
    expect(less.getAttribute('aria-expanded')).toBe('true');
  });

  it('A4: ao vivo, só o passo que chega depois da montagem anima; sem live, nenhum', () => {
    const { container, rerender } = render(view(many(3)));
    expect(container.querySelectorAll('.ay-tl-item.entering')).toHaveLength(0);
    rerender(view(many(4)));
    const entering = [...container.querySelectorAll('.ay-tl-item.entering')];
    expect(entering).toHaveLength(1);
    expect(entering[0]?.textContent).toContain('echo 4');
    rerender(view(many(5), { live: false }));
    expect(container.querySelectorAll('.ay-tl-item.entering')).toHaveLength(0);
  });

  it('A5: run longa — 500 passos renderizam 8 linhas; o 501º mantém 8 e só ele anima', () => {
    const { container, rerender } = render(view(many(500)));
    expect(rows(container)).toHaveLength(8);
    expect(container.querySelectorAll('.ay-tl-item.entering')).toHaveLength(0);
    rerender(view(many(501)));
    expect(rows(container)).toHaveLength(8);
    const entering = [...container.querySelectorAll('.ay-tl-item.entering')];
    expect(entering).toHaveLength(1);
    expect(entering[0]?.textContent).toContain('echo 501');
    expect(
      screen.getByRole('button', {
        name: T('timelineShowEarlier', { count: 493 }),
      }),
    ).toBeTruthy();
  });

  it('A7: esqueleto mostra uma linha aria-hidden e o status de trabalho', () => {
    const { container } = render(view([], { skeleton: true }));
    const sk = container.querySelector('.ay-tl-skeleton');
    expect(sk?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
  });

  it('A9: ao vivo há um status com o passo atual e a lista não é região viva; sem live, nenhum status', () => {
    const { container, rerender } = render(view(many(3)));
    const list = container.querySelector('ol');
    expect(list?.getAttribute('aria-live')).toBe('off');
    const status = container.querySelector('.ay-tl [role="status"]');
    expect(status?.textContent).toBe(
      T('timelineNow', { count: 3, label: '$ echo 3' }),
    );
    rerender(view(many(3), { live: false }));
    expect(container.querySelector('.ay-tl [role="status"]')).toBeNull();
  });

  it('A1/A11: comando, arquivo, ferramenta e erro têm rótulo e resultado na mesma linha', () => {
    const { container } = render(
      view(
        [
          {
            key: 'a',
            kind: 'command',
            command: 'bun test',
            ok: false,
            result: '3 fail',
          },
          {
            key: 'b',
            kind: 'file',
            action: 'edit',
            path: 'src/app.ts',
            ok: true,
            result: null,
          },
          {
            key: 'c',
            kind: 'tool',
            name: 'search_issues',
            input: 'bug',
            ok: null,
            result: null,
          },
          { key: 'd', kind: 'error', code: 'timeout', message: 'demorou' },
          { key: 'e', kind: 'text', text: 'Vou rodar os testes.' },
        ],
        { live: false },
      ),
    );
    const [a, b, c, d] = rows(container);
    expect(a?.textContent).toContain('$ bun test');
    expect(a?.textContent).toContain('3 fail');
    expect(a?.classList.contains('bad')).toBe(true);
    expect(b?.textContent).toContain(T('tlFile_edit'));
    expect(b?.textContent).toContain('src/app.ts');
    expect(c?.textContent).toContain('search_issues');
    expect(c?.textContent).toContain('bug');
    expect(d?.textContent).toContain('timeout');
    expect(d?.textContent).toContain('demorou');
    expect(container.textContent).toContain('Vou rodar os testes.');
  });

  it('A13: chaves novas em PT-BR e EN-US, iguais e sem valor vazio', () => {
    const pt = Object.keys(passo12timeline['pt-BR']).sort();
    const en = Object.keys(passo12timeline['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo12timeline[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
  });
});

describe('GUI-25 · CSS da linha do tempo', () => {
  const css = readFileSync(`${import.meta.dir}/../chat.css`, 'utf8');
  const rule = (sel: string) =>
    css.match(new RegExp(`${sel.replace(/\./g, '\\.')}\\s*{([^}]*)}`))?.[1] ??
    '';

  it('A6: passo e esqueleto com altura fixa pela mesma variável e rótulo em uma linha', () => {
    expect(rule('.ay-tl-item')).toMatch(/height:\s*var\(--ay-tl-row\)/);
    expect(rule('.ay-tl-skeleton')).toMatch(/height:\s*var\(--ay-tl-row\)/);
    expect(rule('.ay-tl-label')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.ay-tl-label')).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule('.ay-tl-status')).toMatch(/width:\s*14px/);
  });

  it('A6: entrada com token de até 300 ms e movimento reduzido desliga entrada, esqueleto e spinner', () => {
    expect(rule('.ay-tl-item.entering')).toMatch(
      /animation:\s*ay-tl-in var\(--ay-dur\)/,
    );
    const reduced = css.slice(
      css.lastIndexOf('/* GUI-25: movimento reduzido */'),
    );
    expect(reduced).toMatch(/prefers-reduced-motion:\s*reduce/);
    for (const sel of [
      '.ay-tl-item.entering',
      '.ay-tl-skeleton',
      '.ay-tl-status .ay-step-spin',
    ])
      expect(reduced).toContain(sel);
    expect(reduced).toMatch(/animation:\s*none/);
  });
});
