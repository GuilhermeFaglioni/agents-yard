import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { Hono } from 'hono';

export type SetupRouteDeps = {
  db: Db;
  setupCode?: string;
  runnerToken?: string;
  baseURL?: string;
  secret?: string;
  trustedOrigins: string[];
};

function errorResponse(
  c: { json: (body: unknown, status: number) => Response },
  status: number,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message } }, status);
}

export function createSetupRoutes(deps: SetupRouteDeps) {
  const routes = new Hono();

  routes.get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (!deps.setupCode) return c.json({ pending: false });
    const [member] = await deps.db
      .select({ id: schema.members.id })
      .from(schema.members)
      .limit(1);
    return c.json({ pending: !member });
  });

  routes.post('/', (c) => {
    if (!deps.setupCode)
      return errorResponse(
        c,
        409,
        'already_done',
        'O cadastro inicial já foi concluído.',
      );
    return errorResponse(
      c,
      403,
      'invalid_code',
      'O código de instalação é inválido.',
    );
  });

  return routes;
}
