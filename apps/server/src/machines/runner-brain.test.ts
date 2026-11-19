import { describe, expect, it } from 'bun:test';
import type { BrainEvent } from '@agents-yard/engine';
import { createRunnerBrain } from './runner-brain';

describe('RunnerBrain', () => {
  it('R4: usa a máquina configurada no agente e retorna machine_offline se não houver máquina', async () => {
    const requests: string[] = [];
    const hub = {
      async *request(machineId: string): AsyncIterable<BrainEvent> {
        requests.push(machineId);
        yield { type: 'done', text: 'ok', sessionId: null };
      },
    };
    const brain = createRunnerBrain(hub, 'machine');
    const events = async (turn: Parameters<typeof brain.run>[0]) => {
      const result: BrainEvent[] = [];
      for await (const event of brain.run(turn, new AbortController().signal))
        result.push(event);
      return result;
    };
    const turn: Parameters<typeof brain.run>[0] = {
      orgId: 'org',
      runId: 'run',
      agent: {
        id: 'agent',
        handle: 'yardie',
        name: 'Yardie',
        model: null,
        effort: null,
      },
      sessionKey: 'agent:channel',
      resumeSessionId: null,
      systemPrompt: 'system',
      prompt: 'hello',
      toolToken: 'fixture-turn-token',
      cwd: 'orgs/org/agents/agent',
    };
    expect(await events(turn)).toEqual([
      { type: 'done', text: 'ok', sessionId: null },
    ]);
    expect(requests).toEqual(['machine']);
    const noMachine = createRunnerBrain(hub, null);
    expect(
      await (async () => {
        const out: BrainEvent[] = [];
        for await (const e of noMachine.run(turn, new AbortController().signal))
          out.push(e);
        return out;
      })(),
    ).toEqual([
      {
        type: 'error',
        code: 'machine_offline',
        message: 'Agent has no runner machine',
        retryable: true,
      },
    ]);
  });
});
