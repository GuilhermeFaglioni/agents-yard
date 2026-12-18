import { expect, it } from 'bun:test';
import { whatsappDepsFromEnv } from './config';

it('R3: sem URL fica desligado; sem chave avisa; com as duas usa o whatsmiau', () => {
  expect(
    whatsappDepsFromEnv({ BETTER_AUTH_URL: 'http://localhost:3000' }),
  ).toEqual({ deps: undefined, warning: null });
  expect(
    whatsappDepsFromEnv({
      BETTER_AUTH_URL: 'http://x',
      WHATSMIAU_URL: 'http://whatsmiau:8081',
    }).warning,
  ).toContain('WHATSMIAU_API_KEY');
  const on = whatsappDepsFromEnv({
    BETTER_AUTH_URL: 'http://x',
    WHATSMIAU_URL: 'http://whatsmiau:8081',
    WHATSMIAU_API_KEY: 'k',
  });
  expect(on.deps?.provider.name).toBe('whatsmiau');
  expect(on.deps?.webhookBaseUrl).toBe('http://x');
  expect(
    whatsappDepsFromEnv({
      BETTER_AUTH_URL: 'http://x',
      WHATSMIAU_URL: 'http://w',
      WHATSMIAU_API_KEY: 'k',
      WHATSAPP_WEBHOOK_BASE_URL: 'http://server:3000',
    }).deps?.webhookBaseUrl,
  ).toBe('http://server:3000');
});
