import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalDTO } from '../chat/types';

export function ApprovalCard({
  approval,
  error,
  onDecide,
}: {
  approval: ApprovalDTO;
  error?: 'forbidden' | 'failed' | undefined;
  onDecide: (id: string, decision: 'approve' | 'deny') => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const pending = approval.status === 'pending';
  const decide = (d: 'approve' | 'deny') => {
    setBusy(true);
    // Volta a habilitar quando a ação termina (inclusive se o reload após 409 falhar).
    void Promise.resolve(onDecide(approval.id, d)).finally(() =>
      setBusy(false),
    );
  };
  const who = approval.decidedBy?.name;
  return (
    <section
      className={`ay-card ay-appr ${approval.status}`}
      aria-labelledby={`appr-${approval.id}`}
    >
      <h4 id={`appr-${approval.id}`}>
        <ShieldAlert size={16} aria-hidden="true" /> {approval.title}
      </h4>
      <pre className="ay-card-detail">{approval.detail}</pre>
      {pending && error && (
        <div className="ay-msg-status failed" role="alert">
          {error === 'forbidden' ? t('approvalForbidden') : t('actionFailed')}
        </div>
      )}
      {pending ? (
        <div className="ay-card-actions">
          <button
            type="button"
            className="ay-btn primary"
            disabled={busy && !error}
            onClick={() => decide('approve')}
          >
            {t('approve')}
          </button>
          <button
            type="button"
            className="ay-btn danger"
            disabled={busy && !error}
            onClick={() => decide('deny')}
          >
            {t('deny')}
          </button>
        </div>
      ) : (
        <p className="ay-card-result">
          {approval.status === 'expired'
            ? t('approvalExpired')
            : approval.status === 'approved'
              ? t('approvalApproved')
              : t('approvalDenied')}
          {who && ` · ${t('byPerson', { name: who })}`}
        </p>
      )}
    </section>
  );
}
