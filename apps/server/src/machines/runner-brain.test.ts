import { describe, expect, it } from 'bun:test';
import type { BrainEvent } from '@agents-yard/engine';
import { createRunnerBrain } from './runner-brain';

describe('RunnerBrain', () => {
  it('R4: usa agent.machine_id e retorna machine_offline se não houver máquina', async () => {
    const requests: string[] = [];
    const hub = {
      async *request(machineId: string): AsyncIterable<BrainEvent> {
        requests.push(machineId);
        yield { type: 'done', text: 'ok', sessionId: null };
      },
    };
    const brain = createRunnerBrain(hub);
    const events = async (turn: Parameters<typeof brain.run>[0]) => {
      const result: BrainEvent[] = [];
      for await (const event of brain.run(turn, new AbortController().signal))
        result.push(event);
      return result;
    };
    const turn = {
      orgId: 'org',
      runId: 'run',
      agent: {
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        model: null,
        machine_id: 'machine',
      },
      sessionKey: 's',
      resumeSessionId: null,
      systemPrompt: 'system',
      prompt: 'hello',
    } as Parameters<typeof brain.run>[0];
    expect(await events(turn)).toEqual([
      { type: 'done', text: 'ok', sessionId: null },
    ]);
    expect(requests).toEqual(['machine']);
    const withoutMachine = {
      ...turn,
      agent: { ...turn.agent, machine_id: undefined },
    };
    expect(await events(withoutMachine)).toEqual([
      {
        type: 'error',
        code: 'machine_offline',
        message: 'Agent has no runner machine',
        retryable: true,
      },
    ]);
  });
});
