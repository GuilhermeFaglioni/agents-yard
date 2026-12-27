/**
 * "Conta por computador" da assinatura do ChatGPT (spec passo 15 · 04, wireframe 08 `gptLogins`): uma linha por
 * computador. O código e os botões são só do dono; o membro vê o estado.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../chat/api';
import { GroupTitle, SettingsGroup } from '../components/settings/parts';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Tag, type TagTone } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import type { ModelProvider, ModelProviderLogin, ModelsApi } from './api';

/** Códigos de `message` da spec; qualquer outro vira o texto genérico. */
const REASONS = [
  'codex_missing',
  'code_expired',
  'start_failed',
  'credential_failed',
  'account_unavailable',
  'timeout',
];
type View = ModelProviderLogin['status'] | 'offline' | 'missing';
const viewOf = (l: ModelProviderLogin): View =>
  !l.online ? 'offline' : !l.codex ? 'missing' : l.status;
const TONE: Record<View, TagTone> = {
  disconnected: 'accent',
  pending: 'info',
  connected: 'ok',
  failed: 'danger',
  offline: 'warn',
  missing: 'warn',
};
const TEXT: Record<Exclude<View, 'connected' | 'failed'>, string> = {
  disconnected: 'gptDisconnectedText',
  pending: 'gptPendingText',
  offline: 'gptOfflineText',
  missing: 'gptMissingText',
};
/** Só vira link o que é https; o resto fica só como texto. */
const safeHttps = (url: string) => {
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
};

export function GptLogins({
  api,
  orgId,
  provider,
  isOwner,
  onChanged,
}: {
  api: ModelsApi;
  orgId: string;
  provider: ModelProvider;
  isOwner: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ModelProviderLogin | null>(null);
  const logins = provider.logins ?? [];
  const run = async (machineId: string, action: () => Promise<unknown>) => {
    setBusy(machineId);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (e) {
      setError(
        e instanceof ApiError &&
          (e.code === 'machine_offline' || e.code === 'codex_missing')
          ? t(`gptErr_${e.code}`)
          : t('modelsSaveFailed'),
      );
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast.push({ tone: 'ok', text: t('gptCopied') }),
      () => {},
    );
  };
  const describe = (l: ModelProviderLogin, view: View) => {
    if (view === 'connected')
      return [t('gptConnectedText'), l.plan, l.email]
        .filter(Boolean)
        .join(' · ');
    if (view === 'failed')
      return t(
        l.message && REASONS.includes(l.message)
          ? `gptReason_${l.message}`
          : 'gptReason_unknown',
      );
    return t(TEXT[view]);
  };
  const action = (
    l: ModelProviderLogin,
    label: string,
    call: () => Promise<unknown>,
  ) => (
    <Button
      size="sm"
      loading={busy === l.machineId}
      disabled={busy !== null}
      onClick={() => void run(l.machineId, call)}
    >
      {label}
    </Button>
  );
  return (
    <>
      <GroupTitle>{t('gptLoginsTitle')}</GroupTitle>
      {logins.length === 0 ? (
        <p className="ay-panel-hint">{t('gptNoMachines')}</p>
      ) : (
        <SettingsGroup>
          {logins.map((l) => {
            const view = viewOf(l);
            const url = l.code ? safeHttps(l.code.url) : null;
            return (
              <div
                key={l.machineId}
                className="ay-set-srow"
                role="group"
                aria-label={l.machineName}
                data-testid="gpt-login"
              >
                <div className="l">
                  <span>
                    <b>{l.machineName}</b>{' '}
                    <Tag tone={TONE[view]}>{t(`gptState_${view}`)}</Tag>
                  </span>
                  <small>{describe(l, view)}</small>
                  {isOwner && view === 'pending' && l.code && (
                    <div className="ay-gpt-code">
                      <small>{t('gptSteps')}</small>
                      <div className="ay-gpt-code-row">
                        <code>{l.code.userCode}</code>
                        <Button
                          size="sm"
                          onClick={() => copy(l.code?.userCode ?? '')}
                        >
                          {t('gptCopy')}
                        </Button>
                        {url && (
                          <a
                            className="ay-btn primary sm"
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {t('gptOpenPage')}
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                {isOwner && (
                  <div className="ctl">
                    {(view === 'disconnected' || view === 'failed') &&
                      action(l, t('gptConnect'), () =>
                        api.startLogin(orgId, provider.id, l.machineId),
                      )}
                    {view === 'pending' &&
                      action(l, t('gptCancel'), () =>
                        api.cancelLogin(orgId, provider.id, l.machineId),
                      )}
                    {view === 'connected' && (
                      <Button
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => setConfirm(l)}
                      >
                        {t('gptDisconnect')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </SettingsGroup>
      )}
      {error && (
        <p className="ay-error" role="alert">
          {error}
        </p>
      )}
      <p className="ay-panel-hint">{t('gptHint')}</p>
      {confirm && (
        <Dialog
          title={t('gptDisconnectTitle', { name: confirm.machineName })}
          message={t('gptDisconnectBody')}
          confirmLabel={t('gptDisconnectConfirm')}
          danger
          loading={busy === confirm.machineId}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void run(confirm.machineId, () =>
              api.logout(orgId, provider.id, confirm.machineId),
            )
          }
        />
      )}
    </>
  );
}
