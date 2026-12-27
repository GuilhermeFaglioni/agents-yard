import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Logo } from '../ui/Logo';
import type { SetupResult } from './api';
import { FormError, PasswordField, useLinkCode } from './parts';

/** Primeiro acesso (spec passo-15/05): quem tem o link da instalação cria a conta de dono. */
export function SetupPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const linkCode = useLinkCode('/setup');
  const [error, setError] = useState<Exclude<SetupResult, 'ok'> | null>(null);
  const [askCode, setAskCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const showCode = askCode || !linkCode;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (name: string) => String(values.get(name) ?? '');
    setBusy(true);
    setError(null);
    try {
      const result =
        (await router.options.context.account?.createAccount({
          code: showCode ? text('code').trim() : linkCode,
          name: text('name').trim(),
          email: text('email').trim(),
          password: text('password'),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })) ?? 'error';
      if (result === 'ok') return void (await router.navigate({ to: '/' }));
      if (result === 'invalid_code') setAskCode(true);
      setError(result);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ay-login">
      <form
        className="ay-login-card"
        data-bad={!!error && error !== 'invalid_code'}
        onSubmit={submit}
        aria-label={t('setupTitle')}
      >
        <Logo />
        <h1>{t('setupTitle')}</h1>
        <p className="sub">{t('setupLead')}</p>
        {showCode && (
          <label className="ay-label">
            {t('setupCode')}
            <input
              className="ay-field"
              name="code"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="setup-code-hint"
              aria-invalid={error === 'invalid_code' || undefined}
              required
            />
          </label>
        )}
        {showCode && (
          <small id="setup-code-hint" className="ay-login-hint">
            {t('setupCodeHint')}
          </small>
        )}
        {error === 'invalid_code' && (
          <FormError>{t('setupError_invalid_code')}</FormError>
        )}
        <label className="ay-label">
          {t('setupName')}
          <input
            className="ay-field"
            name="name"
            autoComplete="name"
            maxLength={100}
            required
          />
        </label>
        <label className="ay-label">
          {t('email')}
          <input
            className="ay-field"
            type="email"
            name="email"
            autoComplete="email"
            required
          />
        </label>
        <PasswordField name="password" label={t('password')} isNew />
        {error && error !== 'invalid_code' && (
          <FormError>{t(`setupError_${error}`)}</FormError>
        )}
        <Button type="submit" variant="primary" loading={busy}>
          {t('setupSubmit')}
        </Button>
        {error === 'already_done' && (
          <Button onClick={() => void router.navigate({ to: '/login' })}>
            {t('backToLogin')}
          </Button>
        )}
      </form>
    </main>
  );
}
