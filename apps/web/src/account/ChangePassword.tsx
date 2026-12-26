import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsRow } from '../components/settings/parts';
import { Button } from '../ui/Button';
import { FormDialog } from '../ui/FormDialog';
import { useToast } from '../ui/Toast';
import {
  type AccountApi,
  createAccountApi,
  PASSWORD_MAX,
  PASSWORD_MIN,
} from './api';
import { PasswordField } from './parts';

const realApi = createAccountApi();
const ERROR_TEXT = {
  wrong: 'passwordWrong',
  invalid: 'passwordInvalid',
  error: 'passwordError',
} as const;

/** Configurações → Conta → Trocar senha (spec passo-15/05). */
export function ChangePasswordRow({ api = realApi }: { api?: AccountApi }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof ERROR_TEXT | null>(null);
  const close = () => {
    setOpen(false);
    setError(null);
  };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = String(values.get('next'));
    if (next.length < PASSWORD_MIN || next.length > PASSWORD_MAX)
      return setError('invalid');
    setBusy(true);
    setError(null);
    try {
      const result = await api.changePassword(
        String(values.get('current')),
        next,
      );
      if (result !== 'ok') return setError(result);
      close();
      toast.push({ tone: 'ok', text: t('passwordChanged') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsRow label={t('password')}>
        <Button onClick={() => setOpen(true)}>{t('passwordChange')}</Button>
      </SettingsRow>
      {open && (
        <FormDialog
          title={t('passwordChange')}
          lead={t('passwordChangeLead')}
          size="sm"
          onClose={close}
          onSubmit={submit}
          submitLabel={t('passwordChange')}
          cancelLabel={t('cancel')}
          busy={busy}
          error={error && t(ERROR_TEXT[error])}
        >
          <PasswordField name="current" label={t('passwordCurrent')} />
          <PasswordField name="next" label={t('passwordNew')} isNew />
        </FormDialog>
      )}
    </>
  );
}
