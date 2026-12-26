import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { I18nextProvider } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentActivity, MemberRef } from '../chat/types';
import { AgentProfile } from '../components/AgentPanel';
import i18n from '../i18n';
import { Sidebar, type SidebarProps } from '../shell/Sidebar';
import { agentFixture, channelFixture } from '../team/fixtures';
import { Harness } from '../testShell';
import { ChannelView } from './ChannelPage';

// Spec: docs/specs/passo-12/09-presenca-viva.md (GUI-24)

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const blockedTask: AgentActivity = {
  state: 'waiting',
  detail: 'blocked',
  taskId: 't9',
};
const tool: AgentActivity = {
  state: 'working',
  detail: 'tool',
  tool: 'Bash',
  runId: 'r1',
};

const sidebarProps = (over: Partial<SidebarProps> = {}): SidebarProps => ({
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

describe('A10: lateral com presença viva', () => {
  it('A10: avatar com o estado vivo e o rótulo no ponto, com forma por estado', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          {...sidebarProps({
            agents: [
              agentFixture({ id: 'a1', name: 'Bolt', activity: tool }),
              agentFixture({ id: 'a2', name: 'Tita', activity: blockedTask }),
              agentFixture({
                id: 'a3',
                name: 'Zeca',
                activity: { state: 'offline' },
              }),
            ],
            presence: {
              a1: { dot: 'work', waiting: 0 },
              a2: { dot: 'wait', waiting: 1 },
              a3: { dot: 'off', waiting: 0 },
            },
          })}
        />
      </I18nextProvider>,
    );
    const bolt = screen.getByRole('img', { name: 'usando Bash' });
    expect(bolt.className).toContain('work');
    const tita = screen.getByRole('img', {
      name: 'bloqueado · precisa de ajuda',
    });
    expect(tita.className).toContain('block');
    expect(screen.getByRole('img', { name: 'offline' }).className).toContain(
      'off',
    );
    const states = [...document.querySelectorAll('.ay-av-wrap .ay-avatar')].map(
      (el) => el.getAttribute('data-state'),
    );
    expect(states).toEqual(['running', 'blocked', 'paused']);
  });

  it('A14: clicar num agente bloqueado abre o pedido de ajuda (a tarefa)', () => {
    const went: string[] = [];
    const dms: string[] = [];
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          {...sidebarProps({
            agents: [
              agentFixture({ id: 'a2', name: 'Tita', activity: blockedTask }),
              agentFixture({ id: 'a1', name: 'Bolt', activity: tool }),
            ],
            onNavigate: (href) => went.push(href),
            onOpenAgentDm: (id) => dms.push(id),
          })}
        />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Tita' }));
    expect(went).toEqual(['/tasks?task=t9']);
    fireEvent.click(screen.getByRole('link', { name: 'Bolt' }));
    expect(dms).toEqual(['a1']);
  });
});

describe('A12/A14: ficha do agente', () => {
  it('A12: o perfil mostra o rótulo vivo com o nome da ferramenta e o avatar running', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfile
          agent={agentFixture({ activity: tool })}
          tasks={[]}
          onOpenTask={() => {}}
        />
      </I18nextProvider>,
    );
    expect(screen.getByText('usando Bash')).toBeTruthy();
    expect(
      document
        .querySelector('.ay-idrow .ay-avatar')
        ?.getAttribute('data-state'),
    ).toBe('running');
    expect(
      screen.queryByRole('button', { name: 'Ver pedido de ajuda' }),
    ).toBeNull();
  });

  it('A14: bloqueado com tarefa abre a tarefa; sem tarefa abre o canal', () => {
    const tasks: string[] = [];
    const channels: string[] = [];
    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <AgentProfile
          agent={agentFixture({ activity: blockedTask })}
          tasks={[]}
          onOpenTask={(id) => tasks.push(id)}
          onOpenChannel={(id) => channels.push(id)}
        />
      </I18nextProvider>,
    );
    expect(screen.getByText('bloqueado · precisa de ajuda')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Ver pedido de ajuda' }),
    );
    expect(tasks).toEqual(['t9']);
    unmount();
    render(
      <I18nextProvider i18n={i18n}>
        <AgentProfile
          agent={agentFixture({
            activity: { state: 'waiting', detail: 'blocked', channelId: 'c4' },
          })}
          tasks={[]}
          onOpenTask={(id) => tasks.push(id)}
          onOpenChannel={(id) => channels.push(id)}
        />
      </I18nextProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Ver pedido de ajuda' }),
    );
    expect(channels).toEqual(['c4']);
  });
});

describe('A11: cabeçalho do canal', () => {
  const yardie: MemberRef = {
    kind: 'agent',
    id: 'a1',
    handle: 'yardie',
    name: 'Yardie',
    role: 'agent',
  };
  const mount = (activity: AgentActivity, channelId = 'd1') => {
    const { api, realtime } = createFakeChat();
    const opened: string[] = [];
    const full = {
      ...api,
      channels: async () => [
        channelFixture({ id: 'c1', name: 'geral' }),
        channelFixture({ id: 'd1', name: 'dm-d1', kind: 'dm', dmWith: yardie }),
      ],
      agents: async () => [
        agentFixture({ id: 'a1', name: 'Yardie', handle: 'yardie', activity }),
      ],
      markRead: async () => {},
    } as ChatApi;
    render(
      <Harness>
        <ChannelView
          api={full}
          realtime={realtime}
          orgId="o1"
          memberId="m1"
          userName="Ana"
          channelId={channelId}
          onOpenTask={(id) => opened.push(id)}
        />
      </Harness>,
    );
    return { opened };
  };

  it('A11: a DM mostra o rótulo vivo e o avatar com o estado', async () => {
    mount(tool);
    await waitFor(() => {
      const head = document.querySelector('.ay-chead') as HTMLElement;
      expect(head.textContent).toContain('usando Bash');
      expect(head.querySelector('.ay-avatar')?.getAttribute('data-state')).toBe(
        'running',
      );
    });
  });

  it('A14: na DM, "Ver pedido de ajuda" de agente bloqueado abre a tarefa', async () => {
    const { opened } = mount(blockedTask);
    await screen.findByText('Yardie', { selector: '.ay-chead h2' });
    const head = document.querySelector('.ay-chead') as HTMLElement;
    const button = await within(head).findByRole('button', {
      name: 'Ver pedido de ajuda',
    });
    fireEvent.click(button);
    expect(opened).toEqual(['t9']);
  });
});

describe('A15: movimento reduzido', () => {
  it('A15: o CSS da presença viva desliga as animações do ponto com prefers-reduced-motion', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'shell.css'), 'utf8');
    const start = css.indexOf('/* GUI-24: presença viva */');
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start);
    expect(block).toContain('.ay-st.block');
    const reduced = block.slice(
      block.indexOf('@media (prefers-reduced-motion: reduce)'),
    );
    expect(reduced).toContain('animation: none');
    expect(reduced).toContain('.ay-st');
    // nenhuma transição nova acima de 300 ms
    for (const m of block.matchAll(/transition:[^;]*?(\d+)ms/g))
      expect(Number(m[1])).toBeLessThanOrEqual(300);
  });
});
