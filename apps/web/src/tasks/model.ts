import type { TaskDTO, TaskEventDTO, TaskStatus } from '../chat/types';

export const MAX_CRITERIA = 20;
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 20_000;
export const MAX_CRITERION = 500;

export type TaskFilter = {
  channelId?: string | undefined;
  status?: TaskStatus | undefined;
  mine?: boolean | undefined;
};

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

/** Mesma regra do servidor para a lista: canal, status e `mine` (criadas por mim em blocked/in_review). */
export function matchesFilter(
  task: TaskDTO,
  filter: TaskFilter,
  selfId: string | undefined,
): boolean {
  if (filter.channelId && task.channelId !== filter.channelId) return false;
  if (filter.status && task.status !== filter.status) return false;
  if (filter.mine) {
    const mineOk =
      !!selfId &&
      task.createdBy.kind === 'member' &&
      task.createdBy.id === selfId &&
      (task.status === 'blocked' || task.status === 'in_review');
    if (!mineOk) return false;
  }
  return true;
}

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
