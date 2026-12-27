import { useLocation, useNavigate } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MAX, PASSWORD_MIN } from './api';

/** Código depois do `#`: fica só em memória e sai da barra de endereço e do histórico. */
export function useLinkCode(to: '/setup' | '/reset-password') {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [code, setCode] = useState(
    () => new URLSearchParams(hash).get('code') ?? '',
  );
  useEffect(() => {
    if (!hash) return;
    // Outro link aberto na mesma aba também conta.
    const next = new URLSearchParams(hash).get('code');
    if (next) setCode(next);
    void navigate({ to, hash: '', replace: true });
  }, [hash, navigate, to]);
  return code;
}

export function PasswordField({
  name,
  label,
  isNew = false,
}: {
  name: string;
  label: string;
  /** Senha sendo criada: valida o tamanho e mostra a regra. */
  isNew?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="ay-label ay-pass">
      <label htmlFor={id}>{label}</label>
      <span className="ay-pass-in">
        <input
          id={id}
          className="ay-field"
          type={visible ? 'text' : 'password'}
          name={name}
          autoComplete={isNew ? 'new-password' : 'current-password'}
          aria-describedby={isNew ? `${id}-hint` : undefined}
          required
          {...(isNew
            ? { minLength: PASSWORD_MIN, maxLength: PASSWORD_MAX }
            : {})}
        />
        <button
          type="button"
          aria-controls={id}
          onClick={() => setVisible((was) => !was)}
        >
          {t(visible ? 'passwordHide' : 'passwordShow')}
        </button>
      </span>
      {isNew && <small id={`${id}-hint`}>{t('passwordHint')}</small>}
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p className="ay-login-err" role="alert">
      <TriangleAlert size={14} aria-hidden="true" /> {children}
    </p>
  );
}
