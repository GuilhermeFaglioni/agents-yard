import { createHash, timingSafeEqual } from 'node:crypto';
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

  const hasMembers = async () => {
    const [member] = await deps.db
      .select({ id: schema.members.id })
      .from(schema.members)
      .limit(1);
    return Boolean(member);
  };

  routes.get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (!deps.setupCode) return c.json({ pending: false });
    return c.json({ pending: !(await hasMembers()) });
  });

  routes.post('/', async (c) => {
    if (!deps.setupCode)
      return errorResponse(
        c,
        409,
        'already_done',
        'O cadastro inicial já foi concluído.',
      );
    if (await hasMembers())
      return errorResponse(
        c,
        409,
        'already_done',
        'O cadastro inicial já foi concluído.',
      );
    const body = await c.req.json().catch(() => null);
    const code =
      typeof body === 'object' && body !== null && 'code' in body
        ? body.code
        : undefined;
    const expectedHash = createHash('sha256').update(deps.setupCode).digest();
    const receivedHash = createHash('sha256')
      .update(typeof code === 'string' ? code : '')
      .digest();
    if (!timingSafeEqual(expectedHash, receivedHash))
      return errorResponse(
        c,
        403,
        'invalid_code',
        'O código de instalação é inválido.',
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
