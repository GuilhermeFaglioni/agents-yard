import { useTranslation } from 'react-i18next';
import type { TaskDTO } from '../chat/types';
import { criteriaProgress, STATUS_KEY } from '../tasks/model';
import { Markdown } from './Markdown';

/** Cartão da tarefa na conversa (A2): status colorido, responsável, verificador, n/m e impedimento. */
export function TaskCard({
  task,
  onOpen,
}: {
  task: TaskDTO;
  onOpen?: ((taskId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { done, total } = criteriaProgress(task);
  return (
    <div
      className="ay-taskcard"
      data-status={task.status}
      data-testid="task-card"
    >
      <div className="ay-taskcard-head">
        <b className="ay-taskcard-title">{task.title}</b>
        <span className="ay-status" data-status={task.status}>
          {t(STATUS_KEY[task.status])}
        </span>
      </div>
      <div className="ay-taskcard-meta">
        <span>
          {t('taskAssignee')}: @{task.assignee.handle}
        </span>
        <span>
          {t('taskVerifier')}: @{task.verifier.handle}
        </span>
        <span>{t('taskCriteriaCount', { done, total })}</span>
      </div>
      {task.status === 'blocked' && task.blocker && (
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
      {onOpen && (
        <button
          type="button"
          className="ay-btn ghost sm"
          onClick={() => onOpen(task.id)}
        >
          {t('taskOpen')}
        </button>
      )}
    </div>
  );
}
