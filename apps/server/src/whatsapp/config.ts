import {
  createLocalWhatsappMediaStore,
  createWhatsmiauProvider,
  createWhisperCppTranscriber,
  DEFAULT_WHATSAPP_SEND_LIMITS,
  type WhatsappSendLimits,
} from '@agents-yard/engine';
import type { WhatsappRouteDeps } from './routes';

/**
 * R3: liga o WhatsApp só com `WHATSMIAU_URL` e `WHATSMIAU_API_KEY`. O webhook usa
 * `WHATSAPP_WEBHOOK_BASE_URL` (no compose, `http://server:3000`) ou cai no endereço do servidor.
 */
export function whatsappDepsFromEnv(input: {
  WHATSMIAU_URL?: string | undefined;
  WHATSMIAU_API_KEY?: string | undefined;
  WHATSAPP_WEBHOOK_BASE_URL?: string | undefined;
  WHATSAPP_SEND_PER_MINUTE?: string | undefined;
  WHATSAPP_SEND_PER_DAY?: string | undefined;
  WHATSAPP_MEDIA_DIR?: string | undefined;
  WHISPER_MODEL?: string | undefined;
  WHISPER_BIN?: string | undefined;
  WHISPER_LANGUAGE?: string | undefined;
  FFMPEG_BIN?: string | undefined;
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
      limits: whatsappLimitsFromEnv(input),
      // GUI-56 (R2, R3): arquivos num volume local; transcrição só com um modelo do whisper.cpp.
      media: createLocalWhatsappMediaStore(
        input.WHATSAPP_MEDIA_DIR || './data/whatsapp-media',
      ),
      transcriber: input.WHISPER_MODEL
        ? createWhisperCppTranscriber({
            model: input.WHISPER_MODEL,
            ...(input.WHISPER_BIN ? { bin: input.WHISPER_BIN } : {}),
            ...(input.FFMPEG_BIN ? { ffmpeg: input.FFMPEG_BIN } : {}),
            ...(input.WHISPER_LANGUAGE
              ? { language: input.WHISPER_LANGUAGE }
              : {}),
          })
        : null,
    },
    warning: null,
  };
}

/** GUI-54 (R3): limites de envio; valor ausente ou inválido cai no padrão (6 por minuto, 200 por dia). */
export function whatsappLimitsFromEnv(input: {
  WHATSAPP_SEND_PER_MINUTE?: string | undefined;
  WHATSAPP_SEND_PER_DAY?: string | undefined;
}): WhatsappSendLimits {
  const read = (value: string | undefined, fallback: number, max: number) => {
    const n = Number(value);
    return value && Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
  };
  return {
    perMinute: read(
      input.WHATSAPP_SEND_PER_MINUTE,
      DEFAULT_WHATSAPP_SEND_LIMITS.perMinute,
      60,
    ),
    perDay: read(
      input.WHATSAPP_SEND_PER_DAY,
      DEFAULT_WHATSAPP_SEND_LIMITS.perDay,
      5000,
    ),
  };
}
