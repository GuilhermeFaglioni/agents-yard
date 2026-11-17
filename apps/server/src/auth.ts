import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';

export function createAuth({
  db,
  secret,
  baseURL,
  trustedOrigins,
  rateLimit = true,
}: {
  db: Db;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  rateLimit?: boolean;
}) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    secret,
    baseURL,
    trustedOrigins,
    rateLimit: { enabled: rateLimit },
  });
}
