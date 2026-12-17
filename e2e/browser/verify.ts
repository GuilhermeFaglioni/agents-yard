/**
 * Verificação de ponta a ponta do navegador do agente (GUI-14).
 * Spec: docs/specs/passo-10/06-verificacao-ponta-a-ponta.md (R3, A2–A4).
 *
 * Sobe a pilha do E2E (`e2e/stack.ts`), uma página local em 127.0.0.1, o runner com o CLI falso
 * (`fake-claude.ts`) e `RUNNER_DEV_BROWSER_LOOPBACK=1`; liga o navegador do Yardie, pede a tarefa no canal,
 * aprova a navegação pela web e salva capturas em `docs/verificacao/gui-14/`.
 *
 *   bun e2e/browser/verify.ts
 *
 * Variáveis: `VERIFY_RUNNER_BIN` (binário do runner já compilado; senão compila), `RUNNER_HOME` (precisa do
 * driver de `runner browser-install`), `RUNNER_PLAYWRIGHT_BROWSERS_PATH` (vira `PLAYWRIGHT_BROWSERS_PATH` só
 * do runner, para apontar um Chromium com a revisão que o driver fixado espera).
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const root = resolve(import.meta.dir, '../..');
const out = join(root, 'docs/verificacao/gui-14');
const WEB = 'http://localhost:5173';
const PAGE_PORT = Number(process.env.VERIFY_PAGE_PORT ?? 8787);
const children: ChildProcess[] = [];
const log = (msg: string) => console.log(`[verify] ${msg}`);

function start(name: string, cmd: string[], env: Record<string, string> = {}) {
  const child = spawn(cmd[0] as string, cmd.slice(1), {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = (d: Buffer) => process.stdout.write(`[${name}] ${d}`);
  child.stdout?.on('data', tag);
  child.stderr?.on('data', tag);
  children.push(child);
  return child;
}
function stopAll() {
  for (const child of children.reverse()) child.kill('SIGTERM');
}
process.once('exit', stopAll);
process.once('SIGINT', () => process.exit(130));

async function waitFor(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {}
    await Bun.sleep(500);
  }
  throw new Error(`Tempo esgotado esperando ${url}`);
}

const pageServer = Bun.serve({
  hostname: '127.0.0.1',
  port: PAGE_PORT,
  fetch(req) {
    const path = new URL(req.url).pathname;
    const title = path.startsWith('/outra')
      ? 'Segunda aba de verificação'
      : 'Página de verificação GUI-14';
    return new Response(
      `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:sans-serif;background:#f4efe6;padding:48px"><h1>${title}</h1><p>Servida em 127.0.0.1 e aberta pelo runner num run real.</p><p>Caminho: ${path}</p></body></html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  },
});
process.once('exit', () => pageServer.stop(true));

try {
  let runnerBin = process.env.VERIFY_RUNNER_BIN;
  if (!runnerBin) {
    runnerBin = join(mkdtempSync(join(tmpdir(), 'ay-verify-')), 'runner');
    log('compilando o runner');
    const built = spawnSync('go', ['build', '-o', runnerBin, '.'], {
      cwd: join(root, 'runner'),
      stdio: 'inherit',
    });
    if (built.status !== 0) throw new Error('go build falhou');
  }

  log('subindo a pilha do E2E');
  start('stack', ['bun', 'e2e/stack.ts']);
  await waitFor(`${WEB}/login`, 180_000);

  log('subindo o runner com o CLI falso');
  start('runner', [runnerBin], {
    RUNNER_TOKEN: 'e2e-runner-token',
    RUNNER_URL: 'ws://localhost:3000/api/runner',
    CLAUDE_BIN: join(root, 'e2e/browser/fake-claude.ts'),
    RUNNER_DEV_BROWSER_LOOPBACK: '1',
    FAKE_CLAUDE_URL: `http://127.0.0.1:${PAGE_PORT}/`,
    FAKE_CLAUDE_URL2: `http://127.0.0.1:${PAGE_PORT}/outra`,
    FAKE_CLAUDE_HOLD_SEC: '180',
    ...(process.env.RUNNER_PLAYWRIGHT_BROWSERS_PATH
      ? {
          PLAYWRIGHT_BROWSERS_PATH: process.env.RUNNER_PLAYWRIGHT_BROWSERS_PATH,
        }
      : {}),
  });

  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: WEB,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('E-mail').fill('dev@agents.yard');
  await page
    .getByLabel('Senha')
    .fill(process.env.E2E_PASSWORD ?? 'e2e-password-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(/\/channels\//);

  const me = await (await page.request.get('/api/me')).json();
  const orgId = me.orgs[0].id as string;
  const listed = await (
    await page.request.get(`/api/orgs/${orgId}/agents`)
  ).json();
  const agents = (listed.agents ?? listed) as Array<{
    id: string;
    handle: string;
  }>;
  const yardie = agents.find((a) => a.handle === 'yardie');
  if (!yardie) throw new Error('Yardie não encontrado');

  // O runner precisa estar online antes de ligar o navegador e pedir a tarefa.
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          `/api/orgs/${orgId}/agents/${yardie.id}/browser-desktop`,
        );
        const body = await res.json();
        return Boolean(body.runner?.online && body.runner?.browser?.installed);
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  const patched = await page.request.patch(
    `/api/orgs/${orgId}/agents/${yardie.id}/browser-desktop`,
    { data: { browserEnabled: true }, headers: { origin: WEB } },
  );
  if (!patched.ok())
    throw new Error(`PATCH browser-desktop: ${patched.status()}`);

  log('pedindo a tarefa no canal');
  await page
    .getByRole('combobox', { name: 'Mensagem' })
    .fill('@yardie abra a página de verificação');
  await page.getByRole('button', { name: 'Enviar' }).click();

  const approve = page.getByRole('button', { name: 'Aprovar' }).last();
  await approve.waitFor({ timeout: 60_000 });
  await page.screenshot({ path: join(out, '01-aprovacao.png') });
  await approve.click();

  log('A2: imagem, abas e barra de endereço no painel Tela');
  const tabs = page.getByRole('tablist', { name: 'Abas' });
  await expect(
    tabs.getByText('Página de verificação', { exact: false }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(tabs.getByText('Segunda aba', { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  const address = page.getByRole('textbox', { name: 'Endereço' }).first();
  await expect(address).toHaveValue(/127\.0\.0\.1:\d+\/outra/);
  await expect(address).not.toBeEditable();
  await page.waitForTimeout(1500); // um frame novo depois da segunda aba
  await page.screenshot({ path: join(out, '02-painel-tela.png') });

  log('A3: assumir controle e tela cheia');
  await page.getByRole('button', { name: 'Assumir controle' }).click();
  await expect(page.getByText('Você controla')).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole('textbox', { name: 'Endereço' }).first(),
  ).toBeEditable();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, '03-controle.png') });
  const expand = page.getByRole('button', { name: 'Ampliar tela' });
  if (await expand.isVisible()) await expand.click();
  await expect(
    page.getByRole('button', { name: 'Minimizar tela' }),
  ).toBeVisible();
  await expect(
    page.getByRole('tablist', { name: 'Abas' }).last(),
  ).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, '04-tela-cheia.png') });

  await page.getByRole('button', { name: 'Devolver ao agente' }).click();
  await browser.close();
  log(`ok: capturas em ${out}`);
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
