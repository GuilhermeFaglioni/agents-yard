import { defineConfig } from '@playwright/test';

/** Suíte E2E: ver e2e/README.md. Um worker só, porque todos os testes compartilham o mesmo banco. */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  // O Better Auth limita o login (poucas tentativas por janela): entra uma vez no `setup` e reaproveita a sessão.
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'login',
      testMatch: /login\.spec\.ts/,
      dependencies: ['setup'],
    },
    {
      name: 'app',
      testIgnore: [/login\.spec\.ts/, /auth\.setup\.ts/],
      dependencies: ['setup'],
      use: { storageState: 'e2e/.tmp/auth.json' },
    },
  ],
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'pt-BR',
    trace: 'off',
    screenshot: 'only-on-failure',
    // Por padrão usa o Chromium do Playwright; E2E_CHROMIUM_PATH aponta para outro executável.
    launchOptions: process.env.E2E_CHROMIUM_PATH
      ? { executablePath: process.env.E2E_CHROMIUM_PATH }
      : {},
  },
  webServer: {
    command: 'bun e2e/stack.ts',
    cwd: '..',
    url: 'http://localhost:5173/login',
    timeout: 180_000,
    // Por padrão nunca reaproveita (um servidor antigo apontaria para outro banco); E2E_REUSE_STACK=1 é para iterar com a pilha já de pé.
    reuseExistingServer: process.env.E2E_REUSE_STACK === '1',
    // SIGTERM para o stack.ts apagar o Postgres temporário (o padrão é SIGKILL).
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
