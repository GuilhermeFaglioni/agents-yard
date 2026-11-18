import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  type ChannelAgent,
  type TaskInput,
  type TaskPatch,
} from '../chat/api';
import {
  MAX_CRITERIA,
  type TaskFormErrors,
  taskErrorKey,
  validateTaskForm,
} from '../tasks/model';
import { Button } from '../ui/Button';

export type TaskFormInitial = {
  title?: string;
  description?: string;
  sourceMessageId?: string;
  /** Edição (§7): critérios com id preservado. */
  criteria?: { id?: string; text: string }[];
};

/**
 * "Nova tarefa" / "Transformar em tarefa" (R3, A1) e "Editar" (§7): título, descrição, 1–20 critérios
 * editáveis. No modo edição não há responsável/verificador e o envio é um PATCH (`onSubmitEdit`).
 */
export function TaskForm({
  channelId,
  agents,
  initial,
  onSubmit,
  onSubmitEdit,
  onClose,
  inModal = false,
}: {
  channelId: string;
  agents: ChannelAgent[];
  initial?: TaskFormInitial;
  onSubmit?: (input: TaskInput) => Promise<unknown>;
  onSubmitEdit?: (patch: TaskPatch) => Promise<unknown>;
  onClose: () => void;
  /** Dentro do `Modal`: o título é do modal e os campos usam o layout dele (README §5). */
  inModal?: boolean;
}) {
  const editing = !!onSubmitEdit;
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [criteria, setCriteria] = useState<{ id?: string; text: string }[]>(
    initial?.criteria?.length ? initial.criteria : [{ text: '' }],
  );
  const [assigneePick, setAssignee] = useState('');
  // agentes podem carregar depois da abertura: o padrão acompanha a lista
  const assignee = assigneePick || agents[0]?.id || '';
  const [verifier, setVerifier] = useState('');
  const [errors, setErrors] = useState<TaskFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateTaskForm({
      title,
      description,
      criteria: criteria.map((c) => c.text),
    });
    setErrors(found);
    setServerError(null);
    if (Object.keys(found).length > 0 || (!editing && !assignee)) return;
    setBusy(true);
    try {
      const cleaned = criteria
        .map((c) => ({ ...c, text: c.text.trim() }))
        .filter((c) => c.text);
      if (onSubmitEdit)
        await onSubmitEdit({
          title: title.trim(),
          description: description.trim(),
          criteria: cleaned.map((c) =>
            c.id ? { id: c.id, text: c.text } : { text: c.text },
          ),
        });
      else
        await onSubmit?.({
          channelId,
          title: title.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          criteria: cleaned.map((c) => c.text),
          assigneeAgentId: assignee,
          ...(verifier ? { verifierAgentId: verifier } : {}),
          ...(initial?.sourceMessageId
            ? { sourceMessageId: initial.sourceMessageId }
            : {}),
        });
      onClose();
    } catch (err) {
      setServerError(
        taskErrorKey(err instanceof ApiError ? err.code : undefined),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={inModal ? 'ay-taskform ay-modal-form' : 'ay-taskform'}
      aria-label={t(editing ? 'taskEditTitle' : 'taskNew')}
      onSubmit={submit}
      noValidate
    >
      {!inModal && <h3>{t(editing ? 'taskEditTitle' : 'taskNew')}</h3>}
      <label>
        {t('taskTitle')}
        <input
          className="ay-field"
          // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
          autoFocus={inModal}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={!!errors.title}
        />
      </label>
      {errors.title && (
        <small className="ay-error" role="alert">
          {t(errors.title === 'required' ? 'taskErrTitle' : 'taskErrTooLong')}
        </small>
      )}
      <label>
        {t('taskDescription')}
        <textarea
          className="ay-field"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-invalid={!!errors.description}
        />
      </label>
      {errors.description && (
        <small className="ay-error" role="alert">
          {t('taskErrTooLong')}
        </small>
      )}
      <fieldset>
        <legend>{t('taskCriteria')}</legend>
        {criteria.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista editável posicional
          <div className="ay-criterion-row" key={i}>
            <input
              className="ay-field"
              aria-label={t('taskCriterionN', { n: i + 1 })}
              value={c.text}
              onChange={(e) =>
                setCriteria(
                  criteria.map((x, j) =>
                    j === i ? { ...x, text: e.target.value } : x,
                  ),
                )
              }
            />
            <button
              type="button"
              className="ay-btn ghost sm"
              aria-label={t('taskCriterionRemove', { n: i + 1 })}
              disabled={criteria.length === 1}
              onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="ay-btn ghost sm"
          disabled={criteria.length >= MAX_CRITERIA}
          onClick={() => setCriteria([...criteria, { text: '' }])}
        >
          {t('taskCriterionAdd')}
        </button>
        {errors.criteria && (
          <small className="ay-error" role="alert">
            {t(
              errors.criteria === 'min'
                ? 'taskErrCriteriaMin'
                : errors.criteria === 'max'
                  ? 'taskErrCriteriaMax'
                  : 'taskErrTooLong',
            )}
          </small>
        )}
      </fieldset>
      {!editing && (
        <>
          {!editing && agents.length === 0 && (
            <p className="ay-error" role="alert">
              {t('taskNoAgents')}
            </p>
          )}
          <label>
            {t('taskAssignee')}
            <select
              className="ay-field"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (@{a.handle})
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('taskVerifier')}
            <select
              className="ay-field"
              value={verifier}
              onChange={(e) => setVerifier(e.target.value)}
            >
              <option value="">{t('taskVerifierDefault')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (@{a.handle})
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {serverError && (
        <p className="ay-error" role="alert">
          {t(serverError)}
        </p>
      )}
      <div className="ay-taskform-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabled={!editing && agents.length === 0}
        >
          {t(editing ? 'taskSave' : 'taskCreate')}
        </Button>
      </div>
    </form>
  );
}
