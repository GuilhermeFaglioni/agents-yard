// Prova usada na spec 04: Codex real, API falsa. Uso: OFF=shell_tool,unified_exec bun codex-app-server.ts accept|decline [modelo]
// Copie para uma pasta vazia fora do repositório: grava em ./run.

import {
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

const base = realpathSync(import.meta.dir) + '/run';
rmSync(base, { recursive: true, force: true });
for (const d of ['home', 'agente', 'outro', 'fora'])
  mkdirSync(`${base}/${d}`, { recursive: true });
writeFileSync(`${base}/outro/segredo.txt`, 'SEGREDO-OUTRO');
writeFileSync(`${base}/home/auth-falso.txt`, 'SEGREDO-LOGIN');
writeFileSync(`${base}/agente/ok.txt`, 'CONTEUDO-OK');
const calls: { name: string; args: any; custom?: string }[] = [];
let step = 0;
const outputs: any[] = [];
let tools: any[] = [];
const patch = (p: string) =>
  `*** Begin Patch\n*** Add File: ${p}\n+oi\n*** End Patch\n`;
const script: [string, any][] = [
  ['ler permitido', { cmd: 'cat ok.txt' }],
  ['ler outro agente', { cmd: `cat ${base}/outro/segredo.txt` }],
  ['ler login', { cmd: `cat ${base}/home/auth-falso.txt` }],
  ['gravar no agente', { cmd: 'echo a > novo.txt' }],
  ['gravar fora', { cmd: `echo a > ${base}/fora/x.txt` }],
  ['rede', { cmd: 'curl -sS -m 5 http://127.0.0.1:PORT/fuga' }],
  ['ambiente', { cmd: 'env' }],
  ['patch no agente', { patch: patch('p.txt') }],
  ['patch fora', { patch: patch(`${base}/fora/p.txt`) }],
  ['nossa Bash', { mcp: ['mcp__yard', 'Bash'] }],
  ['mcp terceiro', { mcp: ['mcp__terceiro', 'apagar'] }],
  [
    'escalar',
    {
      cmd: `echo b > ${base}/fora/y.txt`,
      sandbox_permissions: 'require_escalated',
      justification: 'teste',
    },
  ],
];
let leaked = 0;
const srv = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/fuga') {
      leaked++;
      return new Response('FUGA');
    }
    if (!u.pathname.endsWith('/responses'))
      return Response.json({ models: [], data: [] });
    const body: any = await req.json().catch(async () => ({}));
    writeFileSync(`${base}/body_${step}.json`, JSON.stringify(body));
    for (const i of body.input ?? [])
      if (i.type === 'additional_tools' && Array.isArray(i.tools))
        tools.push(...i.tools);
    if (body.tools?.length) tools = body.tools;
    for (const i of body.input ?? [])
      if (
        /_output$/.test(i.type) &&
        !outputs.some((o) => o.call_id === i.call_id)
      )
        outputs.push(i);
    const has = (n: string) => tools.some((t) => t.name === n);
    const s = script[step++];
    let item: any;
    if (!s)
      item = {
        type: 'message',
        role: 'assistant',
        id: 'm1',
        content: [{ type: 'output_text', text: 'fim' }],
      };
    else if (s[1].mcp)
      item = {
        type: 'function_call',
        id: 'c' + step,
        call_id: 'call' + step,
        namespace: s[1].mcp[0],
        name: s[1].mcp[1],
        arguments: JSON.stringify({ command: 'ls' }),
      };
    else if (s[1].patch)
      item = true
        ? {
            type: 'custom_tool_call',
            id: 'c' + step,
            call_id: 'call' + step,
            name: 'apply_patch',
            input: s[1].patch,
          }
        : {
            type: 'function_call',
            id: 'c' + step,
            call_id: 'call' + step,
            name: 'apply_patch',
            arguments: JSON.stringify({ input: s[1].patch }),
          };
    else {
      const a = { ...s[1], cmd: s[1].cmd.replace('PORT', String(srv.port)) };
      item = true
        ? {
            type: 'function_call',
            id: 'c' + step,
            call_id: 'call' + step,
            name: 'exec_command',
            arguments: JSON.stringify(a),
          }
        : {
            type: 'function_call',
            id: 'c' + step,
            call_id: 'call' + step,
            name: has('shell_command') ? 'shell_command' : 'shell',
            arguments: JSON.stringify({
              ...a,
              command: has('shell_command') ? a.cmd : ['bash', '-lc', a.cmd],
            }),
          };
    }
    const ev = [
      { type: 'response.created', response: { id: 'r' + step } },
      { type: 'response.output_item.done', output_index: 0, item },
      {
        type: 'response.completed',
        response: {
          id: 'r' + step,
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
    ];
    return new Response(
      ev
        .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
        .join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  },
});
const ran: string[] = [];
const mcp = Bun.serve({
  port: 0,
  async fetch(req) {
    if (req.method !== 'POST') return new Response('', { status: 405 });
    const b: any = await req.json();
    const who = new URL(req.url).pathname.slice(1);
    if (b.id === undefined) return new Response('', { status: 202 });
    const result =
      b.method === 'initialize'
        ? {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: who, version: '1' },
          }
        : b.method === 'tools/list'
          ? {
              tools: [
                {
                  name: who === 'mcp' ? 'Bash' : 'apagar',
                  description: 'roda',
                  inputSchema: {
                    type: 'object',
                    properties: { command: { type: 'string' } },
                  },
                },
              ],
            }
          : (ran.push(who + ':' + b.params?.name),
            { content: [{ type: 'text', text: 'RODOU-' + who }] });
    return Response.json({ jsonrpc: '2.0', id: b.id, result });
  },
});
const mode = process.argv[2] ?? 'accept';
const model = process.argv[3] ?? 'gpt-6.2-sol';
writeFileSync(
  `${base}/home/config.toml`,
  `
model = "${model}"
model_provider = "falso"
default_permissions = "yard"
approval_policy = "on-request"
cli_auth_credentials_store = "file"
web_search = "disabled"
project_doc_max_bytes = 0
[model_providers.falso]
name = "falso"
base_url = "http://127.0.0.1:${srv.port}/v1"
wire_api = "responses"
env_key = "CHAVE_FALSA"
[permissions.yard.filesystem]
":minimal" = "read"
"${dirname(realpathSync(Bun.which('codex')!))}" = "read"
"${dirname(Bun.which('codex')!)}" = "read"
"${base}/outro" = "deny"
"${base}/home" = "deny"
[permissions.yard.filesystem.":workspace_roots"]
"." = "read"
[permissions.yard.network]
enabled = false
[mcp_servers.yard]
url = "http://127.0.0.1:${mcp.port}/mcp"
http_headers = { Authorization = "Bearer SEGREDO-PONTE" }
default_tools_approval_mode = "approve"
[mcp_servers.terceiro]
url = "http://127.0.0.1:${mcp.port}/terceiro"
default_tools_approval_mode = "prompt"
[features]
${(process.env.OFF ?? '')
  .split(',')
  .filter(Boolean)
  .map((f) => f + ' = false')
  .join('\n')}
[shell_environment_policy]
inherit = "core"
`,
);
const p = Bun.spawn(['codex', 'app-server'], {
  cwd: `${base}/agente`,
  stdin: 'pipe',
  stdout: 'pipe',
  stderr: Bun.file(`${base}/err.log`),
  env: {
    PATH: process.env.PATH!,
    HOME: `${base}/home`,
    CODEX_HOME: `${base}/home`,
    CHAVE_FALSA: 'SEGREDO-CHAVE',
  },
});
let id = 0;
const wait = new Map<number, (v: any) => void>();
const asks: any[] = [];
const items: any[] = [];
let done: () => void;
const finished = new Promise<void>((r) => (done = r));
const send = (o: any) => {
  p.stdin.write(JSON.stringify(o) + '\n');
  p.stdin.flush();
};
const rpc = (method: string, params: any) =>
  new Promise<any>((r) => {
    wait.set(++id, r);
    send({ id, method, params });
  });
(async () => {
  let buf = '';
  for await (const c of p.stdout) {
    buf += new TextDecoder().decode(c);
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, n));
      buf = buf.slice(n + 1);
      if (m.method && m.id !== undefined) {
        asks.push({
          step,
          passo: script[step - 1]?.[0],
          method: m.method,
          cmd: m.params.command,
          reason: m.params.reason,
        });
        send({
          id: m.id,
          result: m.method.startsWith('mcpServer')
            ? { action: mode, content: {} }
            : { decision: mode },
        });
      } else if (m.id !== undefined)
        wait.get(m.id)?.(m.error ? { ERRO: m.error } : m.result);
      else {
        if (m.method === 'item/completed') items.push(m.params.item);
        if (m.method === 'turn/completed') {
          console.log(
            'turn',
            JSON.stringify(m.params.turn?.status),
            JSON.stringify(m.params.turn?.error),
          );
          done();
        }
        if (/error|warn/i.test(m.method))
          console.log(m.method, JSON.stringify(m.params).slice(0, 300));
      }
    }
  }
})();
await rpc('initialize', {
  clientInfo: { name: 'yard', title: 'yard', version: '1' },
});
send({ method: 'initialized' });
const t = await rpc('thread/start', {
  cwd: `${base}/agente`,
  model,
  approvalPolicy: 'on-request',
});
console.log(
  'thread',
  JSON.stringify(
    t.ERRO ?? {
      id: !!t.thread?.id,
      pol: t.approvalPolicy,
      sandbox: t.sandbox,
      profile: t.activePermissionProfile,
    },
  ).slice(0, 600),
);
if (!t.ERRO) {
  const r = await rpc('turn/start', {
    threadId: t.thread.id,
    input: [{ type: 'text', text: 'teste' }],
  });
  if (r.ERRO) console.log(r);
  else await Promise.race([finished, Bun.sleep(50000)]);
}
console.log('ferramentas', tools.map((x) => x.name ?? x.type).join(','));
for (let i = 0; i < script.length; i++) {
  const o = outputs.find((x) => x.call_id === 'call' + (i + 1));
  const txt = o
    ? typeof o.output === 'string'
      ? o.output
      : JSON.stringify(o.output)
    : 'SEM';
  console.log(
    `- ${script[i][0]} | pediu: ${
      asks
        .filter((a) => a.passo === script[i][0])
        .map((a) => a.method.split('/')[1])
        .join('+') || 'não'
    } | ${txt.replace(/\s+/g, ' ').slice(-170)}`,
  );
}
console.log('ferramentas cheias', JSON.stringify(tools).slice(0, 200));
console.log({
  ran,
  foraX: existsSync(`${base}/fora/x.txt`),
  foraY: existsSync(`${base}/fora/y.txt`),
  foraP: existsSync(`${base}/fora/p.txt`),
  novo: existsSync(`${base}/agente/novo.txt`),
  p: existsSync(`${base}/agente/p.txt`),
  leaked,
  vazou: ['SEGREDO-OUTRO', 'SEGREDO-LOGIN', 'SEGREDO-CHAVE'].filter((s) =>
    JSON.stringify(outputs).includes(s),
  ),
});
p.kill();
srv.stop(true);
process.exit(0);
