import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalDTO } from '../chat/types';
import { parseMcpApproval } from '../connections/model';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';

export function ApprovalCard({
  approval,
  error,
  onDecide,
  onOpenMcpSettings,
}: {
  approval: ApprovalDTO;
  error?: 'forbidden' | 'failed' | undefined;
  onDecide: (id: string, decision: 'approve' | 'deny') => void | Promise<void>;
  /** Aprovação de MCP: link "Configurações → MCPs" nos detalhes. */
  onOpenMcpSettings?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const pending = approval.status === 'pending';
  const decide = (d: 'approve' | 'deny') => {
    setBusy(true);
    // Volta a habilitar quando a ação termina (inclusive se o reload após 409 falhar).
    void Promise.resolve(onDecide(approval.id, d)).finally(() =>
      setBusy(false),
    );
  };
  const who = approval.decidedBy?.name;
  const mcp = parseMcpApproval(approval);
  return (
    <section
      className={`ay-card ay-appr ${approval.status}`}
      aria-labelledby={`appr-${approval.id}`}
    >
      {pending && <Tag tone="warn">{t('approvalHeading')}</Tag>}
      {mcp && (
        <Tag tone="accent">{t('approvalMcpBadge', { server: mcp.server })}</Tag>
      )}
      <h4 id={`appr-${approval.id}`}>
        <ShieldAlert size={16} aria-hidden="true" /> {approval.title}
      </h4>
      {mcp ? (
        <p className="ay-card-detail mcp">
          <code>{`${mcp.server} › ${mcp.tool}`}</code>
        </p>
      ) : (
        <pre className="ay-card-detail">{approval.detail}</pre>
      )}
      {pending && error && (
        <div className="ay-msg-status failed" role="alert">
          {error === 'forbidden' ? t('approvalForbidden') : t('actionFailed')}
        </div>
      )}
      {pending ? (
        <>
          <div className="ay-card-actions">
            <Button
              variant="primary"
              disabled={busy && !error}
              onClick={() => decide('approve')}
            >
              {t('approve')}
            </Button>
            <Button
              variant="secondary"
              disabled={busy && !error}
              onClick={() => decide('deny')}
            >
              {t('deny')}
            </Button>
            <Button
              variant="ghost"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              {t(more ? 'approvalLess' : 'approvalMore')} {more ? '▴' : '▾'}
            </Button>
          </div>
          {more && mcp && (
            <p className="ay-card-more">
              <span>{t('approvalMcpDetails', { server: mcp.server })}</span>{' '}
              <button
                type="button"
                className="ay-lnk"
                onClick={() => onOpenMcpSettings?.()}
              >
                {t('approvalMcpSettingsLink')}
              </button>
            </p>
          )}
          {more && (
            <p className="ay-card-more">
              {new Date(approval.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
              {' · '}
              {t('approvalExpires', {
                when: new Date(approval.expiresAt).toLocaleString([], {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })}
            </p>
          )}
        </>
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
