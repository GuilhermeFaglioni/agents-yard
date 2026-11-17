import { expect, it } from 'bun:test';
import { type BrainEvent, type BrainTurnWire, PROTOCOL_VERSION } from './index';

it('A15: protocol v2 exports BrainTurnWire and BrainEvent', () => {
  const event: BrainEvent = { type: 'session', sessionId: 'session-1' };
  const done: BrainEvent = { type: 'done', text: 'complete', sessionId: null };
  const brainError: BrainEvent = {
    type: 'error',
    code: 'unknown',
    message: 'failure',
    retryable: false,
  };
  const turn: BrainTurnWire = {
    runId: 'run-1',
    agent: { id: 'agent-1', handle: 'helper', name: 'Helper', model: null },
    sessionKey: 'agent-1:channel-1',
    resumeSessionId: null,
    systemPrompt: 'Stable instructions',
    prompt: 'Turn prompt',
  };
  expect(PROTOCOL_VERSION).toBe(3);
  expect(event.type).toBe('session');
  expect(done.type).toBe('done');
  expect(brainError.type).toBe('error');
  expect(turn.prompt).toBe('Turn prompt');
});
