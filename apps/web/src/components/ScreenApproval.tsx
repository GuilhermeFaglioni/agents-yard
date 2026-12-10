import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalDTO } from '../chat/types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export type Validity = '15m' | '1h' | 'run';
const OPTIONS: Validity[] = ['15m', '1h', 'run'];

export const isDesktopApproval = (a: Pick<ApprovalDTO, 'toolName'>) =>
  a.toolName === 'desktop_session' || a.toolName === 'desktop_dangerous';
export const isBrowserApproval = (a: Pick<ApprovalDTO, 'toolName'>) =>
  a.toolName === 'browser_navigate' || a.toolName === 'browser_submit';

/**
 * Diálogo de aprovação do desktop. Só o dono decide: para os demais tudo fica em `fieldset disabled`.
 * `desktop_session` pede a validade (15 min pré-marcada); `desktop_dangerous` vale uma vez, sem seletor.
 * O motivo escrito pelo agente é texto puro, rotulado como não confiável.
 */
export function DesktopApprovalDialog({
  approval,
  agentName,
  isOwner,
  onDecide,
  onClose,
}: {
  approval: ApprovalDTO;
  agentName: string;
  isOwner: boolean;
  onDecide: (
    id: string,
    decision: 'approve' | 'deny',
    opts?: { validity: Validity },
  ) => unknown;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const session = approval.toolName === 'desktop_session';
  const [validity, setValidity] = useState<Validity>('15m');
  const [busy, setBusy] = useState(false);
  const decide = (d: 'approve' | 'deny') => {
    setBusy(true);
    const call =
      d === 'approve' && session
        ? onDecide(approval.id, d, { validity })
        : onDecide(approval.id, d);
    void Promise.resolve(call).finally(() => {
      setBusy(false);
      onClose();
    });
  };
  return (
    <Modal
      title={t(session ? 'desktopApprovalTitle' : 'desktopDangerTitle', {
        name: agentName,
      })}
      onClose={onClose}
    >
      {session ? (
        <div className="ay-strip warn">{t('desktopApprovalWarn')}</div>
      ) : (
        <div className="ay-strip dan">
          <small>{t('scrReasonUntrusted')}</small>
          <br />
          <b>{approval.title}</b> · {approval.detail}
        </div>
      )}
      {session && (
        <p className="ay-untrusted">
          <small>{t('scrReasonUntrusted')}</small>
          <br />
          {approval.detail}
        </p>
      )}
      {!isOwner && <div className="ay-strip info">{t('desktopOwnerOnly')}</div>}
      <fieldset className="ay-validity" disabled={!isOwner}>
        {session ? (
          <>
            <legend>{t('validityLegend')}</legend>
            {OPTIONS.map((v) => (
              <label key={v} className="ay-opt">
                <input
                  type="radio"
                  name={`validity-${approval.id}`}
                  checked={validity === v}
                  onChange={() => setValidity(v)}
                />
                <span>
                  <b>{t(`validity_${v}`)}</b>
                  {v === '15m' && <small>{t('validityPreselected')}</small>}
                  {v === 'run' && <small>{t('validityRunHint')}</small>}
                </span>
              </label>
            ))}
          </>
        ) : (
          <p className="ay-panel-hint">{t('desktopDangerNote')}</p>
        )}
      </fieldset>
      <div className="ay-modal-actions">
        <Button
          variant="ghost"
          disabled={!isOwner || busy}
          onClick={() => decide('deny')}
        >
          {t('deny')}
        </Button>
        <Button
          variant="primary"
          disabled={!isOwner || busy}
          onClick={() => decide('approve')}
        >
          {t(session ? 'approve' : 'desktopApproveAction')}
        </Button>
      </div>
    </Modal>
  );
}
