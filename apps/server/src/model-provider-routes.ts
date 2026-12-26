/** Provedores de IA da organização (docs/specs/passo-15/02-provedores-de-ia.md): membro lê, dono altera. */
import type { Db } from '@agents-yard/db';
import {
  createModelProvider,
  deleteModelProvider,
  listModelProviders,
  loadModelSettings,
  MODEL_PROVIDER_KINDS,
  TeamError,
  testModelProvider,
  updateModelProvider,
  updateModelSettings,
} from '@agents-yard/engine';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { createAuth } from './auth';

type AppAuth = ReturnType<typeof createAuth>;

export type ModelRouteDeps = {
  /** Provedor da camada de decisão que vem das variáveis de ambiente; `null` = só regras. */
  decisionFromEnv?: string | null;
  fetch?: typeof fetch;
};

const text = (max: number) => z.string().trim().max(max);
const fields = {
  key: text(4096).optional(),
  baseUrl: text(500).nullable().optional(),
  model: text(200).nullable().optional(),
};
const createInput = z
  .object({
    name: text(80).min(1),
    kind: z.enum(MODEL_PROVIDER_KINDS),
    ...fields,
  })
  .strict();
const patchInput = z
  .object({ name: text(80).min(1).optional(), ...fields })
  .strict();
const testInput = z
  .object({
    id: z.string().min(1).optional(),
    kind: z.enum(MODEL_PROVIDER_KINDS).optional(),
    decision: z.boolean().optional(),
    ...fields,
  })
  .strict();
const settingsInput = z
  .object({
    agentProviderId: z.string().min(1).nullable().optional(),
    decision: z
      .object({
        mode: z.enum(['env', 'rules', 'provider']).optional(),
        providerId: z.string().min(1).nullable().optional(),
        model: text(200).nullable().optional(),
        minConfidence: z.number().min(0).max(1).optional(),
        timeoutMs: z.number().int().min(500).max(60_000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

type Session = NonNullable<Awaited<ReturnType<AppAuth['api']['getSession']>>>;
type Env = {
  Bindings: { requestIP?: string };
  Variables: { session: Session };
};

export function registerModelProviderRoutes(
  app: Hono<Env>,
  {
    db,
    requireOrg,
    requireOwner,
    decisionFromEnv = null,
    fetch,
  }: ModelRouteDeps & {
    db: Db;
    requireOrg: (orgId: string, userId: string) => Promise<unknown>;
    requireOwner: (orgId: string, userId: string) => Promise<unknown>;
  },
) {
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new TeamError(400, 'invalid_body', 'Invalid model provider');
    return parsed.data;
  };

  app.get('/api/orgs/:orgId/model-providers', async (c) => {
    const { orgId } = c.req.param();
    await requireOrg(orgId, c.get('session').user.id);
    const [providers, settings] = await Promise.all([
      listModelProviders(db, orgId),
      loadModelSettings(db, orgId),
    ]);
    return c.json({ providers, settings, decisionFromEnv });
  });
  app.post('/api/orgs/:orgId/model-providers', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, createInput);
    return c.json(
      { provider: await createModelProvider(db, orgId, input) },
      201,
    );
  });
  app.post('/api/orgs/:orgId/model-providers/test', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, testInput);
    return c.json({
      result: await testModelProvider(db, orgId, input, { fetch }),
    });
  });
  app.patch('/api/orgs/:orgId/model-providers/:id', async (c) => {
    const { orgId, id } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, patchInput);
    return c.json({
      provider: await updateModelProvider(db, orgId, id, input),
    });
  });
  app.delete('/api/orgs/:orgId/model-providers/:id', async (c) => {
    const { orgId, id } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    await deleteModelProvider(db, orgId, id);
    return c.json({ ok: true });
  });
  app.patch('/api/orgs/:orgId/model-settings', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, settingsInput);
    return c.json({ settings: await updateModelSettings(db, orgId, input) });
  });
}
