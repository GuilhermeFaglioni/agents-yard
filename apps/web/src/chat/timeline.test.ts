import { describe, expect, it } from 'bun:test';
import type { RunLogDTO } from './api';
import { timelineFromLog, timelineFromSteps } from './timeline';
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

describe('GUI-25 · modelo da linha do tempo', () => {
  it('A1: classifica comando, arquivo e ferramenta e põe o resultado pareado no item da chamada', () => {
    const items = timelineFromSteps([
      s({ seq: 1, toolUseId: 'a', name: 'Bash', summary: 'Bash: bun test' }),
      s({ seq: 2, toolUseId: 'b', name: 'Read', summary: 'Read src/app.ts' }),
      s({ seq: 3, toolUseId: 'c', name: 'Edit', summary: 'Edit src/app.ts' }),
      s({ seq: 4, toolUseId: 'd', name: 'Grep', summary: 'Grep TODO' }),
      s({
        seq: 5,
        toolUseId: 'e',
        name: 'mcp__github__search_issues',
        summary: 'mcp__github__search_issues bug',
      }),
      // fora de ordem: o resultado de b chega antes do de a
      s({
        seq: 6,
        kind: 'tool_result',
        toolUseId: 'b',
        ok: true,
        summary: '120 linhas',
      }),
      s({
        seq: 7,
        kind: 'tool_result',
        toolUseId: 'a',
        ok: false,
        summary: '3 fail',
      }),
    ]);
    expect(items).toEqual([
      {
        key: 'step:1',
        kind: 'command',
        command: 'bun test',
        ok: false,
        result: '3 fail',
      },
      {
        key: 'step:2',
        kind: 'file',
        action: 'read',
        path: 'src/app.ts',
        ok: true,
        result: '120 linhas',
      },
      {
        key: 'step:3',
        kind: 'file',
        action: 'edit',
        path: 'src/app.ts',
        ok: null,
        result: null,
      },
      {
        key: 'step:4',
        kind: 'file',
        action: 'search',
        path: 'TODO',
        ok: null,
        result: null,
      },
      {
        key: 'step:5',
        kind: 'tool',
        name: 'search_issues',
        input: 'bug',
        ok: null,
        result: null,
      },
    ]);
  });

  it('A1: sem toolUseId o resultado vai para a primeira chamada sem par; passos especiais viram step', () => {
    const items = timelineFromSteps([
      s({ seq: 1, name: 'Write', summary: 'Write notas.md' }),
      s({ seq: 2, kind: 'tool_result', ok: true, summary: 'ok' }),
      s({
        seq: 3,
        kind: 'delegate',
        name: null,
        summary: 'Delegou a @ana: revisar',
        agent: 'ana',
        task: 'revisar',
      }),
      s({ seq: 4, kind: 'final', name: null, summary: 'Pronto', ok: true }),
    ]);
    expect(items[0]).toEqual({
      key: 'step:1',
      kind: 'file',
      action: 'write',
      path: 'notas.md',
      ok: true,
      result: 'ok',
    });
    expect(items.map((i) => i.kind)).toEqual(['file', 'step', 'step']);
    const delegate = items[1];
    expect(delegate?.kind === 'step' && delegate.line.kind).toBe('delegate');
  });

  const failed: RunLogDTO = {
    errorCode: 'timeout',
    errorMessage: 'demorou demais',
    steps: [
      { seq: 9, code: 'timeout', message: 'demorou demais', retryable: true },
    ],
  };

  it('A2: com transcript, o log vira texto e ferramentas do turno seguidos dos erros', () => {
    const items = timelineFromLog(
      {
        ...failed,
        transcript: [
          {
            attempt: 1,
            endedAt: null,
            text: 'Vou rodar os testes.',
            tools: [
              {
                name: 'Bash',
                input: '{"command":"bun test"}',
                ok: false,
                output: '3 fail\nlinha 2',
              },
            ],
          },
        ],
      },
      [s({ seq: 1, toolUseId: 'a', name: 'Read', summary: 'Read x' })],
    );
    expect(items.map((i) => i.kind)).toEqual(['text', 'command', 'error']);
    expect(items[0]).toMatchObject({
      kind: 'text',
      text: 'Vou rodar os testes.',
    });
    expect(items[1]).toMatchObject({
      command: 'bun test',
      ok: false,
      result: '3 fail',
    });
    expect(items[2]).toMatchObject({
      code: 'timeout',
      message: 'demorou demais',
    });
  });

  it('A2: sem transcript usa os passos do canal; sem passos de erro, um erro com a mensagem da run', () => {
    const steps = [
      s({ seq: 1, toolUseId: 'a', name: 'Bash', summary: 'Bash: ls' }),
      s({
        seq: 2,
        kind: 'tool_result',
        toolUseId: 'a',
        ok: true,
        summary: 'README.md',
      }),
    ];
    expect(timelineFromLog(failed, steps).map((i) => i.kind)).toEqual([
      'command',
      'error',
    ]);
    const only = timelineFromLog({ ...failed, steps: [] }, []);
    expect(only).toEqual([
      {
        key: 'error:run',
        kind: 'error',
        code: 'timeout',
        message: 'demorou demais',
      },
    ]);
    expect(
      timelineFromLog({ errorCode: null, errorMessage: null, steps: [] }, []),
    ).toEqual([]);
  });
});
