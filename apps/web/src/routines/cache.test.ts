import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { isRoutineEvent } from '../chat/types';
import {
  applyRoutineEvent,
  routineDeliveriesKey,
  routineKey,
  routineRunsKey,
  routinesKey,
} from './cache';

const seed = () => {
  const qc = new QueryClient();
  for (const key of [
    routinesKey('o1'),
    routineKey('o1', 'rt1'),
    routineRunsKey('o1', 'rt1'),
    routineRunsKey('o1', 'rt2'),
    routineDeliveriesKey('o1', 'rt1'),
    ['tasks', 'o1', {}],
  ])
    qc.setQueryData(key, []);
  return qc;
};
const stale = (qc: QueryClient, key: readonly unknown[]) =>
  qc.getQueryState(key)?.isInvalidated;

describe('eventos de rotina em tempo real', () => {
  it('reconhece routine.updated e routine.run', () => {
    expect(
      isRoutineEvent({ type: 'routine.updated', routineId: 'rt1' } as never),
    ).toBe(true);
    expect(
      isRoutineEvent({ type: 'routine.run', routineId: 'rt1' } as never),
    ).toBe(true);
    expect(isRoutineEvent({ type: 'task.updated' } as never)).toBe(false);
  });
  it('routine.updated revalida a lista, a rotina e as entregas dela', () => {
    const qc = seed();
    applyRoutineEvent(qc, 'o1', {
      type: 'routine.updated',
      routineId: 'rt1',
    });
    expect(stale(qc, routinesKey('o1'))).toBe(true);
    expect(stale(qc, routineKey('o1', 'rt1'))).toBe(true);
    expect(stale(qc, routineDeliveriesKey('o1', 'rt1'))).toBe(true);
    expect(stale(qc, routineRunsKey('o1', 'rt2'))).toBeFalsy();
  });
  it('routine.run revalida disparos e entregas só daquela rotina, e as tarefas', () => {
    const qc = seed();
    applyRoutineEvent(qc, 'o1', {
      type: 'routine.run',
      routineId: 'rt1',
      runId: 'r1',
      taskId: 't1',
      status: 'created',
    });
    expect(stale(qc, routineRunsKey('o1', 'rt1'))).toBe(true);
    expect(stale(qc, routineDeliveriesKey('o1', 'rt1'))).toBe(true);
    expect(stale(qc, routineRunsKey('o1', 'rt2'))).toBeFalsy();
    expect(stale(qc, ['tasks', 'o1', {}])).toBe(true);
  });
});
