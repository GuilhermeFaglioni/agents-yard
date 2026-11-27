import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import type { AgentDTO, TeamDTO } from '../chat/types';
import i18n from '../i18n';
import { agentFixture } from '../team/fixtures';
import { AppShell, PanelToggle, SidePanel, usePanelTab } from './AppShell';
import {
  CommandPalette,
  filterItems,
  type PaletteItem,
} from './CommandPalette';
import { Sidebar, type SidebarProps } from './Sidebar';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => {
  localStorage.clear();
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 5));
});
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);

const sbProps = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  userId: 'u1',
  userName: 'Ana',
  orgName: 'Agents Yard',
  channels: [
    { id: 'c1', name: 'geral' },
    { id: 'c2', name: 'dev' },
  ],
  agents: [
    agentFixture({ id: 'a1', name: 'Yardie', handle: 'yardie' }),
    agentFixture({ id: 'a2', name: 'Bolt', handle: 'bolt' }),
  ] as AgentDTO[],
  dms: [],
  teams: [],
  presence: {
    a1: { dot: 'work', waiting: 0 },
    a2: { dot: 'wait', waiting: 2 },
  },
  pendingTasks: 3,
  pathname: '/channels/c1',
  search: '',
  isOwner: true,
  rail: false,
  isMobile: false,
  theme: 'dark',
  onToggleRail: () => {},
  onToggleTheme: () => {},
  onNavigate: () => {},
  onOpenPalette: () => {},
  onNewChannel: () => {},
  onNewDm: () => {},
  onOpenAgentDm: () => {},
  onNewAgent: () => {},
  onNewTeam: () => {},
  ...over,
});

function Page() {
  const [tab, setTab] = usePanelTab('canal', ['a', 'b'] as const, 'a');
  return (
    <>
      <header>
        <PanelToggle />
      </header>
      <div className="ay-scroll" data-testid="scroll">
        lista
      </div>
      <SidePanel
        tabs={[
          { id: 'a', label: 'Aba A' },
          { id: 'b', label: 'Aba B' },
        ]}
        tab={tab}
        onTab={setTab}
      >
        <p>conteúdo {tab}</p>
      </SidePanel>
    </>
  );
}
const shell = (onOpenPalette = () => {}) =>
  render(
    wrap(
      <AppShell
        userId="u1"
        onOpenPalette={onOpenPalette}
        sidebar={({ rail, toggleRail }) => (
          <Sidebar {...sbProps({ rail, onToggleRail: toggleRail })} />
        )}
      >
        <Page />
      </AppShell>,
    ),
  );
const app = () => document.querySelector('.ay-app') as HTMLElement;

describe('AppShell: esqueleto (A1)', () => {
  it('lista de mensagens e painel são regiões separadas dentro da folha; a janela não é a região de rolagem', () => {
    shell();
    const sheet = document.querySelector('.ay-sheet') as HTMLElement;
    expect(sheet.querySelector('.ay-main .ay-scroll')).not.toBeNull();
    expect(
      sheet.querySelector('aside.ay-sidepanel .ay-panel-body'),
    ).not.toBeNull();
    expect(document.querySelector('.ay-sb .ay-sb-scroll')).not.toBeNull();
  });

  it('A1: CSS — html/body sem rolagem, app com 100vh, só as regiões rolam, com min-height:0', () => {
    const css = require('node:fs').readFileSync(
      `${import.meta.dir}/../shell.css`,
      'utf8',
    ) as string;
    expect(css).toMatch(/html,\s*body,\s*#root\s*{[^}]*overflow:\s*hidden/);
    expect(css).toMatch(/\.ay-app\s*{[^}]*height:\s*100(vh|%)/);
    for (const region of ['.ay-scroll', '.ay-panel-body', '.ay-sb-scroll']) {
      const rule = css.match(
        new RegExp(`${region.replace('.', '\\.')}\\s*{([^}]*)}`),
      );
      expect(rule?.[1]).toMatch(/overflow-y:\s*auto/);
      expect(rule?.[1]).toMatch(/min-height:\s*0/);
      // contém filhos absolutos (ex.: .sr-only) para não esticarem a página
      expect(rule?.[1]).toMatch(/position:\s*relative/);
    }
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});

describe('AppShell: lateral (A4)', () => {
  it('[ recolhe/expande a lateral e lembra; digitando num campo não dispara', () => {
    shell();
    expect(app().dataset.rail).toBe('false');
    fireEvent.keyDown(document.body, { key: '[' });
    expect(app().dataset.rail).toBe('true');
    expect(localStorage.getItem('ay-rail:u1')).toBe('1');
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: '[' });
    expect(app().dataset.rail).toBe('true');
    input.remove();
    fireEvent.keyDown(document.body, { key: '[' });
    expect(app().dataset.rail).toBe('false');
  });

  it('o botão da lateral também alterna', () => {
    shell();
    fireEvent.click(screen.getByRole('button', { name: T('railCollapse') }));
    expect(app().dataset.rail).toBe('true');
    expect(screen.getByRole('button', { name: T('railExpand') })).toBeTruthy();
  });

  it('⌘K e Ctrl+K abrem a busca', () => {
    const open = mock(() => {});
    shell(open);
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('Sidebar (A4)', () => {
  it('seções, canal ativo, estados de agente e badges', () => {
    render(wrap(<Sidebar {...sbProps()} />));
    expect(screen.getByText(T('channels'))).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'geral' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      screen.getByRole('link', { name: 'dev' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(
      screen.getByRole('img', { name: T('presenceWorking') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('img', { name: T('presenceWaiting') }),
    ).toBeTruthy();
    // badge de pendências de tarefas (âmbar) e de agente aguardando
    expect(
      screen.getByRole('link', { name: `${T('tasksNavAll')} (3)` }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bolt (2)' })).toBeTruthy();
    expect(document.querySelector('.ay-badge-n.warn')).not.toBeNull();
  });

  it('seção recolhe e a escolha é lembrada', () => {
    render(wrap(<Sidebar {...sbProps()} />));
    const toggle = screen.getByRole('button', { name: T('channels') });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('ay-sec:u1:channels')).toBe('0');
    expect(document.querySelector('.ay-sec[data-open="false"]')).not.toBeNull();
  });

  it('clique navega sem recarregar; "+" abre o modal de canal (não há formulário inline)', () => {
    const onNavigate = mock((_: string) => {});
    const onNewChannel = mock(() => {});
    render(wrap(<Sidebar {...sbProps({ onNavigate, onNewChannel })} />));
    fireEvent.click(screen.getByRole('link', { name: 'dev' }));
    expect(onNavigate).toHaveBeenCalledWith('/channels/c2');
    fireEvent.click(screen.getByRole('button', { name: T('newChannel') }));
    expect(onNewChannel).toHaveBeenCalled();
    expect(document.querySelector('form')).toBeNull();
  });

  it('modo recolhido: itens mantêm o nome acessível e mostram tooltip ao passar o mouse', () => {
    render(wrap(<Sidebar {...sbProps({ rail: true })} />));
    const link = screen.getByRole('link', { name: 'dev' });
    fireEvent.mouseEnter(link);
    expect(screen.getByRole('tooltip').textContent).toBe('# dev');
    fireEvent.mouseLeave(link);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('expandida não mostra tooltip', () => {
    render(wrap(<Sidebar {...sbProps()} />));
    fireEvent.mouseEnter(screen.getByRole('link', { name: 'dev' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('SidePanel (A3)', () => {
  it('abre por padrão, abas acessíveis, fecha com ✕ e reabre com ▥; preferência persistida', () => {
    shell();
    expect(app().dataset.panel).toBe('true');
    expect(screen.getByRole('tablist', { name: T('panelLabel') })).toBeTruthy();
    expect(screen.getByText('conteúdo a')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Aba B' }));
    expect(screen.getByText('conteúdo b')).toBeTruthy();
    expect(localStorage.getItem('ay-panel-tab:u1:canal')).toBe('b');

    fireEvent.click(
      screen.getByRole('button', { name: T('panelHide'), pressed: true }),
    );
    expect(app().dataset.panel).toBe('false');
    expect(localStorage.getItem('ay-panel-open:u1')).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: T('panelShow') }));
    expect(app().dataset.panel).toBe('true');
  });

  it('preferência salva é aplicada na montagem (fechado e aba b)', () => {
    localStorage.setItem('ay-panel-open:u1', '0');
    localStorage.setItem('ay-panel-tab:u1:canal', 'b');
    shell();
    expect(app().dataset.panel).toBe('false');
    expect(screen.getByText('conteúdo b')).toBeTruthy();
  });

  it('o painel é irmão da região principal (empurra, não cobre a lista)', () => {
    shell();
    const sheet = document.querySelector('.ay-sheet') as HTMLElement;
    const kids = [...sheet.children].map(
      (c) => c.tagName + (c.className ? `.${c.className}` : ''),
    );
    expect(kids).toEqual(['MAIN.ay-main', 'ASIDE.ay-sidepanel']);
  });
});

describe('CommandPalette (⌘K, A4)', () => {
  const items: PaletteItem[] = [
    { id: 'c1', kind: 'channel', label: 'geral', href: '/channels/c1' },
    {
      id: 'a1',
      kind: 'agent',
      label: 'Yardie',
      hint: '@yardie',
      href: '/agents',
    },
    {
      id: 't1',
      kind: 'task',
      label: 'Landing do site',
      href: '/tasks?task=t1',
    },
  ];
  it('filtra por texto (ignora # e @ iniciais)', () => {
    expect(filterItems(items, 'land').map((i) => i.id)).toEqual(['t1']);
    expect(filterItems(items, '@yard').map((i) => i.id)).toEqual(['a1']);
    expect(filterItems(items, '#ger').map((i) => i.id)).toEqual(['c1']);
    expect(filterItems(items, '')).toHaveLength(3);
  });
  it('setas escolhem e Enter navega; Esc fecha', () => {
    const onGo = mock((_: PaletteItem) => {});
    const onClose = mock(() => {});
    render(
      wrap(<CommandPalette items={items} onGo={onGo} onClose={onClose} />),
    );
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onGo).toHaveBeenCalledWith(items[1]);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('digitar filtra e clique na opção navega; sem resultado mostra aviso', () => {
    const onGo = mock((_: PaletteItem) => {});
    render(
      wrap(<CommandPalette items={items} onGo={onGo} onClose={() => {}} />),
    );
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'land' },
    });
    fireEvent.click(screen.getByRole('option', { name: /Landing do site/ }));
    expect(onGo).toHaveBeenCalledWith(items[2]);
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText(T('searchEmpty'))).toBeTruthy();
  });
});

describe('Sidebar: Times e estado vindo de AgentDTO.activity (R4)', () => {
  const team = (id: string, name: string) => ({
    id,
    kind: 'general' as const,
    envInstructions: '',
    repoUrl: null,
    baseBranch: null,
    gitCredentialCliId: null,
    name,
    description: '',
    avatar: null,
    leader: { id: 'a1', handle: 'yardie', name: 'Yardie' },
    members: [{ id: 'a1', handle: 'yardie', name: 'Yardie', avatar: null }],
    activeTasks: 0,
  });
  it('seção Times com avatar quadrado, link para o time e "+" que cria', () => {
    const onNewTeam = mock(() => {});
    render(
      wrap(
        <Sidebar
          {...sbProps({ teams: [team('tm1', 'Time Dev')], onNewTeam })}
        />,
      ),
    );
    expect(screen.getByRole('button', { name: T('teams') })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Time Dev' });
    expect(link.getAttribute('href')).toBe('/agents?tab=teams&id=tm1');
    expect(link.querySelector('.ay-teamav')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('newTeam') }));
    expect(onNewTeam).toHaveBeenCalled();
  });
  it('agente offline tem ponto neutro e nome do estado; "+" de agentes cria', () => {
    const onNewAgent = mock(() => {});
    render(
      wrap(
        <Sidebar
          {...sbProps({
            presence: { a1: { dot: 'off', waiting: 0 } },
            onNewAgent,
          })}
        />,
      ),
    );
    expect(
      screen.getByRole('img', { name: T('presenceOffline') }),
    ).toBeTruthy();
    expect(document.querySelector('.ay-st.off')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('agentNew') }));
    expect(onNewAgent).toHaveBeenCalled();
  });
});

describe('Sidebar: item ativo por pathname+search e autorização', () => {
  it('agente não fica ativo por ?id (só com a DM aberta)', () => {
    render(
      wrap(
        <Sidebar
          {...sbProps({
            pathname: '/agents',
            search: '?tab=agents&id=a2',
            teams: [
              { id: 't1', name: 'Time A', members: [] } as unknown as TeamDTO,
            ],
          })}
        />,
      ),
    );
    // agente só fica ativo com a DM dele aberta (nav-dm); aqui só o time marca ativo
    expect(
      screen.getByRole('link', { name: /^Bolt/ }).getAttribute('aria-current'),
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Time A' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('time selecionado fica ativo e sem item "Agentes e times" na seção (a engrenagem fica no rodapé)', () => {
    const base = {
      teams: [{ id: 't1', name: 'Time A', members: [] } as unknown as TeamDTO],
    };
    const { unmount } = render(
      wrap(
        <Sidebar
          {...sbProps({
            ...base,
            pathname: '/agents',
            search: '?tab=teams&id=t1',
          })}
        />,
      ),
    );
    expect(
      screen.getByRole('link', { name: 'Time A' }).getAttribute('aria-current'),
    ).toBe('page');
    unmount();
    render(
      wrap(
        <Sidebar {...sbProps({ ...base, pathname: '/agents', search: '' })} />,
      ),
    );
    expect(
      screen.queryByRole('link', { name: T('agentsAndTeams') }),
    ).toBeNull();
  });

  it('não-owner não vê "+" de agente/time; owner vê', () => {
    const { unmount } = render(
      wrap(<Sidebar {...sbProps({ isOwner: false })} />),
    );
    expect(screen.queryByRole('button', { name: T('agentNew') })).toBeNull();
    expect(screen.queryByRole('button', { name: T('newTeam') })).toBeNull();
    expect(screen.getByRole('button', { name: T('newChannel') })).toBeTruthy();
    unmount();
    render(wrap(<Sidebar {...sbProps()} />));
    expect(screen.getByRole('button', { name: T('agentNew') })).toBeTruthy();
    expect(screen.getByRole('button', { name: T('newTeam') })).toBeTruthy();
  });
});

describe('passo 7: item Arquivos na lateral', () => {
  it('fica abaixo de Tarefas, leva a /files e fica ativo na rota', () => {
    const onNavigate = mock((_h: string) => {});
    render(wrap(<Sidebar {...sbProps({ onNavigate, pathname: '/files' })} />));
    const tasks = screen.getByRole('link', { name: `${T('tasksNavAll')} (3)` });
    const files = screen.getByRole('link', { name: T('filesNavAll') });
    expect(files.getAttribute('aria-current')).toBe('page');
    expect(
      tasks.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(files);
    expect(onNavigate).toHaveBeenCalledWith('/files');
  });
});

describe('passo 9: item Rotinas na lateral', () => {
  it('fica logo abaixo de Tarefas, leva a /routines e fica ativo também no detalhe', () => {
    const onNavigate = mock((_h: string) => {});
    const { unmount } = render(
      wrap(<Sidebar {...sbProps({ onNavigate, pathname: '/routines' })} />),
    );
    const tasks = screen.getByRole('link', { name: `${T('tasksNavAll')} (3)` });
    const routines = screen.getByRole('link', { name: T('routinesNavAll') });
    expect(routines.getAttribute('aria-current')).toBe('page');
    expect(
      tasks.compareDocumentPosition(routines) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(routines);
    expect(onNavigate).toHaveBeenCalledWith('/routines');
    unmount();
    render(wrap(<Sidebar {...sbProps({ pathname: '/routines/rt1' })} />));
    expect(
      screen
        .getByRole('link', { name: T('routinesNavAll') })
        .getAttribute('aria-current'),
    ).toBe('page');
  });
});
