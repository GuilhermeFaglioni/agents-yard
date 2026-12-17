import { CircleCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskDTO } from '../chat/types';
import { criteriaProgress, STATUS_KEY } from '../tasks/model';
import { Button } from '../ui/Button';
import { Tag, type TagTone } from '../ui/Tag';
import { DueTag } from './DueTag';
import { Markdown } from './Markdown';

const TONE: Record<TaskDTO['status'], TagTone> = {
  open: 'info',
  in_progress: 'info',
  in_review: 'warn',
  done: 'ok',
  blocked: 'danger',
  canceled: 'accent',
};

/** Cartão da tarefa na conversa (A2): status colorido, responsável, verificador, n/m e impedimento. */
export function TaskCard({
  task,
  onOpen,
  onSelect,
  selected = false,
  activity,
}: {
  task: TaskDTO;
  /** "Abrir": vai à página de tarefas. */
  onOpen?: ((taskId: string) => void) | undefined;
  /** Clique no cartão: só marca (anel de acento) e abre o painel; nunca altera o cartão (README §6). */
  onSelect?: ((taskId: string) => void) | undefined;
  selected?: boolean;
  /** Rodapé "Atividade" (execuções da árvore da tarefa). */
  activity?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { done, total } = criteriaProgress(task);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado usa o botão do título (onSelect)
    // biome-ignore lint/a11y/noStaticElementInteractions: clique no cartão é conveniência de mouse
    <div
      className={selected ? 'ay-taskcard selected' : 'ay-taskcard'}
      data-status={task.status}
      data-testid="task-card"
      onClick={onSelect ? () => onSelect(task.id) : undefined}
    >
      <div className="ay-taskcard-head">
        {onSelect ? (
          <button
            type="button"
            className="ay-taskcard-title"
            aria-pressed={selected}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(task.id);
            }}
          >
            <CircleCheck size={14} aria-hidden="true" /> {task.title}
          </button>
        ) : (
          <b className="ay-taskcard-title">{task.title}</b>
        )}
        <Tag tone={TONE[task.status]} data-status={task.status}>
          {t(STATUS_KEY[task.status])}
        </Tag>
      </div>
      <div className="ay-taskcard-meta">
        <span>
          {t('taskAssignee')}:{' '}
          {task.assignee.kind === 'agent'
            ? `@${task.assignee.handle}`
            : task.assignee.name}
        </span>
        <span>
          {t('taskVerifier')}:{' '}
          {task.verifier.handle
            ? `@${task.verifier.handle}`
            : task.verifier.name}
        </span>
        <span>{t('taskCriteriaCount', { done, total })}</span>
        <DueTag task={task} compact />
      </div>
      {total > 0 && (
        <div
          className="ay-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-label={t('taskCriteriaCount', { done, total })}
        >
          <i
            style={
              {
                '--w': `${Math.round((done / total) * 100)}%`,
              } as React.CSSProperties
            }
          />
        </div>
      )}
      {task.status === 'blocked' && task.blocker && (
        <div className="ay-taskcard-blocker" role="alert">
          <b>{t('taskBlockedReason')}</b>
          <div className="ay-clamp2" title={task.blocker.reason}>
            <Markdown text={task.blocker.reason} />
          </div>
          {task.blocker.needs && (
            <p>
              <i>{t('taskBlockedNeeds')}</i>{' '}
              <span className="ay-clamp2">{task.blocker.needs}</span>
            </p>
          )}
        </div>
      )}
      {onOpen && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(task.id);
            }}
          >
            {t('taskOpen')}
          </Button>
        </div>
      )}
      {activity}
    </div>
  );
}
