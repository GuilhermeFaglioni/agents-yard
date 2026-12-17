import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import type { Realtime } from '../chat/realtime';
import type { AgentDTO } from '../chat/types';
import {
  codeOf,
  parseAppInput,
  parseDomainInput,
  resetErrorKey,
} from '../screen/model';
import { type BrowserDesktopDTO, isScreenEvent } from '../screen/types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Skeleton } from '../ui/Skeleton';
import { Switch } from '../ui/Switch';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { BrowserDesktopGuide } from './BrowserDesktopGuide';

export const browserDesktopKey = (orgId: string, agentId: string) =>
  ['browserDesktop', orgId, agentId] as const;

/** `código` entre crases vira <code>; o resto é texto puro. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith('`') && part.endsWith('`') ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: pedaços estáticos
          <code key={i}>{part.slice(1, -1)}</code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: pedaços estáticos
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Aba "Navegador e desktop" do agente (passo 10 · wireframe 11). Só o dono altera; os demais
 * leem tudo dentro de `fieldset disabled`.
 */
export function AgentBrowserDesktopTab({
  api,
  realtime,
  orgId,
  agent,
  isOwner,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const key = browserDesktopKey(orgId, agent.id);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.browserDesktop(orgId, agent.id),
  });
  const [domain, setDomain] = useState('');
  const [domainErr, setDomainErr] = useState<string | null>(null);
  const [app, setApp] = useState('');
  const [appErr, setAppErr] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState(false);
  const [guide, setGuide] = useState(false);
  const [resetting, setResetting] = useState<null | {
    busy: boolean;
    error: string | null;
  }>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: toast, t e key são estáveis por (org, agente)
  useEffect(
    () =>
      realtime.connect(orgId, {
        onEvent: (e) => {
          if (!isScreenEvent(e)) {
            if (e.type === 'agent.updated' || e.type === 'agent.activity')
              return;
            return;
          }
          if (e.type === 'browser.profile.reset' && e.agentId === agent.id) {
            if (e.ok) {
              setResetErr(null);
              toast.push({ tone: 'ok', text: t('bdResetDone') });
              void qc.invalidateQueries({ queryKey: key });
            } else setResetErr(resetErrorKey(e.code));
          } else if (
            e.type === 'screen.permissions.changed' ||
            e.type === 'desktop.session.started' ||
            e.type === 'desktop.session.ended' ||
            e.type === 'browser.session.started' ||
            e.type === 'browser.session.ended'
          )
            void qc.invalidateQueries({ queryKey: key });
        },
      }),
    [realtime, orgId, agent.id, qc],
  );

  if (q.isError)
    return (
      <div className="ay-bd">
        <div className="ay-strip dan" role="alert">
          {t('bdLoadFailed')}{' '}
          <Button size="sm" onClick={() => void q.refetch()}>
            {t('retry')}
          </Button>
        </div>
      </div>
    );
  if (!q.data)
    return (
      <div className="ay-bd" aria-busy="true">
        <Skeleton height={90} radius={10} />
        <Skeleton height={140} radius={10} />
      </div>
    );

  const d = q.data;
  const { runner } = d;
  const dk = runner.desktop;
  const unsupported = dk.platform !== 'darwin' && dk.platform !== 'unknown';
  const permsOk =
    dk.accessibility === 'granted' && dk.screenRecording === 'granted';
  const dis = !isOwner;
  const setData = (next: Partial<BrowserDesktopDTO>) =>
    qc.setQueryData<BrowserDesktopDTO>(key, (cur) =>
      cur ? { ...cur, ...next } : cur,
    );
  const guard = async (fn: () => Promise<void>) => {
    setSaveErr(false);
    try {
      await fn();
    } catch (e) {
      if (codeOf(e) === 'invalid_domain')
        setDomainErr(t('bdDomainPublicSuffix'));
      else setSaveErr(true);
      void qc.invalidateQueries({ queryKey: key });
    }
  };
  const toggle = (patch: {
    browserEnabled?: boolean;
    desktopEnabled?: boolean;
  }) =>
    guard(async () => {
      setWarning(null);
      const next = await api.patchBrowserDesktop(orgId, agent.id, patch);
      setData({ settings: next.settings });
      if (next.warnings?.includes('desktop_permissions_missing'))
        setWarning(t('bdWarn_desktop_permissions_missing'));
    });
  const saveDomains = (domains: BrowserDesktopDTO['domains']) =>
    guard(async () => {
      await api.putBrowserDomains(orgId, agent.id, domains);
      setData({ domains });
    });
  const saveApps = (apps: BrowserDesktopDTO['apps']) =>
    guard(async () => {
      await api.putDesktopApps(orgId, agent.id, apps);
      setData({ apps });
    });

  const addDomain = async () => {
    const r = parseDomainInput(domain);
    if (!r.ok) return setDomainErr(t('bdDomainInvalid'));
    setDomainErr(null);
    if (d.domains.some((x) => x.domain === r.domain)) return setDomain('');
    await saveDomains([...d.domains, { domain: r.domain, freeActions: false }]);
    setDomain('');
  };
  const addApp = async () => {
    const r = parseAppInput(app);
    if (!r.ok)
      return setAppErr(
        t(r.error === 'empty' ? 'bdAppUnknown' : 'bdAppUnknown'),
      );
    setAppErr(null);
    if (d.apps.some((x) => x.bundleId === r.bundleId)) return setApp('');
    await saveApps([...d.apps, { bundleId: r.bundleId, name: r.name }]);
    setApp('');
  };
  const confirmReset = async () => {
    setResetting({ busy: true, error: null });
    try {
      await api.resetBrowserProfile(orgId, agent.id);
      setResetting(null);
      setResetErr(null);
    } catch (e) {
      setResetting({
        busy: false,
        error: resetErrorKey(e instanceof ApiError ? e.code : undefined),
      });
    }
  };
  const last = d.settings.browserProfileResetAt
    ? new Date(d.settings.browserProfileResetAt).toLocaleString(i18n.language)
    : t('bdResetNever');
  const chromium = runner.browser.installed;

  return (
    <div className="ay-bd">
      {!isOwner && (
        <div className="ay-strip warn" role="note">
          {t('bdOwnerOnly')}
        </div>
      )}
      {!runner.online && (
        <div className="ay-strip dan" role="alert">
          {t('bdRunnerOffline')}{' '}
          <Button size="sm" onClick={() => void recheck()} disabled={dis}>
            {t('bdRecheck')}
          </Button>
        </div>
      )}
      {warning && (
        <div className="ay-strip warn" role="status">
          {warning}
        </div>
      )}
      {saveErr && (
        <div className="ay-strip dan" role="alert">
          {t('bdSaveFailed')}
        </div>
      )}
      {resetErr && (
        <div className="ay-strip dan" role="alert">
          {t(resetErr, { name: agent.name })}
        </div>
      )}
      <fieldset disabled={dis} className="ay-bd-set">
        <section className="ay-bd-card" aria-labelledby="bd-browser">
          <h4 id="bd-browser">
            {t('bdBrowserTitle')}{' '}
            <Tag
              tone={
                !d.settings.browserEnabled
                  ? 'accent'
                  : !chromium
                    ? 'warn'
                    : 'ok'
              }
            >
              {!d.settings.browserEnabled
                ? t('bdOff')
                : !chromium
                  ? t('bdNoChromium')
                  : t('bdOn')}
            </Tag>
          </h4>
          <div className="ay-swrow">
            <div>
              <span id="bd-browser-sw">
                {t('bdBrowserToggle', { name: agent.name })}
              </span>
              <small>{t('bdBrowserHint')}</small>
            </div>
            <Switch
              label={t('bdBrowserToggle', { name: agent.name })}
              checked={d.settings.browserEnabled}
              disabled={dis}
              onChange={(v) => void toggle({ browserEnabled: v })}
            />
          </div>
          {!chromium && (
            <div className="ay-strip warn">
              <Rich text={t('bdNoChromiumBody')} />{' '}
              <Button size="sm" onClick={() => setGuide(true)}>
                {t('bdHowInstall')}
              </Button>
            </div>
          )}
          <div className="ay-strip info">{t('bdLoginsStrip')}</div>
          <div>
            <b>{t('bdDomainsTitle')}</b>
            <p className="ay-panel-hint">{t('bdDomainsHint')}</p>
            <ul className="ay-bd-chips">
              {d.domains.map((x) => (
                <li key={x.domain} className="ay-bd-chip">
                  <span>{x.domain}</span>
                  <label className="ay-bd-free">
                    <input
                      type="checkbox"
                      checked={x.freeActions}
                      disabled={dis}
                      aria-label={t('bdDomainFreeToggle', { domain: x.domain })}
                      onChange={() =>
                        void saveDomains(
                          d.domains.map((y) =>
                            y.domain === x.domain
                              ? { ...y, freeActions: !y.freeActions }
                              : y,
                          ),
                        )
                      }
                    />
                    {t('bdDomainFree')}
                  </label>
                  <button
                    type="button"
                    className="ay-icon-btn"
                    disabled={dis}
                    aria-label={t('bdRemove', { name: x.domain })}
                    onClick={() =>
                      void saveDomains(
                        d.domains.filter((y) => y.domain !== x.domain),
                      )
                    }
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="ay-bd-add">
              <input
                className="ay-input"
                placeholder="dominio.com"
                aria-label={t('bdDomainInput')}
                value={domain}
                disabled={dis}
                onChange={(e) => setDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void addDomain();
                  }
                }}
              />
              <Button size="sm" disabled={dis} onClick={() => void addDomain()}>
                {t('bdDomainAdd')}
              </Button>
            </div>
            {domainErr && <p className="ay-error">{domainErr}</p>}
          </div>
          <div className="ay-bd-row">
            <div>
              <b>{t('bdProfileTitle')}</b>
              <p className="ay-panel-hint">
                {t('bdProfileHint', { when: last })}
              </p>
            </div>
            <Button
              variant="danger"
              size="sm"
              disabled={dis}
              onClick={() => setResetting({ busy: false, error: null })}
            >
              {t('bdResetBtn')}
            </Button>
          </div>
        </section>

        <section className="ay-bd-card" aria-labelledby="bd-desktop">
          <h4 id="bd-desktop">
            {t('bdDesktopTitle')}{' '}
            <Tag
              tone={
                !d.settings.desktopEnabled
                  ? 'accent'
                  : unsupported
                    ? 'danger'
                    : !permsOk
                      ? 'warn'
                      : 'ok'
              }
            >
              {!d.settings.desktopEnabled
                ? t('bdOff')
                : unsupported
                  ? t('bdUnsupportedTag')
                  : !permsOk
                    ? t('bdPermsMissingTag')
                    : t('bdOn')}
            </Tag>
          </h4>
          {unsupported && (
            <div className="ay-strip dan" role="alert">
              {t('bdUnsupported')}
            </div>
          )}
          <div className="ay-swrow">
            <div>
              <span>{t('bdDesktopToggle', { name: agent.name })}</span>
              <small>{t('bdDesktopHint')}</small>
            </div>
            <Switch
              label={t('bdDesktopToggle', { name: agent.name })}
              checked={d.settings.desktopEnabled && !unsupported}
              disabled={dis || unsupported}
              onChange={(v) => void toggle({ desktopEnabled: v })}
            />
          </div>
          <div className="ay-strip warn">
            {t('bdRiskStrip', { name: agent.name })}
          </div>
          <div>
            <b>{t('bdAppsTitle')}</b>
            <p className="ay-panel-hint">{t('bdAppsHint')}</p>
            <ul className="ay-bd-chips">
              {d.apps.map((x) => (
                <li key={x.bundleId} className="ay-bd-chip">
                  <span>{x.name}</span>
                  <button
                    type="button"
                    className="ay-icon-btn"
                    disabled={dis}
                    aria-label={t('bdRemove', { name: x.name })}
                    onClick={() =>
                      void saveApps(
                        d.apps.filter((y) => y.bundleId !== x.bundleId),
                      )
                    }
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="ay-bd-add">
              <input
                className="ay-input"
                placeholder="Notas · com.apple.Notes"
                aria-label={t('bdAppInput')}
                value={app}
                disabled={dis}
                onChange={(e) => setApp(e.target.value)}
              />
              <Button size="sm" disabled={dis} onClick={() => void addApp()}>
                {t('bdAppAdd')}
              </Button>
            </div>
            {appErr && <p className="ay-error">{appErr}</p>}
          </div>
          <div>
            <b>{t('bdPermsTitle')}</b>
            {(
              [
                [
                  'bdPermAccessibility',
                  'bdPermAccessibilityHint',
                  dk.accessibility,
                ],
                ['bdPermScreen', 'bdPermScreenHint', dk.screenRecording],
              ] as const
            ).map(([name, hint, state]) => (
              <div className="ay-bd-perm" key={name}>
                <div>
                  <b>{t(name)}</b>
                  <small>{t(hint)}</small>
                </div>
                <Tag tone={state === 'granted' ? 'ok' : 'warn'}>
                  {state === 'granted'
                    ? t('bdPermGranted')
                    : t('bdPermMissing')}
                </Tag>
              </div>
            ))}
          </div>
          <div className="ay-bd-row">
            <Button size="sm" onClick={() => setGuide(true)}>
              {t('bdHowTo')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={dis}
              onClick={() => void recheck()}
            >
              {t('bdRecheck')}
            </Button>
            <span className="ay-panel-hint">
              {t('bdRunnerState')}{' '}
              <span
                className={`ay-dot ${runner.online ? 'ok' : 'bad'}`}
                aria-hidden="true"
              />{' '}
              {runner.online
                ? t('bdRunnerOnline', { platform: dk.platform })
                : t('bdRunnerOfflineShort')}
            </span>
          </div>
        </section>
      </fieldset>
      {guide && (
        <BrowserDesktopGuide
          hostApp={dk.hostApp}
          onRecheck={isOwner ? () => void recheck() : undefined}
          onClose={() => setGuide(false)}
        />
      )}
      {resetting && (
        <Modal
          title={t('bdResetTitle')}
          size="sm"
          role="alertdialog"
          onClose={() => setResetting(null)}
        >
          {resetting.error ? (
            <div className="ay-strip dan" role="alert">
              {t(resetting.error, { name: agent.name })}
            </div>
          ) : (
            <p className="ay-dialog-msg">
              {t('bdResetBody', { name: agent.name })}
            </p>
          )}
          <div className="ay-modal-actions">
            <Button variant="ghost" onClick={() => setResetting(null)}>
              {resetting.error ? t('close') : t('cancel')}
            </Button>
            {!resetting.error && (
              <Button
                variant="danger"
                loading={resetting.busy}
                onClick={() => void confirmReset()}
              >
                {t('bdResetConfirm')}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );

  async function recheck() {
    const machineId = (d as BrowserDesktopDTO & { machineId?: string })
      .machineId;
    await guard(async () => {
      if (machineId) await api.recheckPermissions(orgId, machineId);
      else await api.recheckPermissions(orgId, agent.machineId ?? '');
      await qc.invalidateQueries({ queryKey: key });
    });
  }
}
