import type { QueryClient } from '@tanstack/react-query';
import type { RoutineEvent } from '../chat/types';

export const routinesKey = (orgId: string) => ['routines', orgId] as const;
export const routineKey = (orgId: string, routineId: string) =>
  ['routine', orgId, routineId] as const;
export const routineRunsKey = (orgId: string, routineId: string) =>
  ['routineRuns', orgId, routineId] as const;
export const routineDeliveriesKey = (orgId: string, routineId: string) =>
  ['routineDeliveries', orgId, routineId] as const;

/**
 * `routine.updated`: a rotina mudou (cadastro, pausa, segredo, entrega de webhook). `routine.run`: um disparo
 * terminou e pode ter criado tarefa. Revalida só o que é daquela rotina; o disparo também mexe nas tarefas.
 */
export function applyRoutineEvent(
  qc: QueryClient,
  orgId: string,
  event: RoutineEvent,
): void {
  const id = event.routineId;
  if (event.type === 'webhook.delivery') {
    void qc.invalidateQueries({ queryKey: routineDeliveriesKey(orgId, id) });
    return;
  }
  void qc.invalidateQueries({ queryKey: routinesKey(orgId) });
  void qc.invalidateQueries({ queryKey: routineKey(orgId, id) });
  void qc.invalidateQueries({ queryKey: routineRunsKey(orgId, id) });
  void qc.invalidateQueries({ queryKey: routineDeliveriesKey(orgId, id) });
  if (event.type === 'routine.run')
    void qc.invalidateQueries({ queryKey: ['tasks', orgId] });
}
