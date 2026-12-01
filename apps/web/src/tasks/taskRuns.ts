import type { QueryClient } from '@tanstack/react-query';
import type { TaskRunDTO, TaskRunsDTO, TaskRunsEvent } from '../chat/types';

export const taskRunsKey = (orgId: string, taskId: string) =>
  ['taskRuns', orgId, taskId] as const;

export type RunRole = 'working' | 'verifying' | 'reviewing';

/** Papel da execução na árvore: tarefa → trabalhando, verify → verificando, `child_*` (mãe retomada) → revisando. */
export const roleOfRun = (run: Pick<TaskRunDTO, 'reason'>): RunRole =>
  run.reason === 'verify'
    ? 'verifying'
    : run.reason?.startsWith('child_')
      ? 'reviewing'
      : 'working';

export type RunGroup = { taskId: string; runs: TaskRunDTO[] };

/** Agrupa por tarefa: a raiz primeiro, as subtarefas na ordem em que aparecem. */
export function groupRuns(rootTaskId: string, runs: TaskRunDTO[]): RunGroup[] {
  const map = new Map<string, RunGroup>();
  for (const r of runs) {
    const id = r.taskId ?? rootTaskId;
    const g = map.get(id) ?? { taskId: id, runs: [] };
    g.runs.push(r);
    map.set(id, g);
  }
  const all = [...map.values()];
  return [
    ...all.filter((g) => g.taskId === rootTaskId),
    ...all.filter((g) => g.taskId !== rootTaskId),
  ];
}

/** `task.runs.updated`: revalida as consultas da árvore (a da raiz, a da subtarefa e as de mesma raiz). */
export function applyTaskRunsEvent(
  qc: QueryClient,
  orgId: string,
  event: TaskRunsEvent,
): void {
  void qc.invalidateQueries({
    queryKey: ['taskRuns', orgId],
    predicate: (q) => {
      const id = q.queryKey[2];
      return (
        id === event.rootTaskId ||
        id === event.taskId ||
        (q.state.data as TaskRunsDTO | undefined)?.rootTaskId ===
          event.rootTaskId
      );
    },
  });
}

const LIVE = new Set([
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'waiting_agents',
  'waiting_human',
]);

/** Execução em curso da tarefa (a mais recente), a partir da árvore carregada. */
export const liveRunOfTree = (
  runs: TaskRunDTO[] | undefined,
  taskId: string,
): TaskRunDTO | undefined =>
  (runs ?? []).filter((r) => r.taskId === taskId && LIVE.has(r.status)).pop();
