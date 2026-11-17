import { describe, expect, it } from 'bun:test';
import { actionHash } from './hash';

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
  });

  it('R11: includes Grep glob in action identity', () => {
    expect(actionHash('Grep', { path: 'src', pattern: 'TODO', glob: '*.ts' })).not.toBe(
      actionHash('Grep', { path: 'src', pattern: 'TODO', glob: '*.md' }),
    );
  });
});
