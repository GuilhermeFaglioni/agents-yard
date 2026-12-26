import { z } from 'zod';

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  RUNNER_TOKEN: z.string().min(1).optional(),
  SETUP_CODE: z.preprocess(
    emptyToUndefined,
    z.string().min(24).optional(),
  ),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  SEED_PASSWORD: z.string().min(1).optional(),
  DATA_DIR: z.string().min(1).default('./data'),
  EVIDENCE_DIR: z.string().min(1).optional(),
  // Notificações push (spec passo-12/16): sem as três, o push fica desligado.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  PUSH_EXTRA_HOSTS: z.string().optional(),
  // WhatsApp local (GUI-50): sem WHATSMIAU_URL as rotas respondem `unconfigured`.
  // O compose passa vazio quando o WhatsApp está desligado; vazio vale como ausente.
  WHATSMIAU_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  WHATSMIAU_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  WHATSAPP_WEBHOOK_BASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().optional(),
  ),
  // GUI-54: limites de envio (por minuto e por dia).
  WHATSAPP_SEND_PER_MINUTE: z.preprocess(
    emptyToUndefined,
    z.string().optional(),
  ),
  WHATSAPP_SEND_PER_DAY: z.preprocess(emptyToUndefined, z.string().optional()),
  WHATSAPP_MEDIA_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  WHISPER_MODEL: z.preprocess(emptyToUndefined, z.string().optional()),
  WHISPER_BIN: z.preprocess(emptyToUndefined, z.string().optional()),
  WHISPER_LANGUAGE: z.preprocess(emptyToUndefined, z.string().optional()),
  FFMPEG_BIN: z.preprocess(emptyToUndefined, z.string().optional()),
});

export const parseEnv = (input: Record<string, unknown>) => {
  const parsed = envSchema.parse(input);
  return {
    ...parsed,
    EVIDENCE_DIR: parsed.EVIDENCE_DIR ?? `${parsed.DATA_DIR}/evidence`,
  };
};
export const env = parseEnv(Bun.env);

/**
 * Origens que a API aceita (Better Auth e checagem de `Origin`). `http://localhost:5173` continua por
 * compatibilidade com o `bun run dev`; `WEB_ORIGIN` acrescenta o web em outra porta ou domínio (E2E, self-host).
 */
export function trustedOriginsFor(input: {
  BETTER_AUTH_URL: string;
  WEB_ORIGIN?: string | undefined;
}) {
  const origins = [input.BETTER_AUTH_URL, 'http://localhost:5173'];
  const web = input.WEB_ORIGIN?.trim();
  if (web) {
    try {
      origins.push(new URL(web).origin);
    } catch {
      console.warn(`WEB_ORIGIN inválida, ignorada: ${web}`);
    }
  }
  return [...new Set(origins)];
}
