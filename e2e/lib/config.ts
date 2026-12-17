/**
 * Config da suíte E2E (spec docs/specs/passo-12/17-e2e-ci.md, R5). Caminhos relativos valem a partir de
 * `e2e/playwright.config.ts`, que só chama `buildConfig` com o ambiente e as portas resolvidas.
 */
import { devices, type PlaywrightTestConfig } from '@playwright/test';
import type { Ports } from './ports';

type Env = Record<string, string | undefined>;

export function buildConfig({
  env,
  ports,
}: {
  env: Env;
  ports: Ports;
}): PlaywrightTestConfig {
  const webURL = `http://localhost:${ports.web}`;
  const ci = Boolean(env.CI);
  const html = [
    'html',
    { open: 'never', outputFolder: './playwright-report' },
  ] as const;
  const signedIn = { storageState: 'e2e/.tmp/auth.json' };
  const visual = env.E2E_VISUAL === '1';
  return {
    testDir: './tests',
    outputDir: './test-results',
    // Uma referência por projeto (desktop/celular) e nome de captura; o tema entra no nome. Só Linux (CI).
    snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
    timeout: 60_000,
    expect: {
      timeout: 10_000,
      toHaveScreenshot: { animations: 'disabled', maxDiffPixelRatio: 0.01 },
    },
    // Um worker só: todos os testes compartilham o mesmo banco.
    fullyParallel: false,
    workers: 1,
    retries: 0,
    forbidOnly: ci,
    reporter: ci ? [['github'], ['list'], html] : [['list'], html],
    // O Better Auth limita o login (poucas tentativas por janela): entra uma vez no `setup` e reaproveita a sessão.
    projects: [
      { name: 'setup', testMatch: /auth\.setup\.ts/ },
      { name: 'login', testMatch: /login\.spec\.ts/, dependencies: ['setup'] },
      {
        name: 'app',
        testIgnore: [/login\.spec\.ts/, /auth\.setup\.ts/],
        dependencies: ['setup'],
        use: signedIn,
      },
      ...(visual
        ? [
            {
              name: 'visual-desktop',
              testDir: './visual',
              dependencies: ['setup'],
              use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1280, height: 800 },
              },
            },
            {
              name: 'visual-celular',
              testDir: './visual',
              dependencies: ['setup'],
              use: { ...devices['Pixel 7'] },
            },
          ]
        : []),
    ],
    use: {
      baseURL: webURL,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      trace: 'retain-on-failure',
      screenshot: 'only-on-failure',
      // Por padrão usa o Chromium do Playwright; E2E_CHROMIUM_PATH aponta para outro executável.
      launchOptions: env.E2E_CHROMIUM_PATH
        ? { executablePath: env.E2E_CHROMIUM_PATH }
        : {},
    },
    webServer: {
      command: 'bun e2e/stack.ts',
      cwd: '..',
      url: `${webURL}/login`,
      env: {
        E2E_API_PORT: String(ports.api),
        E2E_WEB_PORT: String(ports.web),
        E2E_RUNNER: env.E2E_RUNNER === '0' ? '0' : '1',
      },
      timeout: 240_000,
      // Por padrão nunca reaproveita (um servidor antigo apontaria para outro banco); E2E_REUSE_STACK=1 é para iterar com a pilha já de pé.
      reuseExistingServer: env.E2E_REUSE_STACK === '1',
      // SIGTERM para o stack.ts apagar o Postgres temporário (o padrão é SIGKILL).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  };
}
