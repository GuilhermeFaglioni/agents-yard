import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { QueryClient, useQuery } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { AgentConnectionsTab } from '../components/AgentConnectionsTab';
import { agentsKey, applyTeamEvent } from '../team/teamCache';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
const realOpen = window.open;
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  window.open = realOpen;
});

const view = (api: ChatApi, tab: 'mcps' | 'clis') =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner
        tab={tab}
      />
    </Harness>,
  );
const rowOf = async (name: string) =>
  (await screen.findAllByTestId('connection-row')).find((r) =>
    within(r).queryByText(name),
  ) as HTMLElement;
const openRow = async (name: string) =>
  fireEvent.click(within(await rowOf(name)).getByTestId('connection-open'));
const stubOpen = () => {
  const open = mock(() => null);
  window.open = open as unknown as typeof window.open;
  return open;
};

describe('Configurações: tabs sem overflow (360px)', () => {
  it('o controle de abas rola na horizontal e o CSS limita a largura', () => {
    view(createFakeChat().api, 'mcps');
    const tabs = screen.getByRole('tablist', { name: T('settings') });
    expect(tabs.className).toContain('sc');
    const css = readFileSync(new URL('../pages.css', import.meta.url), 'utf8');
    const rule = css.match(/\.ay-toolbar \.ay-seg \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('max-width: 100%');
  });
});

describe('linhas de MCP: sem botão dentro de botão', () => {
  it('Reconectar é um <button> irmão da área que abre o painel', async () => {
    view(createFakeChat().api, 'mcps');
    const row = await rowOf('Notion');
    expect(row.querySelector('[role="button"]')).toBeNull();
    const reconnect = within(row).getByText(T('mcpReconnect'));
    expect(reconnect.closest('button')?.parentElement?.closest('button')).toBe(
      null,
    );
    const open = within(row).getByTestId('connection-open');
    expect(open.tagName).toBe('BUTTON');
    expect(open.contains(reconnect)).toBe(false);
    fireEvent.click(reconnect);
    expect(screen.queryByTestId('connection-editor')).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByTestId('connection-editor')).toBeTruthy();
  });

  it('Reconectar mostra loading e ignora cliques duplicados', async () => {
    const api = createFakeChat().api;
    let release: (v: { authorizationUrl: string }) => void = () => {};
    const connect = mock(
      () =>
        new Promise<{ authorizationUrl: string }>((r) => {
          release = r;
        }),
    );
    const open = stubOpen();
    view({ ...api, connectMcpServer: connect } as unknown as ChatApi, 'mcps');
    const row = await rowOf('Notion');
    const btn = within(row).getByText(T('mcpReconnect')).closest('button');
    fireEvent.click(btn as HTMLElement);
    fireEvent.click(btn as HTMLElement);
    await waitFor(() =>
      expect((btn as HTMLButtonElement).getAttribute('aria-busy')).toBe('true'),
    );
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(connect).toHaveBeenCalledTimes(1);
    release({ authorizationUrl: 'https://auth.exemplo.dev/authorize?state=x' });
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((btn as HTMLButtonElement).disabled).toBe(false),
    );
  });
});

describe('editar MCP/CLI: draft sincroniza com o DTO salvo', () => {
  it('MCP stdio: variável nova vira "definido" e o próximo salvar não é bloqueado', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateMcpServer);
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('Filesystem');
    const panel = await screen.findByTestId('connection-editor');
    fireEvent.click(within(panel).getByText(T('secretSwap')));
    fireEvent.change(within(panel).getByLabelText(T('secretValue')), {
      target: { value: 'debug' },
    });
    fireEvent.click(within(panel).getByText(`＋ ${T('secretAdd')}`));
    fireEvent.change(within(panel).getByLabelText(T('secretName')), {
      target: { value: 'NEW_VAR' },
    });
    const values = within(panel).getAllByLabelText(T('secretValue'));
    fireEvent.change(values[values.length - 1] as HTMLElement, {
      target: { value: 'x' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toMatchObject({
      env: { LOG_LEVEL: 'debug', NEW_VAR: 'x' },
    });
    await waitFor(() =>
      expect(within(panel).getAllByText(T('secretSet'))).toHaveLength(2),
    );
    expect(panel.querySelectorAll('input[type="password"]').length).toBe(0);
    fireEvent.change(within(panel).getByLabelText(T('mcpCommand')), {
      target: { value: 'node' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]?.[2]).toMatchObject({ command: 'node' });
    expect(update.mock.calls[1]?.[2]).not.toHaveProperty('env');
  });

  it('CLI: variável nova vira "definido" e o próximo salvar não é bloqueado', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateCliTool);
    view({ ...api, updateCliTool: update } as ChatApi, 'clis');
    await openRow('GitHub CLI');
    const panel = await screen.findByTestId('connection-editor');
    fireEvent.click(within(panel).getByText(T('secretSwap')));
    fireEvent.change(within(panel).getByLabelText(T('secretValue')), {
      target: { value: 'tok' },
    });
    fireEvent.click(within(panel).getByText(`＋ ${T('secretAdd')}`));
    fireEvent.change(within(panel).getByLabelText(T('secretName')), {
      target: { value: 'NEW_VAR' },
    });
    const values = within(panel).getAllByLabelText(T('secretValue'));
    fireEvent.change(values[values.length - 1] as HTMLElement, {
      target: { value: 'x' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(panel).getAllByText(T('secretSet'))).toHaveLength(2),
    );
    fireEvent.change(within(panel).getByLabelText(T('cliDescription')), {
      target: { value: 'Outra' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]?.[2]).not.toHaveProperty('env');
  });

  it('Trocar e Remover têm rótulo acessível com o nome da variável', async () => {
    view(createFakeChat().api, 'clis');
    await openRow('GitHub CLI');
    const panel = await screen.findByTestId('connection-editor');
    expect(
      within(panel).getByRole('button', {
        name: T('secretSwapNamed', { name: 'GH_TOKEN' }),
      }),
    ).toBeTruthy();
    expect(
      within(panel).getByRole('button', {
        name: T('secretRemoveNamed', { name: 'GH_TOKEN' }),
      }),
    ).toBeTruthy();
  });
});

describe('editar MCP: alternar transporte e autenticação', () => {
  it('http com cabeçalho → stdio envia só comando e transporte', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateMcpServer);
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('servidor-teste');
    const panel = await screen.findByTestId('connection-editor');
    fireEvent.click(
      within(panel).getByRole('tab', { name: T('mcpTypeStdio') }),
    );
    expect(within(panel).queryByLabelText(T('mcpUrl'))).toBeNull();
    fireEvent.change(within(panel).getByLabelText(T('mcpCommand')), {
      target: { value: 'node' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const body = update.mock.calls[0]?.[2] ?? {};
    expect(body).toMatchObject({
      transport: 'stdio',
      auth: 'none',
      command: 'node',
    });
    expect(body).not.toHaveProperty('url');
    expect(body).not.toHaveProperty('headers');
  });

  it('cabeçalho → OAuth não reenvia cabeçalho; OAuth → cabeçalho exige o valor', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateMcpServer);
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('servidor-teste');
    let panel = await screen.findByTestId('connection-editor');
    fireEvent.click(
      within(panel).getByRole('tab', { name: T('mcpAuthOauth') }),
    );
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toMatchObject({ auth: 'oauth' });
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('headers');
    cleanup();
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('Notion');
    panel = await screen.findByTestId('connection-editor');
    fireEvent.click(
      within(panel).getByRole('tab', { name: T('mcpAuthHeader') }),
    );
    fireEvent.click(within(panel).getByText(T('agentSave')));
    expect(await within(panel).findByText(T('mcpErrHeader'))).toBeTruthy();
    expect(update).toHaveBeenCalledTimes(1);
    fireEvent.change(within(panel).getByLabelText(T('mcpHeaderName')), {
      target: { value: 'X-API-Key' },
    });
    fireEvent.change(within(panel).getByLabelText(T('mcpHeaderValue')), {
      target: { value: 'k' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]?.[2]).toMatchObject({
      auth: 'header',
      headers: { 'X-API-Key': 'k' },
    });
  });

  it('nome de cabeçalho inválido mostra erro inline; token RFC 7230 é aceito', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(api.createMcpServer);
    view({ ...api, createMcpServer: createMcp } as ChatApi, 'mcps');
    fireEvent.click(await screen.findByText(`＋ ${T('mcpNew')}`));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'Linear' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpUrl')), {
      target: { value: 'https://mcp.linear.app/mcp' },
    });
    fireEvent.click(within(dlg).getByRole('tab', { name: T('mcpAuthHeader') }));
    fireEvent.change(within(dlg).getByLabelText(T('mcpHeaderName')), {
      target: { value: 'X Bad:Name' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpHeaderValue')), {
      target: { value: 'v' },
    });
    fireEvent.click(within(dlg).getByText(T('mcpCreate')));
    expect(await within(dlg).findByText(T('mcpErrHeaderName'))).toBeTruthy();
    expect(createMcp).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByLabelText(T('mcpHeaderName')), {
      target: { value: 'X-API-Key' },
    });
    fireEvent.click(within(dlg).getByText(T('mcpCreate')));
    await waitFor(() => expect(createMcp).toHaveBeenCalled());
    expect(createMcp.mock.calls[0]?.[1]).toMatchObject({
      headers: { 'X-API-Key': 'v' },
    });
  });
});

describe('CLIs: erro em agents não prende o skeleton', () => {
  it('lista as CLIs mesmo se api.agents falhar', async () => {
    const api = createFakeChat().api;
    view(
      {
        ...api,
        agents: async () => {
          throw new Error('x');
        },
      } as unknown as ChatApi,
      'clis',
    );
    expect(await screen.findAllByTestId('connection-row')).toHaveLength(3);
  });
});

describe('AgentConnectionsTab', () => {
  const Live = ({ api, qc }: { api: ChatApi; qc: QueryClient }) => {
    void qc;
    const agents = useQuery({
      queryKey: agentsKey('o1'),
      queryFn: () => api.agents('o1'),
    });
    const agent = agents.data?.find((a) => a.id === 'a1');
    return agent ? (
      <AgentConnectionsTab api={api} orgId="o1" agent={agent} isOwner />
    ) : null;
  };
  const mountLive = (api: ChatApi) => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <Harness shell={false} qc={qc}>
        <Live api={api} qc={qc} />
      </Harness>,
    );
    return qc;
  };
  const sw = (name: string) =>
    screen.getByRole('switch', { name }) as HTMLButtonElement;

  it('atualiza a chave via agent.updated e bloqueia cliques durante o request', async () => {
    const api = createFakeChat().api;
    let release: () => void = () => {};
    const setMcp = mock(
      (_o: string, _a: string, ids: string[]) =>
        new Promise<AgentDTO>((r) => {
          release = () => r({ id: 'a1', mcpServerIds: ids } as AgentDTO);
        }),
    );
    mountLive({ ...api, setAgentMcpServers: setMcp } as unknown as ChatApi);
    await screen.findByRole('switch', { name: 'Filesystem' });
    fireEvent.click(sw('Filesystem'));
    expect(sw('Filesystem').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sw('GitHub'));
    expect(setMcp).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() =>
      expect(sw('Filesystem').getAttribute('aria-checked')).toBe('true'),
    );
    expect(sw('Filesystem').getAttribute('aria-disabled')).toBeNull();
  });

  it('mescla sobre o agente mais recente do cache, sem reverter outras mudanças', async () => {
    const api = createFakeChat().api;
    let release: () => void = () => {};
    const setMcp = mock(
      () =>
        new Promise<AgentDTO>((r) => {
          release = () => r({} as AgentDTO);
        }),
    );
    const qc = mountLive({
      ...api,
      setAgentMcpServers: setMcp,
    } as unknown as ChatApi);
    await screen.findByRole('switch', { name: 'Filesystem' });
    fireEvent.click(sw('Filesystem'));
    const latest = (qc.getQueryData(agentsKey('o1')) as AgentDTO[]).find(
      (a) => a.id === 'a1',
    ) as AgentDTO;
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: { ...latest, name: 'Renomeado' },
    });
    release();
    await waitFor(() =>
      expect(sw('Filesystem').getAttribute('aria-checked')).toBe('true'),
    );
    const after = (qc.getQueryData(agentsKey('o1')) as AgentDTO[]).find(
      (a) => a.id === 'a1',
    ) as AgentDTO;
    expect(after.name).toBe('Renomeado');
  });
});
