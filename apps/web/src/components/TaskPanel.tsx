import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi, type TaskPatch } from '../chat/api';
import type { TaskDTO, TaskEventDTO } from '../chat/types';
import {
  criterionView,
  isClosed,
  STATUS_KEY,
  taskErrorKey,
} from '../tasks/model';
import { applyTaskEvent, taskDetailKey } from '../tasks/taskCache';
import { Markdown } from './Markdown';
import { TaskForm } from './TaskForm';

const bodyOf = (e: TaskEventDTO) =>
  typeof e.data.body === 'string'
    ? e.data.body
    : typeof e.data.reason === 'string'
      ? e.data.reason
      : typeof e.data.summary === 'string'
        ? e.data.summary
        : '';

/** Conteúdo do painel (puro, testável): critérios com evidência/veredito, linha do tempo, comentário e cancelar. */
export function TaskPanelView({
  task,
  events,
  error,
  busy,
  onComment,
  onCancel,
  onEdit,
  onClose,
}: {
  task: TaskDTO;
  events: TaskEventDTO[];
  error?: string | null;
  busy?: boolean;
  onComment: (body: string) => void | Promise<void>;
  onCancel: () => void | Promise<void>;
  /** §7: presente só para o criador ou o dono da org. */
  onEdit?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [comment, setComment] = useState('');
  const views = criterionView(task, events);
  const closed = isClosed(task.status);
  const blocked = task.status === 'blocked';
  return (
    <aside className="ay-taskpanel" aria-label={task.title}>
      <header>
        <h3>{task.title}</h3>
        <span className="ay-status" data-status={task.status}>
          {t(STATUS_KEY[task.status])}
        </span>
        {onEdit && !closed && (
          <button
            type="button"
            className="ay-btn ghost sm"
            disabled={busy}
            onClick={onEdit}
          >
            {t('taskEdit')}
          </button>
        )}
        {onClose && (
          <button
            type="button"
            className="ay-btn ghost sm"
            aria-label={t('close')}
            onClick={onClose}
          >
            ×
          </button>
        )}
      </header>
      <p className="meta">
        @{task.assignee.handle} → @{task.verifier.handle}
      </p>
      {task.description && <Markdown text={task.description} />}
      {blocked && task.blocker && (
        <div className="ay-taskcard-blocker" role="alert">
          <b>{t('taskBlockedReason')}</b>
          <Markdown text={task.blocker.reason} />
          {task.blocker.needs && (
            <p>
              <i>{t('taskBlockedNeeds')}</i> {task.blocker.needs}
            </p>
          )}
        </div>
      )}
      <h4>{t('taskCriteria')}</h4>
      <ul className="ay-criteria">
        {views.map((c) => (
          <li key={c.id} data-verdict={c.verdict}>
            <div>
              <span className="ay-verdict" data-verdict={c.verdict}>
                {t(
                  c.verdict === 'passed'
                    ? 'taskVerdictPassed'
                    : c.verdict === 'failed'
                      ? 'taskVerdictFailed'
                      : 'taskVerdictPending',
                )}
              </span>{' '}
              {c.text}
            </div>
            {c.evidence && (
              <div className="ay-evidence">
                <small>{t('taskEvidence')}</small>
                <Markdown text={c.evidence} />
              </div>
            )}
          </li>
        ))}
      </ul>
      <h4>{t('taskTimeline')}</h4>
      <ol className="ay-timeline">
        {[...events]
          .sort((a, b) => a.seq - b.seq)
          .map((e) => (
            <li key={e.id}>
              <time dateTime={e.createdAt}>
                {new Date(e.createdAt).toLocaleString()}
              </time>{' '}
              <b>{t(`taskEvent_${e.kind}`, { defaultValue: e.kind })}</b>
              {e.actor.kind !== 'system' && e.actor.name
                ? ` · ${e.actor.name}`
                : ''}
              {bodyOf(e) && <Markdown text={bodyOf(e)} />}
            </li>
          ))}
      </ol>
      {!closed && (
        <form
          className="ay-taskcomment"
          data-blocked={blocked}
          onSubmit={async (e) => {
            e.preventDefault();
            const body = comment.trim();
            if (!body) return;
            await onComment(body);
            setComment('');
          }}
        >
          <label>
            {blocked ? t('taskCommentBlocked') : t('taskComment')}
            <textarea
              className="ay-field"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </label>
          <div className="ay-taskform-actions">
            <button
              type="button"
              className="ay-btn ghost"
              disabled={busy}
              onClick={() => void onCancel()}
            >
              {t('taskCancel')}
            </button>
            <button
              type="submit"
              className="ay-btn primary"
              disabled={busy || !comment.trim()}
            >
              {t('taskSendComment')}
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="ay-error" role="alert">
          {t(error)}
        </p>
      )}
    </aside>
  );
}

/** Painel ligado à API: carrega `{task, events}`; comentar/cancelar devolvem a tarefa e o evento atualiza o resto. */
export function TaskPanel({
  api,
  orgId,
  taskId,
  memberId,
  isOwner = false,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  taskId: string;
  /** Meu id de membro na org (comparação de criador e cache de pendências). */
  memberId?: string | undefined;
  isOwner?: boolean;
  onClose?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: taskDetailKey(orgId, taskId),
    queryFn: () => api.task(orgId, taskId),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const run = async (call: () => Promise<TaskDTO>) => {
    setBusy(true);
    setError(null);
    try {
      applyTaskEvent(
        qc,
        orgId,
        { type: 'task.updated', task: await call() },
        memberId,
      );
    } catch (e) {
      setError(taskErrorKey(e instanceof ApiError ? e.code : undefined));
      if (e instanceof ApiError && e.status === 409)
        void qc.invalidateQueries({ queryKey: taskDetailKey(orgId, taskId) });
    } finally {
      setBusy(false);
    }
  };
  if (detail.isError)
    return (
      <p className="ay-error" role="alert">
        {t('loadError')}
      </p>
    );
  if (!detail.data) return <p className="meta">{t('loading')}</p>;
  const task = detail.data.task;
  const canEdit =
    isOwner ||
    (task.createdBy.kind === 'member' && task.createdBy.id === memberId);
  if (editing)
    return (
      <aside className="ay-taskpanel" aria-label={task.title}>
        <TaskForm
          channelId={task.channelId}
          agents={[]}
          initial={{
            title: task.title,
            description: task.description,
            criteria: task.criteria.map((c) => ({ id: c.id, text: c.text })),
          }}
          onClose={() => setEditing(false)}
          onSubmitEdit={async (patch: TaskPatch) => {
            try {
              applyTaskEvent(
                qc,
                orgId,
                {
                  type: 'task.updated',
                  task: await api.updateTask(orgId, taskId, patch),
                },
                memberId,
              );
            } catch (e) {
              // task_closed/task_active: o estado local está velho; o erro aparece no formulário
              if (e instanceof ApiError && e.status === 409)
                void qc.invalidateQueries({
                  queryKey: taskDetailKey(orgId, taskId),
                });
              throw e;
            }
          }}
        />
      </aside>
    );
  return (
    <TaskPanelView
      onEdit={canEdit ? () => setEditing(true) : undefined}
      task={detail.data.task}
      events={detail.data.events}
      error={error}
      busy={busy}
      onClose={onClose}
      onComment={(body) => run(() => api.commentTask(orgId, taskId, body))}
      onCancel={() => run(() => api.cancelTask(orgId, taskId))}
    />
  );
}
