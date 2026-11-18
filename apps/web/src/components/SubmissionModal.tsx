import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type TaskSubmission } from '../chat/api';
import type { TaskDTO } from '../chat/types';
import { taskErrorKey } from '../tasks/model';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * "Concluir" (pessoa responsável) e "Mover para Em revisão" (criador/dono): o servidor exige um resumo
 * e uma evidência para **cada** critério. Modal centrado (README §5), erro do servidor visível.
 */
export function SubmissionModal({
  task,
  mode,
  onSubmit,
  onClose,
}: {
  task: TaskDTO;
  mode: 'complete' | 'review';
  onSubmit: (input: TaskSubmission) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [summary, setSummary] = useState('');
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = t(
    mode === 'complete' ? 'taskSubmitCompleteTitle' : 'taskSubmitReviewTitle',
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing =
      !summary.trim() ||
      task.criteria.some((c) => !(evidence[c.id] ?? '').trim());
    setInvalid(missing);
    setError(null);
    if (missing) return;
    setBusy(true);
    try {
      await onSubmit({
        summary: summary.trim(),
        evidence: task.criteria.map((c) => ({
          criterionId: c.id,
          text: (evidence[c.id] ?? '').trim(),
        })),
      });
      onClose();
    } catch (err) {
      setError(taskErrorKey(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="ay-taskform ay-modal-form"
        aria-label={title}
        onSubmit={submit}
        noValidate
      >
        <p className="ay-panel-hint">
          {t(
            mode === 'complete'
              ? 'taskSubmitHintComplete'
              : 'taskSubmitHintReview',
          )}
        </p>
        <label>
          {t('taskSubmitSummary')}
          <textarea
            className="ay-field"
            rows={2}
            // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
            autoFocus
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>
        {task.criteria.map((c) => (
          <label key={c.id}>
            {t('taskSubmitEvidenceFor', { criterion: c.text })}
            <textarea
              className="ay-field"
              rows={2}
              value={evidence[c.id] ?? ''}
              onChange={(e) =>
                setEvidence({ ...evidence, [c.id]: e.target.value })
              }
            />
          </label>
        ))}
        {invalid && (
          <small className="ay-error" role="alert">
            {t('taskSubmitErrRequired')}
          </small>
        )}
        {error && (
          <small className="ay-error" role="alert">
            {t(error)}
          </small>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t('taskSubmitSend')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
