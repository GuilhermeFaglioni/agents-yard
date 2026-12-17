import { describe, expect, it } from 'bun:test';
import { buildConfig } from './config';

const ports = { api: 41000, web: 41001 };
type Reporters = Array<readonly [string, Record<string, unknown>?]>;
const names = (config: ReturnType<typeof buildConfig>) =>
  (config.projects ?? []).map((p) => p.name);

describe('config do Playwright', () => {
  it('A7: baseURL e webServer usam as portas resolvidas e as passam para a pilha', () => {
    const config = buildConfig({ env: {}, ports });
    expect(config.use?.baseURL).toBe('http://localhost:41001');
    const server = config.webServer as {
      url: string;
      env: Record<string, string>;
    };
    expect(server.url).toBe('http://localhost:41001/login');
    expect(server.env).toMatchObject({
      E2E_API_PORT: '41000',
      E2E_WEB_PORT: '41001',
      E2E_RUNNER: '1',
    });
    expect(
      buildConfig({ env: { E2E_RUNNER: '0' }, ports }).webServer,
    ).toMatchObject({ env: { E2E_RUNNER: '0' } });
  });

  it('A7: guarda captura e trace só em falha', () => {
    const config = buildConfig({ env: {}, ports });
    expect(config.use?.screenshot).toBe('only-on-failure');
    expect(config.use?.trace).toBe('retain-on-failure');
    expect(config.outputDir).toBe('./test-results');
  });

  it('A7: no CI publica relatório HTML e anotações do GitHub; fora do CI, lista e HTML sem abrir', () => {
    const ci = buildConfig({ env: { CI: 'true' }, ports })
      .reporter as unknown as Reporters;
    expect(ci.map(([name]) => name)).toEqual(['github', 'list', 'html']);
    expect(ci[2]?.[1]).toMatchObject({
      open: 'never',
      outputFolder: './playwright-report',
    });
    const local = buildConfig({ env: {}, ports })
      .reporter as unknown as Reporters;
    expect(local.map(([name]) => name)).toEqual(['list', 'html']);
    expect(local[1]?.[1]).toMatchObject({ open: 'never' });
  });

  it('A7: o projeto visual só entra com E2E_VISUAL=1 e a suíte funcional nunca roda as capturas', () => {
    expect(names(buildConfig({ env: {}, ports }))).toEqual([
      'setup',
      'login',
      'app',
    ]);
    const visual = buildConfig({ env: { E2E_VISUAL: '1' }, ports });
    expect(names(visual)).toEqual([
      'setup',
      'login',
      'app',
      'visual-desktop',
      'visual-celular',
    ]);
    const app = visual.projects?.find((p) => p.name === 'app');
    expect(app?.testDir ?? './tests').toBe('./tests');
    for (const name of ['visual-desktop', 'visual-celular']) {
      const project = visual.projects?.find((p) => p.name === name);
      expect(project?.testDir).toBe('./visual');
      expect(project?.dependencies).toEqual(['setup']);
    }
    expect(
      visual.projects?.find((p) => p.name === 'visual-celular')?.use?.isMobile,
    ).toBe(true);
    expect(visual.snapshotPathTemplate).toBe(
      '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
    );
  });
});
