import { expect, it } from 'bun:test';

const originalDatabaseUrl = Bun.env.DATABASE_URL;
const originalSecret = Bun.env.BETTER_AUTH_SECRET;
Bun.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/yard';
Bun.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters-long';
const { parseEnv, trustedOriginsFor } = await import('./env');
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

it('R3: SETUP_CODE vazio fica ausente e exige pelo menos 24 caracteres', () => {
  const base = {
    DATABASE_URL: 'postgres://user:pass@localhost:5432/yard',
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  };
  expect(parseEnv({ ...base, SETUP_CODE: '' }).SETUP_CODE).toBeUndefined();
  expect(parseEnv({ ...base, SETUP_CODE: 'x'.repeat(24) }).SETUP_CODE).toBe(
    'x'.repeat(24),
  );
  expect(() => parseEnv({ ...base, SETUP_CODE: 'x'.repeat(23) })).toThrow();
});

it('A3: WEB_ORIGIN entra nas origens confiáveis, sem repetir, com BETTER_AUTH_URL e localhost:5173', () => {
  expect(
    trustedOriginsFor({
      BETTER_AUTH_URL: 'http://localhost:41000',
      WEB_ORIGIN: 'http://localhost:41001',
    }),
  ).toEqual([
    'http://localhost:41000',
    'http://localhost:5173',
    'http://localhost:41001',
  ]);
  expect(
    trustedOriginsFor({
      BETTER_AUTH_URL: 'http://localhost:3000',
      WEB_ORIGIN: 'http://localhost:5173/',
    }),
  ).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  expect(
    trustedOriginsFor({ BETTER_AUTH_URL: 'http://localhost:3000' }),
  ).toEqual(['http://localhost:3000', 'http://localhost:5173']);
});

it('WhatsApp R3: vazio vindo do compose vale como ausente e não derruba o boot', () => {
  const parsed = parseEnv({
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    WHATSMIAU_URL: '',
    WHATSMIAU_API_KEY: '',
    WHATSAPP_WEBHOOK_BASE_URL: 'http://server:3000',
  });
  expect(parsed.WHATSMIAU_URL).toBeUndefined();
  expect(parsed.WHATSMIAU_API_KEY).toBeUndefined();
  expect(parsed.WHATSAPP_WEBHOOK_BASE_URL).toBe('http://server:3000');
});
