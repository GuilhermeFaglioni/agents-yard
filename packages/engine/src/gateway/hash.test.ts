import { describe, expect, it } from 'bun:test';
import { actionHash } from './hash';
import { evaluate } from './policy';

describe('actionHash', () => {
  it('A2: canonicalizes command spacing and ignores Bash descriptions', () => {
    expect(
      actionHash('Bash', { command: 'git status', description: 'inspect' }),
    ).toBe(
      actionHash('Bash', {
        description: 'different words',
        command: '  git   status  ',
      }),
    );
  });

  it('A2: keeps exact Write content and sorts object keys before hashing', () => {
    expect(actionHash('Write', { path: 'notes.md', content: 'one' })).not.toBe(
      actionHash('Write', { path: 'notes.md', content: 'two' }),
    );
    expect(
      actionHash('Read', { file_path: 'notes.md', limit: 10, offset: 1 }),
    ).toBe(actionHash('Read', { offset: 1, file_path: 'notes.md', limit: 10 }));
    expect(actionHash('Read', { 'ä': 2, z: 1 })).toBe(
      '3ce3b7a36c2f400c5f82371735566c74fd7e73b7acd059fc64e98a20cee4bf6f',
    );
  });

  it('preserves command newlines while collapsing only spaces and tabs', () => {
    expect(actionHash('Bash', { command: 'echo one\necho two' })).not.toBe(
      actionHash('Bash', { command: 'echo one echo two' }),
    );
    expect(actionHash('Bash', { command: 'echo\t one' })).toBe(
      actionHash('Bash', { command: 'echo one' }),
    );
  });

  it('includes NotebookEdit content in the action identity', () => {
    const a = evaluate(
      'NotebookEdit',
      { notebook_path: 'notes.ipynb', cell_id: 'c1', new_source: 'one' },
      '/work/agent',
      '/home/runner',
    ).target;
    const b = evaluate(
      'NotebookEdit',
      { notebook_path: 'notes.ipynb', cell_id: 'c1', new_source: 'two' },
      '/work/agent',
      '/home/runner',
    ).target;
    expect(actionHash('NotebookEdit', a)).not.toBe(
      actionHash('NotebookEdit', b),
    );
  });

  it('R11: includes Grep glob in action identity', () => {
    const targetTs = evaluate(
      'Grep',
      { path: 'src', pattern: 'TODO', glob: '*.ts' },
      '/work/agent',
      '/home/runner',
    ).target;
    const targetMd = evaluate(
      'Grep',
      { path: 'src', pattern: 'TODO', glob: '*.md' },
      '/work/agent',
      '/home/runner',
    ).target;
    expect(actionHash('Grep', targetTs)).not.toBe(actionHash('Grep', targetMd));
  });
});
