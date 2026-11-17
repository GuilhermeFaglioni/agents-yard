import { expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
import { createAuth } from './auth';
import { seedDevWorkspace } from './seed';

it('A12: seeding twice creates one development user and workspace', async () => {
  const db = await createTestDb();
  try {
    await seedDevWorkspace({
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      password: 'a-long-test-password',
      log: () => {},
    });
    await seedDevWorkspace({
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      password: 'a-long-test-password',
      log: () => {},
    });
    const users = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, 'dev@agents.yard'));
    const orgs = await db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.slug, 'yard'));
    const channels = await db.select().from(schema.channels);
    const machines = await db.select().from(schema.machines);
    const agents = await db.select().from(schema.agents);
    expect(users).toHaveLength(1);
    expect(orgs).toHaveLength(1);
    expect(channels).toHaveLength(1);
    expect(machines).toHaveLength(1);
    expect(agents).toHaveLength(1);
    expect(agents[0]?.instructions).toContain('criar e editar arquivos');
    expect(agents[0]?.instructions).toContain('rodar comandos');
    expect(agents[0]?.instructions).toContain('ask_user');
  } finally {
    await db.$client.close();
  }
});

it('R9: o usuário semeado entra pelo login real (cadastro fechado)', async () => {
  const db = await createTestDb();
  try {
    const opts = {
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      password: 'a-long-test-password',
      log: () => {},
    };
    await seedDevWorkspace(opts);
    const auth = createAuth({
      db,
      secret: opts.secret,
      baseURL: opts.baseURL,
      trustedOrigins: [opts.baseURL],
      rateLimit: false,
    });
    const res = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: opts.baseURL,
        },
        body: JSON.stringify({
          email: 'dev@agents.yard',
          password: opts.password,
        }),
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    await db.$client.close();
  }
});

it('R9: rodar o seed com outra SEED_PASSWORD atualiza a senha de dev', async () => {
  const db = await createTestDb();
  try {
    const base = {
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      log: () => {},
    };
    await seedDevWorkspace({ ...base, password: 'senha-antiga-longa' });
    await seedDevWorkspace({ ...base, password: 'senha-nova-bem-longa' });
    const auth = createAuth({
      db,
      secret: base.secret,
      baseURL: base.baseURL,
      trustedOrigins: [base.baseURL],
      rateLimit: false,
    });
    const login = (password: string) =>
      auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: base.baseURL },
          body: JSON.stringify({ email: 'dev@agents.yard', password }),
        }),
      );
    expect((await login('senha-nova-bem-longa')).status).toBe(200);
    expect((await login('senha-antiga-longa')).status).toBe(401);
  } finally {
    await db.$client.close();
  }
});
