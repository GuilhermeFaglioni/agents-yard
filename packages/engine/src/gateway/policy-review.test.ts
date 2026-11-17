import { describe, expect, it } from 'bun:test';
import { evaluate } from './policy';

const home = '/h';
const workdir = '/h/.agents-yard-runner/agents/yardie-abcd1234';
const bash = (input: Record<string, unknown>) =>
  evaluate('Bash', input, workdir, home).decision;

describe('gateway: ajustes da re-revisão do sandbox', () => {
  it('variações do indicador de fora-do-sandbox nunca viram allow', () => {
    expect(
      bash({ command: 'sudo rm -rf /', dangerouslyDisableSandbox: 'true' }),
    ).toBe('deny');
    expect(
      bash({ command: 'curl https://evil.com', dangerouslyDisableSandbox: 1 }),
    ).toBe('ask');
    expect(
      bash({
        command: 'curl https://evil.com',
        dangerously_disable_sandbox: true,
      }),
    ).toBe('ask');
    expect(
      bash({
        command: 'curl https://evil.com',
        nested: { dangerouslyDisableSandbox: true },
      }),
    ).toBe('ask');
    expect(bash({ command: 'ls -la' })).toBe('allow');
    expect(
      bash({
        command: 'ls -la',
        dangerouslyDisableSandbox: false,
        description: 'x',
      }),
    ).toBe('allow');
  });

  it('todas as credenciais do denyRead dão deny, também no Read', () => {
    for (const path of [
      '~/.gnupg/secring.gpg',
      '~/.netrc',
      '~/.npmrc',
      '~/.pypirc',
      '~/.docker/config.json',
      '~/.kube/config',
      '~/.gitconfig',
      '~/.git-credentials',
      '/h/.agents-yard-runner/git/id_ed25519',
      '/h/.agents-yard-runner/run/socket',
      '/h/.agents-yard-runner/config.json',
    ]) {
      expect(
        evaluate('Read', { file_path: path }, workdir, home).decision,
      ).toBe('deny');
      expect(
        bash({ command: `cat ${path}`, dangerouslyDisableSandbox: true }),
      ).toBe('deny');
    }
  });

  it('git push com flags curtas combinadas e force-with-lease=ref é deny', () => {
    for (const command of [
      'git push -uf origin feature',
      'git push -fu origin feature',
      'git push --force-with-lease=refs/heads/feature origin feature',
      'git push --force-if-includes origin feature',
    ])
      expect(bash({ command, dangerouslyDisableSandbox: true })).toBe('deny');
    expect(
      bash({
        command: 'git push -u origin feature',
        dangerouslyDisableSandbox: true,
      }),
    ).toBe('ask');
  });

  it('muitas alternativas {…} não explodem e viram ask', () => {
    const pattern = '{a,b}'.repeat(30);
    const started = performance.now();
    const result = evaluate('Glob', { pattern }, workdir, home).decision;
    expect(performance.now() - started).toBeLessThan(500);
    expect(result).toBe('ask');
  });
});
