import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { type AgentsTab, AgentsView } from '../pages/AgentsPage';
import { createFakeScreenRealtime } from '../screen/fakeScreen';
import type { BrowserDesktopDTO } from '../screen/types';
import { Harness, T } from '../testShell';
import { AgentBrowserDesktopTab } from './AgentBrowserDesktopTab';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const agent = { id: 'a3', name: 'Renato', handle: 'renato' } as AgentDTO;
const dto = (over: Partial<BrowserDesktopDTO> = {}): BrowserDesktopDTO => ({
  settings: {
    browserEnabled: true,
    desktopEnabled: true,
    browserProfileResetAt: null,
  },
  domains: [
    { domain: 'noticias.exemplo.com', freeActions: false },
    { domain: 'exemplo.org', freeActions: true },
  ],
  apps: [{ bundleId: 'com.apple.Notes', name: 'Notas' }],
  runner: {
    online: true,
    browser: { installed: true, version: '1.57.0' },
    desktop: {
      platform: 'darwin',
      supported: true,
      hostApp: 'Terminal',
      accessibility: 'granted',
      screenRecording: 'granted',
    },
  },
  activeSessions: [],
  ...over,
});
const runner = (over: Partial<BrowserDesktopDTO['runner']>) => ({
  ...dto().runner,
  ...over,
});

function mount(opts: {
  data?: BrowserDesktopDTO;
  isOwner?: boolean;
  api?: Partial<ChatApi>;
}) {
  const kit = createFakeScreenRealtime();
  const api = {
    ...createFakeChat().api,
    browserDesktop: mock(async () => opts.data ?? dto()),
    patchBrowserDesktop: mock(async () => opts.data ?? dto()),
    putBrowserDomains: mock(async () => ({ domains: [] })),
    putDesktopApps: mock(async () => ({ apps: [] })),
    resetBrowserProfile: mock(async () => {}),
    recheckPermissions: mock(async () => ({
      machineId: 'mc1',
      ...dto().runner,
    })),
    ...opts.api,
  } as unknown as ChatApi;
  render(
    <Harness shell={false}>
      <AgentBrowserDesktopTab
        api={api}
        realtime={kit.realtime}
        orgId="o1"
        agent={agent}
        isOwner={opts.isOwner ?? true}
      />
    </Harness>,
  );
  return { api, kit };
}

describe('A34 · aba Navegador e desktop', () => {
  it('A34: a aba fica entre Regras e Memória no painel do agente', async () => {
    const { api } = createFakeChat();
    render(
      <Harness>
        <AgentsView
          api={api}
          orgId="o1"
          isOwner
          memberId="m1"
          tab={'agents' as AgentsTab}
          onTab={() => {}}
          onSelect={() => {}}
          onOpenTask={() => {}}
          selectedId="a3"
        />
      </Harness>,
    );
    await screen.findAllByTestId('agent-card');
    const labels = screen.getAllByRole('tab').map((x) => x.textContent ?? '');
    const at = (k: string) => labels.findIndex((x) => x.startsWith(T(k)));
    expect(at('agentPanelBrowser')).toBeGreaterThan(at('agentPanelRules'));
    expect(at('agentPanelBrowser')).toBeLessThan(at('agentPanelMemory'));
  });

  it('A34: o dono liga e desliga o navegador (PATCH só com o campo mudado)', async () => {
    const { api } = mount({});
    const sw = await screen.findByRole('switch', {
      name: T('bdBrowserToggle', { name: 'Renato' }),
    });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    await waitFor(() =>
      expect(api.patchBrowserDesktop).toHaveBeenCalledWith('o1', 'a3', {
        browserEnabled: false,
      }),
    );
  });

  it('A34: o dono liga o desktop; o aviso de permissões faltando aparece', async () => {
    const data = dto({
      settings: {
        browserEnabled: true,
        desktopEnabled: false,
        browserProfileResetAt: null,
      },
    });
    const { api } = mount({
      data,
      api: {
        patchBrowserDesktop: mock(async () => ({
          ...data,
          warnings: ['desktop_permissions_missing'],
        })) as never,
      },
    });
    fireEvent.click(
      await screen.findByRole('switch', {
        name: T('bdDesktopToggle', { name: 'Renato' }),
      }),
    );
    await waitFor(() =>
      expect(api.patchBrowserDesktop).toHaveBeenCalledWith('o1', 'a3', {
        desktopEnabled: true,
      }),
    );
    expect(
      await screen.findByText(T('bdWarn_desktop_permissions_missing')),
    ).toBeTruthy();
  });

  it('A34: adiciona domínio normalizado e marca "ações livres" por domínio', async () => {
    const { api } = mount({});
    const input = (await screen.findByLabelText(
      T('bdDomainInput'),
    )) as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'HTTPS://Blog.Exemplo.com/x' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('bdDomainAdd') }));
    await waitFor(() =>
      expect(api.putBrowserDomains).toHaveBeenCalledWith('o1', 'a3', [
        { domain: 'noticias.exemplo.com', freeActions: false },
        { domain: 'exemplo.org', freeActions: true },
        { domain: 'blog.exemplo.com', freeActions: false },
      ]),
    );
  });

  it('A34: alterna "ações livres" de um domínio e remove outro', async () => {
    const { api } = mount({});
    const free = await screen.findByRole('checkbox', {
      name: T('bdDomainFreeToggle', { domain: 'noticias.exemplo.com' }),
    });
    fireEvent.click(free);
    await waitFor(() =>
      expect(api.putBrowserDomains).toHaveBeenCalledWith('o1', 'a3', [
        { domain: 'noticias.exemplo.com', freeActions: true },
        { domain: 'exemplo.org', freeActions: true },
      ]),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: T('bdRemove', { name: 'exemplo.org' }),
      }),
    );
    await waitFor(() =>
      expect(api.putBrowserDomains).toHaveBeenLastCalledWith('o1', 'a3', [
        { domain: 'noticias.exemplo.com', freeActions: true },
      ]),
    );
  });

  it('A34: entrada de domínio inválida mostra erro e não chama a API', async () => {
    const { api } = mount({});
    const input = await screen.findByLabelText(T('bdDomainInput'));
    fireEvent.change(input, { target: { value: 'com' } });
    fireEvent.click(screen.getByRole('button', { name: T('bdDomainAdd') }));
    expect(await screen.findByText(T('bdDomainInvalid'))).toBeTruthy();
    expect(api.putBrowserDomains).not.toHaveBeenCalled();
  });

  it('A34: erro invalid_domain do servidor (sufixo público) vira mensagem', async () => {
    mount({
      api: {
        putBrowserDomains: mock(async () => {
          throw new ApiError(400, 'invalid_domain');
        }) as never,
      },
    });
    const input = await screen.findByLabelText(T('bdDomainInput'));
    fireEvent.change(input, { target: { value: 'github.io' } });
    fireEvent.click(screen.getByRole('button', { name: T('bdDomainAdd') }));
    expect(await screen.findByText(T('bdDomainPublicSuffix'))).toBeTruthy();
  });

  it('A34: adiciona app pelo nome conhecido', async () => {
    const { api } = mount({});
    const input = await screen.findByLabelText(T('bdAppInput'));
    fireEvent.change(input, { target: { value: 'Calculadora' } });
    fireEvent.click(screen.getByRole('button', { name: T('bdAppAdd') }));
    await waitFor(() =>
      expect(api.putDesktopApps).toHaveBeenCalledWith('o1', 'a3', [
        { bundleId: 'com.apple.Notes', name: 'Notas' },
        { bundleId: 'com.apple.calculator', name: 'Calculadora' },
      ]),
    );
  });

  it('A34: quem não é dono lê tudo dentro de fieldset disabled, com a faixa "só o dono"', async () => {
    mount({ isOwner: false });
    expect(await screen.findByText(T('bdOwnerOnly'))).toBeTruthy();
    const fs = document.querySelector('fieldset');
    expect(fs?.hasAttribute('disabled')).toBe(true);
    expect(fs?.textContent).toContain('noticias.exemplo.com');
    expect(
      (
        screen.getByRole('switch', {
          name: T('bdBrowserToggle', { name: 'Renato' }),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('A34: o assistente explica o Chromium e o app que recebe a permissão', async () => {
    mount({});
    fireEvent.click(await screen.findByRole('button', { name: T('bdHowTo') }));
    const dlg = await screen.findByRole('dialog', { name: T('bdGuideTitle') });
    expect(dlg.textContent).toContain('runner browser-install');
    expect(dlg.textContent).toContain('Terminal');
    expect(dlg.textContent).toContain(T('bdGuideHostNote'));
    const links = [...dlg.querySelectorAll('a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toContain(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
    );
    expect(links).toContain(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    );
  });

  it('A34: "Verificar de novo" chama a rota de reverificação do dono', async () => {
    const { api } = mount({});
    fireEvent.click(
      await screen.findByRole('button', { name: T('bdRecheck') }),
    );
    await waitFor(() => expect(api.recheckPermissions).toHaveBeenCalled());
  });
});

describe('A35 · limpar perfil', () => {
  it('A35: pede confirmação; cancelar não chama a API; confirmar chama', async () => {
    const { api } = mount({});
    fireEvent.click(
      await screen.findByRole('button', { name: T('bdResetBtn') }),
    );
    const dlg = await screen.findByRole('alertdialog', {
      name: T('bdResetTitle'),
    });
    fireEvent.click(within(dlg).getByRole('button', { name: T('cancel') }));
    expect(api.resetBrowserProfile).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole('button', { name: T('bdResetBtn') }),
    );
    const dlg2 = await screen.findByRole('alertdialog', {
      name: T('bdResetTitle'),
    });
    fireEvent.click(
      within(dlg2).getByRole('button', { name: T('bdResetConfirm') }),
    );
    await waitFor(() =>
      expect(api.resetBrowserProfile).toHaveBeenCalledWith('o1', 'a3'),
    );
  });

  for (const code of [
    'browser_session_active',
    'runner_offline',
    'reset_in_progress',
  ]) {
    it(`A35: 409 ${code} mostra a faixa de erro no diálogo`, async () => {
      mount({
        api: {
          resetBrowserProfile: mock(async () => {
            throw new ApiError(409, code);
          }) as never,
        },
      });
      fireEvent.click(
        await screen.findByRole('button', { name: T('bdResetBtn') }),
      );
      const dlg = await screen.findByRole('alertdialog', {
        name: T('bdResetTitle'),
      });
      fireEvent.click(
        within(dlg).getByRole('button', { name: T('bdResetConfirm') }),
      );
      const alert = await within(document.body).findByRole('alert');
      expect(alert.textContent).toContain(
        T(`bdErr_${code}`, { name: 'Renato' }),
      );
    });
  }

  it('A35: o evento browser.profile.reset com falha do runner mostra o erro; com sucesso, avisa', async () => {
    const { kit } = mount({});
    await screen.findByRole('button', { name: T('bdResetBtn') });
    act(() =>
      kit.emit({
        type: 'browser.profile.reset',
        agentId: 'a3',
        ok: false,
        code: 'session_active',
      } as never),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('bdErr_browser_session_active', { name: 'Renato' }),
    );
    act(() =>
      kit.emit({
        type: 'browser.profile.reset',
        agentId: 'a3',
        ok: true,
      } as never),
    );
    expect(await screen.findByText(T('bdResetDone'))).toBeTruthy();
  });

  it('A35: evento de outro agente é ignorado', async () => {
    const { kit } = mount({});
    await screen.findByRole('button', { name: T('bdResetBtn') });
    act(() =>
      kit.emit({
        type: 'browser.profile.reset',
        agentId: 'zz',
        ok: false,
      } as never),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('A40 · estados da aba', () => {
  it('A40: carregando usa aria-busy', () => {
    mount({ api: { browserDesktop: (() => new Promise(() => {})) as never } });
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });

  it('A40: erro tem alerta e "Tentar de novo"', async () => {
    const fail = mock(async () => {
      throw new Error('x');
    });
    mount({ api: { browserDesktop: fail as never } });
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('bdLoadFailed'),
    );
    fireEvent.click(screen.getByRole('button', { name: T('retry') }));
    await waitFor(() => expect(fail.mock.calls.length).toBeGreaterThan(1));
  });

  it('A40: runner off-line mostra alerta', async () => {
    mount({ data: dto({ runner: runner({ online: false }) }) });
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('bdRunnerOffline'),
    );
  });

  it('A40: Chromium não instalado mostra o comando', async () => {
    mount({
      data: dto({ runner: runner({ browser: { installed: false } }) }),
    });
    await screen.findByText(T('bdNoChromium'));
    expect(document.body.textContent).toContain('runner browser-install');
  });

  it('A40: não-macOS recusa o desktop (interruptor desabilitado e aviso)', async () => {
    mount({
      data: dto({
        runner: runner({
          desktop: {
            platform: 'linux',
            supported: false,
            accessibility: 'unknown',
            screenRecording: 'unknown',
          },
        }),
      }),
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('bdUnsupported'),
    );
    expect(
      (
        screen.getByRole('switch', {
          name: T('bdDesktopToggle', { name: 'Renato' }),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('A40: permissões faltando mostram "Falta conceder" para cada uma', async () => {
    mount({
      data: dto({
        runner: runner({
          desktop: {
            platform: 'darwin',
            supported: true,
            accessibility: 'denied',
            screenRecording: 'unknown',
          },
        }),
      }),
    });
    await screen.findByText(T('bdPermAccessibility'));
    expect(screen.getAllByText(T('bdPermMissing')).length).toBe(2);
  });

  it('A40: com tudo desligado os selos dizem Desligado', async () => {
    mount({
      data: dto({
        settings: {
          browserEnabled: false,
          desktopEnabled: false,
          browserProfileResetAt: null,
        },
      }),
    });
    await screen.findByText(T('bdBrowserTitle'));
    expect(screen.getAllByText(T('bdOff')).length).toBe(2);
  });
});
