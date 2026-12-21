import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { shouldRunE2E } from '../maybe-run';

const root = resolve(import.meta.dir, '../..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

type Step = {
  name?: string;
  run?: string;
  uses?: string;
  if?: string;
  with?: Record<string, string>;
  'continue-on-error'?: boolean;
};
type Job = {
  steps: Step[];
  services?: Record<string, { image: string }>;
  env?: Record<string, string>;
  needs?: string | string[];
};
const workflow = Bun.YAML.parse(
  readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8'),
) as { on: Record<string, unknown>; jobs: Record<string, Job> };
const runs = (job: Job) => job.steps.map((s) => s.run ?? '').join('\n');

describe('scripts da raiz', () => {
  it('A8: lint e format incluem e2e', () => {
    expect(pkg.scripts.lint?.split(' ')).toContain('e2e');
    expect(pkg.scripts.format?.split(' ')).toContain('e2e');
  });

  it('A8: test roda os unitários do E2E e a suíte Playwright só com E2E=1', () => {
    expect(pkg.scripts.test).toContain('bun test ./e2e/lib');
    expect(pkg.scripts.test).toContain('bun e2e/maybe-run.ts');
    expect(pkg.scripts['test:e2e']).toBe('bun run e2e');
    expect(pkg.scripts.e2e).not.toContain('--trace off');
    expect(pkg.scripts.typecheck).toContain('tsc -p e2e');
    expect(shouldRunE2E({ E2E: '1' })).toBe(true);
    expect(shouldRunE2E({})).toBe(false);
    expect(shouldRunE2E({ E2E: '0' })).toBe(false);
    expect(shouldRunE2E({ E2E: 'true' })).toBe(false);
  });
});

describe('workflow do CI', () => {
  it('A8: roda em push e pull request', () => {
    expect(Object.keys(workflow.on)).toEqual(
      expect.arrayContaining(['push', 'pull_request', 'workflow_dispatch']),
    );
  });

  it('A8: check roda o lint completo (bloqueante desde a GUI-41), typecheck e testes unitários', () => {
    const check = workflow.jobs.check as Job;
    const text = runs(check);
    expect(text).toContain('bun install --frozen-lockfile');
    const lint = check.steps.find((s) => s.run === 'bun run lint');
    expect(lint).toBeDefined();
    expect(lint?.['continue-on-error']).toBeUndefined();
    expect(text).toContain('bun run typecheck');
    expect(text).toContain('bun run test');
    expect(
      check.steps.some((s) => s.uses?.startsWith('actions/setup-go')),
    ).toBe(true);
  });

  it('A8: e2e sobe Postgres, instala o Chromium e anexa relatório, traces e capturas em falha', () => {
    const e2e = workflow.jobs.e2e as Job;
    expect(e2e.services?.postgres?.image).toMatch(/postgres|pg\d+/);
    expect(e2e.env?.E2E_DATABASE_URL).toMatch(/^postgres:\/\//);
    const text = runs(e2e);
    expect(text).toContain('bunx playwright install --with-deps chromium');
    expect(text).toContain('bun run e2e');
    const upload = e2e.steps.find((s) =>
      s.uses?.startsWith('actions/upload-artifact'),
    );
    expect(upload?.if).toContain('failure()');
    expect(upload?.with?.path).toContain('e2e/playwright-report');
    expect(upload?.with?.path).toContain('e2e/test-results');
  });
});
