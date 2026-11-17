import { expect, it } from 'bun:test';

const originalDatabaseUrl = Bun.env.DATABASE_URL;
const originalSecret = Bun.env.BETTER_AUTH_SECRET;
Bun.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/yard';
Bun.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters-long';
const { parseEnv } = await import('./env');
if (originalDatabaseUrl === undefined) delete Bun.env.DATABASE_URL;
else Bun.env.DATABASE_URL = originalDatabaseUrl;
if (originalSecret === undefined) delete Bun.env.BETTER_AUTH_SECRET;
else Bun.env.BETTER_AUTH_SECRET = originalSecret;

it('R10: runner token and seed password are optional while worker concurrency defaults to four', () => {
  const parsed = parseEnv({
    DATABASE_URL: 'postgres://user:pass@localhost:5432/yard',
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  });
  expect(parsed.WORKER_CONCURRENCY).toBe(4);
  expect(parsed.RUNNER_TOKEN).toBeUndefined();
  expect(parsed.SEED_PASSWORD).toBeUndefined();
});
