import { expect, it } from 'bun:test';
import { type BrainEvent, type BrainTurnWire, PROTOCOL_VERSION } from './index';

it('A8: protocol v3 exports BrainTurnWire and BrainEvent', () => {
  const event: BrainEvent = { type: 'session', sessionId: 'session-1' };
  const done: BrainEvent = { type: 'done', text: 'complete', sessionId: null };
  const brainError: BrainEvent = {
    type: 'error',
    code: 'unknown',
    message: 'failure',
    retryable: false,
  };
  const toolCall: BrainEvent = {
    type: 'tool_call',
    toolUseId: 'toolu-1',
    name: 'Write',
    input: {},
    origin: 'cli',
  };
  const toolResult: BrainEvent = {
    type: 'tool_result',
    toolUseId: 'toolu-1',
    ok: true,
    output: 'created',
  };
  const turn: BrainTurnWire = {
    runId: 'run-1',
    agent: { id: 'agent-1', handle: 'helper', name: 'Helper', model: null },
    sessionKey: 'agent-1:channel-1',
    resumeSessionId: null,
    systemPrompt: 'Stable instructions',
    prompt: 'Turn prompt',
    toolToken: 'turn-secret',
  };
  expect(PROTOCOL_VERSION).toBe(3);
  expect(event.type).toBe('session');
  expect(done.type).toBe('done');
  expect(brainError.type).toBe('error');
  expect(toolCall.type).toBe('tool_call');
  expect(toolResult.type).toBe('tool_result');
  expect(turn.prompt).toBe('Turn prompt');
});
