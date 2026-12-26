import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SETTINGS_TABS, SettingsView } from './SettingsPage';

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

const view = (api: ChatApi, tab: 'mcps' | 'clis', isOwner = true) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner={isOwner}
        tab={tab}
      />
    </Harness>,
  );
const rowOf = async (name: string) =>
  (await screen.findAllByTestId('connection-row')).find((r) =>
    within(r).queryByText(name),
  ) as HTMLElement;
const openRow = async (name: string) => fireEvent.click(await rowOf(name));
/** ＋ Personalizado: o modal abre em MCP; "CLI" troca o formulário (remonta o modal). */
const openNew = async (kind: 'mcp' | 'cli') => {
  fireEvent.click(await screen.findByText(T('connCustomNew')));
  const dlg = await screen.findByRole('dialog');
  if (kind === 'mcp') return dlg;
  fireEvent.click(within(dlg).getByRole('tab', { name: 'CLI' }));
  return screen.findByRole('dialog');
};
// A aba nasce em about:blank no clique (contra bloqueio de pop-up) e depois navega para a autorização.
const stubOpen = () => {
  const tab = {
    opener: {} as unknown,
    location: { href: '' },
    close: mock(() => {}),
  };
  const open = Object.assign(
    mock(() => tab),
    { tab },
  );
  window.open = open as unknown as typeof window.open;
  return open;
};

describe('Configurações: abas', () => {
  it('Conectores (MCP + CLI) vem depois de Skills; Servidor MCP (GUI-46) fecha o grupo Conexões', () => {
    expect(SETTINGS_TABS).toEqual([
      'appearance',
      'account',
      'notifications',
      'workspace',
      'skills',
      'models',
      'connectors',
      'mcp',
    ]);
  });
});

describe('Configurações → MCPs', () => {
  it('lista com tipo, status OAuth e política de aprovação; "Novo MCP" é a ação primária', async () => {
    view(createFakeChat().api, 'mcps');
    expect(await screen.findAllByTestId('connection-row')).toHaveLength(4);
    const gh = await rowOf('GitHub');
    expect(within(gh).getByText(T('mcpStatusConnected'))).toBeTruthy();
    // selo "confiável" só aparece quando confiável (wireframe 08)
    expect(within(gh).queryByText(T('mcpTrustedYes'))).toBeNull();
    const notion = await rowOf('Notion');
    expect(within(notion).getByText(T('mcpStatusExpired'))).toBeTruthy();
    expect(within(notion).getByText(T('mcpReconnect'))).toBeTruthy();
    const local = await rowOf('servidor-teste');
    expect(within(local).getByText(T('mcpTrustedYes'))).toBeTruthy();
    // o selo de status só existe em OAuth
    expect(within(local).queryByText(T('mcpStatusConnected'))).toBeNull();
    expect(screen.getByText(T('connCustomNew'))).toBeTruthy();
  });

  it('não-dono vê a lista e a faixa, sem criar; o painel abre só para leitura', async () => {
    view(createFakeChat().api, 'mcps', false);
    expect(await screen.findAllByTestId('connection-row')).toHaveLength(4);
    expect(screen.getByText(T('connOwnerOnly'))).toBeTruthy();
    expect(screen.queryByText(T('connCustomNew'))).toBeNull();
    expect(screen.queryByText(T('mcpReconnect'))).toBeNull();
    await openRow('GitHub');
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('settingsReadOnly'))).toBeTruthy();
    expect(within(panel).queryByText(T('agentSave'))).toBeNull();
    expect(within(panel).queryByText(T('mcpReconnect'))).toBeNull();
  });

  it('cria HTTP com cabeçalho secreto no modal (campo de senha) e fecha', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(api.createMcpServer);
    view({ ...api, createMcpServer: createMcp } as ChatApi, 'mcps');
    const dlg = await openNew('mcp');
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'Linear' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpUrl')), {
      target: { value: 'https://mcp.linear.app/mcp' },
    });
    fireEvent.click(within(dlg).getByRole('tab', { name: T('mcpAuthHeader') }));
    const value = within(dlg).getByLabelText(
      T('mcpHeaderValue'),
    ) as HTMLInputElement;
    expect(value.type).toBe('password');
    fireEvent.change(value, { target: { value: 'Bearer abc' } });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('mcpCreate')));
    await waitFor(() => expect(createMcp).toHaveBeenCalled());
    expect(createMcp.mock.calls[0]?.[1]).toEqual({
      name: 'Linear',
      transport: 'http',
      auth: 'header',
      trusted: false,
      url: 'https://mcp.linear.app/mcp',
      headers: { Authorization: 'Bearer abc' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('OAuth: o botão vira "Criar e conectar" e abre a autorização do provedor', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(api.createMcpServer);
    const connect = mock(api.connectMcpServer);
    const open = stubOpen();
    view(
      {
        ...api,
        createMcpServer: createMcp,
        connectMcpServer: connect,
      } as ChatApi,
      'mcps',
    );
    const dlg = await openNew('mcp');
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'Asana' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpUrl')), {
      target: { value: 'https://mcp.asana.com/mcp' },
    });
    fireEvent.click(within(dlg).getByRole('tab', { name: T('mcpAuthOauth') }));
    expect(within(dlg).queryByText(T('mcpCreate'))).toBeNull();
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('mcpCreateConnect')));
    await waitFor(() => expect(connect).toHaveBeenCalled());
    expect(createMcp.mock.calls[0]?.[1]).toMatchObject({ auth: 'oauth' });
    await waitFor(() =>
      expect(open.tab.location.href).toContain(
        'https://auth.exemplo.dev/authorize',
      ),
    );
    expect(open.tab.opener).toBeNull();
  });

  it('"Avançado" guarda client id e secret só no modal OAuth', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(api.createMcpServer);
    stubOpen();
    view({ ...api, createMcpServer: createMcp } as ChatApi, 'mcps');
    const dlg = await openNew('mcp');
    expect(within(dlg).queryByLabelText(T('mcpClientId'))).toBeNull();
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'Legacy' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpUrl')), {
      target: { value: 'https://x.test/mcp' },
    });
    fireEvent.click(within(dlg).getByRole('tab', { name: T('mcpAuthOauth') }));
    fireEvent.click(within(dlg).getByText(T('mcpAdvanced')));
    fireEvent.change(within(dlg).getByLabelText(T('mcpClientId')), {
      target: { value: 'cid' },
    });
    const secret = within(dlg).getByLabelText(
      T('mcpClientSecret'),
    ) as HTMLInputElement;
    expect(secret.type).toBe('password');
    fireEvent.change(secret, { target: { value: 'csec' } });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('mcpCreateConnect')));
    await waitFor(() => expect(createMcp).toHaveBeenCalled());
    expect(createMcp.mock.calls[0]?.[1]).toMatchObject({
      oauthClientId: 'cid',
      oauthClientSecret: 'csec',
    });
  });

  it('valida nome reservado e URL; nome em uso (409) aparece no campo', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(async () => {
      throw new ApiError(409, 'name_taken');
    });
    view({ ...api, createMcpServer: createMcp } as unknown as ChatApi, 'mcps');
    const dlg = await openNew('mcp');
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'yard' },
    });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    expect(await within(dlg).findByText(T('mcpErrName'))).toBeTruthy();
    expect(within(dlg).getByText(T('mcpErrUrl'))).toBeTruthy();
    expect(createMcp).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'GitHub' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpUrl')), {
      target: { value: 'https://x.test/mcp' },
    });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('mcpCreate')));
    expect(await within(dlg).findByText(T('mcpErrNameTaken'))).toBeTruthy();
  });

  it('stdio pede comando, argumentos e variáveis secretas', async () => {
    const api = createFakeChat().api;
    const createMcp = mock(api.createMcpServer);
    view({ ...api, createMcpServer: createMcp } as ChatApi, 'mcps');
    const dlg = await openNew('mcp');
    fireEvent.click(within(dlg).getByRole('tab', { name: T('mcpTypeStdio') }));
    expect(within(dlg).queryByLabelText(T('mcpUrl'))).toBeNull();
    fireEvent.change(within(dlg).getByLabelText(T('mcpName')), {
      target: { value: 'Fs' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpCommand')), {
      target: { value: 'npx' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('mcpArgs')), {
      target: { value: '-y @mcp/fs ./ws' },
    });
    fireEvent.click(within(dlg).getByText(T('secretAdd')));
    fireEvent.change(within(dlg).getByLabelText(T('secretName')), {
      target: { value: 'LOG_LEVEL' },
    });
    const v = within(dlg).getByLabelText(T('secretValue')) as HTMLInputElement;
    expect(v.type).toBe('password');
    fireEvent.change(v, { target: { value: 'debug' } });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('mcpCreate')));
    await waitFor(() => expect(createMcp).toHaveBeenCalled());
    expect(createMcp.mock.calls[0]?.[1]).toEqual({
      name: 'Fs',
      transport: 'stdio',
      auth: 'none',
      trusted: false,
      command: 'npx',
      args: ['-y', '@mcp/fs', './ws'],
      env: { LOG_LEVEL: 'debug' },
    });
  });

  it('"Confiável" explica a política de aprovação', async () => {
    view(createFakeChat().api, 'mcps');
    const dlg = await openNew('mcp');
    expect(within(dlg).getByText(T('mcpTrustedHelp'))).toBeTruthy();
    expect(
      (
        within(dlg).getByRole('switch', {
          name: T('mcpTrusted'),
        }) as HTMLElement
      ).getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('editar = painel: segredo nunca volta ("•••• definido" + Trocar) e salvar sem trocar não reenvia', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateMcpServer);
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('servidor-teste');
    const panel = await screen.findByTestId('connection-editor');
    expect(within(panel).getByText(T('secretSet'))).toBeTruthy();
    expect(within(panel).queryByLabelText(T('mcpHeaderValue'))).toBeNull();
    expect(panel.querySelectorAll('input[type="password"]').length).toBe(0);
    fireEvent.change(within(panel).getByLabelText(T('mcpName')), {
      target: { value: 'servidor-local' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[1]).toBe('m3');
    expect(update.mock.calls[0]?.[2]).toEqual({
      name: 'servidor-local',
      transport: 'http',
      auth: 'header',
      trusted: true,
      url: 'http://localhost:8787/mcp',
    });
  });

  it('Trocar abre campo vazio de senha e só então envia o novo valor', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateMcpServer);
    view({ ...api, updateMcpServer: update } as ChatApi, 'mcps');
    await openRow('servidor-teste');
    const panel = await screen.findByTestId('connection-editor');
    fireEvent.click(within(panel).getByText(T('secretSwap')));
    const input = within(panel).getByLabelText(
      T('mcpHeaderValue'),
    ) as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.type).toBe('password');
    fireEvent.change(input, { target: { value: 'Bearer novo' } });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[2]).toMatchObject({
      headers: { Authorization: 'Bearer novo' },
    });
  });

  it('OAuth expirado: faixa âmbar e Reconectar abrem a autorização', async () => {
    const api = createFakeChat().api;
    const connect = mock(api.connectMcpServer);
    const open = stubOpen();
    view({ ...api, connectMcpServer: connect } as ChatApi, 'mcps');
    await openRow('Notion');
    const panel = await screen.findByTestId('connection-editor');
    expect(within(panel).getByText(T('mcpExpiredBanner'))).toBeTruthy();
    fireEvent.click(within(panel).getByText(T('mcpReconnect')));
    await waitFor(() => expect(connect).toHaveBeenCalledWith('o1', 'm2'));
    await waitFor(() => expect(open).toHaveBeenCalled());
  });

  it('falha ao iniciar OAuth mostra aviso e fecha a aba aberta no clique', async () => {
    const api = createFakeChat().api;
    const connect = mock(async () => {
      throw new ApiError(400, 'oauth_unavailable');
    });
    const open = stubOpen();
    view({ ...api, connectMcpServer: connect } as unknown as ChatApi, 'mcps');
    await openRow('Notion');
    const panel = await screen.findByTestId('connection-editor');
    fireEvent.click(within(panel).getByText(T('mcpReconnect')));
    expect(await screen.findByText(T('mcpConnectFailed'))).toBeTruthy();
    expect(open.tab.close).toHaveBeenCalled();
    expect(open.tab.location.href).toBe('');
  });

  it('exclui com confirmação (diálogo pequeno)', async () => {
    const api = createFakeChat().api;
    const del = mock(api.deleteMcpServer);
    view({ ...api, deleteMcpServer: del } as ChatApi, 'mcps');
    await openRow('Filesystem');
    fireEvent.click(
      await screen.findByText(T('mcpDelete', { name: 'Filesystem' })),
    );
    const confirm = await screen.findByRole('alertdialog');
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByText(T('mcpDeleteConfirm')));
    await waitFor(() => expect(del).toHaveBeenCalledWith('o1', 'm4'));
  });

  it('vazio, carregando e erro', async () => {
    const api = createFakeChat().api;
    const { unmount } = view(
      { ...api, mcpServers: async () => [] } as ChatApi,
      'mcps',
    );
    expect(await screen.findByTestId('connections-empty')).toBeTruthy();
    unmount();
    view(
      {
        ...api,
        mcpServers: async () => {
          throw new Error('x');
        },
      } as ChatApi,
      'mcps',
    );
    expect(await screen.findByText(T('connCustomLoadFailed'))).toBeTruthy();
  });
});

describe('Configurações → CLIs', () => {
  it('lista com comando, instalada/não instalado e confiável', async () => {
    view(createFakeChat().api, 'clis');
    expect(await screen.findAllByTestId('connection-row')).toHaveLength(3);
    const gh = await rowOf('GitHub CLI');
    expect(within(gh).getByText('gh')).toBeTruthy();
    expect(within(gh).getByText(T('cliInstalled'))).toBeTruthy();
    const vercel = await rowOf('Vercel');
    expect(within(vercel).getByText(T('cliMissing'))).toBeTruthy();
    const aws = await rowOf('AWS CLI');
    expect(within(aws).getByText(T('mcpTrustedYes'))).toBeTruthy();
  });

  it('o texto diz que a credencial vai só ao processo da CLI (não ao Bash)', async () => {
    view(createFakeChat().api, 'clis');
    await screen.findAllByTestId('connection-row');
    expect(screen.getByText(T('cliSecretsNote'))).toBeTruthy();
    expect(T('cliSecretsNote')).not.toMatch(/ambiente do Bash/i);
  });

  it('verifica o binário enquanto digita e mostra instalada / não instalado, sem bloquear o cadastro', async () => {
    const api = createFakeChat().api;
    const checkCmd = mock(api.checkCliCommand);
    const createCli = mock(api.createCliTool);
    view(
      {
        ...api,
        checkCliCommand: checkCmd,
        createCliTool: createCli,
      } as ChatApi,
      'clis',
    );
    const dlg = await openNew('cli');
    fireEvent.change(within(dlg).getByLabelText(T('cliName')), {
      target: { value: 'Fly' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('cliCommand')), {
      target: { value: 'gh' },
    });
    expect(
      await within(dlg).findByText(T('cliInstalled'), {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(checkCmd.mock.calls.at(-1)?.slice(1)).toEqual(['a1', 'gh']);
    fireEvent.change(within(dlg).getByLabelText(T('cliCommand')), {
      target: { value: 'flyctl' },
    });
    expect(
      await within(dlg).findByText(T('cliMissing'), {}, { timeout: 3000 }),
    ).toBeTruthy();
    // ausente não impede salvar
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('cliCreate')));
    await waitFor(() => expect(createCli).toHaveBeenCalled());
    expect(createCli.mock.calls[0]?.[1]).toEqual({
      name: 'Fly',
      command: 'flyctl',
      description: '',
      trusted: false,
    });
  });

  it('comando só aceita executável sem argumentos ou operadores', async () => {
    const api = createFakeChat().api;
    const createCli = mock(api.createCliTool);
    view({ ...api, createCliTool: createCli } as ChatApi, 'clis');
    const dlg = await openNew('cli');
    fireEvent.change(within(dlg).getByLabelText(T('cliName')), {
      target: { value: 'X' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('cliCommand')), {
      target: { value: 'gh && ls' },
    });
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    expect(await within(dlg).findByText(T('cliErrCommand'))).toBeTruthy();
    expect(createCli).not.toHaveBeenCalled();
  });

  it('variável secreta e "Confiável" (explicação do Bash) na criação', async () => {
    const api = createFakeChat().api;
    const createCli = mock(api.createCliTool);
    view({ ...api, createCliTool: createCli } as ChatApi, 'clis');
    const dlg = await openNew('cli');
    expect(
      within(dlg).getByText(T('cliTrustedHelp', { command: 'gh' })),
    ).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(T('cliName')), {
      target: { value: 'GitHub' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('cliCommand')), {
      target: { value: 'gh' },
    });
    fireEvent.click(within(dlg).getByText(T('secretAdd')));
    fireEvent.change(within(dlg).getByLabelText(T('secretName')), {
      target: { value: 'GH_TOKEN' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('secretValue')), {
      target: { value: 'ghp_x' },
    });
    fireEvent.click(within(dlg).getByRole('switch', { name: T('mcpTrusted') }));
    fireEvent.click(within(dlg).getByText(T('connWizNext')));
    fireEvent.click(within(dlg).getByText(T('cliCreate')));
    await waitFor(() => expect(createCli).toHaveBeenCalled());
    expect(createCli.mock.calls[0]?.[1]).toMatchObject({
      trusted: true,
      env: { GH_TOKEN: 'ghp_x' },
    });
  });

  it('painel: segredo "•••• definido"; salvar sem trocar omite env; Verificar consulta a máquina', async () => {
    const api = createFakeChat().api;
    const update = mock(api.updateCliTool);
    const check = mock(api.checkCliTool);
    view(
      { ...api, updateCliTool: update, checkCliTool: check } as ChatApi,
      'clis',
    );
    await openRow('GitHub CLI');
    const panel = await screen.findByTestId('connection-editor');
    expect(within(panel).getByText('GH_TOKEN')).toBeTruthy();
    expect(within(panel).getByText(T('secretSet'))).toBeTruthy();
    expect(panel.querySelectorAll('input[type="password"]').length).toBe(0);
    fireEvent.change(within(panel).getByLabelText(T('cliDescription')), {
      target: { value: 'Novo texto' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]?.[2]).toEqual({
      name: 'GitHub CLI',
      command: 'gh',
      description: 'Novo texto',
      trusted: false,
    });
    fireEvent.click(within(panel).getByText(T('cliVerify')));
    await waitFor(() => expect(check).toHaveBeenCalled());
    expect(check.mock.calls[0]?.slice(1)).toEqual(['c1', 'a1']);
  });

  it('não-dono não cria nem edita', async () => {
    view(createFakeChat().api, 'clis', false);
    expect(await screen.findAllByTestId('connection-row')).toHaveLength(3);
    expect(screen.getByText(T('connOwnerOnly'))).toBeTruthy();
    expect(screen.queryByText(T('connCustomNew'))).toBeNull();
  });

  it('exclui com confirmação', async () => {
    const api = createFakeChat().api;
    const del = mock(api.deleteCliTool);
    view({ ...api, deleteCliTool: del } as ChatApi, 'clis');
    await openRow('Vercel');
    fireEvent.click(
      await screen.findByText(T('cliDelete', { name: 'Vercel' })),
    );
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByText(
        T('cliDeleteConfirm'),
      ),
    );
    await waitFor(() => expect(del).toHaveBeenCalledWith('o1', 'c2'));
  });
});
