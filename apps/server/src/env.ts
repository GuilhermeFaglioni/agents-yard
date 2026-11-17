import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  RUNNER_TOKEN: z.string().min(1).optional(),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  SEED_PASSWORD: z.string().min(1).optional(),
});

export const parseEnv = (input: Record<string, unknown>) =>
  envSchema.parse(input);
export const env = parseEnv(Bun.env);
