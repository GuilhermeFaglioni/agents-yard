import { expect, it } from 'bun:test';
import { formatStepSummary } from './execute-run';

it('caminho absoluto cercado por pontuação nunca aparece no resumo', () => {
  const out = formatStepSummary({
    kind: 'tool_result',
    output: 'ls: /Users/alice/segredo.txt: No such file or directory',
  });
  expect(out).not.toContain('/Users/alice');
  expect(
    formatStepSummary({
      kind: 'tool_result',
      output: "abrir '/Users/alice/x', falhou (/Users/alice/y)",
    }),
  ).not.toContain('/Users/alice');
});

it('a própria pasta do agente vira "." e URLs ficam intactas', () => {
  expect(
    formatStepSummary({
      kind: 'tool_call',
      name: 'Bash',
      input: { command: 'ls /h/.agents-yard-runner/agents/yardie-abcd1234' },
    }),
  ).toBe('Bash: ls .');
  expect(
    formatStepSummary({
      kind: 'tool_call',
      name: 'Bash',
      input: { command: 'curl -sS https://example.com/a/b' },
    }),
  ).toBe('Bash: curl -sS https://example.com/a/b');
});
