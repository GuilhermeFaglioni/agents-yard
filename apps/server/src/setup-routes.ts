import { createHash, timingSafeEqual } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { isValidTimeZone, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { createAuth } from './auth';
import { createOwnerWorkspace } from './workspace';

export type SetupRouteDeps = {
  db: Db;
  setupCode?: string;
  runnerToken?: string;
  baseURL?: string;
  secret?: string;
  trustedOrigins: string[];
};

const setupInput = z
  .object({
    code: z.string(),
    name: z.string().trim().min(1),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    timezone: z.string().refine(isValidTimeZone).optional(),
  })
  .strict();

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
  let setupTail: Promise<void> = Promise.resolve();
  const serializeSetup = <T>(run: () => Promise<T>) => {
    const result = setupTail.then(run, run);
    setupTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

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

  routes.post('/', (c) =>
    serializeSetup(async () => {
    const origin = c.req.header('origin');
    const trustedOrigin = origin
      ? deps.trustedOrigins.some((allowed) => {
          try {
            return new URL(allowed).origin === new URL(origin).origin;
          } catch {
            return false;
          }
        })
      : false;
    if (!trustedOrigin)
      return errorResponse(
        c,
        403,
        'forbidden',
        'A origem desta solicitação não é confiável.',
      );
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
    const parsed = setupInput.safeParse(body);
    if (!parsed.success)
      return errorResponse(c, 422, 'invalid', 'Os dados informados são inválidos.');
    if (!deps.runnerToken)
      return errorResponse(
        c,
        503,
        'runner_token_missing',
        'A instalação ainda não está pronta para cadastrar a conta.',
      );
    if (!deps.baseURL || !deps.secret)
      return errorResponse(c, 500, 'setup_unavailable', 'Cadastro indisponível.');

    const auth = createAuth({
      db: deps.db,
      secret: deps.secret,
      baseURL: deps.baseURL,
      trustedOrigins: deps.trustedOrigins,
      rateLimit: false,
      disableSignUp: false,
    });
    const signup = await auth.handler(
      new Request(`${deps.baseURL}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: origin ?? '',
        },
        body: JSON.stringify({
          name: parsed.data.name,
          email: parsed.data.email,
          password: parsed.data.password,
        }),
      }),
    );
    if (!signup.ok)
      return errorResponse(c, 422, 'invalid', 'Os dados informados são inválidos.');
    const [user] = await deps.db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, parsed.data.email));
    if (!user)
      return errorResponse(c, 500, 'setup_failed', 'Não foi possível concluir o cadastro.');
    await createOwnerWorkspace({
      db: deps.db,
      ownerUserId: user.id,
      runnerToken: deps.runnerToken,
      ...(parsed.data.timezone ? { timezone: parsed.data.timezone } : {}),
    });
    for (const cookie of signup.headers.getSetCookie())
      c.header('Set-Cookie', cookie, { append: true });
    return c.json({ ok: true }, 201);
    }),
  );

  return routes;
}
