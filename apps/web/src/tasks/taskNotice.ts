import type { ServerEvent, TaskNotificationEvent } from '../chat/types';

export type TaskNotice = {
  kind: TaskNotificationEvent['kind'];
  taskId: string;
  title: string;
};

/** Aviso de tarefa raiz finalizada (`task_done`/`task_blocked`/`task_cancelled`). Devolve se tratou o evento. */
export function applyTaskNotification({
  event,
  notify,
}: {
  event: ServerEvent;
  notify: (n: TaskNotice) => void;
}): boolean {
  if (event.type !== 'notification' || event.kind === 'dm') return false;
  notify({ kind: event.kind, taskId: event.taskId, title: event.title });
  return true;
}
