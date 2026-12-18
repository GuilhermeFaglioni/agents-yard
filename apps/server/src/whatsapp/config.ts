import { createWhatsmiauProvider } from '@agents-yard/engine';
import type { WhatsappRouteDeps } from './routes';

/**
 * R3: liga o WhatsApp só com `WHATSMIAU_URL` e `WHATSMIAU_API_KEY`. O webhook usa
 * `WHATSAPP_WEBHOOK_BASE_URL` (no compose, `http://server:3000`) ou cai no endereço do servidor.
 */
export function whatsappDepsFromEnv(input: {
  WHATSMIAU_URL?: string | undefined;
  WHATSMIAU_API_KEY?: string | undefined;
  WHATSAPP_WEBHOOK_BASE_URL?: string | undefined;
  BETTER_AUTH_URL: string;
}): { deps: WhatsappRouteDeps | undefined; warning: string | null } {
  if (!input.WHATSMIAU_URL) return { deps: undefined, warning: null };
  if (!input.WHATSMIAU_API_KEY)
    return {
      deps: undefined,
      warning:
        'WhatsApp disabled: WHATSMIAU_URL is set but WHATSMIAU_API_KEY is missing.',
    };
  return {
    deps: {
      provider: createWhatsmiauProvider({
        baseUrl: input.WHATSMIAU_URL,
        apiKey: input.WHATSMIAU_API_KEY,
      }),
      webhookBaseUrl: input.WHATSAPP_WEBHOOK_BASE_URL ?? input.BETTER_AUTH_URL,
    },
    warning: null,
  };
}
