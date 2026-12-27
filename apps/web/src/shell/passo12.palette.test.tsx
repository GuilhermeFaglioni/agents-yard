import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { passo12palette } from '../i18n/passo12palette';
import {
  CommandPalette,
  goPalette,
  highlight,
  type PaletteItem,
  paletteItemsFromSearch,
} from './CommandPalette';
import { paletteCommands } from './paletteCommands';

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
  {
    id: 'a1',
    kind: 'agent',
    label: 'Yardie',
    hint: '@yardie',
    href: '/agents',
  },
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
    render(
      wrap(<CommandPalette items={base} onGo={onGo} onClose={() => {}} />),
    );
    const input = screen.getByRole('combobox');
    const active = () =>
      document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
        ?.textContent;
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

describe('ações e páginas (A7)', () => {
  const setup = (isOwner: boolean) => {
    const navigate = mock((_: string) => {});
    const newChannel = mock(() => {});
    const newDm = mock(() => {});
    const toggleTheme = mock(() => {});
    const items = paletteCommands({
      t: i18n.t.bind(i18n),
      isOwner,
      approvals: [
        {
          id: 'ap1',
          channelId: 'c9',
          agent: { id: 'a1', name: 'Yardie' },
          title: 'Rodar npm publish',
          risk: 'high',
        },
      ],
      actions: { newChannel, newDm, toggleTheme },
    });
    render(
      wrap(
        <CommandPalette
          items={items}
          onGo={(it) => goPalette(it, { navigate, openDm: () => {} })}
          onClose={() => {}}
        />,
      ),
    );
    const input = screen.getByRole('combobox');
    const run = (q: string) => {
      fireEvent.change(input, { target: { value: q } });
      fireEvent.keyDown(input, { key: 'Enter' });
    };
    return { items, navigate, newChannel, newDm, toggleTheme, run };
  };
  it('A7: ação com run executa e página navega', () => {
    const s = setup(true);
    s.run(T('paletteActionNewChannel'));
    expect(s.newChannel).toHaveBeenCalledTimes(1);
    s.run(T('paletteActionTheme'));
    expect(s.toggleTheme).toHaveBeenCalledTimes(1);
    s.run(T('paletteActionNewTask'));
    expect(s.navigate).toHaveBeenLastCalledWith('/tasks?new=1');
    s.run(T('paletteActionNewAgent'));
    expect(s.navigate).toHaveBeenLastCalledWith('/agents?tab=agents&new=agent');
    s.run(T('palettePageRoutines'));
    expect(s.navigate).toHaveBeenLastCalledWith('/routines');
    s.run(T('settingsSkills'));
    expect(s.navigate).toHaveBeenLastCalledWith('/settings?tab=skills');
  });
  it('A7: novo agente e novo time só para dono; pedido pendente vira "Revisar pedido" que leva ao canal', () => {
    const s = setup(false);
    const labels = s.items.map((i) => i.label);
    expect(labels).not.toContain(T('paletteActionNewAgent'));
    expect(labels).not.toContain(T('paletteActionNewTeam'));
    expect(labels).toContain(T('paletteActionNewTask'));
    const review = screen.getByRole('option', {
      name: new RegExp(
        T('paletteActionReview', { title: 'Rodar npm publish' }),
      ),
    });
    expect(
      review.closest('[role="group"]')?.getAttribute('aria-labelledby'),
    ).toBeTruthy();
    s.run('npm publish');
    expect(s.navigate).toHaveBeenLastCalledWith('/channels/c9');
  });
});

describe('pedido sem canal (passo 15 · 08)', () => {
  it('A7: abre a tarefa; sem tarefa nem canal, o "Meu dia"', () => {
    const base = {
      agent: { id: 'a1', name: 'Yardie' },
      title: 'Enviar WhatsApp',
      risk: null,
      channelId: null,
    };
    const items = paletteCommands({
      t: i18n.t.bind(i18n),
      isOwner: true,
      approvals: [
        { ...base, id: 'ap1', taskId: 't7' },
        { ...base, id: 'ap2', taskId: null },
      ],
      actions: { newChannel() {}, newDm() {}, toggleTheme() {} },
    });
    expect(items.find((i) => i.id === 'review-ap1')?.href).toBe(
      '/tasks?task=t7',
    );
    expect(items.find((i) => i.id === 'review-ap2')?.href).toBe('/my-day');
  });
});

describe('busca no servidor (A8)', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const results = paletteItemsFromSearch(
    {
      messages: [
        {
          id: 'm1',
          channelId: 'c1',
          author: { kind: 'agent', id: 'a1', name: 'Yardie' },
          createdAt: '2026-12-17T10:00:00.000Z',
          snippet: '…precisamos revisar o deploy de sexta…',
        },
      ],
      tasks: [
        {
          id: 't9',
          title: 'Ajustar rodapé',
          status: 'open',
          snippet: 'antes do deploy',
        },
        { id: 't1', title: 'Landing do site', status: 'open', snippet: null },
      ],
      agents: [],
    },
    { channelLabel: (id) => (id === 'c1' ? '#geral' : id) },
  );
  it('A8: 2+ caracteres chamam a busca uma vez depois do debounce; mensagem com mark leva ao canal; tarefa do servidor aparece', async () => {
    const onSearch = mock(async (_q: string) => results);
    const navigate = mock((_: string) => {});
    render(
      wrap(
        <CommandPalette
          items={base}
          onGo={(it) => goPalette(it, { navigate, openDm: () => {} })}
          onClose={() => {}}
          onSearch={onSearch}
          searchDelayMs={10}
        />,
      ),
    );
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'd' } });
    await wait(30);
    expect(onSearch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'de' } });
    fireEvent.change(input, { target: { value: 'deploy' } });
    await screen.findByRole('option', { name: /revisar o deploy/ });
    expect(onSearch.mock.calls).toEqual([['deploy']]);
    expect(groupNames()).toEqual([
      T('paletteGroup_tasks'),
      T('paletteGroup_messages'),
    ]);
    const msg = screen.getByRole('option', { name: /revisar o deploy/ });
    expect([...msg.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(
      ['deploy'],
    );
    expect(msg.textContent).toContain('#geral');
    expect(
      screen.getByRole('option', { name: /Ajustar rodapé/ }).textContent,
    ).toContain('antes do deploy');
    // tarefas do servidor (t9, t1) vêm antes de Mensagens
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(navigate).toHaveBeenLastCalledWith('/channels/c1');
  });
  it('A8: falha da busca mostra aviso e mantém os resultados locais; tarefa repetida não duplica', async () => {
    let fail = true;
    const onSearch = mock(async (_q: string) => {
      if (fail) throw new Error('offline');
      return results;
    });
    render(
      wrap(
        <CommandPalette
          items={base}
          onGo={() => {}}
          onClose={() => {}}
          onSearch={onSearch}
          searchDelayMs={10}
        />,
      ),
    );
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'landing' } });
    expect((await screen.findByRole('alert')).textContent).toBe(
      T('paletteSearchFailed'),
    );
    expect(
      screen.getByRole('option', { name: /Landing do site/ }),
    ).toBeTruthy();
    fail = false;
    fireEvent.change(input, { target: { value: 'Landing' } });
    await screen.findByRole('option', { name: /Ajustar rodapé/ });
    expect(
      screen.getAllByRole('option', { name: /Landing do site/ }),
    ).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('folha de atalhos (A9)', () => {
  const keys = () =>
    [...document.querySelectorAll('.ay-shortcuts dt')].map((dt) =>
      [...dt.querySelectorAll('kbd')].map((k) => k.textContent).join('+'),
    );
  it('A9: ? sozinho mostra os atalhos no lugar dos resultados', () => {
    render(
      wrap(<CommandPalette items={base} onGo={() => {}} onClose={() => {}} />),
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '?' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(
      screen.getByRole('heading', { name: T('shortcutsTitle') }),
    ).toBeTruthy();
    const list = keys();
    expect(list[0]).toMatch(/^(⌘|Ctrl)\+K$/);
    expect(list.slice(1)).toEqual(['[', '↑ ↓', 'Enter', 'Esc', '?']);
    expect(screen.getByText(T('shortcutToggleRail'))).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(T('shortcutsTitle'));
  });
  it('A9: a ação "Atalhos de teclado" abre a mesma folha sem chamar onGo', () => {
    const onGo = mock((_: PaletteItem) => {});
    render(
      wrap(<CommandPalette items={base} onGo={onGo} onClose={() => {}} />),
    );
    const input = screen.getByRole('combobox');
    fireEvent.change(input, {
      target: { value: T('paletteActionShortcuts') },
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onGo).not.toHaveBeenCalled();
    expect(keys()).toHaveLength(6);
    expect((input as HTMLInputElement).value).toBe('?');
  });
});

describe('idiomas e tokens (A11)', () => {
  it('A11: PT-BR e EN-US têm as mesmas chaves, sem valor vazio', () => {
    const pt = Object.keys(passo12palette['pt-BR']).sort();
    const en = Object.keys(passo12palette['en-US']).sort();
    expect(en).toEqual(pt);
    for (const lang of ['pt-BR', 'en-US'] as const)
      for (const [k, v] of Object.entries(passo12palette[lang]))
        expect([k, typeof v === 'string' && v.length > 0]).toEqual([k, true]);
  });
  it('A11: em EN-US os grupos e o status aparecem em inglês', async () => {
    await i18n.changeLanguage('en-US');
    render(
      wrap(<CommandPalette items={base} onGo={() => {}} onClose={() => {}} />),
    );
    expect(groupNames()).toEqual(['Channels', 'Agents', 'Tasks']);
    expect(screen.getByRole('status').textContent).toBe('4 results');
  });
  it('A11: o CSS novo da paleta não tem cor solta', () => {
    const css = readFileSync(new URL('../shell.css', import.meta.url), 'utf8');
    const start = css.indexOf('/* Paleta de comandos (GUI-26)');
    const end = css.indexOf('/* ===== Estados de tela', start);
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, end);
    expect(block).toContain('.ay-palette mark');
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});
