import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';

type SendResetPassword = NonNullable<
  NonNullable<BetterAuthOptions['emailAndPassword']>['sendResetPassword']
>;

export function createAuth({
  db,
  secret,
  baseURL,
  trustedOrigins,
  rateLimit = true,
  disableSignUp = true,
  sendResetPassword,
}: {
  db: Db;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  rateLimit?: boolean;
  disableSignUp?: boolean;
  /** Só o CLI local configura este callback para capturar o token; o servidor não envia e-mail. */
  sendResetPassword?: SendResetPassword;
}) {
  return betterAuth({
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      ...(sendResetPassword ? { sendResetPassword } : {}),
    },
    secret,
    baseURL,
    trustedOrigins,
    rateLimit: { enabled: rateLimit },
  });
}
