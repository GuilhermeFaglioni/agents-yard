import { afterEach, describe, expect, it } from 'bun:test';
import { createTestDb } from '@agents-yard/db/testing';
import { newId, schema } from '@agents-yard/db';
import { createAuth } from './auth';
import { createApp } from './app';
import { createTestSession } from './test-auth';

const databases: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.$client.close();
});

async function fixture() {
  const db = await createTestDb();
  databases.push(db);
  const options = {
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  };
  const auth = createAuth(options);
  const app = createApp({ db, auth, engine: {} as never });
  return { db, auth, app };
}

describe('server API', () => {
  it('A1: health is public and API routes require a Better Auth session', async () => {
    const { app } = await fixture();
    expect((await app.request('/api/health')).status).toBe(200);
    const response = await app.request('/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: 'unauthorized', message: 'Authentication required' },
    });
  });

  it('A2: organization and channel membership have distinct authorization results', async () => {
    const { db, app } = await fixture();
    const session = await createTestSession(db);
    const orgId = newId(); const otherOrgId = newId(); const channelId = newId(); const otherChannelId = newId(); const memberId = newId();
    await db.insert(schema.organizations).values([{ id: orgId, name: 'Org', slug: `org-${orgId}` }, { id: otherOrgId, name: 'Other', slug: `org-${otherOrgId}` }]);
    await db.insert(schema.members).values({ id: memberId, orgId, userId: session.user.id, role: 'member' });
    await db.insert(schema.channels).values([{ id: channelId, orgId, name: 'private' }, { id: otherChannelId, orgId: otherOrgId, name: 'elsewhere' }]);
    const headers = { cookie: session.cookie };
    expect((await app.request(`/api/orgs/${otherOrgId}/channels`, { headers })).status).toBe(403);
    expect((await app.request(`/api/orgs/${orgId}/channels/${otherChannelId}/messages`, { headers })).status).toBe(404);
    expect((await app.request(`/api/orgs/${orgId}/channels/${channelId}/messages`, { headers })).status).toBe(403);
  });
});
