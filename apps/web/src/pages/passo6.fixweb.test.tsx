import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { MemberRef, MessageDTO, RunDTO, StepDTO } from '../chat/types';
import { AgentConversations } from '../components/AgentConversations';
import { taskFixture } from '../tasks/fixtures';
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
const revisor: MemberRef = {
  kind: 'agent',
  id: 'a2',
  handle: 'revisor',
  name: 'Revisor',
  role: 'agent',
};
const dmCh = channelFixture({
  id: 'd1',
  name: 'dm-d1',
  kind: 'dm',
  dmWith: yardie,
});
const dms = [{ channelId: 'x1', with: revisor, messageCount: 1, lastAt: null }];
const when = new Date(Date.now() - 60_000).toISOString();

const mount = (
  over: Partial<ChatApi> = {},
  props: Partial<Parameters<typeof ChannelView>[0]> = {},
  channelId = 'd1',
  channels = [channelFixture({ id: 'c1', name: 'geral' }), dmCh],
) => {
  const { api, realtime } = createFakeChat();
  const full = {
    ...api,
    channels: async () => channels,
    markRead: async () => {},
    agentDms: async () => dms,
    agents: async () => [agentFixture({ id: 'a1', name: 'Yardie' })],
    ...over,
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
        onOpenTask={() => {}}
        {...props}
      />
    </Harness>,
  );
  return full;
};

const withStep = (): Partial<ChatApi> => {
  const message = {
    id: 'm1',
    channelId: 'd1',
    body: 'feito',
    hop: 0,
    createdAt: when,
    clientId: null,
    author: {
      kind: 'agent',
      id: 'a1',
      name: 'Yardie',
      handle: 'yardie',
      avatar: null,
    },
    runId: 'r1',
  } as MessageDTO;
  const run = {
    id: 'r1',
    agentId: 'a1',
    channelId: 'd1',
    triggerMessageId: null,
    status: 'done',
    errorCode: null,
    reason: 'message',
    taskId: null,
  } as unknown as RunDTO;
  const step = {
    runId: 'r1',
    channelId: 'd1',
    seq: 1,
    kind: 'message_sent',
    toolUseId: null,
    name: null,
    summary: 'Enviou DM para @revisor',
    ok: true,
    createdAt: when,
    to: '@revisor',
    targetChannelId: 'x1',
    messageId: 'mx',
  } as StepDTO;
  return {
    messages: async () => ({ messages: [message], runs: [run], steps: [step] }),
  };
};

describe('fix-web 6.05: DM agente↔agente', () => {
  it('link "Enviou DM para @revisor" abre a conversa somente leitura no painel, sem navegar', async () => {
    const nav = mock((_: string) => {});
    mount(withStep(), { onOpenChannel: nav });
    // GUI-25 (A8): run terminada fecha a linha do tempo em "N passos"; abre antes de seguir o link
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('stepsCount', { count: 1 }),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'revisor' }));
    expect(await screen.findByText('Yardie ↔ Revisor')).toBeTruthy();
    expect(nav).not.toHaveBeenCalled();
  });

  it('rota direta de canal fora de channels.data: somente leitura, sem composer nem Nova tarefa', async () => {
    mount({}, {}, 'x1');
    expect(await screen.findByText(T('dmReadOnlyFoot'))).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(new RegExp(T('taskNew')))).toBeNull();
  });

  it('não consulta members de canal desconhecido', async () => {
    const members = mock(async () => ({ members: [], agents: [] }));
    mount({ members }, {}, 'x1');
    await screen.findByText(T('dmReadOnlyFoot'));
    expect(members).not.toHaveBeenCalled();
  });
});

describe('fix-web 6.05: tarefas no perfil do agente na DM', () => {
  it('lista com includeSubtasks e clique abre no painel (sem navegar)', async () => {
    const tasks = mock(async (_o: string, _f?: unknown) => [
      taskFixture({ id: 't7', title: 'Revisar PR' }),
    ]);
    const onOpenTask = mock((_: string) => {});
    mount(
      {
        tasks: tasks as unknown as ChatApi['tasks'],
        task: async (_o: string, id: string) => ({
          task: taskFixture({ id, title: 'Revisar PR' }),
          events: [],
        }),
      },
      { onOpenTask },
    );
    fireEvent.click(
      await screen.findByRole('button', { name: T('dmProfile') }),
    );
    await waitFor(() =>
      expect(
        tasks.mock.calls.some(
          (c) =>
            (c[1] as { includeSubtasks?: boolean } | undefined)
              ?.includeSubtasks === true,
        ),
      ).toBe(true),
    );
    fireEvent.click(
      (await screen.findAllByText(/Revisar PR/))[0] as HTMLElement,
    );
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(
      await screen.findAllByRole('heading', { name: 'Revisar PR' }),
    ).toBeTruthy();
  });
});

describe('fix-web 6.05: aba Conversas', () => {
  it('retry de erro usa o Button do design', async () => {
    const { api, realtime } = createFakeChat();
    render(
      <Harness shell={false}>
        <AgentConversations
          api={
            {
              ...api,
              agentDms: async () => dms,
              messages: async () => {
                throw new Error('x');
              },
            } as ChatApi
          }
          realtime={realtime}
          orgId="o1"
          agent={agentFixture({ id: 'a1', name: 'Yardie' })}
          onOpenTask={() => {}}
          onOpenChannel={() => {}}
        />
      </Harness>,
    );
    fireEvent.click(await screen.findByText('Yardie ↔ Revisor'));
    const retry = await screen.findByRole('button', {
      name: new RegExp(T('retry')),
    });
    expect(retry.className).toContain('ay-btn');
  });
});
