import { expect, it } from 'bun:test';
import { parseEnv } from './env';

it('R10: runner token and seed password are optional while worker concurrency defaults to four', () => {
  const parsed = parseEnv({
    DATABASE_URL: 'postgres://user:pass@localhost:5432/yard',
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  });
  expect(parsed.WORKER_CONCURRENCY).toBe(4);
  expect(parsed.RUNNER_TOKEN).toBeUndefined();
  expect(parsed.SEED_PASSWORD).toBeUndefined();
});
