import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { ChannelView } from './ChannelPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const mount = (over: Partial<ChatApi> = {}, memberId = 'm1') => {
  const { api, realtime } = createFakeChat();
  return render(
    <Harness>
      <ChannelView
        api={{ ...api, ...over } as ChatApi}
        realtime={realtime}
        orgId="o1"
        memberId={memberId}
        userName="Ana"
        channelId="c1"
        onOpenTask={() => {}}
      />
    </Harness>,
  );
};
const empty = { messages: [], runs: [] };

describe('ChannelView: estados', () => {
  it('carregando: skeleton com aria-busy', () => {
    mount({ messages: () => new Promise(() => {}) });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('vazio: convida a criar a primeira tarefa', async () => {
    mount({ messages: async () => empty });
    expect(await screen.findByText(T('channelEmptyBody'))).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: new RegExp(T('taskNew')) }).length,
    ).toBeGreaterThan(0);
  });

  it('erro: alerta com tentar de novo', async () => {
    mount({
      messages: async () => {
        throw new Error('x');
      },
    });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(T('channelErrorTitle'))).toBeTruthy();
    expect(
      within(alert).getByRole('button', { name: new RegExp(T('retry')) }),
    ).toBeTruthy();
  });

  it('offline: barra quando a última execução falhou com machine_offline', async () => {
    mount({
      messages: async () => ({
        messages: [],
        runs: [
          {
            id: 'r1',
            agentId: 'a1',
            channelId: 'c1',
            triggerMessageId: 'x',
            status: 'failed',
            errorCode: 'machine_offline',
          },
        ],
      }),
    });
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByText(/yardie/)).toBeTruthy();
  });

  const offlineBarOf = async () =>
    (await screen.findByText(/reconectar/)).closest(
      '[role="status"]',
    ) as HTMLElement;

  const offlineRun: Partial<ChatApi> = {
    messages: async () => ({
      messages: [],
      runs: [
        {
          id: 'r1',
          agentId: 'a1',
          channelId: 'c1',
          triggerMessageId: 'x',
          status: 'failed',
          errorCode: 'machine_offline',
        },
      ],
    }),
  };

  it('fatia design A1: barra diz "computador" e não "máquina"', async () => {
    mount(offlineRun);
    const bar = await offlineBarOf();
    expect(bar.textContent).toMatch(/computador reconectar/);
    expect(bar.textContent).not.toMatch(/máquina/);
  });

  it('fatia design A2: barra tem o botão "Ver agente"', async () => {
    mount(offlineRun);
    const bar = await offlineBarOf();
    expect(
      within(bar).getByRole('button', { name: T('offlineSee') }),
    ).toBeTruthy();
  });

  it('fatia design A3: sem agente offline não há barra nem "Ver agente"', async () => {
    mount({ messages: async () => empty });
    await screen.findByText(T('channelEmptyBody'));
    expect(screen.queryByText(/reconectar/)).toBeNull();
    expect(screen.queryByRole('button', { name: T('offlineSee') })).toBeNull();
  });

  it('membros: a própria pessoa aparece com "(você)" usando org.memberId (não o id do usuário)', async () => {
    mount();
    await screen.findAllByRole('tab');
    fireEvent.click(screen.getByRole('tab', { name: T('panelTabMembers') }));
    expect(await screen.findByText(`Ana (${T('you')})`)).toBeTruthy();
  });

  it('membros: sem coincidir com memberId não marca ninguém como "(você)"', async () => {
    mount({}, 'outro');
    await screen.findAllByRole('tab');
    fireEvent.click(screen.getByRole('tab', { name: T('panelTabMembers') }));
    expect((await screen.findAllByText('Ana')).length).toBeGreaterThan(0);
    expect(screen.queryByText(`Ana (${T('you')})`)).toBeNull();
  });

  it('membros: presença vem de AgentDTO.activity (agente trabalhando)', async () => {
    const { api } = createFakeChat();
    const agents = await api.agents('o1');
    mount({
      agents: async () =>
        agents.map((a) =>
          a.id === 'a1' ? { ...a, activity: { state: 'working' } } : a,
        ),
    });
    await screen.findAllByRole('tab');
    fireEvent.click(screen.getByRole('tab', { name: T('panelTabMembers') }));
    await waitFor(() =>
      expect(
        screen.getAllByRole('img', { name: T('presenceWorking') }).length,
      ).toBeGreaterThan(0),
    );
  });
});
