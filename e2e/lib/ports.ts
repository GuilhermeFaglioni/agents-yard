/**
 * Portas da API e do web do E2E (spec docs/specs/passo-12/17-e2e-ci.md, R1).
 * A config do Playwright resolve uma vez e grava em `process.env`, para os workers e a pilha usarem as mesmas.
 */
import { spawnSync } from 'node:child_process';

export type Ports = { api: number; web: number };
type Env = Record<string, string | undefined>;

/** Padrões de quem sobe a pilha à mão (`bun e2e/stack.ts`) e de `E2E_REUSE_STACK=1`. */
export const DEFAULT_PORTS: Ports = { api: 3000, web: 5173 };

export function parsePort(name: string, value: string | undefined) {
  if (value === undefined || value.trim() === '') return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error(
      `${name} inválida: "${value}" (use um inteiro de 1 a 65535)`,
    );
  return port;
}

/** Porta livre do sistema (escuta na porta 0 e solta). Síncrona porque a config do Playwright é síncrona. */
export function pickFreePort(): number {
  const script =
    "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})";
  const result = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
  });
  const port = Number(result.stdout.trim());
  if (result.status !== 0 || !Number.isInteger(port) || port <= 0)
    throw new Error(
      `Não consegui achar uma porta livre: ${result.stderr || result.stdout}`,
    );
  return port;
}

export function resolvePorts(env: Env, pick: () => number = pickFreePort) {
  const explicitApi = parsePort('E2E_API_PORT', env.E2E_API_PORT);
  const explicitWeb = parsePort('E2E_WEB_PORT', env.E2E_WEB_PORT);
  if (explicitApi !== undefined && explicitApi === explicitWeb)
    throw new Error('E2E_API_PORT e E2E_WEB_PORT não podem usar a mesma porta');
  const reuse = env.E2E_REUSE_STACK === '1';
  const taken = new Set(
    [explicitApi, explicitWeb].filter((p): p is number => p !== undefined),
  );
  const free = () => {
    for (let tries = 0; tries < 20; tries++) {
      const port = pick();
      if (!taken.has(port)) {
        taken.add(port);
        return port;
      }
    }
    throw new Error('Não consegui duas portas livres distintas');
  };
  const api = explicitApi ?? (reuse ? DEFAULT_PORTS.api : free());
  const web = explicitWeb ?? (reuse ? DEFAULT_PORTS.web : free());
  return { api, web } satisfies Ports;
}
