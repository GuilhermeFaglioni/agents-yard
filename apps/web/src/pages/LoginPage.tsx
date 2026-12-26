import { useRouter } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { attemptSignIn } from '../lib/login';
import { Button } from '../ui/Button';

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
      <form
        className="ay-login-card"
        data-bad={error}
        onSubmit={submit}
        aria-label={t('login')}
      >
        <div className="ay-logo" aria-hidden="true">
          Y
        </div>
        <h1>{t('loginTitle')}</h1>
        <p className="sub">{t('loginTagline')}</p>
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
        <label className="ay-label">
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
          <p className="ay-login-err" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {t('loginError')}
          </p>
        )}
        <Button type="submit" variant="primary" loading={busy}>
          {busy ? t('loginSubmitting') : t('submit')}
        </Button>
      </form>
    </main>
  );
}
