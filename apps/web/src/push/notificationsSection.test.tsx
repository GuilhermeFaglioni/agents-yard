import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { createFakeChat } from '../chat/fakes';
import { passo12pwa } from '../i18n/passo12pwa';
import {
  normalizeSettingsSearch,
  SETTINGS_TABS,
  SettingsView,
} from '../pages/SettingsPage';
import { Harness, T } from '../testShell';
import type { PushApi, PushPrefs, PushSubscriptionDTO } from './api';
import type { BrowserSubscription, PushBrowser } from './browser';
import { createInstallPrompt } from './install';
import {
  type NotificationsDeps,
  NotificationsSection,
} from './NotificationsSection';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const SUB: BrowserSubscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/dev1',
  keys: { p256dh: 'p256', auth: 'auth' },
};
const ALL_ON: PushPrefs = {
  approval: true,
  blocked: true,
  done: true,
  preview: true,
};

function fakes(
  over: {
    support?: ReturnType<PushBrowser['support']>;
    permission?: NotificationPermission;
    grant?: NotificationPermission;
    enabled?: boolean;
    sub?: BrowserSubscription | null;
    saved?: PushSubscriptionDTO | null;
    configFails?: boolean;
  } = {},
) {
  let sub = over.sub ?? null;
  let perm: NotificationPermission = over.permission ?? 'default';
  const browser = {
    support: () => over.support ?? 'ok',
    permission: () => perm,
    requestPermission: mock(async () => {
      perm = over.grant ?? 'granted';
      return perm;
    }),
    current: async () => sub,
    subscribe: mock(async (_key: string) => {
      sub = SUB;
      return SUB;
    }),
    unsubscribe: mock(async () => {
      sub = null;
    }),
  } satisfies PushBrowser;
  const api = {
    config: mock(async () => {
      if (over.configFails) throw new Error('offline');
      return over.enabled === false
        ? { enabled: false, publicKey: null }
        : { enabled: true, publicKey: 'PUBKEY' };
    }),
    get: mock(async () => over.saved ?? null),
    save: mock(
      async (
        _orgId: string,
        body: Parameters<PushApi['save']>[1],
      ): Promise<PushSubscriptionDTO> => ({
        endpoint: body.subscription.endpoint,
        locale: body.locale,
        prefs: { ...(over.saved?.prefs ?? ALL_ON), ...body.prefs },
      }),
    ),
    remove: mock(async () => {}),
    test: mock(async () => {}),
  } satisfies PushApi;
  const install = createInstallPrompt();
  const deps: NotificationsDeps = { api, browser, install };
  return { api, browser, install, deps };
}

const view = (deps: NotificationsDeps) =>
  render(
    <Harness shell={false}>
      <NotificationsSection orgId="o1" deps={deps} />
    </Harness>,
  );
const deviceSwitch = () =>
  screen.getByRole('switch', { name: T('pushDevice') });

describe('Configurações → Notificações (spec passo-12/16, A12)', () => {
  it('A12: navegador sem suporte avisa, e no iPhone ensina a instalar na Tela de Início', async () => {
    view(fakes({ support: 'unsupported' }).deps);
    expect(await screen.findByText(T('pushUnsupported'))).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    cleanup();
    view(fakes({ support: 'ios' }).deps);
    expect(await screen.findByText(T('pushUnsupportedIos'))).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('A12: push desligado no servidor explica o que configurar', async () => {
    const f = fakes({ enabled: false });
    view(f.deps);
    expect(await screen.findByText(T('pushServerOff'))).toBeTruthy();
    expect(screen.getByText(T('pushServerOffHint'))).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('A12: falha ao ler a configuração mostra erro com nova tentativa', async () => {
    view(fakes({ configFails: true }).deps);
    expect(
      await screen.findByText(T('pushLoadFailed'), { exact: false }),
    ).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('A12: permissão negada no navegador explica como liberar', async () => {
    view(fakes({ permission: 'denied' }).deps);
    expect(await screen.findByText(T('pushDenied'))).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('A12: ativar pede permissão, inscreve com a chave do servidor e salva com o idioma', async () => {
    const f = fakes();
    view(f.deps);
    const sw = await waitFor(deviceSwitch);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(
      screen.queryByRole('switch', { name: T('pushPrefDone') }),
    ).toBeNull();
    fireEvent.click(sw);
    await waitFor(() => expect(f.api.save).toHaveBeenCalledTimes(1));
    expect(f.browser.requestPermission).toHaveBeenCalledTimes(1);
    expect(f.browser.subscribe).toHaveBeenCalledWith('PUBKEY');
    expect(f.api.save.mock.calls[0]?.[1]).toEqual({
      subscription: SUB,
      locale: 'pt-BR',
    });
    await waitFor(() =>
      expect(deviceSwitch().getAttribute('aria-checked')).toBe('true'),
    );
    for (const k of [
      'pushPrefApproval',
      'pushPrefBlocked',
      'pushPrefDone',
      'pushPrefPreview',
    ])
      expect(
        screen.getByRole('switch', { name: T(k) }).getAttribute('aria-checked'),
      ).toBe('true');
  });

  it('A12: permissão recusada no pedido não inscreve e mostra o aviso', async () => {
    const f = fakes({ grant: 'denied' });
    view(f.deps);
    fireEvent.click(await waitFor(deviceSwitch));
    expect(await screen.findByText(T('pushDenied'))).toBeTruthy();
    expect(f.browser.subscribe).not.toHaveBeenCalled();
    expect(f.api.save).not.toHaveBeenCalled();
  });

  it('A12: dispositivo já inscrito carrega as escolhas; desativar apaga no servidor e cancela no navegador', async () => {
    const f = fakes({
      permission: 'granted',
      sub: SUB,
      saved: {
        endpoint: SUB.endpoint,
        locale: 'pt-BR',
        prefs: { ...ALL_ON, done: false },
      },
    });
    view(f.deps);
    await waitFor(() =>
      expect(deviceSwitch().getAttribute('aria-checked')).toBe('true'),
    );
    expect(f.api.get).toHaveBeenCalledWith('o1', SUB.endpoint);
    expect(
      screen
        .getByRole('switch', { name: T('pushPrefDone') })
        .getAttribute('aria-checked'),
    ).toBe('false');
    fireEvent.click(deviceSwitch());
    await waitFor(() => expect(f.browser.unsubscribe).toHaveBeenCalled());
    expect(f.api.remove).toHaveBeenCalledWith('o1', SUB.endpoint);
    await waitFor(() =>
      expect(deviceSwitch().getAttribute('aria-checked')).toBe('false'),
    );
    expect(
      screen.queryByRole('switch', { name: T('pushPrefDone') }),
    ).toBeNull();
  });

  it('A12: cada interruptor salva a troca; falha volta atrás e avisa', async () => {
    const f = fakes({
      permission: 'granted',
      sub: SUB,
      saved: { endpoint: SUB.endpoint, locale: 'pt-BR', prefs: ALL_ON },
    });
    view(f.deps);
    const preview = await waitFor(() =>
      screen.getByRole('switch', { name: T('pushPrefPreview') }),
    );
    fireEvent.click(preview);
    await waitFor(() => expect(f.api.save).toHaveBeenCalledTimes(1));
    expect(f.api.save.mock.calls[0]?.[1]).toEqual({
      subscription: SUB,
      locale: 'pt-BR',
      prefs: { preview: false },
    });
    await waitFor(() =>
      expect(
        screen
          .getByRole('switch', { name: T('pushPrefPreview') })
          .getAttribute('aria-checked'),
      ).toBe('false'),
    );
    f.api.save.mockImplementationOnce(async () => {
      throw new Error('x');
    });
    fireEvent.click(
      screen.getByRole('switch', { name: T('pushPrefApproval') }),
    );
    expect(await screen.findByText(T('pushSaveFailed'))).toBeTruthy();
    expect(
      screen
        .getByRole('switch', { name: T('pushPrefApproval') })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('A12: enviar teste chama o servidor para este dispositivo e confirma', async () => {
    const f = fakes({
      permission: 'granted',
      sub: SUB,
      saved: { endpoint: SUB.endpoint, locale: 'pt-BR', prefs: ALL_ON },
    });
    view(f.deps);
    fireEvent.click(
      await waitFor(() => screen.getByRole('button', { name: T('pushTest') })),
    );
    expect(await screen.findByText(T('pushTestSent'))).toBeTruthy();
    expect(f.api.test).toHaveBeenCalledWith('o1', SUB.endpoint);
    f.api.test.mockImplementationOnce(async () => {
      throw new Error('x');
    });
    fireEvent.click(screen.getByRole('button', { name: T('pushTest') }));
    expect(await screen.findByText(T('pushTestFailed'))).toBeTruthy();
  });

  it('A12: "Instalar o app" aparece só quando o navegador oferece, e chama o pedido de instalação', async () => {
    const f = fakes({ support: 'unsupported' });
    const target = new EventTarget();
    f.install.listen(target);
    view(f.deps);
    await screen.findByText(T('pushUnsupported'));
    expect(
      screen.queryByRole('button', { name: T('pwaInstallButton') }),
    ).toBeNull();
    const prompt = mock(async () => {});
    const event = Object.assign(new Event('beforeinstallprompt'), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    target.dispatchEvent(event);
    const button = await screen.findByRole('button', {
      name: T('pwaInstallButton'),
    });
    expect(screen.getByText(T('pwaInstall'))).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
  });

  it('A12: aba Notificações no grupo Pessoal, acessível por ?tab=notifications', async () => {
    expect(SETTINGS_TABS.slice(0, 3)).toEqual([
      'appearance',
      'account',
      'notifications',
    ]);
    expect(normalizeSettingsSearch({ tab: 'notifications' })).toEqual({
      tab: 'notifications',
    });
    const f = fakes({ enabled: false });
    render(
      <Harness>
        <SettingsView
          api={createFakeChat().api}
          orgId="o1"
          orgName="Agents Yard"
          user={{ name: 'Ana', email: 'ana@x.com' }}
          theme="dark"
          onTheme={() => {}}
          tab="notifications"
          push={f.deps}
        />
      </Harness>,
    );
    expect(
      screen.getByRole('tab', { name: T('settingsNotifications') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: T('settingsNotifications'),
      }),
    ).toBeTruthy();
    expect(await screen.findByText(T('pushServerOff'))).toBeTruthy();
  });

  it('A12: textos da PWA com as mesmas chaves em PT-BR e EN-US', () => {
    expect(Object.keys(passo12pwa['en-US']).sort()).toEqual(
      Object.keys(passo12pwa['pt-BR']).sort(),
    );
  });
});
