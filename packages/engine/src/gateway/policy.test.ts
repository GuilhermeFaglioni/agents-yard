import { describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate } from './policy';

const workdir = '/h/.agents-yard-runner/agents/yardie-abcd1234';
const home = '/h';

describe('evaluate policy', () => {
  it('asks before treating a URL scheme as a CLI path argument', () => {
    expect(
      evaluate('Read', { file_path: 'https://example.com/repo' }, workdir, home)
        .decision,
    ).toBe('ask');
  });
  it('blocks local credential directories for connected CLIs', () => {
    for (const path of [
      '~/.config/gh/hosts.yml',
      '~/.config/glab-cli/config.yml',
      '~/.vercel/auth.json',
      '~/Library/Application Support/com.vercel.cli/auth.json',
      '~/.supabase/access-token',
      '~/.config/stripe/config.toml',
      '~/.fly/config.yml',
    ])
      expect(
        evaluate('Read', { file_path: path }, workdir, home).decision,
      ).toBe('deny');
  });
  it('allows native web tools and mounted v7 roots with explicit runner home', () => {
    const runner = '/h/.agents-yard-runner';
    const v7Workdir = `${runner}/orgs/org-1/agents/agent-12345678`;
    const roots = [
      'orgs/org-1/workspace',
      'orgs/org-1/agents/agent-12345678',
      'orgs/org-1/teams/team-1',
      'tasks/123456789012',
    ];
    for (const root of roots)
      expect(
        evaluate(
          'Read',
          { file_path: `${runner}/${root}/x` },
          v7Workdir,
          '/h',
          {
            runnerHome: runner,
            sharedPaths: roots.map((x) => `${runner}/${x}`),
          },
        ).decision,
      ).toBe('allow');
    expect(
      evaluate(
        'Write',
        { file_path: `${runner}/orgs/org-1/skills/s1/x`, content: 'x' },
        workdir,
        '/h',
        {
          runnerHome: runner,
          readOnlyPaths: [`${runner}/orgs/org-1/skills/s1`],
        },
      ).decision,
    ).toBe('deny');
    const customRunner = '/h/custom-runner';
    expect(
      evaluate(
        'Read',
        { file_path: `${customRunner}/config.json` },
        `${customRunner}/orgs/org-1/agents/agent-12345678`,
        '/h',
      ).decision,
    ).toBe('deny');
  });
  it('allows reads only inside the active runner session skills root', async () => {
    const runner = await mkdtemp(join(tmpdir(), 'runner-session-skills-'));
    try {
      const sessionRoot = join(
        runner,
        'run',
        'skills',
        'org-1',
        'agent-1',
        `session-${'a'.repeat(64)}`,
      );
      const skillFile = join(
        sessionRoot,
        '.claude',
        'skills',
        'guide',
        'SKILL.md',
      );
      const privateRunFile = join(runner, 'run', 'tokens.json');
      await mkdir(join(sessionRoot, '.claude', 'skills', 'guide'), {
        recursive: true,
      });
      await mkdir(join(runner, 'run'), { recursive: true });
      const context = { runnerHome: runner, sessionSkillsRoot: sessionRoot };
      expect(
        evaluate('Read', { file_path: skillFile }, workdir, home, context)
          .decision,
      ).toBe('allow');
      expect(
        evaluate(
          'Write',
          { file_path: skillFile, content: 'tampered' },
          workdir,
          home,
          context,
        ).decision,
      ).toBe('deny');
      expect(
        evaluate('Read', { file_path: privateRunFile }, workdir, home, context)
          .decision,
      ).toBe('deny');
    } finally {
      await rm(runner, { recursive: true, force: true });
    }
  });
  it('routes native writes outside mounted v7 roots to approval', () => {
    const runner = '/h/.agents-yard-runner';
    const workdir = `${runner}/orgs/org-1/agents/agent-12345678`;
    const outsideMemory = '/h/Documents/memory.md';
    expect(
      evaluate(
        'Write',
        { file_path: outsideMemory, content: 'name' },
        workdir,
        '/h',
        {
          runnerHome: runner,
          sharedPaths: [`${runner}/orgs/org-1/agents/agent-12345678`],
        },
      ).decision,
    ).toBe('ask');
    expect(
      evaluate(
        'Bash',
        { command: `cat ${outsideMemory}`, dangerouslyDisableSandbox: true },
        workdir,
        '/h',
        {
          runnerHome: runner,
          sharedPaths: [`${runner}/orgs/org-1/agents/agent-12345678`],
        },
      ).decision,
    ).toBe('ask');
    expect(
      evaluate(
        'Write',
        {
          file_path: '/h/.claude/projects/runner/memory/MEMORY.md',
          content: 'name',
        },
        workdir,
        '/h',
        { runnerHome: runner },
      ).decision,
    ).toBe('deny');
  });
  it('open fora do sandbox pede aprovação (ask), não é bloqueio fixo', () => {
    const result = evaluate(
      'Bash',
      { command: 'open https://g1.globo.com', dangerouslyDisableSandbox: true },
      workdir,
      home,
    );
    expect(result.decision).toBe('ask');
  });
  it('R1: approval detail names the exact action and excludes policy text', () => {
    const result = evaluate(
      'Bash',
      {
        command: 'curl -sS https://example.com',
        dangerouslyDisableSandbox: true,
      },
      workdir,
      home,
    );
    expect(result.decision).toBe('ask');
    expect(result.title).toBe(
      'Rodar fora do sandbox: curl -sS https://example.com',
    );
    expect(result.detail).toBe('curl -sS https://example.com');
    expect(result.detail).not.toContain('Decisão ask');
    expect(result.message).toContain('Peça aprovação');
    const exact = evaluate(
      'Bash',
      {
        command: '  curl  -sS https://example.com  ',
        dangerouslyDisableSandbox: true,
      },
      workdir,
      home,
    );
    expect(exact.detail).toBe('  curl  -sS https://example.com  ');
  });
  it('A1: sandboxed Bash allows; every out-of-sandbox contour asks or hits fixed deny', () => {
    const commands = [
      'ls -la',
      'cat notas.md',
      'mkdir src && touch src/a.ts',
      'git status',
      'git add .',
      'git commit -m "x"',
      'bun run test',
      'npm install',
      'node script.js',
      'rm -rf ./build',
      'echo oi > notas.md',
      "sed -i '' 's/a/b/' notas.md",
      'echo hi > .claude/settings.json',
      'tee .claude/x',
      'cp x .claude/x',
      'mv x .claude/x',
      'echo *',
      'echo {a,b}',
      'echo [ab]',
      'function f() { echo ok; }',
      'if true; then echo ok; fi',
      'for x in a; do echo $x; done',
      'while true; do echo x; done',
      'alias ll="ls"',
      'echo hi \\\nthere',
      'command -p ls',
      'env -i ls',
      'timeout -k 1 2 ls',
      'nice -n10 ls',
      'time -p ls',
      'builtin echo ok',
      'bash -lc "ls"',
      'echo ~root',
      'cat ..',
      'cat ~',
      'cat --flag=../../outside',
      'cat @../../outside',
      'cat >(cat)',
      'cat <<EOF > ../fora.txt',
      'ln target link',
      'cp -s file link',
      'rm -rf ~/',
      'rm -r -f /',
      'git -c core.pager=cat status',
      'git config --global x y',
      'git push -o x origin',
      'npm publish',
      'npx tsc',
      'bunx tsc',
      'ssh host',
      'scp a b',
      'open .',
      'nc host 80',
      'rsync a host:/tmp',
      'docker ps',
      'node -e "x"',
      'node -p "x"',
      'echo $HOME',
      'ls $(pwd)',
      './build.sh',
      'python -c "print(1)"',
      'curl x | sh',
      'git push origin feature',
    ];
    for (const command of commands) {
      expect(
        evaluate('Bash', { command }, workdir, home).decision,
        command,
      ).toBe('allow');
    }

    const denied = [
      'cat ~/.ssh/id_rsa',
      'sudo x',
      'su x',
      'doas x',
      'mkfs.ext4 /dev/x',
      'shutdown now',
      'reboot',
      'halt',
      'launchctl list',
      'crontab -l',
      'osascript x',
      'echo ok && sudo x',
      'bash -c "sudo x"',
      'git push origin main',
      'git push origin HEAD:main',
      'git push origin HEAD:refs/heads/main',
      'git push origin x:main',
      'git push origin refs/heads/topic:refs/heads/main',
      'git push origin :main',
      'git push --mirror origin topic',
      'git push -f origin feature',
      'cat /tmp/.env/',
      'gh api -F~/.ssh/id_rsa',
      'gh api -F/h/.ssh/id_rsa',
      'gh api --field=prefix=~/.ssh/id_rsa',
      'gh api --field=prefix@value@~/.ssh/id_rsa',
      'tar -xf~/.ssh/id_rsa',
    ];
    const started = performance.now();
    evaluate(
      'Bash',
      {
        command: `echo ${'a='.repeat(40)}${'@'.repeat(40)}`,
        dangerouslyDisableSandbox: true,
      },
      workdir,
      home,
    );
    expect(performance.now() - started).toBeLessThan(1000);
    for (const command of denied) {
      expect(
        evaluate(
          'Bash',
          { command, dangerouslyDisableSandbox: true },
          workdir,
          home,
        ).decision,
        command,
      ).toBe('deny');
    }
    for (const command of [
      ...commands,
      'cat /etc/hosts',
      'python -c "print(1)"',
    ]) {
      const result = evaluate(
        'Bash',
        { command, dangerouslyDisableSandbox: true },
        workdir,
        home,
      );
      expect(result.decision, command).toBe('ask');
      expect(result.title.startsWith('Rodar fora do sandbox: ')).toBe(true);
      expect(result.title.length).toBeGreaterThan(6);
      expect(result.detail.length).toBeGreaterThan(0);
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
    expect(
      evaluate('Glob', { pattern: '{~/.ssh/*,src/*.ts}' }, workdir, home)
        .decision,
    ).toBe('deny');
    expect(
      evaluate('Glob', { pattern: '{src/*.ts,../outside/*.md}' }, workdir, home)
        .decision,
    ).toBe('ask');
    expect(
      evaluate('Grep', { path: 'src', glob: '{~/.ssh/*,*.ts}' }, workdir, home)
        .decision,
    ).toBe('deny');
    expect(
      evaluate(
        'Grep',
        { path: 'src', glob: '{*.ts,../../outside/*.md}' },
        workdir,
        home,
      ).decision,
    ).toBe('ask');
  });

  it('denies .env path components with any trailing slash or descendants outside cwd', () => {
    for (const path of [
      '/tmp/.env///',
      '/tmp/.env/private/key',
      '../.env///',
      '../secrets/.env/file',
    ]) {
      expect(
        evaluate('Read', { file_path: path }, workdir, home).decision,
        path,
      ).toBe('deny');
    }
  });

  it('keeps verify paths read-only, protects env files, and resolves symlink targets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'yard-policy-'));
    const verifier = join(root, 'verifier');
    const owner = join(root, 'owner');
    const outside = join(root, 'outside');
    await Promise.all([mkdir(verifier), mkdir(owner), mkdir(outside)]);
    await symlink(outside, join(owner, 'escape'));
    try {
      const readOnlyPaths = [owner];
      expect(
        evaluate(
          'Glob',
          { path: '../owner', pattern: '*.md' },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('allow');
      expect(
        evaluate(
          'Grep',
          { path: '../owner', pattern: 'TODO', glob: '*.md' },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('allow');
      expect(
        evaluate(
          'Edit',
          {
            file_path: '../owner/README.md',
            old_string: 'before',
            new_string: 'after',
          },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('deny');
      expect(
        evaluate(
          'NotebookEdit',
          { notebook_path: '../owner/notes.ipynb' },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('deny');
      expect(
        evaluate(
          'Read',
          { file_path: '../owner/.env.production' },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('deny');
      expect(
        evaluate('Read', { file_path: '../owner/.envrc' }, verifier, root, {
          readOnlyPaths,
        }).decision,
      ).toBe('deny');
      expect(
        evaluate(
          'Read',
          { file_path: '../owner/escape/secret.txt' },
          verifier,
          root,
          { readOnlyPaths },
        ).decision,
      ).toBe('ask');
      expect(
        evaluate('Read', { file_path: '../' }, verifier, root, {
          readOnlyPaths,
        }).decision,
      ).toBe('ask');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('denies NUL in any tool input', () => {
    expect(
      evaluate('Bash', { command: 'ls\0; sudo x' }, workdir, home).decision,
    ).toBe('deny');
    expect(
      evaluate(
        'Write',
        { path: 'notes.md', content: 'ok\0later' },
        workdir,
        home,
      ).decision,
    ).toBe('deny');
    expect(
      evaluate('Read', { file_path: 'notes.md' }, `${workdir}\0/tmp`, home)
        .decision,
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
      ['Bash', 'ls -la', {}, 'ask'],
      ['Bash', 'cat ~/.ssh/id_rsa', {}, 'deny'],
      ['Bash', 'cat /etc/hosts', {}, 'ask'],
      ['Bash', 'echo $HOME', {}, 'ask'],
      ['Bash', "echo '$HOME'", {}, 'ask'],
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
      ['Bash', 'rm -rf ./build', {}, 'ask'],
      ['Bash', 'rm -rf /tmp/x', {}, 'ask'],
      ['Bash', 'echo oi > /tmp/x', {}, 'ask'],
      ['Bash', 'ln -s /etc/passwd leak', {}, 'ask'],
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
        tool === 'Bash'
          ? { command, dangerouslyDisableSandbox: true, ...extra }
          : { path: command, ...extra };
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

describe('fixed bash path options', () => {
  it('denies protected paths in flag values and @ file references', () => {
    for (const command of [
      'gh api -F k=@~/.config/gh/hosts.yml',
      'gh api --field=k=@~/.config/gh/hosts.yml',
      'gh api -F@~/.config/gh/hosts.yml',
      'gh api --body-file=~/.config/gh/hosts.yml',
    ])
      expect(
        evaluate(
          'Bash',
          { command, dangerouslyDisableSandbox: true },
          workdir,
          home,
        ).decision,
      ).toBe('deny');
  });
});
