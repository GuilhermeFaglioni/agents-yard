/** Provedores de IA da organização (docs/specs/passo-15/02-provedores-de-ia.md): membro lê, dono altera. */
import { type Db, schema } from '@agents-yard/db';
import {
  createModelProvider,
  deleteModelProvider,
  listModelProviders,
  loadModelSettings,
  MODEL_PROVIDER_KINDS,
  type ModelProviderLoginDTO,
  TeamError,
  testModelProvider,
  updateModelProvider,
  updateModelSettings,
} from '@agents-yard/engine';
import { and, eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { createAuth } from './auth';

type AppAuth = ReturnType<typeof createAuth>;

export type ModelRouteDeps = {
  /** Provedor da camada de decisão que vem das variáveis de ambiente; `null` = só regras. */
  decisionFromEnv?: string | null;
  fetch?: typeof fetch;
  providerHub?: ModelProviderLoginHub;
  publish?: (event: { type: 'models.updated'; orgId: string }) => Promise<void>;
};

type ProviderLoginResult =
  | { ok: true; login: ModelProviderLoginDTO }
  | {
      ok: false;
      code:
        | 'machine_offline'
        | 'codex_missing'
        | 'start_failed'
        | 'logout_failed';
    };

export type ModelProviderLoginHub = {
  isOnline(machineId: string): boolean;
  codexAvailable(machineId: string): boolean;
  getProviderLogin(
    machineId: string,
    providerId: string,
  ): ModelProviderLoginDTO | undefined;
  startProviderLogin(
    machineId: string,
    orgId: string,
    providerId: string,
  ): Promise<ProviderLoginResult>;
  cancelProviderLogin(
    machineId: string,
    orgId: string,
    providerId: string,
  ): Promise<ProviderLoginResult>;
  logoutProvider(
    machineId: string,
    orgId: string,
    providerId: string,
  ): Promise<ProviderLoginResult>;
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
    providerHub,
    publish,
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
  const publishUpdated = (orgId: string) =>
    publish?.({ type: 'models.updated', orgId });
  const providerAndMachine = async (
    orgId: string,
    providerId: string,
    machineId: string,
  ) => {
    const [provider] = await db
      .select({
        id: schema.modelProviders.id,
        kind: schema.modelProviders.kind,
      })
      .from(schema.modelProviders)
      .where(
        and(
          eq(schema.modelProviders.id, providerId),
          eq(schema.modelProviders.orgId, orgId),
        ),
      );
    if (!provider) throw new TeamError(404, 'not_found', 'Provider not found');
    if (provider.kind !== 'chatgpt_subscription')
      throw new TeamError(
        400,
        'invalid_provider',
        'Provider has no computer login',
      );
    const [machine] = await db
      .select({ id: schema.machines.id })
      .from(schema.machines)
      .where(
        and(
          eq(schema.machines.id, machineId),
          eq(schema.machines.orgId, orgId),
        ),
      );
    if (!machine) throw new TeamError(404, 'not_found', 'Computer not found');
  };
  const listForViewer = async (orgId: string, userId: string) => {
    const membership = (await requireOrg(orgId, userId)) as { role?: string };
    const owner = membership.role === 'owner';
    const providers = await listModelProviders(db, orgId);
    return providers.map((provider) => {
      if (provider.kind !== 'chatgpt_subscription' || !provider.logins)
        return provider;
      return {
        ...provider,
        logins: provider.logins.map((login) => {
          const live = providerHub?.getProviderLogin(
            login.machineId,
            provider.id,
          );
          const state = {
            ...login,
            online: providerHub?.isOnline(login.machineId) ?? false,
            codex: providerHub?.codexAvailable(login.machineId) ?? false,
            ...(live ? { status: live.status } : {}),
            ...(live
              ? {
                  email: live.email,
                  plan: live.plan,
                  message: live.message,
                }
              : {}),
          };
          return owner && live?.code ? { ...state, code: live.code } : state;
        }),
      };
    });
  };

  app.get('/api/orgs/:orgId/model-providers', async (c) => {
    const { orgId } = c.req.param();
    const [providers, settings] = await Promise.all([
      listForViewer(orgId, c.get('session').user.id),
      loadModelSettings(db, orgId),
    ]);
    return c.json({ providers, settings, decisionFromEnv });
  });
  app.post('/api/orgs/:orgId/model-providers', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, createInput);
    const provider = await createModelProvider(db, orgId, input);
    await publishUpdated(orgId);
    return c.json({ provider }, 201);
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
    const provider = await updateModelProvider(db, orgId, id, input);
    await publishUpdated(orgId);
    return c.json({ provider });
  });
  app.post(
    '/api/orgs/:orgId/model-providers/:id/logins/:machineId',
    async (c) => {
      const { orgId, id, machineId } = c.req.param();
      await requireOwner(orgId, c.get('session').user.id);
      await providerAndMachine(orgId, id, machineId);
      const result = providerHub
        ? await providerHub.startProviderLogin(machineId, orgId, id)
        : { ok: false as const, code: 'machine_offline' as const };
      if (!result.ok)
        throw new TeamError(
          409,
          result.code,
          result.code === 'machine_offline'
            ? 'Computer is offline'
            : result.code === 'codex_missing'
              ? 'Codex is not available on this computer'
              : 'Could not start provider login',
        );
      await publishUpdated(orgId);
      return c.json({ login: result.login });
    },
  );
  app.delete(
    '/api/orgs/:orgId/model-providers/:id/logins/:machineId/pending',
    async (c) => {
      const { orgId, id, machineId } = c.req.param();
      await requireOwner(orgId, c.get('session').user.id);
      await providerAndMachine(orgId, id, machineId);
      const result = providerHub
        ? await providerHub.cancelProviderLogin(machineId, orgId, id)
        : { ok: false as const, code: 'machine_offline' as const };
      if (!result.ok)
        throw new TeamError(
          409,
          result.code,
          'Could not cancel provider login',
        );
      await publishUpdated(orgId);
      return c.json({ login: result.login });
    },
  );
  app.delete(
    '/api/orgs/:orgId/model-providers/:id/logins/:machineId',
    async (c) => {
      const { orgId, id, machineId } = c.req.param();
      await requireOwner(orgId, c.get('session').user.id);
      await providerAndMachine(orgId, id, machineId);
      const [stored] = await db
        .select({ status: schema.modelProviderLogins.status })
        .from(schema.modelProviderLogins)
        .where(
          and(
            eq(schema.modelProviderLogins.providerId, id),
            eq(schema.modelProviderLogins.machineId, machineId),
            eq(schema.modelProviderLogins.orgId, orgId),
          ),
        );
      if (stored?.status === 'connected') {
        if (!providerHub?.isOnline(machineId))
          throw new TeamError(409, 'machine_offline', 'Computer is offline');
        const result = await providerHub.logoutProvider(machineId, orgId, id);
        if (!result.ok)
          throw new TeamError(
            409,
            result.code === 'machine_offline'
              ? 'machine_offline'
              : 'logout_failed',
            'Could not disconnect provider',
          );
      }
      await publishUpdated(orgId);
      return c.json({ ok: true });
    },
  );
  app.delete('/api/orgs/:orgId/model-providers/:id', async (c) => {
    const { orgId, id } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const [provider] = await db
      .select({
        id: schema.modelProviders.id,
        kind: schema.modelProviders.kind,
      })
      .from(schema.modelProviders)
      .where(
        and(
          eq(schema.modelProviders.id, id),
          eq(schema.modelProviders.orgId, orgId),
        ),
      );
    if (!provider) throw new TeamError(404, 'not_found', 'Provider not found');
    if (provider.kind === 'chatgpt_subscription') {
      if (providerHub) {
        const machines = await db
          .select({ id: schema.machines.id })
          .from(schema.machines)
          .where(eq(schema.machines.orgId, orgId));
        for (const machine of machines) {
          const result = await providerHub.cancelProviderLogin(
            machine.id,
            orgId,
            id,
          );
          if (!result.ok)
            throw new TeamError(
              409,
              result.code,
              'Could not cancel provider login',
            );
        }
      }
      const connected = await db
        .select({ machineId: schema.modelProviderLogins.machineId })
        .from(schema.modelProviderLogins)
        .where(
          and(
            eq(schema.modelProviderLogins.providerId, id),
            eq(schema.modelProviderLogins.orgId, orgId),
            eq(schema.modelProviderLogins.status, 'connected'),
          ),
        );
      for (const { machineId } of connected) {
        if (!providerHub?.isOnline(machineId))
          throw new TeamError(409, 'machine_offline', 'Computer is offline');
        const result = await providerHub.logoutProvider(machineId, orgId, id);
        if (!result.ok)
          throw new TeamError(
            409,
            result.code === 'machine_offline'
              ? 'machine_offline'
              : 'logout_failed',
            'Could not disconnect provider',
          );
      }
    }
    await deleteModelProvider(db, orgId, id);
    await publishUpdated(orgId);
    return c.json({ ok: true });
  });
  app.patch('/api/orgs/:orgId/model-settings', async (c) => {
    const { orgId } = c.req.param();
    await requireOwner(orgId, c.get('session').user.id);
    const input = await body(c, settingsInput);
    const settings = await updateModelSettings(db, orgId, input);
    await publishUpdated(orgId);
    return c.json({ settings });
  });
}
