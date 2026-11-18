import type { QueryClient } from '@tanstack/react-query';
import type { TaskDTO, TaskEvent, TaskEventDTO } from '../chat/types';
import { matchesFilter, type TaskFilter } from './model';

const clean = (f: TaskFilter): TaskFilter => ({
  ...(f.channelId ? { channelId: f.channelId } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.mine ? { mine: true } : {}),
  ...(f.assignee ? { assignee: f.assignee } : {}),
  ...(f.includeSubtasks ? { includeSubtasks: true } : {}),
  ...(f.parentTaskId ? { parentTaskId: f.parentTaskId } : {}),
});

export const tasksKey = (orgId: string, filter: TaskFilter) =>
  ['tasks', orgId, clean(filter)] as const;
/** "Minhas pendências": base da contagem na barra lateral. */
export const pendingKey = (orgId: string) => tasksKey(orgId, { mine: true });
export const taskDetailKey = (orgId: string, taskId: string) =>
  ['task', orgId, taskId] as const;

type Detail = { task: TaskDTO; events: TaskEventDTO[] };

const byRecent = (a: TaskDTO, b: TaskDTO) =>
  b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id);

/**
 * Aplica `task.updated`/`task.event` aos caches já carregados (listas por filtro e detalhe),
 * sem recarregar. Cada lista entra/sai da tarefa conforme o filtro da própria chave.
 */
export function applyTaskEvent(
  qc: QueryClient,
  orgId: string,
  event: TaskEvent,
  selfId?: string,
): void {
  if (event.type === 'task.updated') {
    const task = event.task;
    for (const [key, list] of qc.getQueriesData<TaskDTO[]>({
      queryKey: ['tasks', orgId],
    })) {
      if (!list) continue;
      const filter = (key[2] ?? {}) as TaskFilter;
      const rest = list.filter((t) => t.id !== task.id);
      qc.setQueryData<TaskDTO[]>(
        key,
        matchesFilter(task, filter, selfId)
          ? [...rest, task].sort(byRecent)
          : rest,
      );
    }
    qc.setQueryData<Detail>(taskDetailKey(orgId, task.id), (d) =>
      d ? { ...d, task } : d,
    );
    return;
  }
  qc.setQueryData<Detail>(taskDetailKey(orgId, event.taskId), (d) => {
    if (!d || d.events.some((e) => e.seq === event.event.seq)) return d;
    return {
      ...d,
      events: [...d.events, event.event].sort((a, b) => a.seq - b.seq),
    };
  });
}
