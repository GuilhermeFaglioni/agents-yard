import { expect, it } from 'bun:test';
import { PROTOCOL_VERSION, type BrainEvent, type BrainTurnWire } from './index';

it('A15: protocol v2 exports BrainTurnWire and BrainEvent', () => {
  const event: BrainEvent = { type: 'session', sessionId: 'session-1' };
  const turn: BrainTurnWire = {
    runId: 'run-1',
    agent: { id: 'agent-1', handle: 'helper', name: 'Helper', model: null },
    sessionKey: 'agent-1:channel-1',
    resumeSessionId: null,
    systemPrompt: 'Stable instructions',
    prompt: 'Turn prompt',
  };
  expect(PROTOCOL_VERSION).toBe(2);
  expect(event.type).toBe('session');
  expect(turn.prompt).toBe('Turn prompt');
});
