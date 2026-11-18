import { expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { type BrainEvent, type BrainTurnWire, PROTOCOL_VERSION } from './index';

it('A8: protocol v6 exports BrainTurnWire with optional tools and addDirs', async () => {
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
    agent: {
      id: 'agent-1',
      handle: 'helper',
      name: 'Helper',
      model: null,
      effort: 'low',
    },
    sessionKey: 'agent-1:channel-1',
    resumeSessionId: null,
    systemPrompt: 'Stable instructions',
    prompt: 'Turn prompt',
    toolToken: 'turn-secret',
    tools: ['Read', 'Glob', 'Grep'],
    addDirs: ['tasks/0193abcd1234'],
  };
  expect(PROTOCOL_VERSION).toBe(6);
  expect(event.type).toBe('session');
  expect(done.type).toBe('done');
  expect(brainError.type).toBe('error');
  expect(toolCall.type).toBe('tool_call');
  expect(toolResult.type).toBe('tool_result');
  expect(turn.prompt).toBe('Turn prompt');
  expect(turn.addDirs).toEqual(['tasks/0193abcd1234']);

  const schema = JSON.parse(
    await readFile(
      new URL('../schema/frames.schema.json', import.meta.url),
      'utf8',
    ),
  ) as {
    title: string;
    $defs: {
      hello: { properties: { protocolVersion: { const: number } } };
      brainTurnWire: {
        properties: {
          tools: { type: string; items: { type: string } };
          addDirs: { type: string; items: { type: string } };
          agent: {
            properties: {
              effort: { enum: Array<string | null>; type: string[] };
            };
            required: string[];
          };
        };
        required: string[];
      };
    };
  };
  expect(schema.title).toBe('Agents Yard runner protocol v6');
  expect(schema.$defs.hello.properties.protocolVersion.const).toBe(6);
  expect(schema.$defs.brainTurnWire.properties.agent.properties.effort).toEqual(
    {
      type: ['string', 'null'],
      enum: ['low', 'medium', 'high', 'xhigh', 'max', null],
    },
  );
  expect(schema.$defs.brainTurnWire.properties.agent.required).toContain(
    'effort',
  );
  expect(schema.$defs.brainTurnWire.properties.tools).toEqual({
    type: 'array',
    items: { type: 'string' },
  });
  expect(schema.$defs.brainTurnWire.properties.addDirs).toEqual({
    type: 'array',
    items: { type: 'string' },
  });
  expect(schema.$defs.brainTurnWire.required).not.toContain('tools');
  expect(schema.$defs.brainTurnWire.required).not.toContain('addDirs');
  expect(turn.tools).toEqual(['Read', 'Glob', 'Grep']);
});
