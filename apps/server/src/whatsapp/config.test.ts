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

// WhatsApp · fatia 2 · R3 (GUI-54): limites de envio por ambiente.
it('R3: limites vêm do ambiente e valores inválidos caem no padrão', async () => {
  const { whatsappLimitsFromEnv } = await import('./config');
  expect(whatsappLimitsFromEnv({})).toEqual({ perMinute: 6, perDay: 200 });
  expect(
    whatsappLimitsFromEnv({
      WHATSAPP_SEND_PER_MINUTE: '3',
      WHATSAPP_SEND_PER_DAY: '50',
    }),
  ).toEqual({ perMinute: 3, perDay: 50 });
  expect(
    whatsappLimitsFromEnv({
      WHATSAPP_SEND_PER_MINUTE: '0',
      WHATSAPP_SEND_PER_DAY: 'muitos',
    }),
  ).toEqual({ perMinute: 6, perDay: 200 });
});

// WhatsApp · fatia 4 · R2, R3 (GUI-56): disco dos arquivos sempre; transcrição só com modelo.
it('R3: sem WHISPER_MODEL não há transcritor; com ele, whisper.cpp local', async () => {
  const { whatsappDepsFromEnv } = await import('./config');
  const base = {
    WHATSMIAU_URL: 'http://w',
    WHATSMIAU_API_KEY: 'k',
    BETTER_AUTH_URL: 'http://s',
  };
  const off = whatsappDepsFromEnv(base).deps;
  expect(off?.media).toBeDefined();
  expect(off?.transcriber).toBeNull();
  const on = whatsappDepsFromEnv({
    ...base,
    WHISPER_MODEL: '/models/ggml-small.bin',
  }).deps;
  expect(on?.transcriber?.id).toBe('whisper.cpp:ggml-small.bin');
});
