import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { ChannelDTO, MemberRef, MessageDTO, StepDTO } from '../chat/types';
import { AgentConversations } from '../components/AgentConversations';
import { AgentProfile } from '../components/AgentPanel';
import { StepsList } from '../components/StepsList';
import { TaskActivityView } from '../components/TaskPanel';
import { eventFixture, taskFixture } from '../tasks/fixtures';
import { agentFixture, channelFixture } from '../team/fixtures';
import { Harness, T } from '../testShell';
import { ChannelView } from './ChannelPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const yardie: MemberRef = {
  kind: 'agent',
  id: 'a1',
  handle: 'yardie',
  name: 'Yardie',
  role: 'agent',
};
const marina: MemberRef = { kind: 'member', id: 'm2', name: 'Marina' };
const dm = (id: string, who: MemberRef): ChannelDTO =>
  channelFixture({
    id,
    name: `dm-${id}`,
    kind: 'dm',
    dmWith: who,
    unread: 2,
  });

const mount = (
  over: Partial<ChatApi> = {},
  props: Partial<Parameters<typeof ChannelView>[0]> = {},
  channelId = 'd1',
) => {
  const { api, realtime } = createFakeChat();
  const full = {
    ...api,
    channels: async () => [
      channelFixture({ id: 'c1', name: 'geral' }),
      dm('d1', yardie),
      dm('d2', marina),
    ],
    markRead: async () => {},
    ...over,
  } as ChatApi;
  const r = render(
    <Harness>
      <ChannelView
        api={full}
        realtime={realtime}
        orgId="o1"
        memberId="m1"
        userName="Ana"
        channelId={channelId}
        onOpenTask={() => {}}
        {...props}
      />
    </Harness>,
  );
  return { ...r, api: full };
};
const header = async (name: string) => {
  await screen.findByText(name, { selector: '.ay-chead h2' });
  return document.querySelector('.ay-chead') as HTMLElement;
};
const msgs =
  (list: Partial<MessageDTO>[]): ChatApi['messages'] =>
  async () => ({
    messages: list.map((m, i) => ({
      id: `msg-${i + 1}`,
      channelId: 'd1',
      body: `texto ${i + 1}`,
      hop: 0,
      createdAt: new Date(Date.now() - (10 - i) * 60_000).toISOString(),
      clientId: null,
      author: { kind: 'member', id: 'm2', name: 'Marina' },
      runId: null,
      ...m,
    })) as MessageDTO[],
    runs: [],
  });

describe('A9: tela de DM', () => {
  it('cabeçalho com nome e estado do outro; sem "Nova tarefa"; um botão Perfil (agente)', async () => {
    mount({ messages: msgs([{ body: 'oi' }]) });
    const head = await header('Yardie');
    expect(within(head).getByText(T('presenceWorking'))).toBeTruthy();
    expect(
      within(head).queryByRole('button', { name: new RegExp(T('taskNew')) }),
    ).toBeNull();
    expect(
      within(head).getByRole('button', { name: T('dmProfile') }),
    ).toBeTruthy();
    expect(
      within(head).queryByRole('button', { name: T('dmConversations') }),
    ).toBeNull();
    expect(
      within(head).queryByRole('button', { name: new RegExp(T('dmMessage')) }),
    ).toBeNull();
    expect(document.querySelector('.ay-chead .hash')).toBeNull();
  });

  it('painel da DM: Perfil · Ferramentas · Conexões · Skills · Memória · Conversas · Tarefas · Atividade, sem Configurar', async () => {
    mount({ messages: msgs([{ body: 'oi' }]) });
    await screen.findAllByRole('tab');
    expect(screen.queryByRole('tab', { name: T('panelTabConfig') })).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual([
      T('dmProfile'),
      T('agentPanelTools'),
      T('agentPanelConnections'),
      T('agentPanelSkills'),
      T('agentPanelMemory'),
      T('panelTabConversations'),
      T('panelTabTasks'),
      T('agentPanelActivity'),
    ]);
  });

  it('DM com pessoa: sem Perfil nem Conversas', async () => {
    mount({ messages: msgs([{ body: 'oi' }]) }, {}, 'd2');
    const head = await header('Marina');
    expect(
      within(head).queryByRole('button', { name: T('dmConversations') }),
    ).toBeNull();
    expect(
      within(head).queryByRole('button', { name: T('dmProfile') }),
    ).toBeNull();
  });

  it('vazia: convida a começar a conversa, sem @', async () => {
    mount({ messages: msgs([]) });
    expect(
      await screen.findByText(T('dmEmptyTitle', { name: 'Yardie' })),
    ).toBeTruthy();
    expect(screen.getByText(T('dmEmptyBody'))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: new RegExp(T('taskNew')) }),
    ).toBeNull();
  });

  it('composer fala com o outro', async () => {
    mount({ messages: msgs([{ body: 'oi' }]) });
    expect(
      await screen.findByPlaceholderText(T('dmComposer', { name: 'Yardie' })),
    ).toBeTruthy();
  });

  it('marca como lida com o id da última mensagem e zera o badge no cache', async () => {
    const markRead = mock(async (_o: string, _c: string, _m: string) => {});
    mount({ messages: msgs([{}, {}]), markRead });
    await waitFor(() =>
      expect(markRead).toHaveBeenCalledWith('o1', 'd1', 'msg-2'),
    );
  });

  it('canal comum também marca como lido', async () => {
    const markRead = mock(async (_o: string, _c: string, _m: string) => {});
    mount({ markRead }, {}, 'c1');
    await waitFor(() => expect(markRead).toHaveBeenCalled());
    expect(markRead.mock.calls[0]?.[1]).toBe('c1');
  });

  it('Perfil no cabeçalho abre o painel na aba Perfil', async () => {
    mount({ messages: msgs([{}]) });
    fireEvent.click(
      await screen.findByRole('button', { name: T('dmProfile') }),
    );
    expect(
      screen
        .getByRole('tab', { name: T('dmProfile') })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('aba Tarefas lista as tarefas do agente; abrir mostra o detalhe com "← Tarefas"', async () => {
    mount({
      messages: msgs([{}]),
      tasks: (async () => [
        taskFixture({ id: 't7', title: 'Revisar PR' }),
      ]) as unknown as ChatApi['tasks'],
      task: async (_o: string, id: string) => ({
        task: taskFixture({ id, title: 'Revisar PR' }),
        events: [],
      }),
    });
    fireEvent.click(
      await screen.findByRole('tab', { name: T('panelTabTasks') }),
    );
    fireEvent.click(await screen.findByText(/Revisar PR/));
    const back = await screen.findByRole('button', {
      name: T('dmBackTasks'),
    });
    fireEvent.click(back);
    expect(await screen.findByText(/Revisar PR/)).toBeTruthy();
  });

  it('aba Atividade mostra o estado e as tarefas do agente', async () => {
    mount({ messages: msgs([{}]) });
    fireEvent.click(
      await screen.findByRole('tab', { name: T('agentPanelActivity') }),
    );
    expect(await screen.findByText(T('agentActivityNow'))).toBeTruthy();
  });
});

describe('A9: abrir a DM pelo canal e pelo agente', () => {
  it('lista de membros do canal tem ✉ Mensagem para os outros (não para você)', async () => {
    const onOpenDm = mock((_: unknown) => {});
    mount({}, { onOpenDm }, 'c1');
    await screen.findAllByRole('tab');
    fireEvent.click(screen.getByRole('tab', { name: T('panelTabMembers') }));
    expect(
      screen.queryByRole('button', { name: T('dmMessageTo', { name: 'Ana' }) }),
    ).toBeNull();
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('dmMessageTo', { name: 'Yardie' }),
      }),
    );
    expect(onOpenDm).toHaveBeenCalledWith({ kind: 'agent', id: 'a1' });
  });

  it('painel do agente: botão primário Mensagem abre a DM', () => {
    const onMessage = mock((_: string) => {});
    render(
      <Harness shell={false}>
        <AgentProfile
          agent={agentFixture({ id: 'a1', name: 'Yardie' })}
          tasks={[]}
          onOpenTask={() => {}}
          onMessage={onMessage}
        />
      </Harness>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('dmMessage')) }),
    );
    expect(onMessage).toHaveBeenCalledWith('a1');
  });
});

describe('A9: aba Conversas do agente (somente leitura)', () => {
  const dms = [
    {
      channelId: 'x1',
      with: {
        kind: 'agent' as const,
        id: 'a2',
        handle: 'revisor',
        name: 'Revisor',
        role: 'agent' as const,
      },
      messageCount: 3,
      lastAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    },
  ];
  const conv = (over: Partial<ChatApi> = {}) => {
    const { api, realtime } = createFakeChat();
    const full = {
      ...api,
      agentDms: async () => dms,
      messages: msgs([
        {
          body: 'Pode revisar o PR?',
          author: {
            kind: 'agent',
            id: 'a1',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
          sentByTask: { id: 't1', title: 'Deploy em produção' },
        },
      ]),
      ...over,
    } as ChatApi;
    return render(
      <Harness shell={false}>
        <AgentConversations
          api={full}
          realtime={realtime}
          orgId="o1"
          agent={agentFixture({ id: 'a1', name: 'Yardie' })}
          onOpenTask={() => {}}
          onOpenChannel={() => {}}
        />
      </Harness>,
    );
  };

  it('lista "Yardie ↔ Revisor" com contagem de mensagens', async () => {
    conv();
    expect(await screen.findByText('Yardie ↔ Revisor')).toBeTruthy();
    expect(
      screen.getByText(new RegExp(T('dmConvMsgs', { count: 3 }))),
    ).toBeTruthy();
  });

  it('estado vazio', async () => {
    conv({ agentDms: async () => [] });
    expect(await screen.findByText(T('dmConvEmpty'))).toBeTruthy();
  });

  it('clicar abre a conversa: selo, mensagens, sem composer; "← Conversas" volta', async () => {
    conv();
    fireEvent.click(await screen.findByText('Yardie ↔ Revisor'));
    expect(await screen.findByText('Pode revisar o PR?')).toBeTruthy();
    expect(screen.getByText(T('dmAgentConvBadge'))).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByText(T('dmBack')));
    expect(await screen.findByText('Yardie ↔ Revisor')).toBeTruthy();
    expect(screen.queryByText('Pode revisar o PR?')).toBeNull();
  });
});

describe('A9: selo "via tarefa"', () => {
  it('mensagem com sentByTask mostra o selo; clicar abre a tarefa no painel', async () => {
    const task = taskFixture({ id: 't9', title: 'Deploy em produção' });
    const onTask = mock(async (_o: string, id: string) => ({
      task: { ...task, id },
      events: [],
    }));
    mount({
      messages: msgs([
        {
          body: 'Deploy saiu',
          author: {
            kind: 'agent',
            id: 'a1',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
          runId: 'r9',
          sentByTask: { id: 't9', title: 'Deploy em produção' },
        },
      ]),
      task: onTask,
    });
    const via = await screen.findByRole('button', {
      name: new RegExp(T('viaTask', { title: 'Deploy em produção' })),
    });
    fireEvent.click(via);
    await waitFor(() => expect(onTask).toHaveBeenCalled());
    expect(
      await screen.findAllByRole('heading', { name: 'Deploy em produção' }),
    ).toBeTruthy();
  });
});

describe('A9: passo "Enviou para"', () => {
  const step = (over: Partial<StepDTO>): StepDTO => ({
    runId: 'r1',
    channelId: 'c1',
    seq: 1,
    kind: 'message_sent',
    toolUseId: null,
    name: null,
    summary: 'Enviou para #geral',
    ok: true,
    createdAt: new Date().toISOString(),
    ...over,
  });
  const steps = (
    list: StepDTO[],
    onOpenChannel: (id: string) => void = () => {},
  ) =>
    render(
      <Harness shell={false}>
        <StepsList steps={list} active={false} onOpenChannel={onOpenChannel} />
      </Harness>,
    );

  it('canal: "Enviou para #geral" com link que abre o canal', () => {
    const open = mock((_: string) => {});
    steps(
      [step({ to: '#geral', targetChannelId: 'c1', messageId: 'm1' })],
      open,
    );
    fireEvent.click(screen.getByText(/Enviou para/));
    const link = screen.getByRole('button', { name: '#geral' });
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('c1');
    expect(
      screen.getByText(T('stepSentChannel', { to: '' }).trim(), {
        exact: false,
      }),
    ).toBeTruthy();
  });

  it('DM: "Enviou DM para Marina"', () => {
    steps([step({ to: 'Marina', targetChannelId: 'd2', messageId: 'm1' })]);
    expect(
      screen.getByText(T('stepSentDm', { to: '' }).trim(), { exact: false }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Marina' })).toBeTruthy();
  });

  it('atividade da tarefa: evento message_sent com rótulo e link', () => {
    const open = mock((_: string) => {});
    render(
      <Harness shell={false}>
        <TaskActivityView
          events={[
            eventFixture({
              seq: 1,
              kind: 'message_sent',
              data: { to: '#geral', channelId: 'c1', messageId: 'm1' },
            }),
          ]}
          feed={{}}
          taskId="t1"
          agentName={() => 'x'}
          onOpenChannel={open}
        />
      </Harness>,
    );
    expect(screen.getByText(T('taskEvent_message_sent'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '#geral' }));
    expect(open).toHaveBeenCalledWith('c1', 'a2');
  });
});

describe('Cabeçalho do canal: plural', () => {
  it('1 membro (singular) e N membros', async () => {
    mount({ messages: msgs([{}]) }, {}, 'c1');
    expect(await screen.findByText(/1 membro ·/)).toBeTruthy();
    expect(screen.queryByText(/1 membros/)).toBeNull();
  });
});
