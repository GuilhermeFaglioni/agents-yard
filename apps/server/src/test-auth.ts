import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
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
  const response = await auth.handler(
    new Request('http://localhost:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        name: 'Test Member',
        email: `user-${crypto.randomUUID()}@example.com`,
        password: 'correct horse battery staple',
      }),
    }),
  );
  if (!response.ok)
    throw new Error(
      `Better Auth signup failed: ${response.status} ${await response.text()}`,
    );
  const payload = (await response.json()) as { user: { id: string } };
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
  if (!cookie) throw new Error('Better Auth did not create a session cookie');
  return { user: payload.user, cookie };
}
