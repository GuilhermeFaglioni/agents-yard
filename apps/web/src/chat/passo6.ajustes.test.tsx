import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import { AgentProfile } from '../components/AgentPanel';
import i18n from '../i18n';
import { Sidebar, type SidebarProps } from '../shell/Sidebar';
import { agentFixture } from '../team/fixtures';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const T = (k: string) => i18n.t(k) as string;

const props = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  userId: 'u1',
  userName: 'Ana',
  orgName: 'Agents Yard',
  channels: [],
  agents: [],
  dms: [],
  teams: [],
  presence: {},
  pendingTasks: 0,
  pathname: '/',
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

describe('ajustes: DM vazia na lateral', () => {
  it('sem conversas mostra "Conversar com alguém" e abre o modal', () => {
    const onNewDm = mock(() => {});
    sidebar({ onNewDm });
    fireEvent.click(
      within(dmSection()).getByRole('button', {
        name: new RegExp(T('dmStart')),
      }),
    );
    expect(onNewDm).toHaveBeenCalled();
  });

  it('com conversas não mostra a linha vazia', () => {
    sidebar({
      dms: [
        {
          id: 'd1',
          unread: 0,
          dmWith: { kind: 'member', id: 'm2', name: 'Marina' },
        },
      ] as SidebarProps['dms'],
    });
    expect(
      within(dmSection()).queryByText(new RegExp(T('dmStart'))),
    ).toBeNull();
  });
});

describe('ajustes: selo de estado no Perfil', () => {
  it.each([
    ['idle', 'idle'],
    ['working', 'work'],
    ['waiting', 'wait'],
    ['offline', 'off'],
  ] as const)('%s usa o ponto %s da lateral', (state, dot) => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AgentProfile
          agent={agentFixture({ activity: { state } })}
          tasks={[]}
          onOpenTask={() => {}}
        />
      </I18nextProvider>,
    );
    expect(container.querySelector(`.ay-live .ay-st.${dot}`)).toBeTruthy();
  });
});
