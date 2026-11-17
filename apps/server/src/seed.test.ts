import { expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { eq } from 'drizzle-orm';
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
  } finally {
    await db.$client.close();
  }
});
