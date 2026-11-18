import { describe, expect, it } from 'bun:test';
import { stepLines } from './steps';
import type { StepDTO } from './types';

const s = (over: Partial<StepDTO>): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'tool_call',
  toolUseId: null,
  name: 'Read',
  summary: 'x',
  ok: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('stepLines', () => {
  it('pareia resultado com a chamada pelo toolUseId mesmo fora de ordem (paralelas)', () => {
    const lines = stepLines([
      s({ seq: 1, toolUseId: 'a', summary: 'Read a' }),
      s({ seq: 2, toolUseId: 'b', summary: 'Read b' }),
      s({ seq: 3, kind: 'tool_result', toolUseId: 'b', ok: false }),
      s({ seq: 4, kind: 'tool_result', toolUseId: 'a', ok: true }),
    ]);
    expect(lines.map((l) => [l.summary, l.ok])).toEqual([
      ['Read a', true],
      ['Read b', false],
    ]);
  });

  it('preserves task execution final text as a visible final step', () => {
    expect(
      stepLines([
        s({
          kind: 'final',
          name: 'final',
          summary: 'Waiting for approval.',
          ok: true,
        }),
      ]),
    ).toMatchObject([
      {
        kind: 'final',
        name: 'final',
        summary: 'Waiting for approval.',
        ok: true,
      },
    ]);
  });
});
