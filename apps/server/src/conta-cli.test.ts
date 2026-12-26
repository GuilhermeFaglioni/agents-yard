import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
import { createAuth } from './auth';
import { linkCadastro, linkSenha } from './conta-cli';

const secret = 'test-secret-that-is-at-least-32-characters-long';
const baseURL = 'http://localhost:3000';
const setupCode = 'install-code-0123456789abcdef01234567';

async function signUp(
  db: Awaited<ReturnType<typeof createTestDb>>,
  email: string,
) {
  const auth = createAuth({
    db,
    secret,
    baseURL,
    trustedOrigins: [baseURL],
    rateLimit: false,
    disableSignUp: false,
  });
  const response = await auth.handler(
    new Request(`${baseURL}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseURL },
      body: JSON.stringify({
        name: 'Dona',
        email,
        password: 'senha-anterior-segura',
      }),
    }),
  );
  if (!response.ok) throw new Error('test user signup failed');
  const payload = (await response.json()) as { user: { id: string } };
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';', 1)[0])
    .join('; ');
  return { auth, userId: payload.user.id, cookie };
}

it('A8: link de senha dura uma hora, funciona uma vez e revoga sessões', async () => {
  const db = await createTestDb();
  try {
    const { auth, cookie } = await signUp(db, 'unica@example.com');
    const secondSession = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseURL },
        body: JSON.stringify({
          email: 'unica@example.com',
          password: 'senha-anterior-segura',
        }),
      }),
    );
    const secondCookie = secondSession.headers
      .getSetCookie()
      .map((value) => value.split(';', 1)[0])
      .join('; ');

    const generated = await linkSenha({
      db,
      secret,
      baseURL,
      trustedOrigins: [baseURL],
    });
    expect(generated.exitCode).toBe(0);
    expect(generated.output).toStartWith(`${baseURL}/reset-password#code=`);
    const token = generated.output.slice(
      generated.output.indexOf('#code=') + 6,
    );
    const [verification] = await db
      .select()
      .from(schema.verification)
      .where(eq(schema.verification.identifier, `reset-password:${token}`));
    expect(verification).toBeDefined();
    const remainingMs = (verification?.expiresAt.getTime() ?? 0) - Date.now();
    expect(remainingMs).toBeGreaterThan(59 * 60 * 1000);
    expect(remainingMs).toBeLessThanOrEqual(60 * 60 * 1000);

    const reset = await auth.handler(
      new Request(`${baseURL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseURL },
        body: JSON.stringify({
          token,
          newPassword: 'senha-nova-segura-para-teste',
        }),
      }),
    );
    expect(reset.status).toBe(200);
    expect(
      await auth.api.getSession({ headers: new Headers({ cookie }) }),
    ).toBeNull();
    expect(
      await auth.api.getSession({
        headers: new Headers({ cookie: secondCookie }),
      }),
    ).toBeNull();

    const reused = await auth.handler(
      new Request(`${baseURL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseURL },
        body: JSON.stringify({
          token,
          newPassword: 'outra-senha-segura-para-teste',
        }),
      }),
    );
    expect(reused.status).toBe(400);

    const unknown = await linkSenha({
      db,
      secret,
      baseURL,
      trustedOrigins: [baseURL],
      email: 'inexistente@example.com',
    });
    expect(unknown.exitCode).toBe(1);
  } finally {
    await db.$client.close();
  }
});

it('A8: link-senha sem e-mail lista as várias pessoas', async () => {
  const db = await createTestDb();
  try {
    await signUp(db, 'uma@example.com');
    await signUp(db, 'duas@example.com');
    const result = await linkSenha({
      db,
      secret,
      baseURL,
      trustedOrigins: [baseURL],
    });
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('uma@example.com');
    expect(result.output).toContain('duas@example.com');
  } finally {
    await db.$client.close();
  }
});

it('A8: link-cadastro só existe enquanto não há membro', async () => {
  const db = await createTestDb();
  try {
    const pending = await linkCadastro({ db, baseURL, setupCode });
    expect(pending.exitCode).toBe(0);
    expect(pending.output).toBe(`${baseURL}/setup#code=${setupCode}`);

    const { userId } = await signUp(db, 'dona@example.com');
    const orgId = newId();
    await db.insert(schema.organizations).values({
      id: orgId,
      name: 'Agents Yard',
      slug: 'yard',
    });
    await db.insert(schema.members).values({
      id: newId(),
      orgId,
      userId,
      role: 'owner',
    });
    const complete = await linkCadastro({ db, baseURL, setupCode });
    expect(complete.exitCode).toBe(1);
  } finally {
    await db.$client.close();
  }
});
