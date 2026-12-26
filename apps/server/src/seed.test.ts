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

it('R2: seed torna Yardie bot do workspace e aplica modelo e esforço configurados', async () => {
  const db = await createTestDb();
  const previousModel = process.env.SEED_AGENT_MODEL;
  const previousEffort = process.env.SEED_AGENT_EFFORT;
  process.env.SEED_AGENT_MODEL = 'claude-sonnet-5-5';
  process.env.SEED_AGENT_EFFORT = 'high';
  try {
    const workspace = await seedDevWorkspace({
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
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, workspace.agentId));
    expect(agent?.role).toBe('workspace_bot');
    expect(agent?.description).toBe(
      'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo',
    );
    expect(agent?.model).toBe('claude-sonnet-5-5');
    expect(agent?.effort).toBe('high');
  } finally {
    if (previousModel === undefined) delete process.env.SEED_AGENT_MODEL;
    else process.env.SEED_AGENT_MODEL = previousModel;
    if (previousEffort === undefined) delete process.env.SEED_AGENT_EFFORT;
    else process.env.SEED_AGENT_EFFORT = previousEffort;
    await db.$client.close();
  }
});

it('R2: esforço do Yardie usa low por padrão', async () => {
  const db = await createTestDb();
  const previousEffort = process.env.SEED_AGENT_EFFORT;
  delete process.env.SEED_AGENT_EFFORT;
  try {
    const workspace = await seedDevWorkspace({
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      password: 'a-long-test-password',
      log: () => {},
    });
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, workspace.agentId));
    expect(agent?.effort).toBe('low');
  } finally {
    if (previousEffort === undefined) delete process.env.SEED_AGENT_EFFORT;
    else process.env.SEED_AGENT_EFFORT = previousEffort;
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

it('seed cria a org com o fuso de SEED_TIMEZONE (padrão America/Sao_Paulo; inválido vira UTC)', async () => {
  const previous = process.env.SEED_TIMEZONE;
  const run = async () => {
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
      const [org] = await db.select().from(schema.organizations);
      return org?.timezone;
    } finally {
      await db.$client.close();
    }
  };
  try {
    delete process.env.SEED_TIMEZONE;
    expect(await run()).toBe('America/Sao_Paulo');
    process.env.SEED_TIMEZONE = 'Europe/Lisbon';
    expect(await run()).toBe('Europe/Lisbon');
    process.env.SEED_TIMEZONE = 'Nope/Nowhere';
    expect(await run()).toBe('UTC');
  } finally {
    if (previous === undefined) delete process.env.SEED_TIMEZONE;
    else process.env.SEED_TIMEZONE = previous;
  }
});

it('A2: SEED_EMAIL e SEED_NAME definem o login do dono', async () => {
  const db = await createTestDb();
  const previous = [process.env.SEED_EMAIL, process.env.SEED_NAME];
  process.env.SEED_EMAIL = 'dona@exemplo.com';
  process.env.SEED_NAME = 'Dona';
  try {
    await seedDevWorkspace({
      db,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      baseURL: 'http://localhost:3000',
      runnerToken: 'test-runner-token',
      password: 'a-long-test-password',
      log: () => {},
    });
    const users = await db.select().from(schema.user);
    expect(users.map(({ email, name }) => ({ email, name }))).toEqual([
      { email: 'dona@exemplo.com', name: 'Dona' },
    ]);
  } finally {
    for (const [i, key] of ['SEED_EMAIL', 'SEED_NAME'].entries()) {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }
    await db.$client.close();
  }
});
