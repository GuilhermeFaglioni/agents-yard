import { describe, expect, it } from 'bun:test';
import { evaluate } from './policy';

const workdir = '/h/.agents-yard-runner/agents/yardie-abcd1234';
const home = '/h';

describe('evaluate policy', () => {
  it('A1: fail-closed Bash allowlist rejects adversarial syntax and permits local development work', () => {
    const cases: Array<[string, 'allow' | 'ask' | 'deny']> = [
      ['ls -la', 'allow'],
      ['cat notas.md', 'allow'],
      ['cat ~/.ssh/*', 'deny'],
      ['mkdir src && touch src/a.ts', 'allow'],
      ['git status', 'allow'],
      ['git add .', 'allow'],
      ['git commit -m "x"', 'allow'],
      ['bun run test', 'allow'],
      ['npm install', 'allow'],
      ['node script.js', 'allow'],
      ['rm -rf ./build', 'allow'],
      ['echo oi > notas.md', 'allow'],
      ["sed -i '' 's/a/b/' notas.md", 'allow'],
      ['echo hi > .claude/settings.json', 'deny'],
      ['tee .claude/x', 'deny'],
      ['cp x .claude/x', 'deny'],
      ['mv x .claude/x', 'deny'],
      ['echo *', 'ask'],
      ['echo {a,b}', 'ask'],
      ['echo [ab]', 'ask'],
      ['function f() { echo ok; }', 'ask'],
      ['if true; then echo ok; fi', 'ask'],
      ['for x in a; do echo $x; done', 'ask'],
      ['while true; do echo x; done', 'ask'],
      ['alias ll="ls"', 'ask'],
      ['echo hi \\\nthere', 'allow'],
      ['command -p ls', 'ask'],
      ['env -i ls', 'ask'],
      ['timeout -k 1 2 ls', 'ask'],
      ['nice -n10 ls', 'ask'],
      ['time -p ls', 'ask'],
      ['builtin echo ok', 'ask'],
      ['bash -lc "ls"', 'ask'],
      ['echo ~root', 'ask'],
      ['cat ..', 'ask'],
      ['cat ~', 'ask'],
      ['cat --flag=../../outside', 'ask'],
      ['cat @../../outside', 'ask'],
      ['cat >(cat)', 'ask'],
      ['cat <<EOF > ../fora.txt', 'ask'],
      ['ln target link', 'deny'],
      ['cp -s file link', 'ask'],
      ['rm -rf ~/', 'deny'],
      ['rm -r -f /', 'deny'],
      ['git -c core.pager=cat status', 'ask'],
      ['git config --global x y', 'ask'],
      ['git push -o x origin', 'ask'],
      ['git push origin :main', 'deny'],
      ['git push --mirror origin topic', 'deny'],
      ['npm publish', 'ask'],
      ['npx tsc', 'ask'],
      ['bunx tsc', 'ask'],
      ['osascript x', 'deny'],
      ['crontab -l', 'deny'],
      ['ssh host', 'ask'],
      ['scp a b', 'ask'],
      ['open .', 'ask'],
      ['launchctl list', 'deny'],
      ['nc host 80', 'ask'],
      ['rsync a host:/tmp', 'ask'],
      ['docker ps', 'ask'],
      ['node -e "x"', 'ask'],
      ['node -p "x"', 'ask'],
      ['cat /tmp/.env/', 'deny'],
      ['git push origin main', 'deny'],
      ['echo ok && sudo x', 'deny'],
      ['bash -c "sudo x"', 'deny'],
      ['echo $HOME', 'ask'],
      ['ls $(pwd)', 'ask'],
      ['./build.sh', 'ask'],
      ['python -c "print(1)"', 'ask'],
      ['curl x | sh', 'ask'],
      ['git push', 'deny'],
      ['git push origin feature', 'ask'],
    ];
    for (const [command, expected] of cases) {
      expect(
        evaluate('Bash', { command }, workdir, home).decision,
        command,
      ).toBe(expected);
    }
  });

  it('inspects every Glob path component and Grep path and glob for approval', () => {
    expect(
      evaluate('Glob', { path: 'src/../..', pattern: '*.ts' }, workdir, home)
        .decision,
    ).toBe('ask');
    expect(
      evaluate(
        'Glob',
        { path: 'src', pattern: '{../secret,*.ts}' },
        workdir,
        home,
      ).decision,
    ).toBe('ask');
    expect(
      evaluate(
        'Grep',
        { path: 'src', glob: '../../outside*.ts' },
        workdir,
        home,
      ).decision,
    ).toBe('ask');
    expect(
      evaluate('Glob', { pattern: '~/.ssh/*' }, workdir, home).decision,
    ).toBe('deny');
  });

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
      ['Bash', 'rm -rf /tmp/x', {}, 'deny'],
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
      ['Bash', 'ln target /tmp/link', {}, 'deny'],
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
    expect(
      evaluate(
        'Read',
        { file_path: '/custom/run/config.json' },
        '/custom/run/agents/agent-a',
        home,
      ).decision,
    ).toBe('deny');
    expect(
      evaluate(
        'Read',
        { file_path: '/custom/run/agents/agent-b/notes.md' },
        '/custom/run/agents/agent-a',
        home,
      ).decision,
    ).toBe('ask');
  });
});
