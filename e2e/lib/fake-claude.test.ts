import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { marker, replies } from '../fake-runner/plan';

const bin = resolve(import.meta.dir, '../fake-runner/fake-claude.ts');
const stateDir = mkdtempSync(join(tmpdir(), 'ay-fake-claude-test-'));
afterAll(() => rmSync(stateDir, { recursive: true, force: true }));

type Event = Record<string, unknown> & { type: string };

/** Roda o CLI falso como o runner roda: prompt em `stream-json` no stdin, eventos em `stream-json` no stdout. */
async function runFake(prompt: string, args: string[] = []) {
  const input = `${JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: prompt }] },
  })}\n`;
  const child = Bun.spawn(['bun', bin, '-p', ...args], {
    stdin: new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, FAKE_CLAUDE_STATE_DIR: stateDir },
  });
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  const events = out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Event);
  const result = events.find((e) => e.type === 'result');
  return { code, events, result };
}

describe('CLI falso do runner', () => {
  it('A4: responde --version', async () => {
    const child = Bun.spawn(['bun', bin, '--version'], { stdout: 'pipe' });
    const out = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(out).toMatch(/^\d+\.\d+\.\d+ /);
  });

  it('A4: ecoa o marcador responder numa resposta final com session_id', async () => {
    const { code, events, result } = await runFake(
      `Mensagem de Dev no #geral: @yardie ${marker('responder', 'abc1')}`,
    );
    expect(code).toBe(0);
    expect(events[0]).toMatchObject({ type: 'system', subtype: 'init' });
    expect(typeof events[0]?.session_id).toBe('string');
    expect(result).toMatchObject({
      subtype: 'success',
      result: replies.echo('abc1'),
    });
    expect(result?.is_error).toBeFalsy();
  });

  it('A4: vale o último marcador do prompt (o histórico do canal pode ter outros)', async () => {
    const { result } = await runFake(
      `antes ${marker('responder', 'velho')}\nagora ${marker('responder', 'novo')}`,
    );
    expect(result?.result).toBe(replies.echo('novo'));
  });

  it('A4: sem marcador responde algo não vazio', async () => {
    const { code, result } = await runFake('oi @yardie tudo bem?');
    expect(code).toBe(0);
    expect(String(result?.result).trim()).not.toBe('');
  });
});
