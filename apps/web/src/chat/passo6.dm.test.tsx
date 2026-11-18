import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import type { AgentDTO, MemberRef } from '../chat/types';
import { NewDmModal } from '../components/NewDmModal';
import i18n from '../i18n';
import { Sidebar, type SidebarProps } from '../shell/Sidebar';
import { agentFixture, channelFixture } from '../team/fixtures';
import { applyTeamEvent, channelsKey } from '../team/teamCache';
import { applyDmLive, dmEntries } from './dm';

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

const sbProps = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  userId: 'u1',
  userName: 'Ana',
  orgName: 'Agents Yard',
  channels: [
    { id: 'c1', name: 'geral', unread: 0 },
    { id: 'c2', name: 'site-novo', unread: 3 },
  ],
  dms: [
    { id: 'd1', unread: 2, dmWith: yardie },
    { id: 'd2', unread: 0, dmWith: marina },
  ],
  agents: [agentFixture({ id: 'a1', name: 'Yardie', handle: 'yardie' })],
  teams: [],
  presence: { a1: { dot: 'work', waiting: 0 } },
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
  ...over,
});
const sidebar = (over: Partial<SidebarProps> = {}) =>
  render(
    <I18nextProvider i18n={i18n}>
      <Sidebar {...sbProps(over)} />
    </I18nextProvider>,
  );

describe('A9: lateral com mensagens diretas', () => {
  it('seção "Mensagens diretas" vem logo após Canais, com o outro participante', () => {
    sidebar();
    const heads = [...document.querySelectorAll('.ay-sec-toggle')].map(
      (e) => e.textContent?.replace('▾', '').trim(),
    );
    expect(heads.slice(0, 2)).toEqual([T('channels'), T('dmSection')]);
    const dm = screen.getByRole('link', { name: /Yardie.*2/ });
    expect(dm.getAttribute('href')).toBe('/channels/d1');
    expect(screen.getByRole('link', { name: 'Marina' })).toBeTruthy();
  });

  it('DM com agente mostra o ponto de estado; DM com pessoa, não', () => {
    sidebar();
    const yd = screen.getByRole('link', { name: /Yardie/ });
    expect(
      within(yd).getByRole('img', { name: T('presenceWorking') }),
    ).toBeTruthy();
    const mr = screen.getByRole('link', { name: 'Marina' });
    expect(mr.querySelector('.ay-st')).toBeNull();
  });

  it('badge de acento com as não lidas nas DMs e nos canais; zero não mostra', () => {
    sidebar();
    expect(
      screen.getByRole('link', { name: /Yardie/ }).querySelector(
        '.ay-badge-n.accent',
      )?.textContent,
    ).toBe('2');
    expect(
      screen.getByRole('link', { name: /site-novo/ }).querySelector(
        '.ay-badge-n.accent',
      )?.textContent,
    ).toBe('3');
    expect(
      screen.getByRole('link', { name: 'geral' }).querySelector('.ay-badge-n'),
    ).toBeNull();
  });

  it('"+" da seção abre Nova mensagem', () => {
    const onNewDm = mock(() => {});
    sidebar({ onNewDm });
    fireEvent.click(screen.getByRole('button', { name: T('dmNew') }));
    expect(onNewDm).toHaveBeenCalled();
  });

  it('DM ativa recebe aria-current', () => {
    sidebar({ pathname: '/channels/d1' });
    expect(
      screen.getByRole('link', { name: /Yardie/ }).getAttribute('aria-current'),
    ).toBe('page');
  });
});

describe('A9: cache e eventos de tempo real', () => {
  it('dmEntries separa DMs dos canais e ignora DM sem o outro participante', () => {
    const list = [
      channelFixture({ id: 'c1' }),
      channelFixture({ id: 'd1', kind: 'dm', dmWith: yardie, unread: 1 }),
      channelFixture({ id: 'd9', kind: 'dm', dmWith: null }),
    ];
    expect(dmEntries(list).map((d) => d.id)).toEqual(['d1']);
  });

  it('channel.unread atualiza o contador no cache de canais', () => {
    const qc = new QueryClient();
    qc.setQueryData(channelsKey('o1'), [channelFixture({ id: 'c1' })]);
    applyTeamEvent(qc, 'o1', {
      type: 'channel.unread',
      channelId: 'c1',
      unread: 4,
    });
    expect(
      qc.getQueryData<{ unread: number }[]>(channelsKey('o1'))?.[0]?.unread,
    ).toBe(4);
  });

  const live = (over: Partial<Parameters<typeof applyDmLive>[0]> = {}) => {
    const qc = new QueryClient();
    qc.setQueryData(channelsKey('o1'), [channelFixture({ id: 'd1' })]);
    const notify = mock((_: unknown) => {});
    const args = {
      qc,
      orgId: 'o1',
      currentChannelId: 'c1',
      notify,
      event: {
        type: 'notification' as const,
        kind: 'dm' as const,
        channelId: 'd1',
        from: yardie,
        preview: 'Deploy saiu',
      },
      ...over,
    };
    applyDmLive(args);
    return { qc, notify };
  };

  it('notification de DM fora dela chama o toast com remetente e prévia', () => {
    const { notify } = live();
    expect(notify).toHaveBeenCalledWith({
      channelId: 'd1',
      from: yardie,
      preview: 'Deploy saiu',
    });
  });

  it('notification da DM que já está aberta não faz toast', () => {
    const { notify } = live({ currentChannelId: 'd1' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('channel.unread da conversa aberta não reacende o badge', () => {
    const { qc } = live({
      currentChannelId: 'd1',
      event: { type: 'channel.unread', channelId: 'd1', unread: 1 },
    });
    expect(
      qc.getQueryData<{ unread: number }[]>(channelsKey('o1'))?.[0]?.unread,
    ).toBe(0);
  });

  it('channel.unread de outra conversa atualiza o badge', () => {
    const { qc } = live({
      event: { type: 'channel.unread', channelId: 'd1', unread: 1 },
    });
    expect(
      qc.getQueryData<{ unread: number }[]>(channelsKey('o1'))?.[0]?.unread,
    ).toBe(1);
  });
});

describe('A9: modal Nova mensagem', () => {
  const people = [
    { id: 'm1', name: 'Ana' },
    { id: 'm2', name: 'Marina' },
  ];
  const agents = [
    agentFixture({ id: 'a1', name: 'Yardie', handle: 'yardie' }),
    agentFixture({ id: 'a2', name: 'Revisor', handle: 'revisor' }),
  ] as AgentDTO[];
  const modal = (onPick = mock(async (_: unknown) => {})) => {
    const onClose = mock(() => {});
    render(
      <I18nextProvider i18n={i18n}>
        <NewDmModal
          people={people}
          agents={agents}
          selfId="m1"
          onPick={onPick}
          onClose={onClose}
        />
      </I18nextProvider>,
    );
    return { onPick, onClose };
  };

  it('é um diálogo; lista pessoas (sem o próprio usuário) e agentes', () => {
    modal();
    const dlg = screen.getByRole('dialog', { name: T('dmNew') });
    expect(within(dlg).getByText('Marina')).toBeTruthy();
    expect(within(dlg).getByText('Yardie')).toBeTruthy();
    expect(within(dlg).queryByText('Ana')).toBeNull();
  });

  it('a busca filtra por nome e handle', () => {
    modal();
    fireEvent.change(screen.getByPlaceholderText(T('dmNewSearch')), {
      target: { value: 'revis' },
    });
    expect(screen.queryByText('Marina')).toBeNull();
    expect(screen.getByText('Revisor')).toBeTruthy();
  });

  it('escolher agente e pessoa chama onPick com o tipo certo e fecha', async () => {
    const { onPick, onClose } = modal();
    fireEvent.click(screen.getByRole('button', { name: /Yardie/ }));
    await Promise.resolve();
    expect(onPick).toHaveBeenCalledWith({ kind: 'agent', id: 'a1' });
    fireEvent.click(screen.getByRole('button', { name: /Marina/ }));
    await Promise.resolve();
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'member', id: 'm2' });
    await new Promise((r) => setTimeout(r, 0));
    expect(onClose).toHaveBeenCalled();
  });

  it('Esc fecha', () => {
    const { onClose } = modal();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('sem resultado mostra aviso', () => {
    modal();
    fireEvent.change(screen.getByPlaceholderText(T('dmNewSearch')), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText(T('dmNewNone'))).toBeTruthy();
  });
});
