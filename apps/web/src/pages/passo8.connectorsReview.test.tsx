import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const view = (api: ChatApi, owner = true) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner={owner}
        tab="connectors"
      />
    </Harness>,
  );
const cardOf = async (key: string) =>
  (await screen.findAllByTestId('preset-card')).find(
    (c) => c.getAttribute('data-key') === key,
  ) as HTMLElement;
const fresh = () => createFakeChat({ presetSeeds: true }).api;

describe('revisão do catálogo (web)', () => {
  it('github-mcp com token usa o auth real do instalado: conectado, •••• definido, sem Conectar', async () => {
    const base = fresh();
    await base.installConnector('o1', 'github-mcp', {
      authMode: 'token',
      secrets: { GITHUB_PAT: 'x' },
    });
    // catálogo "velho": devolve o auth do preset (oauth) mesmo instalado com token
    const api = {
      ...base,
      connectorCatalog: async (o: string, a?: string) =>
        (await base.connectorCatalog(o, a)).map((p) =>
          p.kind === 'mcp'
            ? {
                ...p,
                auth: 'oauth' as const,
                oauthStatus: 'disconnected' as const,
              }
            : p,
        ),
    } as ChatApi;
    view(api);
    const card = await cardOf('github-mcp');
    await waitFor(() =>
      expect(
        within(card).getByText(T('connStateConnected'), { exact: false }),
      ).toBeTruthy(),
    );
    expect(within(card).queryByText(T('connActConnect'))).toBeNull();
    fireEvent.click(card);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('secretSet'))).toBeTruthy();
    expect(within(panel).queryByText(T('mcpConnect'))).toBeNull();
  });

  for (const [key, cmd, env, hint] of [
    ['stripe', 'stripe', 'STRIPE_API_KEY', 'stripe login'],
    ['fly', 'fly', 'FLY_API_TOKEN', 'fly auth login'],
  ] as const) {
    it(`${key}: abre em login, oferece token com campo opcional`, async () => {
      view(fresh());
      fireEvent.click(within(await cardOf(key)).getByText(T('connActAdd')));
      const dlg = await screen.findByRole('dialog');
      fireEvent.click(
        within(dlg).getByRole('button', { name: T('connWizNext') }),
      );
      const login = within(dlg).getByRole('radio', {
        name: new RegExp(T('connCredLogin')),
      }) as HTMLInputElement;
      expect(login.checked).toBe(true);
      expect(within(dlg).getByText(hint)).toBeTruthy();
      fireEvent.click(
        within(dlg).getByRole('radio', {
          name: new RegExp(T('connCredToken')),
        }),
      );
      expect(within(dlg).getByLabelText(new RegExp(env))).toBeTruthy();
      fireEvent.click(
        within(dlg).getByRole('button', { name: T('connWizNext') }),
      );
      expect(
        within(dlg).getByRole('button', {
          name: T('connAddCmd', { command: cmd }),
        }),
      ).toBeTruthy();
    });
  }

  it('monograma usa --ay-avatar-fg (contraste no escuro)', () => {
    const css = readFileSync(`${import.meta.dir}/../settings.css`, 'utf8');
    const rule = css.match(/\.ay-mono-ico \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('color: var(--ay-avatar-fg)');
  });

  it('busca com ícone de lupa do wireframe (A3 da GUI-42: lucide, não ⌕)', async () => {
    view(fresh());
    const input = await screen.findByLabelText(T('connSearch'));
    const box = input.parentElement;
    expect(box?.classList.contains('ay-search')).toBe(true);
    expect(box?.querySelector('svg.lucide')).not.toBeNull();
    expect(box?.textContent).not.toContain('⌕');
  });

  it('Verificar de novo no painel atualiza a faixa com o resultado', async () => {
    const base = fresh();
    const api = {
      ...base,
      checkCliTool: async (o: string, id: string, a: string) => ({
        ...(await base.checkCliTool(o, id, a)),
        availability: 'installed' as const,
      }),
    } as ChatApi;
    view(api);
    fireEvent.click(await cardOf('supabase'));
    const panel = await screen.findByTestId('edit-panel');
    await waitFor(() =>
      expect(
        within(panel).getByText(/supabase/, { selector: '.ay-strip' }),
      ).toBeTruthy(),
    );
    fireEvent.click(within(panel).getByText(T('cliVerify')));
    // booleano: imprimir o elemento no erro de cada tentativa do waitFor é lento no bun
    await waitFor(() =>
      expect(
        within(panel).queryByText(
          T('connBannerNotFound', { command: 'supabase' }),
        ) === null,
      ).toBe(true),
    );
    expect(
      within(panel).getByText(T('connBannerCliOk'), { exact: false }),
    ).toBeTruthy();
  });

  it('nome vazio bloqueia Salvar com erro inline e aria-invalid', async () => {
    view(fresh());
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    const name = within(panel).getByLabelText(T('connDisplayName'));
    fireEvent.change(name, { target: { value: '  ' } });
    const save = within(panel)
      .getByText(T('agentSave'))
      .closest('button') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(within(panel).getByText(T('errNameRequired'))).toBeTruthy();
  });

  it('name_taken no painel mostra erro inline', async () => {
    view(fresh());
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    const name = within(panel).getByLabelText(T('connDisplayName'));
    fireEvent.change(name, { target: { value: 'GitHub' } });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    expect(await within(panel).findByText(T('mcpErrNameTaken'))).toBeTruthy();
    expect(name.getAttribute('aria-invalid')).toBe('true');
  });

  it('trocar o segredo e salvar volta a •••• definido', async () => {
    view(fresh());
    fireEvent.click(await cardOf('glab'));
    const panel = await screen.findByTestId('edit-panel');
    fireEvent.click(within(panel).getByText(T('secretSwap')));
    fireEvent.change(within(panel).getByLabelText(/GITLAB_TOKEN/), {
      target: { value: 'novo' },
    });
    fireEvent.click(within(panel).getByText(T('agentSave')));
    await waitFor(() =>
      expect(within(panel).getByText(T('secretSet'))).toBeTruthy(),
    );
  });

  it('"Como instalar" fica fora do fieldset desabilitado (não-dono copia)', async () => {
    view(fresh(), false);
    fireEvent.click(await cardOf('glab'));
    const panel = await screen.findByTestId('edit-panel');
    const summary = within(panel).getByText(T('connHowToInstall'));
    expect(summary.closest('fieldset')).toBeNull();
  });

  it('oauthStatus pending mostra "Aguardando" no cartão e no painel', async () => {
    const api = fresh();
    await api.connectMcpServer('o1', 'm5');
    view(api);
    const card = await cardOf('linear-mcp');
    expect(
      within(card).getByText(T('mcpStatusPending'), { exact: false }),
    ).toBeTruthy();
    fireEvent.click(card);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('connBannerPending'))).toBeTruthy();
  });

  it('CLI adicionada sem binário avisa com connAddedMissing', async () => {
    const base = fresh();
    const api = {
      ...base,
      installConnector: mock(async (o: string, k: string, i: never) => ({
        ...(await base.installConnector(o, k, i)),
        availability: 'missing' as const,
      })),
    } as ChatApi;
    view(api);
    fireEvent.click(within(await cardOf('stripe')).getByText(T('connActAdd')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('connWizNext') }),
    );
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('connAddCmd', { command: 'stripe' }),
      }),
    );
    expect(
      await screen.findByText(
        T('connAddedMissing', { name: 'Stripe CLI', command: 'stripe' }),
      ),
    ).toBeTruthy();
  });

  it('NewCustomModal: alternar MCP↔CLI e fechar devolve o foco ao ＋ Personalizado', async () => {
    view(fresh());
    const btn = (await screen.findByText(T('connCustomNew'))).closest(
      'button',
    ) as HTMLButtonElement;
    btn.focus();
    fireEvent.click(btn);
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('tab', { name: 'CLI' }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(btn));
  });
});
