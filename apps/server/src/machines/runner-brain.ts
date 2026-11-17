import type { Brain, BrainEvent, BrainTurn } from '@agents-yard/engine';
import type { MachineHub } from './hub';

type MachineTurn = BrainTurn & {
  agent: BrainTurn['agent'] & { machine_id?: string | null };
};

export function createRunnerBrain(hub: Pick<MachineHub, 'request'>): Brain {
  return {
    kind: 'claude_code',
    async *run(
      turn: BrainTurn,
      signal: AbortSignal,
    ): AsyncIterable<BrainEvent> {
      const machineId = (turn as MachineTurn).agent.machine_id;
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
