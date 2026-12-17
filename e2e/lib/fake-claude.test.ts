import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { approvalCommand, marker, replies } from '../fake-runner/plan';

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

/** Ponte MCP falsa no formato da do runner (`runner/mcp.go`): `permission` devolve o JSON do gateway em texto. */
function fakeBridge() {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  let answer: Record<string, unknown> = { behavior: 'allow' };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as {
        id: number;
        method: string;
        params: { name: string; arguments: Record<string, unknown> };
      };
      if (req.headers.get('authorization') !== 'Bearer segredo')
        return new Response('sem token', { status: 401 });
      calls.push(body.params);
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(answer) }],
          isError: false,
        },
      });
    },
  });
  const config = join(stateDir, `mcp-${server.port}.json`);
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        yard: {
          type: 'http',
          url: `http://127.0.0.1:${server.port}/mcp`,
          headers: { Authorization: 'Bearer segredo' },
        },
      },
    }),
  );
  return {
    calls,
    args: ['--mcp-config', config],
    answer: (next: Record<string, unknown>) => {
      answer = next;
    },
    stop: () => server.stop(true),
  };
}

describe('CLI falso: aprovação', () => {
  it('A5: pede permissão de Bash pela ponte; pendente encerra o turno avisando', async () => {
    const bridge = fakeBridge();
    bridge.answer({
      behavior: 'deny',
      message: 'approval_pending: Aguardando aprovação.',
    });
    const { code, result } = await runFake(
      `@yardie ${marker('aprovar', 'ap1')}`,
      bridge.args,
    );
    bridge.stop();
    expect(code).toBe(0);
    expect(result?.result).toBe(replies.pending('ap1'));
    expect(bridge.calls).toHaveLength(1);
    expect(bridge.calls[0]).toMatchObject({
      name: 'permission',
      arguments: {
        tool_name: 'Bash',
        input: {
          command: approvalCommand('ap1'),
          dangerouslyDisableSandbox: true,
        },
      },
    });
  });

  it('A5: na retomada lembra o marcador pela sessão e termina com a confirmação quando permitido', async () => {
    const bridge = fakeBridge();
    bridge.answer({
      behavior: 'deny',
      message: 'approval_pending: Aguardando aprovação.',
    });
    const first = await runFake(
      `@yardie ${marker('aprovar', 'ap2')}`,
      bridge.args,
    );
    const sessionId = String(first.result?.session_id);
    bridge.answer({ behavior: 'allow', updatedInput: {} });
    const resumed = await runFake('A pessoa decidiu o pedido de aprovação.', [
      ...bridge.args,
      '--resume',
      sessionId,
    ]);
    bridge.stop();
    expect(resumed.result?.session_id).toBe(sessionId);
    expect(resumed.result?.result).toBe(replies.approved('ap2'));
    expect(bridge.calls).toHaveLength(2);
  });

  it('A5: negado termina dizendo que foi negado', async () => {
    const bridge = fakeBridge();
    bridge.answer({ behavior: 'deny', message: 'Negado pela pessoa.' });
    const { result } = await runFake(marker('aprovar', 'ap3'), bridge.args);
    bridge.stop();
    expect(result?.result).toBe(replies.denied('ap3'));
  });
});

describe('CLI falso: falha de run', () => {
  it('A6: falhar-uma-vez termina com result de erro na primeira vez e responde na segunda', async () => {
    const prompt = `@yardie ${marker('falhar-uma-vez', 'fx1')}`;
    const first = await runFake(prompt);
    expect(first.code).not.toBe(0);
    expect(first.result).toMatchObject({
      is_error: true,
      result: replies.failure('fx1'),
    });
    const second = await runFake(prompt);
    expect(second.code).toBe(0);
    expect(second.result).toMatchObject({
      is_error: false,
      result: replies.recovered('fx1'),
    });
  });

  it('A6: cada id falha uma vez, independente dos outros', async () => {
    const other = await runFake(marker('falhar-uma-vez', 'fx2'));
    expect(other.result?.is_error).toBe(true);
  });
});
