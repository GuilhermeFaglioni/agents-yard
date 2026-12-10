import type { FormEvent, ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

/**
 * Modal de formulário simples com o acabamento padrão: texto de apoio opcional, campos, erro
 * e rodapé (cancelar à esquerda, confirmar à direita). Para criações com várias etapas use `Wizard`.
 */
export function FormDialog({
  title,
  lead,
  label,
  size = 'md',
  onClose,
  onSubmit,
  submitLabel,
  cancelLabel,
  busy = false,
  disabled = false,
  error,
  children,
}: {
  title: string;
  /** Uma ou duas frases que dizem o que acontece ao confirmar. */
  lead?: string;
  /** aria-label do formulário (padrão: o título). */
  label?: string;
  size?: 'sm' | 'md' | 'wide';
  onClose: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  submitLabel: string;
  cancelLabel: string;
  busy?: boolean;
  disabled?: boolean;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Modal title={title} onClose={onClose} size={size}>
      <form
        className="ay-modal-form ay-form-dialog"
        aria-label={label ?? title}
        noValidate
        onSubmit={onSubmit}
      >
        {lead && <p className="ay-form-lead">{lead}</p>}
        {children}
        {error && (
          <div className="ay-form-error" role="alert">
            {error}
          </div>
        )}
        <div className="ay-form-footer">
          <Button variant="ghost" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={disabled}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
