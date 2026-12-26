/**
 * Sobe a pilha descartável do E2E e fica rodando até receber SIGTERM/SIGINT:
 * Postgres temporário (ou o de `E2E_DATABASE_URL`) → migrações → seed → API → web Vite.
 * O Playwright usa este script como `webServer`; a URL do web só responde com tudo de pé.
 * Portas: `E2E_API_PORT` e `E2E_WEB_PORT` (a config do Playwright escolhe livres); sozinho, 3000 e 5173.
 * Runner: compila o runner Go e o sobe com o CLI falso (`e2e/fake-runner/fake-claude.ts`) no lugar do Claude Code;
 * `E2E_RUNNER=0` desliga (o agente fica offline e os testes que dependem dele são pulados).
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_PORTS, parsePort } from './lib/ports';

const root = resolve(import.meta.dir, '..');
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 54329);
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-password-123';
const API_PORT =
  parsePort('E2E_API_PORT', process.env.E2E_API_PORT) ?? DEFAULT_PORTS.api;
const WEB_PORT =
  parsePort('E2E_WEB_PORT', process.env.E2E_WEB_PORT) ?? DEFAULT_PORTS.web;
const RUNNER = process.env.E2E_RUNNER !== '0';
const RUNNER_TOKEN = 'e2e-runner-token';
const API_URL = `http://localhost:${API_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;

const children: ChildProcess[] = [];
let cleanups: Array<() => void> = [];
const log = (msg: string) => console.log(`[e2e/stack] ${msg}`);

function findPgBin(): string {
  const candidates = [
    ...(existsSync('/usr/lib/postgresql')
      ? readdirSync('/usr/lib/postgresql')
          .sort()
          .reverse()
          .map((v) => `/usr/lib/postgresql/${v}/bin`)
      : []),
    '/opt/homebrew/opt/postgresql@16/bin',
    '/usr/local/opt/postgresql@16/bin',
  ];
  const found = candidates.find((dir) => existsSync(join(dir, 'initdb')));
  if (found) return found;
  const which = spawnSync('which', ['initdb'], { encoding: 'utf8' });
  if (which.status === 0) return resolve(which.stdout.trim(), '..');
  throw new Error(
    'initdb não encontrado. Instale o Postgres (servidor) ou defina E2E_DATABASE_URL para um banco vazio e descartável.',
  );
}

/** Cluster temporário. Como root o Postgres recusa rodar, então usa o usuário `postgres` do sistema. */
function startTempPostgres(): string {
  const bin = findPgBin();
  const asRoot = process.getuid?.() === 0;
  // Diretório fixo: se uma execução anterior morreu sem limpar, esta derruba o cluster velho e recomeça.
  const base = join(tmpdir(), 'ay-e2e-pg');
  const run = (cmd: string) => {
    const result = asRoot
      ? spawnSync('su', ['postgres', '-c', cmd], { encoding: 'utf8' })
      : spawnSync('sh', ['-c', cmd], { encoding: 'utf8' });
    if (result.status !== 0)
      throw new Error(`Falhou: ${cmd}\n${result.stdout}${result.stderr}`);
  };
  const data = join(base, 'data');
  if (existsSync(data)) {
    try {
      run(`${bin}/pg_ctl -D ${data} -m immediate stop`);
    } catch {}
    rmSync(base, { recursive: true, force: true });
  }
  mkdirSync(base, { recursive: true });
  if (asRoot) spawnSync('chown', ['postgres', base]);
  run(`${bin}/initdb -D ${data} -A trust -U postgres`);
  run(
    `${bin}/pg_ctl -D ${data} -o "-p ${PG_PORT} -c listen_addresses=127.0.0.1 -k ${base}" -l ${base}/log -w start`,
  );
  cleanups.push(() => {
    try {
      run(`${bin}/pg_ctl -D ${data} -m immediate stop`);
    } catch {}
    rmSync(base, { recursive: true, force: true });
  });
  const url = `postgres://postgres@127.0.0.1:${PG_PORT}/ay_e2e`;
  run(`${bin}/createdb -h 127.0.0.1 -p ${PG_PORT} -U postgres ay_e2e`);
  log(`Postgres temporário em 127.0.0.1:${PG_PORT} (${base})`);
  return url;
}

function runOnce(cmd: string[], cwd: string, env: Record<string, string>) {
  const result = spawnSync(cmd[0] as string, cmd.slice(1), {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error(
      `Falhou: ${cmd.join(' ')}\n${result.stdout}${result.stderr}`,
    );
}

function spawnLong(
  name: string,
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
) {
  const child = spawn(cmd[0] as string, cmd.slice(1), {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr?.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  children.push(child);
  return child;
}

async function waitFor(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {}
    await Bun.sleep(300);
  }
  throw new Error(`Tempo esgotado esperando ${url}`);
}

/** Runner Go real com o CLI falso: o agente responde sem modelo e sem rede (spec passo-12/17, R4). */
function startRunner() {
  const tmp = join(root, 'e2e', '.tmp');
  const bin = join(tmp, 'runner-bin');
  log('compilando o runner (go build)');
  const built = spawnSync('go', ['build', '-o', bin, '.'], {
    cwd: join(root, 'runner'),
    encoding: 'utf8',
  });
  if (built.error || built.status !== 0)
    throw new Error(
      `go build do runner falhou. Instale o Go (versão em runner/go.mod) ou rode com E2E_RUNNER=0.\n${built.error?.message ?? ''}${built.stdout ?? ''}${built.stderr ?? ''}`,
    );
  const runnerHome = join(tmp, 'runner-home');
  const stateDir = join(tmp, 'fake-claude');
  for (const dir of [runnerHome, stateDir]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  log('subindo o runner com o CLI falso');
  spawnLong('runner', [bin], root, {
    RUNNER_TOKEN,
    RUNNER_URL: `ws://localhost:${API_PORT}/api/runner`,
    RUNNER_HOME: runnerHome,
    CLAUDE_BIN: join(root, 'e2e', 'fake-runner', 'fake-claude.ts'),
    FAKE_CLAUDE_STATE_DIR: stateDir,
  });
}

function shutdown() {
  for (const child of children) child.kill('SIGTERM');
  for (const cleanup of cleanups.reverse()) cleanup();
  cleanups = [];
}
process.once('SIGTERM', () => {
  shutdown();
  process.exit(0);
});
process.once('SIGINT', () => {
  shutdown();
  process.exit(0);
});
process.once('exit', shutdown);

try {
  const databaseUrl = process.env.E2E_DATABASE_URL ?? startTempPostgres();
  const dataDir = join(root, 'e2e', '.tmp', 'data');
  mkdirSync(dataDir, { recursive: true });
  const env = {
    NODE_ENV: 'development',
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-123',
    BETTER_AUTH_URL: API_URL,
    WEB_ORIGIN: WEB_URL,
    RUNNER_TOKEN,
    SEED_PASSWORD: E2E_PASSWORD,
    SEED_TIMEZONE: 'America/Sao_Paulo',
    DATA_DIR: dataDir,
    PORT: String(API_PORT),
    WEB_PORT: String(WEB_PORT),
    API_PROXY_TARGET: API_URL,
  };
  log('migrando o banco');
  runOnce(['bunx', 'drizzle-kit', 'migrate'], join(root, 'packages/db'), env);
  log('semeando usuário, organização e canal');
  runOnce(['bun', 'src/seed-cli.ts'], join(root, 'apps/server'), env);
  log(`subindo a API (${API_URL})`);
  spawnLong('server', ['bun', 'src/index.ts'], join(root, 'apps/server'), env);
  await waitFor(`${API_URL}/api/auth/get-session`, 60_000);
  if (RUNNER) startRunner();
  else log('runner desligado (E2E_RUNNER=0): o agente fica offline');
  log(`subindo o web (${WEB_URL})`);
  spawnLong('web', ['bun', 'run', 'dev'], join(root, 'apps/web'), env);
  await waitFor(`${WEB_URL}/login`, 60_000);
  log('pronto');
  await new Promise(() => {});
} catch (error) {
  console.error(error);
  shutdown();
  process.exit(1);
}
