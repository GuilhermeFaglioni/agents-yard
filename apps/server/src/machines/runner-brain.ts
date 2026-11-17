import type { Brain, BrainEvent, BrainTurn } from '@agents-yard/engine';
import type { MachineHub } from './hub';

export function createRunnerBrain(
  hub: Pick<MachineHub, 'request'>,
  machineId: string | null,
): Brain {
  return {
    kind: 'claude_code',
    async *run(
      turn: BrainTurn,
      signal: AbortSignal,
    ): AsyncIterable<BrainEvent> {
      if (!machineId) {
        yield {
          type: 'error',
          code: 'machine_offline',
          message: 'Agent has no runner machine',
          retryable: true,
        };
        return;
      }
      yield* hub.request(machineId, turn, signal);
    },
  };
}
