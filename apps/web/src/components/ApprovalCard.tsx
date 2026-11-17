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
  onDecide: (id: string, decision: 'approve' | 'deny') => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const pending = approval.status === 'pending';
  const decide = (d: 'approve' | 'deny') => {
    setBusy(true);
    onDecide(approval.id, d);
  };
  const who = approval.decidedBy?.name;
  return (
    <section className={`ay-card ay-appr ${approval.status}`}>
      <h4>
        <ShieldAlert size={16} aria-hidden="true" /> {approval.title}
      </h4>
      <pre className="ay-card-detail">{approval.detail}</pre>
      {error && (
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
