import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import {
  normalizeSettingsSearch,
  SETTINGS_TABS,
  SettingsView,
} from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
const realOpen = window.open;
const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  window.open = realOpen;
  if (realClipboard)
    Object.defineProperty(navigator, 'clipboard', realClipboard);
});

type Tab = 'connectors' | 'mcps' | 'clis';
const view = (
  api: ChatApi,
  opts: { tab?: Tab; kind?: 'mcp' | 'cli'; owner?: boolean } = {},
) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner={opts.owner ?? true}
        tab={opts.tab ?? 'connectors'}
        {...(opts.kind ? { kind: opts.kind } : {})}
      />
    </Harness>,
  );
const cardOf = async (key: string) =>
  (await screen.findAllByTestId('preset-card')).find(
    (c) => c.getAttribute('data-key') === key,
  ) as HTMLElement;
const stubOpen = () => {
  const open = mock(() => null);
  window.open = open as unknown as typeof window.open;
  return open;
};
const spied = () => {
  const base = createFakeChat({ presetSeeds: true }).api;
  const install = mock(base.installConnector);
  const connect = mock(base.connectMcpServer);
  const checkCmd = mock(base.checkCliCommand);
  const delMcp = mock(base.deleteMcpServer);
  const delCli = mock(base.deleteCliTool);
  const api = {
    ...base,
    installConnector: install,
    connectMcpServer: connect,
    checkCliCommand: checkCmd,
    deleteMcpServer: delMcp,
    deleteCliTool: delCli,
  } as ChatApi;
  return { api, install, connect, checkCmd, delMcp, delCli };
};

describe('rotas e abas', () => {
  it('a seção única "connectors" substitui mcps e clis', () => {
    expect(SETTINGS_TABS).toEqual([
      'appearance',
      'account',
      'workspace',
      'skills',
      'connectors',
    ]);
  });
  it('tab=mcps|clis abrem Conectores filtrados; inválido cai no padrão', () => {
    expect(normalizeSettingsSearch({ tab: 'mcps' })).toEqual({
      tab: 'connectors',
      kind: 'mcp',
    });
    expect(normalizeSettingsSearch({ tab: 'clis' })).toEqual({
      tab: 'connectors',
      kind: 'cli',
    });
    expect(normalizeSettingsSearch({ tab: 'connectors', kind: 'cli' })).toEqual(
      { tab: 'connectors', kind: 'cli' },
    );
    expect(normalizeSettingsSearch({ tab: 'connectors', kind: 'x' })).toEqual({
      tab: 'connectors',
    });
    expect(normalizeSettingsSearch({ tab: 'skills', kind: 'cli' })).toEqual({
      tab: 'skills',
    });
    expect(normalizeSettingsSearch({ tab: 'zzz' })).toEqual({});
  });
});

describe('galeria "Disponíveis"', () => {
  it('agrupa em MCPs e CLIs, só com o que a API devolve (sem Notion/Sentry)', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    expect(await screen.findByText(T('connGroupMcp'))).toBeTruthy();
    expect(screen.getByText(T('connGroupCli'))).toBeTruthy();
    const keys = (await screen.findAllByTestId('preset-card')).map((c) =>
      c.getAttribute('data-key'),
    );
    expect(keys).toContain('github-mcp');
    expect(keys).toContain('gh');
    expect(keys).not.toContain('notion-mcp');
    expect(screen.queryByText('Sentry')).toBeNull();
  });

  it('cartão: nome, selo do tipo, descrição, selo de estado e ação', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    const gh = await cardOf('gh');
    expect(within(gh).getByText('GitHub CLI')).toBeTruthy();
    expect(within(gh).getByText('CLI')).toBeTruthy();
    expect(within(gh).getByText(T('connStateNotAdded'))).toBeTruthy();
    expect(within(gh).getByText(T('connActAdd'))).toBeTruthy();
    const linear = await cardOf('linear-mcp');
    expect(within(linear).getByText('MCP')).toBeTruthy();
    expect(within(linear).getByText(T('connStateExpired'))).toBeTruthy();
    expect(within(linear).getByText(T('connActReconnect'))).toBeTruthy();
    const glab = await cardOf('glab');
    expect(within(glab).getByText(T('connStateConnected'))).toBeTruthy();
    expect(within(glab).getByText(T('connActOpen'))).toBeTruthy();
    const sb = await cardOf('supabase');
    expect(within(sb).getByText(T('connStateNotFound'))).toBeTruthy();
    // MCP só OAuth não instalado: Conectar direto; token/opcional/stdio: Adicionar
    const gm = await cardOf('github-mcp');
    expect(within(gm).getByText(T('connActAdd'))).toBeTruthy();
    const vercel = await cardOf('vercel');
    expect(within(vercel).getByText(T('connActAdd'))).toBeTruthy();
  });

  it('busca por texto e filtro Todos/MCP/CLI; sem resultado oferece o personalizado', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    await cardOf('gh');
    fireEvent.change(screen.getByLabelText(T('connSearch')), {
      target: { value: 'vercel' },
    });
    expect(screen.getAllByTestId('preset-card')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText(T('connSearch')), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText(T('connNoResultsTitle'))).toBeTruthy();
    expect(
      screen.getAllByText(`＋ ${T('connCustomNew')}`).length,
    ).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(T('connSearch')), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('tab', { name: T('connKindCli') }));
    const kinds = screen
      .getAllByTestId('preset-card')
      .map((c) => within(c).queryByText('MCP'));
    expect(kinds.every((k) => k === null)).toBe(true);
    expect(screen.queryByText(T('connGroupMcp'))).toBeNull();
  });

  it('kind=cli (ou tab=clis) já abre filtrado', async () => {
    view(createFakeChat({ presetSeeds: true }).api, { tab: 'clis' });
    await cardOf('gh');
    expect(
      screen
        .getAllByTestId('preset-card')
        .every((c) => within(c).queryByText('MCP') === null),
    ).toBe(true);
    expect(
      screen
        .getByRole('tab', { name: T('connKindCli') })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('carregando: skeleton com aria-busy; erro do catálogo com Tentar de novo, separado dos personalizados', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    let fail = true;
    const api = {
      ...base,
      connectorCatalog: async (
        ...a: Parameters<ChatApi['connectorCatalog']>
      ) => {
        if (fail) throw new ApiError(500, 'boom');
        return base.connectorCatalog(...a);
      },
    } as ChatApi;
    view(api);
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    const alert = await screen.findByText(T('connCatalogLoadFailed'));
    expect(alert.closest('[role="alert"]')).toBeTruthy();
    // personalizados carregam à parte
    expect(
      (await screen.findAllByTestId('connection-row')).length,
    ).toBeGreaterThan(0);
    fail = false;
    fireEvent.click(
      within(alert.closest('[role="alert"]') as HTMLElement).getByText(
        T('retry'),
      ),
    );
    expect(await cardOf('gh')).toBeTruthy();
  });
});

describe('adicionar MCP', () => {
  it('OAuth: Conectar instala e chama o connect existente, sem formulário', async () => {
    const { api, install, connect } = spied();
    const open = stubOpen();
    view(api);
    const linearOnly = await cardOf('github-mcp');
    expect(linearOnly).toBeTruthy();
    // Linear já está instalado nos dados falsos; remove para testar a instalação direta
    await api.deleteMcpServer('o1', 'm5');
    cleanup();
    view(api);
    const card = await cardOf('linear-mcp');
    fireEvent.click(within(card).getByText(T('connActConnect')));
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.[1]).toBe('linear-mcp');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(connect).toHaveBeenCalled());
    await waitFor(() => expect(open).toHaveBeenCalled());
  });

  it('Playwright (stdio, sem auth): Adicionar direto, sem conectar', async () => {
    const { api, install, connect } = spied();
    view(api);
    const card = await cardOf('playwright-mcp');
    fireEvent.click(within(card).getByText(T('connActAdd')));
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.[1]).toBe('playwright-mcp');
    expect(connect).not.toHaveBeenCalled();
    await waitFor(async () =>
      expect(
        within(await cardOf('playwright-mcp')).getByText(T('connStateReady')),
      ).toBeTruthy(),
    );
  });

  it('GitHub: escolha OAuth / token; campos fixos 🔒; token obrigatório no modo token', async () => {
    const { api, install, connect } = spied();
    stubOpen();
    view(api);
    fireEvent.click(
      within(await cardOf('github-mcp')).getByText(T('connActAdd')),
    );
    const dlg = await screen.findByRole('dialog');
    expect(
      within(dlg).getByText('https://api.githubcopilot.com/mcp/'),
    ).toBeTruthy();
    expect(within(dlg).getAllByText('🔒').length).toBeGreaterThan(0);
    fireEvent.click(within(dlg).getByLabelText(new RegExp(T('connAuthToken'))));
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    expect(within(dlg).getByText(T('connWizCredBlocked'))).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(/GITHUB_PAT/), {
      target: { value: 'ghp_x' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connAddWithToken') }),
    );
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.slice(1)).toEqual([
      'github-mcp',
      { authMode: 'token', secrets: { GITHUB_PAT: 'ghp_x' }, trusted: false },
    ]);
    expect(connect).not.toHaveBeenCalled();
  });

  it('GitHub com OAuth instala e conecta', async () => {
    const { api, install, connect } = spied();
    const open = stubOpen();
    view(api);
    fireEvent.click(
      within(await cardOf('github-mcp')).getByText(T('connActAdd')),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('connAddOauth', { name: 'GitHub' }),
      }),
    );
    await waitFor(() => expect(connect).toHaveBeenCalled());
    expect(install.mock.calls[0]?.[2]).toMatchObject({ authMode: 'oauth' });
    await waitFor(() => expect(open).toHaveBeenCalled());
  });

  it('Context7: chave de API opcional (adiciona sem chave)', async () => {
    const { api, install } = spied();
    view(api);
    fireEvent.click(
      within(await cardOf('context7-mcp')).getByText(T('connActAdd')),
    );
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(T('connOptional'))).toBeTruthy();
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(within(dlg).getByRole('button', { name: T('connActAdd') }));
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.slice(1)).toEqual([
      'context7-mcp',
      { trusted: false },
    ]);
  });

  it('409 preset_already_installed avisa e não oferece Adicionar de novo', async () => {
    const { api } = spied();
    const failing = {
      ...api,
      installConnector: async () => {
        throw new ApiError(409, 'preset_already_installed');
      },
    } as ChatApi;
    view(failing);
    fireEvent.click(
      within(await cardOf('playwright-mcp')).getByText(T('connActAdd')),
    );
    expect(await screen.findByText(T('connAlreadyInstalled'))).toBeTruthy();
  });
});

describe('adicionar CLI (3 passos)', () => {
  it('passo 1: comando por SO copiável e nunca executado; verificação ao vivo + Verificar de novo', async () => {
    const { api, checkCmd, install } = spied();
    const writeText = mock(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    view(api);
    fireEvent.click(within(await cardOf('vercel')).getByText(T('connActAdd')));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('npm install -g vercel')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('radio', { name: 'Linux' }));
    fireEvent.click(within(dlg).getByRole('radio', { name: 'macOS' }));
    fireEvent.click(within(dlg).getByText(T('connCopy')));
    expect(writeText).toHaveBeenCalledWith('npm install -g vercel');
    expect(
      within(dlg).getByText(T('connNeverRuns'), { exact: false }),
    ).toBeTruthy();
    // vercel não está instalada na máquina falsa
    expect(await within(dlg).findByText(T('cliMissing'))).toBeTruthy();
    expect(checkCmd.mock.calls[0]?.slice(1)).toEqual(['a1', 'vercel']);
    fireEvent.click(within(dlg).getByText(T('cliVerify')));
    await waitFor(() => expect(checkCmd.mock.calls.length).toBe(2));
    expect(install).not.toHaveBeenCalled();
  });

  it('passo 2: token obrigatório; adiciona mesmo sem o binário; Confiável desligado; sem faixa Git no vercel', async () => {
    const { api, install } = spied();
    view(api);
    fireEvent.click(within(await cardOf('vercel')).getByText(T('connActAdd')));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByText(T('connGitStrip'))).toBeNull();
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('radio', { name: new RegExp(T('connCredToken')) }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    expect(within(dlg).getByText(T('connWizCredBlocked'))).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(/VERCEL_TOKEN/), {
      target: { value: 'tok' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('connAddCmd', { command: 'vercel' }),
      }),
    );
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.slice(1)).toEqual([
      'vercel',
      { secrets: { VERCEL_TOKEN: 'tok' }, trusted: false },
    ]);
  });

  it('gh: loginHint "já fiz login" mostra o comando e não guarda segredo; faixa de credencial Git', async () => {
    const { api, install } = spied();
    view(api);
    fireEvent.click(within(await cardOf('gh')).getByText(T('connActAdd')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('radio', { name: new RegExp(T('connCredLogin')) }),
    );
    expect(within(dlg).getByText('gh auth login')).toBeTruthy();
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    expect(within(dlg).getByText(T('connGitStrip'))).toBeTruthy();
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('connAddCmd', { command: 'gh' }),
      }),
    );
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(install.mock.calls[0]?.slice(1)).toEqual(['gh', { trusted: false }]);
  });

  it('Esc fecha o modal sem instalar', async () => {
    const { api, install } = spied();
    view(api);
    fireEvent.click(within(await cardOf('gh')).getByText(T('connActAdd')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(install).not.toHaveBeenCalled();
  });
});

describe('painel do preset instalado', () => {
  it('campos fixos somente leitura 🔒, segredo •••• definido + Trocar, confiável, Remover com confirmação', async () => {
    const { api, delCli } = spied();
    view(api);
    fireEvent.click(await cardOf('glab'));
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('connFixedByCatalog'))).toBeTruthy();
    expect(within(panel).getAllByText('🔒').length).toBeGreaterThan(0);
    expect(within(panel).getByText(T('secretSet'))).toBeTruthy();
    expect(within(panel).getByText(T('secretSwap'))).toBeTruthy();
    expect(within(panel).getByText(T('cliVerify'))).toBeTruthy();
    expect(
      within(panel).getByText(T('connUsedBy'), { exact: false }),
    ).toBeTruthy();
    fireEvent.click(
      within(panel).getByRole('button', {
        name: T('connRemove', { name: 'GitLab CLI' }),
      }),
    );
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByText(T('connRemoveConfirm')));
    await waitFor(() => expect(delCli).toHaveBeenCalled());
    await waitFor(async () =>
      expect(
        within(await cardOf('glab')).getByText(T('connStateNotAdded')),
      ).toBeTruthy(),
    );
  });

  it('lista os agentes que usam; vazio explica onde ligar', async () => {
    const { api } = spied();
    await api.setAgentMcpServers('o1', 'a1', ['m5']);
    view(api);
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    expect(await within(panel).findByTestId('preset-agent')).toBeTruthy();
    cleanup();
    view(api);
    fireEvent.click(await cardOf('supabase'));
    const p2 = await screen.findByTestId('edit-panel');
    expect(within(p2).getByText(T('connUsedByNone'))).toBeTruthy();
  });

  it('expirado: faixa âmbar com Reconectar abre a autorização', async () => {
    const { api, connect } = spied();
    const open = stubOpen();
    view(api);
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    fireEvent.click(
      within(panel).getAllByText(T('mcpReconnect'))[0] as HTMLElement,
    );
    await waitFor(() => expect(connect).toHaveBeenCalled());
    await waitFor(() => expect(open).toHaveBeenCalled());
  });

  it('trocar o nome ou "Confiável" habilita Salvar', async () => {
    const { api } = spied();
    view(api);
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    const save = within(panel)
      .getByText(T('agentSave'))
      .closest('button') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(T('connDisplayName')), {
      target: { value: 'Linear2' },
    });
    expect(save.disabled).toBe(false);
  });
});

describe('não-dono', () => {
  it('vê o catálogo e os estados; instalado abre Ver somente leitura; não instalado "Só o dono adiciona"', async () => {
    view(createFakeChat({ presetSeeds: true }).api, { owner: false });
    expect(await screen.findByText(T('connOwnerOnly'))).toBeTruthy();
    const gh = await cardOf('gh');
    expect(within(gh).getByText(T('connOwnerAdds'))).toBeTruthy();
    expect(within(gh).queryByText(T('connActAdd'))).toBeNull();
    const glab = await cardOf('glab');
    expect(within(glab).getByText(T('connActView'))).toBeTruthy();
    fireEvent.click(glab);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('settingsReadOnly'))).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('connCustomNew')}`)).toBeNull();
  });
});

describe('Conectores personalizados', () => {
  it('abaixo da galeria: só os sem presetKey, com tipo; ＋ Personalizado abre o modal com seletor de tipo', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    expect(await screen.findByText(T('connCustomTitle'))).toBeTruthy();
    const rows = await screen.findAllByTestId('connection-row');
    expect(rows.some((r) => within(r).queryByText('Notion'))).toBe(true);
    expect(rows.some((r) => within(r).queryByText('Linear'))).toBe(false);
    expect(rows.some((r) => within(r).queryByText('GitLab CLI'))).toBe(false);
    fireEvent.click(screen.getByText(`＋ ${T('connCustomNew')}`));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('tab', { name: 'CLI' }));
    const cli = await screen.findByRole('dialog');
    expect(within(cli).getByLabelText(T('cliCommand'))).toBeTruthy();
    fireEvent.click(within(cli).getByRole('tab', { name: 'MCP' }));
    expect(
      within(await screen.findByRole('dialog')).getByLabelText(T('mcpUrl')),
    ).toBeTruthy();
  });

  it('linha personalizada abre o painel de edição completo (campos editáveis)', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    const rows = await screen.findAllByTestId('connection-row');
    fireEvent.click(
      rows.find((r) => within(r).queryByText('servidor-teste')) as HTMLElement,
    );
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByLabelText(T('mcpUrl'))).toBeTruthy();
  });

  it('vazio próprio', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    const api = {
      ...base,
      mcpServers: async () => [],
      cliTools: async () => [],
    } as ChatApi;
    view(api);
    expect(await screen.findByText(T('connCustomEmptyTitle'))).toBeTruthy();
  });
});
