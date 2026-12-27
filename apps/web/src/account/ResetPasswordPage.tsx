import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Logo } from '../ui/Logo';
import { FormError, PasswordField, useLinkCode } from './parts';

/** Senha nova pelo link do comando `agents-yard nova-senha` (spec passo-15/05). */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const code = useLinkCode('/reset-password');
  const [state, setState] = useState<
    'form' | 'done' | 'expired' | 'invalid' | 'error'
  >('form');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password'));
    setBusy(true);
    try {
      const result =
        (await router.options.context.account?.resetPassword(code, password)) ??
        'error';
      setState(result === 'ok' ? 'done' : result);
    } finally {
      setBusy(false);
    }
  }

  const ended = state === 'done' || state === 'expired' || !code;
  if (ended) {
    const done = state === 'done';
    return (
      <main className="ay-login">
        <section className="ay-login-card" aria-live="polite">
          <Logo />
          <h1>{t(done ? 'resetDone' : 'resetExpired')}</h1>
          <p className="sub">
            {t(done ? 'resetDoneBody' : 'resetExpiredBody')}
          </p>
          <Button
            variant={done ? 'primary' : 'secondary'}
            onClick={() => void router.navigate({ to: '/login' })}
          >
            {t('backToLogin')}
          </Button>
        </section>
      </main>
    );
  }
  return (
    <main className="ay-login">
      <form
        className="ay-login-card"
        data-bad={state !== 'form'}
        onSubmit={submit}
        aria-label={t('resetTitle')}
      >
        <Logo />
        <h1>{t('resetTitle')}</h1>
        <p className="sub">{t('resetLead')}</p>
        <PasswordField name="password" label={t('passwordNew')} isNew />
        {state !== 'form' && (
          <FormError>
            {t(state === 'invalid' ? 'passwordInvalid' : 'passwordError')}
          </FormError>
        )}
        <Button type="submit" variant="primary" loading={busy}>
          {t('resetSubmit')}
        </Button>
      </form>
    </main>
  );
}
