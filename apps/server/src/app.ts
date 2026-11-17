import { Hono } from 'hono';
import type { Db } from '@agents-yard/db';
import type { createAuth } from './auth';

type Auth = ReturnType<typeof createAuth>;

export function createApp({
  db: _db,
  auth,
  engine: _engine,
}: {
  db: Db;
  auth: Auth;
  engine: {
    postMessage: (input: never) => Promise<never>;
    loadMessage: (id: string) => Promise<never>;
    loadRun: (id: string) => Promise<never>;
  };
}) {
  const app = new Hono();
  app.onError((error, c) => {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
    if (code === 'ValidationError')
      return c.json({ error: { code: 'invalid_body', message: error.message } }, 400);
    if (code === 'NotFound')
      return c.json({ error: { code: 'not_found', message: error.message } }, 404);
    if (code === 'Forbidden')
      return c.json({ error: { code: 'not_member', message: error.message } }, 403);
    return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500);
  });
  app.get('/api/health', (c) => c.json({ status: 'ok' }));
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health' || c.req.path.startsWith('/api/auth/')) return next();
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session)
      return c.json({ error: { code: 'unauthorized', message: 'Authentication required' } }, 401);
    c.set('session', session);
    return next();
  });
  app.get('/api/me', async (c) => {
    const session = c.get('session') as Awaited<ReturnType<Auth['api']['getSession']>>;
    return c.json({ user: { id: session?.user.id, name: session?.user.name, email: session?.user.email }, orgs: [] });
  });
  return app;
}
