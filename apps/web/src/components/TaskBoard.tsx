import { CircleCheck, ListTree, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskDTO } from '../chat/types';
import {
  COLUMNS,
  criteriaProgress,
  groupByAssignee,
  groupByColumn,
  STATUS_KEY,
  subtaskCounter,
} from '../tasks/model';
import { Skeleton } from '../ui/Skeleton';
import { Tag, type TagTone } from '../ui/Tag';
import { AssigneeAvatar } from './Assignee';
import { DueTag } from './DueTag';

export type BoardView = 'status' | 'assignee';

const DOT: Record<string, string> = {
  in_progress: 'var(--ay-info)',
  in_review: 'var(--ay-warn)',
  blocked: 'var(--ay-danger)',
  done: 'var(--ay-ok)',
};
const STATUS_TONE: Record<TaskDTO['status'], TagTone> = {
  open: 'info',
  in_progress: 'info',
  in_review: 'warn',
  done: 'ok',
  blocked: 'danger',
  canceled: 'accent',
};

/** Cartão do quadro (wireframe 02): clicar marca com anel e abre o painel; o cartão em si nunca muda. */
export function BoardCard({
  task,
  parentTitle,
  selected,
  verifying,
  waiting = false,
  showStatus,
  showAssignee,
  onSelect,
}: {
  task: TaskDTO;
  parentTitle: string | null;
  selected: boolean;
  verifying: boolean;
  waiting?: boolean;
  /** Por responsável o status vira selo em todo cartão. */
  showStatus: boolean;
  showAssignee: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { done, total } = criteriaProgress(task);
  const subs = subtaskCounter(task);
  const label =
    task.status === 'open' ? 'taskStatusInProgress' : STATUS_KEY[task.status];
  return (
    <button
      type="button"
      className={`ay-tk${selected ? ' picked' : ''}${task.status === 'blocked' ? ' blk' : ''}${task.parentTaskId ? ' child' : ''}`}
      data-testid="board-card"
      data-status={task.status}
      aria-pressed={selected}
      onClick={() => onSelect(task.id)}
    >
      <span className="ay-tk-title">{task.title}</span>
      <span className="ay-tk-tags">
        {verifying ? (
          <Tag tone="info">{t('taskVerifying')}</Tag>
        ) : showStatus ||
          task.status === 'blocked' ||
          task.status === 'done' ? (
          <Tag tone={STATUS_TONE[task.status]}>{t(label)}</Tag>
        ) : null}
        <DueTag task={task} compact />
        {waiting && <Tag tone="warn">{t('taskWaitingSubtasks')}</Tag>}
        {task.hasBlockedChild && task.status !== 'blocked' && (
          <Tag tone="danger">{t('taskChildBlocked')}</Tag>
        )}
        {task.parentTaskId && (
          <span className="ay-tag muted">
            {parentTitle
              ? t('taskChildOf', { title: parentTitle })
              : t('taskChildGeneric')}
          </span>
        )}
      </span>
      {task.status === 'blocked' && task.blocker && (
        <span className="ay-tk-reason" title={task.blocker.reason}>
          <TriangleAlert size={14} aria-hidden="true" /> {task.blocker.reason}
        </span>
      )}
      {total > 0 && (
        <span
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
        </span>
      )}
      <span className="ay-tk-meta">
        {showAssignee && <AssigneeAvatar assignee={task.assignee} size={22} />}
        <span className="ay-tk-count">
          {t('taskCriteriaCount', { done, total })}
          {subs ? (
            <>
              {' · '}
              <ListTree size={12} aria-hidden="true" /> {subs}
            </>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function ColumnSkeleton() {
  return (
    <div className="ay-kb-skel" aria-hidden="true">
      <Skeleton height={64} radius={12} />
      <Skeleton height={64} radius={12} />
    </div>
  );
}

/**
 * Quadro (R1): por status (4 colunas) ou por responsável. Cada coluna rola sozinha; o cartão selecionado
 * ganha anel. Subtarefas só aparecem se vierem na lista (filtro "↳ Subtarefas").
 */
export function TaskBoard({
  tasks,
  view,
  selectedId,
  onSelect,
  isVerifying,
  isWaiting,
  loading = false,
  emptyHint = false,
}: {
  tasks: TaskDTO[];
  view: BoardView;
  selectedId: string | null;
  onSelect: (id: string) => void;
  isVerifying: (task: TaskDTO) => boolean;
  isWaiting?: (task: TaskDTO) => boolean;
  loading?: boolean;
  /** GUI-27: sem filtro ativo; com a lista vazia, explica o que é uma tarefa em vez das colunas vazias. */
  emptyHint?: boolean;
}) {
  const { t } = useTranslation();
  if (emptyHint && !loading && tasks.length === 0)
    return (
      <div className="ay-scroll">
        <div className="ay-state">
          <div className="big" aria-hidden="true">
            <CircleCheck size={30} aria-hidden="true" />
          </div>
          <h3>{t('tasksEmptyTitle')}</h3>
          <p>{t('tasksEmptyBody')}</p>
          <p className="ay-state-how">{t('tasksEmptyHow')}</p>
        </div>
      </div>
    );
  const titles = new Map(tasks.map((x) => [x.id, x.title]));
  const card = (task: TaskDTO) => (
    <BoardCard
      key={task.id}
      task={task}
      parentTitle={
        task.parentTaskId ? (titles.get(task.parentTaskId) ?? null) : null
      }
      selected={selectedId === task.id}
      verifying={isVerifying(task)}
      waiting={isWaiting?.(task) ?? false}
      showStatus={view === 'assignee'}
      showAssignee={view === 'status'}
      onSelect={onSelect}
    />
  );
  const body = (list: TaskDTO[]) =>
    loading ? (
      <ColumnSkeleton />
    ) : list.length === 0 ? (
      <div className="ay-colm-e">{t('taskColEmpty')}</div>
    ) : (
      list.map(card)
    );

  if (view === 'assignee') {
    const cols = groupByAssignee(tasks);
    return (
      <div className="ay-board" aria-busy={loading || undefined}>
        {loading ? (
          [0, 1, 2].map((i) => (
            <section className="ay-colm" key={i} aria-hidden="true">
              <div className="ay-colm-h">
                <Skeleton width={90} />
              </div>
              <div className="ay-colm-b">
                <ColumnSkeleton />
              </div>
            </section>
          ))
        ) : cols.length === 0 ? (
          <section className="ay-colm">
            <div className="ay-colm-b">
              <div className="ay-colm-e">{t('taskColEmpty')}</div>
            </div>
          </section>
        ) : (
          cols.map((c) => (
            <section
              className="ay-colm"
              key={`${c.assignee.kind}:${c.assignee.id}`}
              aria-label={c.assignee.name}
            >
              <h3 className="ay-colm-h">
                <AssigneeAvatar assignee={c.assignee} size={22} />
                {c.assignee.name}
                <span className="n">{c.tasks.length}</span>
              </h3>
              <div className="ay-colm-b">{c.tasks.map(card)}</div>
            </section>
          ))
        )}
      </div>
    );
  }
  const grouped = groupByColumn(tasks);
  return (
    <div className="ay-board" aria-busy={loading || undefined}>
      {COLUMNS.map((c) => (
        <section className="ay-colm" key={c.id} aria-label={t(c.labelKey)}>
          <h3 className="ay-colm-h">
            <i className="dot" style={{ background: DOT[c.id] }} />
            {t(c.labelKey)}
            {!loading && <span className="n">{grouped[c.id].length}</span>}
          </h3>
          <div className="ay-colm-b">{body(grouped[c.id])}</div>
        </section>
      ))}
    </div>
  );
}
