import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { CommandPalette, highlight, type PaletteItem } from './CommandPalette';

// docs/specs/passo-12/11-paleta-de-comandos.md (GUI-26)

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('pt-BR');
  await new Promise((r) => setTimeout(r, 5));
});
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);
const marks = (el: HTMLElement) =>
  [...el.querySelectorAll('mark')].map((m) => m.textContent);

describe('highlight (A5)', () => {
  it('A5: marca todas as ocorrências sem diferenciar maiúsculas e ignora # e @ iniciais', () => {
    const { container } = render(
      wrap(<span>{highlight('Deploy do deploy DEPLOY', '#deploy')}</span>),
    );
    expect(marks(container)).toEqual(['Deploy', 'deploy', 'DEPLOY']);
    expect(container.textContent).toBe('Deploy do deploy DEPLOY');
  });
  it('A5: trata caracteres de regex como texto e devolve o texto puro sem consulta', () => {
    const { container } = render(
      wrap(
        <p>
          <span data-t="a">{highlight('custo (a.b*) e axb', '(a.b*)')}</span>
          <span data-t="b">{highlight('nada aqui', '   ')}</span>
        </p>,
      ),
    );
    const a = container.querySelector('[data-t="a"]') as HTMLElement;
    const b = container.querySelector('[data-t="b"]') as HTMLElement;
    expect(marks(a)).toEqual(['(a.b*)']);
    expect(marks(b)).toEqual([]);
    expect(b.textContent).toBe('nada aqui');
  });
});

const base: PaletteItem[] = [
  { id: 'c1', kind: 'channel', label: 'geral', href: '/channels/c1' },
  { id: 'c2', kind: 'channel', label: 'dev', href: '/channels/c2' },
  { id: 'a1', kind: 'agent', label: 'Yardie', hint: '@yardie', href: '/agents' },
  { id: 't1', kind: 'task', label: 'Landing do site', href: '/tasks?task=t1' },
];
const groupNames = () =>
  screen
    .getAllByRole('group')
    .map((g) => g.getAttribute('aria-labelledby'))
    .map((id) => document.getElementById(id ?? '')?.textContent);

describe('CommandPalette com grupos (A6)', () => {
  it('A6: abre com o campo focado, grupos rotulados na ordem e status com a contagem', () => {
    render(
      wrap(<CommandPalette items={base} onGo={() => {}} onClose={() => {}} />),
    );
    const input = screen.getByRole('combobox');
    expect(document.activeElement).toBe(input);
    expect(groupNames()).toEqual([
      T('paletteGroup_channels'),
      T('paletteGroup_agents'),
      T('paletteGroup_tasks'),
    ]);
    expect(screen.getByRole('status').textContent).toBe(
      T('paletteCount', { count: 4 }),
    );
    fireEvent.change(input, { target: { value: 'land' } });
    expect(screen.getByRole('status').textContent).toBe(
      T('paletteCount', { count: 1 }),
    );
    const option = screen.getByRole('option', { name: /Landing do site/ });
    expect(option.querySelector('mark')?.textContent).toBe('Land');
  });
  it('A6: ↓ atravessa de um grupo para o próximo, aria-activedescendant segue e Enter executa', () => {
    const onGo = mock((_: PaletteItem) => {});
    render(wrap(<CommandPalette items={base} onGo={onGo} onClose={() => {}} />));
    const input = screen.getByRole('combobox');
    const active = () =>
      document.getElementById(
        input.getAttribute('aria-activedescendant') ?? '',
      )?.textContent;
    expect(active()).toContain('geral');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()).toContain('Yardie');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()).toContain('Landing do site');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onGo).toHaveBeenCalledWith(base[2] as PaletteItem);
  });
});
