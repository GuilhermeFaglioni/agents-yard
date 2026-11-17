import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { attemptSignIn } from '../lib/login';

export function LoginPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError(false);
    try {
      const result = await attemptSignIn(
        router.options.context.signIn,
        String(values.get('email')),
        String(values.get('password')),
      );
      if (result !== 'ok') return setError(true);
      await router.navigate({ to: '/' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ay-login">
      <form className="ay-glass" onSubmit={submit}>
        <h1>{t('login')}</h1>
        <label>
          {t('email')}
          <input
            className="ay-field"
            type="email"
            name="email"
            autoComplete="email"
            required
          />
        </label>
        <label>
          {t('password')}
          <input
            className="ay-field"
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </label>
        {error && (
          <p className="ay-error" role="alert">
            {t('loginError')}
          </p>
        )}
        <button className="ay-btn primary" type="submit" disabled={busy}>
          {t('submit')}
        </button>
      </form>
    </main>
  );
}
