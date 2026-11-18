import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import { AgentCard } from '../components/AgentCards';
import { NewDmModal } from '../components/NewDmModal';
import i18n from '../i18n';
import { goPalette } from '../shell/CommandPalette';
import { Sidebar, type SidebarProps } from '../shell/Sidebar';
import { agentFixture } from '../team/fixtures';
import type { MemberRef } from './types';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;

const yardie: MemberRef = {
  kind: 'agent',
  id: 'a1',
  handle: 'yardie',
  name: 'Yardie',
  role: 'agent',
};
const marina: MemberRef = { kind: 'member', id: 'm2', name: 'Marina' };

const props = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  userId: 'u1',
  userName: 'Ana',
  orgName: 'Agents Yard',
  channels: [{ id: 'c1', name: 'geral' }],
  dms: [
    { id: 'd1', unread: 2, dmWith: yardie },
    { id: 'd2', unread: 0, dmWith: marina },
  ],
  agents: [
    agentFixture({ id: 'a1', name: 'Yardie', handle: 'yardie' }),
    agentFixture({ id: 'a2', name: 'Bolt', handle: 'bolt' }),
  ],
  teams: [],
  presence: {
    a1: { dot: 'work', waiting: 0 },
    a2: { dot: 'idle', waiting: 0 },
  },
  pendingTasks: 0,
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
  onNewAgent: () => {},
  onNewTeam: () => {},
  onOpenAgentDm: () => {},
  ...over,
});
const sidebar = (over: Partial<SidebarProps> = {}) =>
  render(
    <I18nextProvider i18n={i18n}>
      <Sidebar {...props(over)} />
    </I18nextProvider>,
  );
const dmSection = () =>
  [...document.querySelectorAll('.ay-sec')].find((s) =>
    s.textContent?.includes(T('dmSection')),
  ) as HTMLElement;
const agentSection = () =>
  [...document.querySelectorAll('.ay-sec')].find((s) =>
    s.querySelector('.ay-sec-toggle')?.textContent?.includes(T('agents')),
  ) as HTMLElement;
const agentRow = (name: string) =>
  within(agentSection()).getByRole('link', {
    name: new RegExp(`^${name}`),
  });

describe('nav-dm: lateral', () => {
  it('"Mensagens diretas" só lista pessoas', () => {
    sidebar();
    expect(within(dmSection()).getByText('Marina')).toBeTruthy();
    expect(within(dmSection()).queryByText('Yardie')).toBeNull();
  });

  it('clicar na linha do agente abre-ou-cria a DM (um alvo só)', () => {
    const onOpenAgentDm = mock((_: string) => {});
    const onNavigate = mock((_: string) => {});
    sidebar({ onOpenAgentDm, onNavigate });
    fireEvent.click(agentRow('Bolt'));
    expect(onOpenAgentDm).toHaveBeenCalledWith('a2');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(
      within(agentSection()).getAllByRole('link', { name: /Bolt/ }),
    ).toHaveLength(1);
  });

  it('linha destacada quando a DM do agente está aberta', () => {
    sidebar({ pathname: '/channels/d1' });
    expect(agentRow('Yardie').getAttribute('aria-current')).toBe('page');
    expect(agentRow('Bolt').getAttribute('aria-current')).toBeNull();
  });

  it('um badge por linha: não lidas = acento; aprovação (âmbar) tem prioridade', () => {
    sidebar();
    expect(agentRow('Yardie').querySelectorAll('.ay-badge-n')).toHaveLength(1);
    expect(
      agentRow('Yardie').querySelector('.ay-badge-n.accent')?.textContent,
    ).toBe('2');
    cleanup();
    sidebar({ presence: { a1: { dot: 'wait', waiting: 1 } } });
    const row = agentRow('Yardie');
    expect(row.querySelectorAll('.ay-badge-n')).toHaveLength(1);
    expect(row.querySelector('.ay-badge-n.warn')?.textContent).toBe('1');
    expect(row.getAttribute('title')).toContain(T('sbUnread', { count: 2 }));
    expect(row.getAttribute('title')).toContain(T('sbApproval', { count: 1 }));
  });

  it('recolhida: tooltip "Yardie · trabalhando · Enviar mensagem"', () => {
    sidebar({ rail: true });
    fireEvent.mouseEnter(agentRow('Yardie'));
    expect(screen.getByRole('tooltip').textContent).toContain(
      `Yardie · ${T('presenceWorking')}`,
    );
    expect(screen.getByRole('tooltip').textContent).toContain(T('dmSend'));
  });

  it('⚙ ao lado do + em Agentes abre /agents; rodapé tem Configurações e tema', () => {
    const onNavigate = mock((_: string) => {});
    sidebar({ onNavigate });
    const head = agentSection().querySelector('.ay-sec-h') as HTMLElement;
    const gear = within(head).getByRole('button', {
      name: T('agentsAndTeams'),
    });
    expect(
      within(head).getByRole('button', { name: T('agentNew') }),
    ).toBeTruthy();
    fireEvent.click(gear);
    expect(onNavigate).toHaveBeenCalledWith('/agents');
    const foot = document.querySelector('.ay-sb-foot') as HTMLElement;
    expect(
      within(foot).queryByRole('button', { name: T('agentsAndTeams') }),
    ).toBeNull();
    fireEvent.click(within(foot).getByRole('button', { name: T('settings') }));
    expect(onNavigate).toHaveBeenCalledWith('/settings');
    expect(
      within(foot).getByRole('button', { name: T('themeToggle') }),
    ).toBeTruthy();
  });

  it('⚙ de Agentes: ativo em /agents; visível a não-owner e recolhida, com tooltip', () => {
    const { unmount } = sidebar({ pathname: '/agents', isOwner: false });
    const gear = within(agentSection()).getByRole('button', {
      name: T('agentsAndTeams'),
    });
    expect(gear.getAttribute('aria-current')).toBe('page');
    unmount();
    sidebar({ rail: true });
    const g = within(agentSection()).getByRole('button', {
      name: T('agentsAndTeams'),
    });
    fireEvent.mouseEnter(g);
    expect(screen.getByRole('tooltip').textContent).toBe(T('agentsAndTeams'));
  });

  it('⚙ do rodapé fica ativo em /settings', () => {
    sidebar({ pathname: '/settings' });
    const foot = document.querySelector('.ay-sb-foot') as HTMLElement;
    expect(
      within(foot)
        .getByRole('button', { name: T('settings') })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('"+" de novo agente continua', () => {
    sidebar();
    expect(
      within(agentSection()).getByRole('button', { name: T('agentNew') }),
    ).toBeTruthy();
  });
});

describe('nav-dm: modal Nova mensagem só com pessoas', () => {
  const render2 = (people: { id: string; name: string }[]) =>
    render(
      <I18nextProvider i18n={i18n}>
        <NewDmModal
          people={people}
          selfId="m1"
          onPick={async () => {}}
          onClose={() => {}}
        />
      </I18nextProvider>,
    );
  it('lista pessoas e mostra a dica do avatar', () => {
    render2([
      { id: 'm1', name: 'Ana' },
      { id: 'm2', name: 'Marina' },
    ]);
    expect(screen.getByText('Marina')).toBeTruthy();
    expect(screen.getByText(T('dmNewHint'))).toBeTruthy();
  });
  it('vazio: "Só você por aqui" + dica', () => {
    render2([{ id: 'm1', name: 'Ana' }]);
    expect(screen.getByText(T('dmNewNone'))).toBeTruthy();
    expect(T('dmNewNone')).toContain('Só você por aqui');
    expect(screen.getByText(T('dmNewHint'))).toBeTruthy();
  });
});

describe('nav-dm: ⌘K', () => {
  it('agente abre a DM; canal navega', () => {
    const navigate = mock((_: string) => {});
    const openDm = mock((_: { kind: 'agent' | 'member'; id: string }) => {});
    goPalette(
      { id: 'a1', kind: 'agent', label: 'Yardie', href: '/x' },
      { navigate, openDm },
    );
    expect(openDm).toHaveBeenCalledWith({ kind: 'agent', id: 'a1' });
    goPalette(
      { id: 'c1', kind: 'channel', label: 'geral', href: '/channels/c1' },
      { navigate, openDm },
    );
    expect(navigate).toHaveBeenCalledWith('/channels/c1');
  });
});

describe('nav-dm: cartão do agente', () => {
  const card = (
    onSelect = mock((_: string) => {}),
    onMessage = mock((_: string) => {}),
  ) => {
    render(
      <I18nextProvider i18n={i18n}>
        <AgentCard
          agent={agentFixture({ id: 'a1', name: 'Yardie' })}
          teams={[]}
          selected={false}
          onSelect={onSelect}
          onMessage={onMessage}
        />
      </I18nextProvider>,
    );
    return { onSelect, onMessage };
  };
  it('foto abre a DM sem selecionar o cartão; resto abre o painel', () => {
    const { onSelect, onMessage } = card();
    fireEvent.click(
      screen.getByRole('button', {
        name: T('dmMessageTo', { name: 'Yardie' }),
      }),
    );
    expect(onMessage).toHaveBeenCalledWith('a1');
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('agent-card'));
    expect(onSelect).toHaveBeenCalledWith('a1');
  });
  it('botão da foto não está aninhado no botão do cartão', () => {
    card();
    expect(screen.getByTestId('agent-card').querySelector('button')).toBeNull();
  });
});
