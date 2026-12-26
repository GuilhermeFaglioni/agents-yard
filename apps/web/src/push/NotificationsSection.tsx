/**
 * Configurações → Notificações (spec passo-12/16, R13). Cada dispositivo (inscrição do navegador) liga ou
 * desliga o push e escolhe o que avisar. Dependências injetáveis (API, navegador, oferta de instalação).
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ErrorBar,
  GroupTitle,
  SectionHeader,
  SettingsGroup,
  SettingsRow,
} from '../components/settings/parts';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Switch } from '../ui/Switch';
import {
  fetchPushApi,
  type PushApi,
  type PushConfig,
  type PushLocale,
  type PushPrefs,
} from './api';
import {
  type BrowserSubscription,
  createPushBrowser,
  type PushBrowser,
} from './browser';
import { type InstallPromptStore, installPrompt } from './install';

export type NotificationsDeps = {
  api: PushApi;
  browser: PushBrowser;
  install: InstallPromptStore;
};

let defaults: NotificationsDeps | null = null;
/** Dependências reais (criadas na primeira vez que a aba abre). */
export function defaultNotificationsDeps(): NotificationsDeps {
  defaults ??= {
    api: fetchPushApi,
    browser: createPushBrowser(),
    install: installPrompt,
  };
  return defaults;
}

type Device = { sub: BrowserSubscription; prefs: PushPrefs };
type Loaded = {
  config: PushConfig;
  permission: NotificationPermission;
  device: Device | null;
};
const PREFS: { key: keyof PushPrefs; label: string; hint: string }[] = [
  {
    key: 'approval',
    label: 'pushPrefApproval',
    hint: 'pushPrefApprovalHint',
  },
  { key: 'blocked', label: 'pushPrefBlocked', hint: 'pushPrefBlockedHint' },
  { key: 'done', label: 'pushPrefDone', hint: 'pushPrefDoneHint' },
  {
    key: 'whatsapp',
    label: 'pushPrefWhatsapp',
    hint: 'pushPrefWhatsappHint',
  },
  { key: 'preview', label: 'pushPrefPreview', hint: 'pushPrefPreviewHint' },
];

function InstallRow({ store }: { store: InstallPromptStore }) {
  const { t } = useTranslation();
  const available = useSyncExternalStore(
    store.subscribe,
    store.available,
    () => false,
  );
  if (!available) return null;
  return (
    <div className="ay-set-pushinstall">
      <SettingsGroup>
        <SettingsRow label={t('pwaInstall')} hint={t('pwaInstallHint')}>
          <Button size="sm" onClick={() => void store.prompt()}>
            {t('pwaInstallButton')}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}

export function NotificationsSection({
  orgId,
  deps,
}: {
  orgId: string;
  deps: NotificationsDeps;
}) {
  const { t, i18n } = useTranslation();
  const { api, browser } = deps;
  const locale: PushLocale = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';
  const support = browser.support();
  const [state, setState] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; key: string } | null>(
    null,
  );
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const load = useCallback(async () => {
    setLoadError(false);
    setState(null);
    try {
      const config = await api.config();
      const permission = browser.permission();
      let device: Device | null = null;
      if (config.enabled && permission === 'granted') {
        const sub = await browser.current();
        const saved = sub ? await api.get(orgId, sub.endpoint) : null;
        if (sub && saved) device = { sub, prefs: saved.prefs };
      }
      if (alive.current) setState({ config, permission, device });
    } catch {
      if (alive.current) setLoadError(true);
    }
  }, [api, browser, orgId]);
  useEffect(() => {
    if (support === 'ok') void load();
  }, [support, load]);

  const patch = (next: Partial<Loaded>) =>
    setState((s) => (s ? { ...s, ...next } : s));

  const enable = async () => {
    if (!state?.config.publicKey) return;
    setBusy(true);
    setError(null);
    try {
      let permission = browser.permission();
      if (permission !== 'granted')
        permission = await browser.requestPermission();
      if (permission !== 'granted') {
        patch({ permission });
        return;
      }
      const sub = await browser.subscribe(state.config.publicKey);
      const saved = await api.save(orgId, { subscription: sub, locale });
      patch({ permission, device: { sub, prefs: saved.prefs } });
    } catch {
      setError('pushEnableFailed');
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const disable = async (device: Device) => {
    setBusy(true);
    setError(null);
    setTestMsg(null);
    try {
      await api.remove(orgId, device.sub.endpoint);
      await browser.unsubscribe();
      patch({ device: null });
    } catch {
      setError('pushSaveFailed');
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const setPref = async (
    device: Device,
    key: keyof PushPrefs,
    value: boolean,
  ) => {
    setError(null);
    patch({ device: { ...device, prefs: { ...device.prefs, [key]: value } } });
    try {
      const saved = await api.save(orgId, {
        subscription: device.sub,
        locale,
        prefs: { [key]: value },
      });
      setState((s) =>
        s?.device ? { ...s, device: { ...s.device, prefs: saved.prefs } } : s,
      );
    } catch {
      setState((s) =>
        s?.device
          ? {
              ...s,
              device: {
                ...s.device,
                prefs: { ...s.device.prefs, [key]: device.prefs[key] },
              },
            }
          : s,
      );
      setError('pushSaveFailed');
    }
  };
  const sendTest = async (device: Device) => {
    setTestMsg(null);
    try {
      await api.test(orgId, device.sub.endpoint);
      setTestMsg({ ok: true, key: 'pushTestSent' });
    } catch {
      setTestMsg({ ok: false, key: 'pushTestFailed' });
    }
  };

  const body = () => {
    if (support !== 'ok')
      return (
        <div className="ay-strip warn" role="note">
          <p className="ay-set-pushp">{t('pushUnsupported')}</p>
          {support === 'ios' && (
            <p className="ay-set-pushp">{t('pushUnsupportedIos')}</p>
          )}
        </div>
      );
    if (loadError)
      return (
        <ErrorBar text={t('pushLoadFailed')} onRetry={() => void load()} />
      );
    if (!state)
      return (
        <SettingsGroup>
          <div className="ay-set-mskel" aria-busy="true">
            <Skeleton height={14} width={180} radius={7} />
          </div>
        </SettingsGroup>
      );
    if (!state.config.enabled)
      return (
        <div className="ay-strip warn" role="note">
          <p className="ay-set-pushp">{t('pushServerOff')}</p>
          <p className="ay-set-pushp ay-set-pushsub">
            {t('pushServerOffHint')}
          </p>
        </div>
      );
    if (state.permission === 'denied')
      return (
        <div className="ay-strip warn" role="note">
          <p className="ay-set-pushp">{t('pushDenied')}</p>
        </div>
      );
    const { device } = state;
    return (
      <>
        <SettingsGroup>
          <SettingsRow label={t('pushDevice')} hint={t('pushDeviceHint')}>
            <Switch
              checked={!!device}
              label={t('pushDevice')}
              disabled={busy}
              onChange={(next) =>
                void (next ? enable() : device && disable(device))
              }
            />
          </SettingsRow>
        </SettingsGroup>
        {device && (
          <>
            <GroupTitle>{t('pushTypes')}</GroupTitle>
            <SettingsGroup>
              {PREFS.map((p) => (
                <SettingsRow key={p.key} label={t(p.label)} hint={t(p.hint)}>
                  <Switch
                    checked={device.prefs[p.key] ?? true}
                    label={t(p.label)}
                    onChange={(next) => void setPref(device, p.key, next)}
                  />
                </SettingsRow>
              ))}
            </SettingsGroup>
            <div className="ay-set-pushtest">
              <Button size="sm" onClick={() => void sendTest(device)}>
                {t('pushTest')}
              </Button>
              <p
                role="status"
                className={`ay-set-pushmsg${testMsg && !testMsg.ok ? ' bad' : ''}`}
              >
                {testMsg ? t(testMsg.key) : ''}
              </p>
            </div>
          </>
        )}
      </>
    );
  };

  return (
    <>
      <SectionHeader
        title={t('settingsNotifications')}
        description={t('settingsNotificationsIntro')}
      />
      <InstallRow store={deps.install} />
      {body()}
      {error && (
        <p role="alert" className="ay-set-pushmsg bad">
          {t(error)}
        </p>
      )}
    </>
  );
}
