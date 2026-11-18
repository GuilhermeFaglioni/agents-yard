import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Modal } from './Modal';

/** Diálogo pequeno de confirmação (README §5); ações perigosas em vermelho. */
export function Dialog({
  title,
  message,
  confirmLabel,
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal title={title} onClose={onCancel} size="sm" role="alertdialog">
      <p className="ay-dialog-msg">{message}</p>
      <div className="ay-modal-actions">
        <Button variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          loading={loading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
