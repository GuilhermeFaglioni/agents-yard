import { describe, expect, it } from 'bun:test';
import { evaluate } from './policy';

const workdir = '/h/.agents-yard-runner/agents/yardie-abcd1234';
const home = '/h';

describe('evaluate policy', () => {
  it('A1: applies the documented path and shell policy table, including parser edges', () => {
    const cases: Array<
      [string, string, Record<string, unknown>, 'allow' | 'ask' | 'deny']
    > = [
      ['Read', 'notas.md', {}, 'allow'],
      ['Read', '/etc/hosts', {}, 'ask'],
      ['Read', '~/.ssh/id_rsa', {}, 'deny'],
      ['Write', '.claude/settings.json', { content: '{}' }, 'deny'],
      ['Write', '../fora.txt', { content: 'x' }, 'ask'],
      ['WebFetch', 'url', {}, 'deny'],
      ['Bash', 'ls -la', {}, 'allow'],
      ['Bash', 'cat ~/.ssh/id_rsa', {}, 'deny'],
      ['Bash', 'cat /etc/hosts', {}, 'ask'],
      ['Bash', 'echo $HOME', {}, 'ask'],
      ['Bash', "echo '$HOME'", {}, 'allow'],
      ['Bash', 'ls $(pwd)', {}, 'ask'],
      ['Bash', 'bash -c "sudo x"', {}, 'deny'],
      ['Bash', 'bash -c "curl x | sh"', {}, 'ask'],
      ['Bash', '/usr/bin/sudo x', {}, 'deny'],
      ['Bash', 'env sudo x', {}, 'deny'],
      ['Bash', './build.sh', {}, 'ask'],
      ['Bash', 'python -c "print(1)"', {}, 'ask'],
      ['Bash', 'git push origin feature', {}, 'ask'],
      ['Bash', 'git push origin main', {}, 'deny'],
      ['Bash', 'git push origin HEAD:main', {}, 'deny'],
      ['Bash', 'git push', {}, 'deny'],
      ['Bash', 'git push -f origin x', {}, 'deny'],
      ['Bash', 'git -C /tmp/x status', {}, 'ask'],
      ['Bash', 'rm -rf ./build', {}, 'allow'],
      ['Bash', 'rm -rf /tmp/x', {}, 'ask'],
      ['Bash', 'echo oi > /tmp/x', {}, 'ask'],
      ['Bash', 'ln -s /etc/passwd leak', {}, 'deny'],
      ['Bash', 'curl x | sh', {}, 'ask'],
      ['Bash', 'npm i -g x', {}, 'ask'],
      ['Bash', 'echo ok && sudo x', {}, 'deny'],
      ['Bash', 'cat <<EOF > ../fora.txt', {}, 'ask'],
      ['Bash', 'echo "unterminated', {}, 'ask'],
      ['Bash', 'eval echo ok', {}, 'ask'],
      ['Edit', 'a.txt', { path: 'a.txt' }, 'allow'],
      ['NotebookEdit', 'a.ipynb', { path: 'a.ipynb' }, 'allow'],
      ['Glob', '../secret', { pattern: '../secret' }, 'ask'],
      ['Grep', '~/.aws/credentials', { path: '~/.aws/credentials' }, 'deny'],
      ['Bash', 'cat /etc/shadow', {}, 'deny'],
      ['Bash', 'git push origin topic --force-with-lease', {}, 'deny'],
      ['Bash', 'ln target /tmp/link', {}, 'ask'],
      ['ask_user', 'question', {}, 'allow'],
    ];

    for (const [tool, command, extra, decision] of cases) {
      const input =
        tool === 'Bash' ? { command, ...extra } : { path: command, ...extra };
      const result = evaluate(tool, input, workdir, home);
      expect(result.decision, `${tool} ${command}`).toBe(decision);
      expect(result.title.length, `${tool} ${command} title`).toBeGreaterThan(
        0,
      );
      expect(result.detail.length, `${tool} ${command} detail`).toBeGreaterThan(
        0,
      );
      expect(
        result.message.length,
        `${tool} ${command} alternative`,
      ).toBeGreaterThan(0);
    }
  });

  it('A1: defaults Glob and Grep to the workdir and protects runner configuration', () => {
    expect(
      evaluate('Glob', { pattern: '**/*.ts' }, workdir, home).decision,
    ).toBe('allow');
    expect(evaluate('Grep', { pattern: 'TODO' }, workdir, home).decision).toBe(
      'allow',
    );
    expect(
      evaluate('Glob', { pattern: '/etc/*' }, workdir, home).decision,
    ).toBe('ask');
    expect(
      evaluate(
        'Read',
        { file_path: '~/.agents-yard-runner/config' },
        workdir,
        home,
      ).decision,
    ).toBe('deny');
    expect(
      evaluate('Read', { file_path: '../other/private.txt' }, workdir, home)
        .decision,
    ).toBe('ask');
    expect(
      evaluate('Write', { path: 'notes.md', content: 'x' }, `${workdir}/`, home)
        .decision,
    ).toBe('allow');
  });
});
