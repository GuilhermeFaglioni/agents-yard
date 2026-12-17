import type {
  AgentDTO,
  TaskAssignee,
  TaskDTO,
  TaskEventDTO,
  TaskStatus,
} from '../chat/types';

export const MAX_CRITERIA = 20;
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 20_000;
export const MAX_CRITERION = 500;

export type AssigneeKind = TaskAssignee['kind'];
export type AssigneeRef = { kind: AssigneeKind; id: string };

export type TaskFilter = {
  channelId?: string | undefined;
  status?: TaskStatus | undefined;
  mine?: boolean | undefined;
  assignee?: AssigneeRef | undefined;
  includeSubtasks?: boolean | undefined;
  parentTaskId?: string | undefined;
};

const KINDS: readonly string[] = ['agent', 'team', 'member'];
/** Valor de `<select>` para um responsável: `kind:id`. */
export const assigneeValue = (a: AssigneeRef) => `${a.kind}:${a.id}`;
export function parseAssignee(v: string): AssigneeRef | undefined {
  const i = v.indexOf(':');
  const kind = v.slice(0, i);
  const id = v.slice(i + 1);
  return i > 0 && id && KINDS.includes(kind)
    ? { kind: kind as AssigneeKind, id }
    : undefined;
}

export type TaskFormValues = {
  title: string;
  description?: string;
  criteria: string[];
};

export type TaskFormErrors = {
  title?: 'required' | 'tooLong';
  description?: 'tooLong';
  criteria?: 'min' | 'max' | 'tooLong';
};

/** A1: título obrigatório e 1–20 critérios (vazios são descartados) de até 500 caracteres. */
export function validateTaskForm(v: TaskFormValues): TaskFormErrors {
  const errors: TaskFormErrors = {};
  const title = v.title.trim();
  if (!title) errors.title = 'required';
  else if (title.length > MAX_TITLE) errors.title = 'tooLong';
  if ((v.description ?? '').length > MAX_DESCRIPTION)
    errors.description = 'tooLong';
  const criteria = v.criteria.map((c) => c.trim()).filter(Boolean);
  if (criteria.length < 1) errors.criteria = 'min';
  else if (criteria.length > MAX_CRITERIA) errors.criteria = 'max';
  else if (criteria.some((c) => c.length > MAX_CRITERION))
    errors.criteria = 'tooLong';
  return errors;
}

export type ColumnId = 'in_progress' | 'in_review' | 'blocked' | 'done';
export const COLUMNS: { id: ColumnId; labelKey: string }[] = [
  { id: 'in_progress', labelKey: 'taskColInProgress' },
  { id: 'in_review', labelKey: 'taskColInReview' },
  { id: 'blocked', labelKey: 'taskColBlocked' },
  { id: 'done', labelKey: 'taskColDone' },
];

const columnOf = (s: TaskStatus): ColumnId | null =>
  s === 'open' || s === 'in_progress'
    ? 'in_progress'
    : s === 'canceled'
      ? null
      : s;

/** `open` conta como em andamento (a tarefa já nasce iniciada); canceladas ficam fora do quadro. */
export function groupByColumn(tasks: TaskDTO[]): Record<ColumnId, TaskDTO[]> {
  const out: Record<ColumnId, TaskDTO[]> = {
    in_progress: [],
    in_review: [],
    blocked: [],
    done: [],
  };
  for (const t of tasks) {
    const c = columnOf(t.status);
    if (c) out[c].push(t);
  }
  return out;
}

export const isActive = (s: TaskStatus) => s !== 'done' && s !== 'canceled';

/**
 * Mesma regra do servidor para a lista: canal de origem, status, responsável, subtarefas (só com
 * `includeSubtasks`, `mine` ou `parentTaskId`) e `mine` (sou o responsável, ou criei em blocked/in_review).
 */
export function matchesFilter(
  task: TaskDTO,
  filter: TaskFilter,
  selfId: string | undefined,
): boolean {
  const channel = task.origin?.channelId ?? task.channelId;
  if (filter.channelId && channel !== filter.channelId) return false;
  if (filter.status && task.status !== filter.status) return false;
  if (filter.parentTaskId) {
    if (task.parentTaskId !== filter.parentTaskId) return false;
  } else if (!filter.includeSubtasks && !filter.mine && task.parentTaskId)
    return false;
  if (
    filter.assignee &&
    (task.assignee.kind !== filter.assignee.kind ||
      task.assignee.id !== filter.assignee.id)
  )
    return false;
  if (filter.mine) {
    // pendência encerrada (done/canceled) não é pendência
    if (!isActive(task.status)) return false;
    const mineOk =
      !!selfId &&
      ((task.assignee.kind === 'member' && task.assignee.id === selfId) ||
        (task.createdBy.kind === 'member' &&
          task.createdBy.id === selfId &&
          (task.status === 'blocked' || task.status === 'in_review')));
    if (!mineOk) return false;
  }
  return true;
}

export type AssigneeColumn = { assignee: TaskAssignee; tasks: TaskDTO[] };

/** Quadro "Por responsável": uma coluna por agente/time/pessoa, na ordem em que aparecem. */
export function groupByAssignee(tasks: TaskDTO[]): AssigneeColumn[] {
  const out = new Map<string, AssigneeColumn>();
  for (const t of tasks) {
    const key = assigneeValue(t.assignee);
    const col = out.get(key);
    if (col) col.tasks.push(t);
    else out.set(key, { assignee: t.assignee, tasks: [t] });
  }
  return [...out.values()];
}

/** "feitas/total" das subtarefas no cartão (ícone de árvore); nulo sem subtarefas. */
export const subtaskCounter = (task: TaskDTO) =>
  task.progress.total > 0
    ? `${task.progress.done}/${task.progress.total}`
    : null;

export const pendingCount = (tasks: TaskDTO[] | undefined) =>
  tasks?.length ?? 0;

/** n/m: o DTO não traz evidência; só uma tarefa concluída tem todos os critérios atendidos. */
export function criteriaProgress(task: TaskDTO) {
  const total = task.criteria.length;
  return { done: task.status === 'done' ? total : 0, total };
}

export type CriterionVerdict = 'pending' | 'passed' | 'failed';
export type CriterionView = {
  id: string;
  text: string;
  evidence: string | null;
  verdict: CriterionVerdict;
};

/** Evidência da última entrega e veredito por critério (aprovada: todos passam; reprovada: os `failed` falham). */
export function criterionView(
  task: TaskDTO,
  events: TaskEventDTO[],
): CriterionView[] {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let lastSubmit = -1;
  ordered.forEach((e, i) => {
    if (e.kind === 'submitted') lastSubmit = i;
  });
  const submitted = ordered[lastSubmit];
  const evidence = new Map<string, string>();
  const raw = submitted?.data.evidence;
  if (Array.isArray(raw))
    for (const item of raw as { criterionId?: string; text?: string }[])
      if (item?.criterionId) evidence.set(item.criterionId, item.text ?? '');
  const verdictEvent = ordered
    .slice(lastSubmit + 1)
    .reverse()
    .find((e) => e.kind === 'approved' || e.kind === 'rejected');
  const failed = new Set<string>(
    verdictEvent?.kind === 'rejected' && Array.isArray(verdictEvent.data.failed)
      ? (verdictEvent.data.failed as string[])
      : [],
  );
  return task.criteria.map((c) => ({
    id: c.id,
    text: c.text,
    evidence: evidence.get(c.id) ?? null,
    verdict:
      verdictEvent?.kind === 'approved'
        ? 'passed'
        : verdictEvent?.kind === 'rejected'
          ? failed.has(c.id)
            ? 'failed'
            : 'passed'
          : 'pending',
  }));
}

export const STATUS_KEY: Record<TaskStatus, string> = {
  open: 'taskStatusOpen',
  in_progress: 'taskStatusInProgress',
  in_review: 'taskStatusInReview',
  done: 'taskStatusDone',
  blocked: 'taskStatusBlocked',
  canceled: 'taskStatusCanceled',
};

/** Comentar/cancelar só vale para tarefa não encerrada (`task_closed` no servidor). */
export const isClosed = (s: TaskStatus) => s === 'done' || s === 'canceled';

/** Código de erro do servidor → chave i18n do formulário/painel (A1: erro do servidor exibido). */
export function taskErrorKey(code: string | undefined): string {
  switch (code) {
    case 'invalid_body':
      return 'taskErrInvalid';
    case 'agent_not_in_channel':
      return 'taskErrAgentNotInChannel';
    case 'not_found':
      return 'taskErrNotFound';
    case 'not_channel_member':
    case 'forbidden':
      return 'taskErrForbidden';
    case 'task_closed':
      return 'taskErrClosed';
    case 'task_active':
      return 'taskErrActive';
    default:
      return 'errGeneric';
  }
}

/** "Verificando": em revisão e o verificador está trabalhando nela (atividade do agente ou execução `verify`). */
export function isVerifying(
  task: TaskDTO,
  agents: Pick<AgentDTO, 'id' | 'activity'>[],
  liveVerifyRun = false,
): boolean {
  if (task.status !== 'in_review') return false;
  if (liveVerifyRun) return true;
  const v = agents.find((a) => a.id === task.verifier.id);
  return (
    !!v &&
    (v.activity.state === 'working' || v.activity.state === 'waiting') &&
    v.activity.taskId === task.id
  );
}

/** "Aguardando subtarefas": em andamento, com filha ainda aberta e nenhuma execução ativa. */
export function isWaitingSubtasks(task: TaskDTO, liveRun: boolean): boolean {
  return (
    task.status === 'in_progress' &&
    !liveRun &&
    task.subtasks.some((s) => !isClosed(s.status))
  );
}
