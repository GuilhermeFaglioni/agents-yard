import { schema } from '@agents-yard/db';
import type { Db } from '@agents-yard/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';

export async function createTestSession(db: Db) {
  const auth = betterAuth({
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: { enabled: true },
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: { enabled: false },
  });
  const result = await auth.api.signUpEmail({
    body: { name: 'Test Member', email: `user-${crypto.randomUUID()}@example.com`, password: 'correct horse battery staple' },
  });
  if (!result.token) throw new Error('Better Auth did not create a session');
  return { user: result.user, cookie: `better-auth.session_token=${result.token}` };
}
