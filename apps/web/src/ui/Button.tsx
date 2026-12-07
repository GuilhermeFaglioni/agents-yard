import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '../lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/** Botão do design (README §6): uma primária por tela; `loading` mostra spinner e impede reenvio. */
export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  className,
  disabled,
  type = 'button',
  children,
  ...rest
}: {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={cn(
        'ay-btn',
        variant,
        size === 'sm' && 'sm',
        loading && 'loading',
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children}
      {loading && <span className="ay-spinner" aria-hidden="true" />}
    </button>
  );
}
