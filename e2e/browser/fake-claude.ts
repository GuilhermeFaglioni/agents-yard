#!/usr/bin/env bun
/**
 * CLI falso no lugar do Claude Code, só para verificar o navegador do agente sem modelo (GUI-14,
 * spec docs/specs/passo-10/06-verificacao-ponta-a-ponta.md, R2). O runner o chama como `CLAUDE_BIN`.
 *
 * Cada turno: chama `browser_open` pela ponte MCP do runner com `FAKE_CLAUDE_URL`. Se a navegação ainda
 * depende de aprovação, encerra o turno avisando; o servidor retoma o run depois da aprovação. Com a página
 * aberta, abre uma segunda aba (`FAKE_CLAUDE_URL2`, opcional), mantém a sessão viva por
 * `FAKE_CLAUDE_HOLD_SEC` segundos (padrão 120) e termina com uma resposta final.
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.323 (fake-claude, só verificação)');
  process.exit(0);
}

const sessionId = `fake-${Date.now()}`;
const emit = (event: Record<string, unknown>) =>
  process.stdout.write(
    `${JSON.stringify({ session_id: sessionId, ...event })}\n`,
  );
const say = (text: string) =>
  emit({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  });
const finish = (text: string) => {
  emit({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });
  emit({
    type: 'result',
    subtype: 'success',
    result: text,
    usage: { input_tokens: 0, output_tokens: 0 },
    total_cost_usd: 0,
  });
  process.exit(0);
};

const configPath = args[args.indexOf('--mcp-config') + 1];
if (!configPath || !args.includes('--mcp-config'))
  finish('Sem ponte MCP: nada a fazer.');
const yard = JSON.parse(readFileSync(configPath as string, 'utf8')).mcpServers
  .yard as {
  url: string;
  headers: Record<string, string>;
};

let rpcId = 0;
async function call(name: string, input: Record<string, unknown>) {
  const res = await fetch(yard.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...yard.headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'tools/call',
      params: { name, arguments: input },
    }),
  });
  const body = (await res.json()) as {
    result?: {
      isError?: boolean;
      content?: Array<{ type: string; text?: string }>;
    };
    error?: { message?: string };
  };
  const text = (body.result?.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('\n');
  return {
    isError: Boolean(body.result?.isError || body.error),
    text: text || body.error?.message || '',
  };
}

// Lê (e ignora) a mensagem de entrada para o runner poder fechar o stdin.
await new Response(Bun.stdin.stream()).text();

emit({ type: 'system', subtype: 'init', model: 'fake-claude' });
const url = process.env.FAKE_CLAUDE_URL ?? 'http://127.0.0.1:8787/';
say('Abrindo a página no navegador. ');
const opened = await call('browser_open', { url });
if (opened.isError) {
  if (opened.text.includes('approval_pending'))
    finish(
      'Pedi aprovação para abrir a página; continuo quando alguém aprovar.',
    );
  finish(`Não consegui abrir a página: ${opened.text.slice(0, 300)}`);
}
const url2 = process.env.FAKE_CLAUDE_URL2;
if (url2) {
  const second = await call('browser_open', { url: url2, newTab: true });
  if (second.isError) say(`Segunda aba falhou: ${second.text.slice(0, 200)} `);
}
const hold = Number(process.env.FAKE_CLAUDE_HOLD_SEC ?? 120);
for (let elapsed = 0; elapsed < hold; elapsed += 10) {
  say('.');
  await Bun.sleep(10_000);
}
finish('Página aberta e verificada no navegador.');
