import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { type AgentsTab, AgentsView } from '../pages/AgentsPage';
import { Harness, T } from '../testShell';
import { AgentConnectionsTab } from './AgentConnectionsTab';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const agentOf = async (api: ChatApi, id = 'a1'): Promise<AgentDTO> =>
  (await api.agents('o1')).find((a) => a.id === id) as AgentDTO;

const mount = (
  api: ChatApi,
  agent: AgentDTO,
  over: Partial<Parameters<typeof AgentConnectionsTab>[0]> = {},
) =>
  render(
    <Harness shell={false}>
      <AgentConnectionsTab
        api={api}
        orgId="o1"
        agent={agent}
        isOwner
        {...over}
      />
    </Harness>,
  );
const sw = (name: string) =>
  screen.getByRole('switch', { name }) as HTMLButtonElement;

describe('aba Conexões do agente', () => {
  it('grupos MCPs e CLIs com chaves, contagem e selos', async () => {
    const api = createFakeChat().api;
    const agent = {
      ...(await agentOf(api)),
      mcpServerIds: ['m1'],
      cliToolIds: ['c1'],
    };
    mount(api, agent);
    expect(await screen.findByRole('switch', { name: 'GitHub' })).toBeTruthy();
    expect(
      screen.getByText(T('connMcpCount', { n: 1, total: 4 })),
    ).toBeTruthy();
    expect(
      screen.getByText(T('connCliCount', { n: 1, total: 3 })),
    ).toBeTruthy();
    expect(sw('GitHub').getAttribute('aria-checked')).toBe('true');
    expect(sw('Filesystem').getAttribute('aria-checked')).toBe('false');
    expect(sw('GitHub CLI').getAttribute('aria-checked')).toBe('true');
    expect(screen.getAllByText(T('mcpStatusConnected')).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText(T('mcpTrustedNo')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(T('cliInstalled')).length).toBeGreaterThan(0);
  });

  it('explica o que é "confiável" e que MCP pede aprovação por padrão', async () => {
    const api = createFakeChat().api;
    mount(api, await agentOf(api));
    await screen.findByRole('switch', { name: 'GitHub' });
    expect(screen.getByText(T('connTrustedHelpMcp'))).toBeTruthy();
    expect(screen.getByText(T('connTrustedHelpCli'))).toBeTruthy();
  });

  it('MCP expirado fica desativado e orienta a reconectar em Configurações', async () => {
    const api = createFakeChat().api;
    const setMcp = mock(api.setAgentMcpServers);
    const onManage = mock((_tab: 'mcps' | 'clis') => {});
    mount(
      { ...api, setAgentMcpServers: setMcp } as ChatApi,
      await agentOf(api),
      {
        onManage,
      },
    );
    await screen.findByRole('switch', { name: 'Notion' });
    expect(sw('Notion').getAttribute('aria-disabled')).toBe('true');
    expect(sw('Notion').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw('Notion'));
    expect(setMcp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(T('connReconnectLink')));
    expect(onManage).toHaveBeenCalledWith('mcps');
  });

  it('CLI não instalada fica desativada e diz para instalar no computador do agente', async () => {
    const api = createFakeChat().api;
    const setCli = mock(api.setAgentCliTools);
    mount({ ...api, setAgentCliTools: setCli } as ChatApi, await agentOf(api));
    await screen.findByRole('switch', { name: 'Vercel' });
    expect(sw('Vercel').getAttribute('aria-disabled')).toBe('true');
    expect(
      screen.getByText(T('connInstallHint', { command: 'vercel' })),
    ).toBeTruthy();
    fireEvent.click(sw('Vercel'));
    expect(setCli).not.toHaveBeenCalled();
  });

  it('pede disponibilidade da CLI na máquina deste agente', async () => {
    const api = createFakeChat().api;
    const cliTools = mock(api.cliTools);
    mount({ ...api, cliTools } as ChatApi, await agentOf(api));
    await screen.findByRole('switch', { name: 'Vercel' });
    expect(cliTools.mock.calls[0]).toEqual(['o1', 'a1']);
  });

  it('ligar/desligar salva na hora com o conjunto completo e confirma com toast', async () => {
    const api = createFakeChat().api;
    const setMcp = mock(api.setAgentMcpServers);
    const setCli = mock(api.setAgentCliTools);
    const agent = {
      ...(await agentOf(api)),
      mcpServerIds: ['m1'],
      cliToolIds: [],
    };
    mount(
      {
        ...api,
        setAgentMcpServers: setMcp,
        setAgentCliTools: setCli,
      } as ChatApi,
      agent,
    );
    await screen.findByRole('switch', { name: 'Filesystem' });
    fireEvent.click(sw('Filesystem'));
    await waitFor(() => expect(setMcp).toHaveBeenCalled());
    expect(setMcp.mock.calls[0]?.slice(1)).toEqual(['a1', ['m1', 'm4']]);
    expect(await screen.findByText(T('connSaved'))).toBeTruthy();
    fireEvent.click(sw('AWS CLI'));
    await waitFor(() => expect(setCli).toHaveBeenCalled());
    expect(setCli.mock.calls[0]?.slice(1)).toEqual(['a1', ['c3']]);
    fireEvent.click(sw('GitHub'));
    await waitFor(() => expect(setMcp.mock.calls.length).toBe(2));
    expect(setMcp.mock.calls[1]?.[2]).toEqual([]);
  });

  it('erro ao salvar mostra toast de falha', async () => {
    const api = createFakeChat().api;
    const setMcp = mock(async () => {
      throw new Error('x');
    });
    mount(
      { ...api, setAgentMcpServers: setMcp } as unknown as ChatApi,
      await agentOf(api),
    );
    await screen.findByRole('switch', { name: 'Filesystem' });
    fireEvent.click(sw('Filesystem'));
    expect(await screen.findByText(T('connSaveFailed'))).toBeTruthy();
  });

  it('CLI ligada com Bash desligado: faixa âmbar que leva à aba Ferramentas', async () => {
    const api = createFakeChat().api;
    const onOpenTools = mock(() => {});
    const base = await agentOf(api);
    const agent = {
      ...base,
      cliToolIds: ['c1'],
      tools: base.tools.filter((x) => x !== 'Bash'),
    };
    mount(api, agent, { onOpenTools });
    const note = await screen.findByText(T('connBashOff'));
    expect(note.closest('[role="note"]')).toBeTruthy();
    fireEvent.click(screen.getByText(T('connBashOffLink')));
    expect(onOpenTools).toHaveBeenCalled();
  });

  it('sem Bash ou sem CLI ligada não há aviso', async () => {
    const api = createFakeChat().api;
    const base = await agentOf(api);
    mount(api, { ...base, cliToolIds: ['c1'] });
    await screen.findByRole('switch', { name: 'GitHub' });
    expect(screen.queryByText(T('connBashOff'))).toBeNull();
  });

  it('não-dono: faixa "só o dono" e chaves bloqueadas', async () => {
    const api = createFakeChat().api;
    const setMcp = mock(api.setAgentMcpServers);
    mount(
      { ...api, setAgentMcpServers: setMcp } as ChatApi,
      await agentOf(api),
      {
        isOwner: false,
      },
    );
    await screen.findByRole('switch', { name: 'GitHub' });
    expect(screen.getByText(T('ownerOnlyStrip'))).toBeTruthy();
    expect(
      sw('GitHub').disabled ||
        sw('GitHub').getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    fireEvent.click(sw('GitHub'));
    expect(setMcp).not.toHaveBeenCalled();
  });

  it('nada cadastrado: vazio com caminho para Configurações', async () => {
    const api = createFakeChat().api;
    const onManage = mock((_t: 'mcps' | 'clis') => {});
    mount(
      {
        ...api,
        mcpServers: async () => [],
        cliTools: async () => [],
      } as ChatApi,
      await agentOf(api),
      { onManage },
    );
    expect(await screen.findByTestId('connections-empty')).toBeTruthy();
    fireEvent.click(screen.getByText(T('connManage')));
    expect(onManage).toHaveBeenCalled();
  });

  it('carrega com skeleton e mostra erro se a listagem falha', async () => {
    const api = createFakeChat().api;
    mount(
      {
        ...api,
        mcpServers: async () => {
          throw new Error('x');
        },
      } as ChatApi,
      await agentOf(api),
    );
    expect(await screen.findByText(T('connLoadFailed'))).toBeTruthy();
  });
});

describe('painel do agente em Agentes e times', () => {
  it('a aba Conexões vem entre Ferramentas e Skills', async () => {
    const api = createFakeChat().api;
    render(
      <Harness
        qc={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AgentsView
          api={api}
          orgId="o1"
          isOwner
          tab={'agents' as AgentsTab}
          onTab={() => {}}
          onSelect={() => {}}
          onOpenTask={() => {}}
          selectedId="a3"
        />
      </Harness>,
    );
    await screen.findAllByTestId('agent-card');
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    const i = tabs.indexOf(T('agentPanelTools'));
    expect(tabs[i + 1]).toBe(T('agentPanelConnections'));
    expect(tabs[i + 2]).toBe(T('agentPanelSkills'));
    fireEvent.click(
      screen.getByRole('tab', { name: T('agentPanelConnections') }),
    );
    expect(await screen.findByRole('switch', { name: 'GitHub' })).toBeTruthy();
  });
});
