#!/usr/bin/env bun
/**
 * CLI falso no lugar do Claude Code para o E2E (spec docs/specs/passo-12/17-e2e-ci.md, R4). O runner real o chama
 * como `CLAUDE_BIN`; fala o mesmo `stream-json` (prompt no stdin, eventos no stdout) e decide o turno pelos
 * marcadores de `plan.ts`. Sem modelo e sem rede: só a ponte MCP local do runner.
 *
 * Variável: `FAKE_CLAUDE_STATE_DIR` (estado entre turnos; padrão em tmp).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalCommand, findMarker, type Marker, replies } from './plan';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.400 (fake-claude do E2E)');
  process.exit(0);
}

const argValue = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const stateDir =
  process.env.FAKE_CLAUDE_STATE_DIR ?? join(tmpdir(), 'ay-fake-claude');
mkdirSync(stateDir, { recursive: true });
const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_');
const sessionId = argValue('--resume') || `fake-${randomUUID()}`;
const sessionFile = join(stateDir, `session-${safe(sessionId)}.json`);

const emit = (event: Record<string, unknown>) =>
  process.stdout.write(
    `${JSON.stringify({ session_id: sessionId, ...event })}\n`,
  );
const say = (text: string) =>
  emit({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  });
const finish = (text: string): never => {
  say(text);
  emit({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    usage: { input_tokens: 0, output_tokens: 0 },
    total_cost_usd: 0,
  });
  process.exit(0);
};

/** Lê o prompt inteiro (o runner fecha o stdin depois de escrever a mensagem). */
async function readPrompt() {
  const raw = await new Response(Bun.stdin.stream()).text();
  const texts: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as {
        message?: { content?: Array<{ type?: string; text?: string }> };
      };
      for (const block of row.message?.content ?? [])
        if (block.type === 'text' && block.text) texts.push(block.text);
    } catch {
      texts.push(line);
    }
  }
  return texts.join('\n');
}

function remembered(): Marker | null {
  if (!existsSync(sessionFile)) return null;
  try {
    return (JSON.parse(readFileSync(sessionFile, 'utf8')) as { marker: Marker })
      .marker;
  } catch {
    return null;
  }
}

/** Chama uma ferramenta da ponte MCP `yard` do runner (o caminho do `--permission-prompt-tool` do Claude Code). */
async function callYard(name: string, input: Record<string, unknown>) {
  const configPath = argValue('--mcp-config');
  if (!configPath) return null;
  const yard = (
    JSON.parse(readFileSync(configPath, 'utf8')) as {
      mcpServers: { yard: { url: string; headers?: Record<string, string> } };
    }
  ).mcpServers.yard;
  const res = await fetch(yard.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...yard.headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: input },
    }),
  });
  const body = (await res.json()) as {
    result?: { content?: Array<{ type: string; text?: string }> };
    error?: { message?: string };
  };
  return (
    (body.result?.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n') ||
    body.error?.message ||
    ''
  );
}

/** Pede permissão de Bash fora do sandbox, como o Claude Code faria; o gateway responde allow ou deny. */
async function askApproval(id: string): Promise<never> {
  const text = await callYard('permission', {
    tool_name: 'Bash',
    input: { command: approvalCommand(id), dangerouslyDisableSandbox: true },
    tool_use_id: `toolu_${safe(id)}`,
  });
  if (text === null) finish('Sem ponte MCP: nada a fazer.');
  let decision: { behavior?: string; message?: string } = {};
  try {
    decision = JSON.parse(text as string);
  } catch {
    decision = { message: text as string };
  }
  if (decision.behavior === 'allow') finish(replies.approved(id));
  if (decision.message?.includes('approval_pending'))
    finish(replies.pending(id));
  return finish(replies.denied(id));
}

/**
 * Falha não retentável (o runner classifica `result` de erro sem padrão conhecido como `unknown`, sem retentar),
 * só na primeira vez de cada id: o "Tentar de novo" da web reexecuta e então dá certo.
 */
function failOnce(id: string) {
  const flag = join(stateDir, `failed-${safe(id)}`);
  if (existsSync(flag)) finish(replies.recovered(id));
  writeFileSync(flag, new Date().toISOString());
  const text = replies.failure(id);
  emit({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: text,
    usage: { input_tokens: 0, output_tokens: 0 },
  });
  process.exit(1);
}

const prompt = await readPrompt();
// Na retomada (`--resume`), o prompt pode não repetir a mensagem: o marcador vem do estado da sessão.
const current = findMarker(prompt) ?? remembered();
if (current) writeFileSync(sessionFile, JSON.stringify({ marker: current }));
emit({ type: 'system', subtype: 'init', model: 'fake-claude' });

if (!current) finish(replies.none);
const { kind, id } = current as Marker;
if (kind === 'aprovar') await askApproval(id);
if (kind === 'falhar-uma-vez') failOnce(id);
finish(replies.echo(id));
