import { type Db, newId, schema } from '@agents-yard/db';
import {
  desktopReady,
  type MachineCapabilities,
  type ScreenEvent,
  type ScreenService,
} from '@agents-yard/engine';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Hono } from 'hono';
import { parse as parseDomain } from 'tldts';
import { z } from 'zod';
import type { ScreenRelay } from './screen/relay';
import { ScreenRelayError } from './screen/relay';

/** Rotas do passo 10 (navegador e desktop). Ver `docs/specs/passo-10/03-back.md` R7–R9. */

export type ScreenRouteDeps = {
  service: ScreenService;
  relay: ScreenRelay;
  hub: {
    sendToMachine(machineId: string, frame: Record<string, unknown>): unknown;
    isOnline(machineId: string): boolean;
    deleteBrowserProfile(
      machineId: string,
      agentId: string,
    ): Promise<{ ok: boolean; code?: string }>;
  };
  gateway: {
    denyScreenApprovals(
      orgId: string,
      runId: string,
      reason: string,
    ): Promise<unknown>;
    resolveHelp(input: {
      orgId: string;
      runId: string;
      outcome: 'resolved' | 'cancelled';
    }): Promise<unknown>;
  };
  cancelRun?: (runId: string) => Promise<unknown>;
  /** Runner off-line ao excluir o agente: guarda o pedido para o runner consumir ao reconectar. */
  rememberProfileDeletion?: (
    orgId: string,
    machineId: string,
    agentId: string,
  ) => Promise<void>;
  publish?: (event: {
    type: 'screen.event';
    orgId: string;
    event: ScreenEvent;
  }) => Promise<void> | void;
};

type Kit = {
  db: Db;
  requireOrg(
    orgId: string,
    userId: string,
  ): Promise<{ id: string; role: string }>;
  requireAgentManager(
    orgId: string,
    userId: string,
    agentId: string,
  ): Promise<{ id: string; role: string }>;
  requireOwner(
    orgId: string,
    userId: string,
  ): Promise<{ id: string; role: string }>;
  HttpError: new (status: number, code: string, message: string) => Error;
  publishTeamEvent(event: {
    type: 'agent.updated';
    orgId: string;
    agentId: string;
  }): Promise<void>;
};

const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const BUNDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
const DESKTOP_APPROVAL_TOOLS = ['desktop_session', 'desktop_dangerous'];

export function normalizeDomain(raw: string): string | null {
  const typed = raw.trim();
  // Esquema, porta, caminho, usuário, IPv6 e controles nunca entram.
  if (!typed || typed.length > 253 || /[\s\p{Cc}\p{Cf}/:?#@\\[\]]/u.test(typed))
    return null;
  let domain: string;
  try {
    domain = new URL(`http://${typed}`).hostname.toLowerCase(); // IDN vira punycode
  } catch {
    return null;
  }
  if (!domain || domain.length > 253 || !DOMAIN_RE.test(domain)) return null;
  // Sufixos públicos (com, co.uk, github.io…) nunca entram: a lista liberaria a internet inteira.
  const parsed = parseDomain(domain, { allowPrivateDomains: true });
  if (parsed.isIp || !parsed.domain || !parsed.publicSuffix) return null;
  return domain;
}

export function registerScreenRoutes(
  // biome-ignore lint/suspicious/noExplicitAny: o app real carrega Variables próprias
  app: Hono<any>,
  kit: Kit,
  deps: ScreenRouteDeps,
) {
  const { db, HttpError } = kit;
  const { service, relay, hub, gateway } = deps;
  const resetInFlight = new Set<string>();
  const publish = async (event: ScreenEvent) => {
    try {
      await deps.publish?.({ type: 'screen.event', orgId: event.orgId, event });
    } catch {
      /* melhor-esforço */
    }
  };

  const agentOr404 = async (orgId: string, agentId: string) => {
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.id, agentId),
          eq(schema.agents.orgId, orgId),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!agent) throw new HttpError(404, 'agent_not_found', 'Agent not found');
    return agent;
  };
  const machineOf = async (orgId: string, machineId: string | null) => {
    if (machineId) {
      const [machine] = await db
        .select()
        .from(schema.machines)
        .where(
          and(
            eq(schema.machines.id, machineId),
            eq(schema.machines.orgId, orgId),
          ),
        );
      return machine ?? null;
    }
    const [machine] = await db
      .select()
      .from(schema.machines)
      .where(eq(schema.machines.orgId, orgId))
      .orderBy(asc(schema.machines.createdAt), asc(schema.machines.id));
    return machine ?? null;
  };
  const runnerView = (machine: typeof schema.machines.$inferSelect | null) => {
    const caps = (machine?.capabilities ?? null) as MachineCapabilities | null;
    return {
      online: machine ? hub.isOnline(machine.id) : false,
      browser: {
        installed: caps?.browser?.installed ?? false,
        ...(caps?.browser?.version ? { version: caps.browser.version } : {}),
      },
      desktop: {
        platform: caps?.desktop?.platform ?? 'unknown',
        supported: caps?.desktop?.supported ?? false,
        ...(caps?.desktop?.hostApp ? { hostApp: caps.desktop.hostApp } : {}),
        accessibility: caps?.desktop?.accessibility ?? 'unknown',
        screenRecording: caps?.desktop?.screenRecording ?? 'unknown',
      },
    };
  };
  const settingsBody = async (orgId: string, agentId: string) => {
    const agent = await agentOr404(orgId, agentId);
    const [domains, apps, active, machine] = await Promise.all([
      db
        .select({
          domain: schema.agentBrowserDomains.domain,
          freeActions: schema.agentBrowserDomains.freeActions,
        })
        .from(schema.agentBrowserDomains)
        .where(eq(schema.agentBrowserDomains.agentId, agentId))
        .orderBy(asc(schema.agentBrowserDomains.domain)),
      db
        .select({
          bundleId: schema.agentDesktopApps.bundleId,
          name: schema.agentDesktopApps.name,
        })
        .from(schema.agentDesktopApps)
        .where(eq(schema.agentDesktopApps.agentId, agentId))
        .orderBy(asc(schema.agentDesktopApps.bundleId)),
      db
        .select()
        .from(schema.screenSessions)
        .where(
          and(
            eq(schema.screenSessions.agentId, agentId),
            isNull(schema.screenSessions.endedAt),
          ),
        ),
      machineOf(orgId, agent.machineId),
    ]);
    return {
      settings: {
        browserEnabled: agent.browserEnabled,
        desktopEnabled: agent.desktopEnabled,
        browserProfileResetAt:
          agent.browserProfileResetAt?.toISOString() ?? null,
      },
      domains,
      apps,
      runner: runnerView(machine),
      activeSessions: active.map((s) => ({
        kind: s.kind,
        sessionId: s.id,
        runId: s.runId,
        ...(s.expiresAt ? { expiresAt: s.expiresAt.toISOString() } : {}),
      })),
    };
  };

  const ownerOf = async (
    c: { get(key: 'session'): { user: { id: string } } },
    orgId: string,
  ) => kit.requireOwner(orgId, c.get('session').user.id);
  const managerOf = async (
    c: { get(key: 'session'): { user: { id: string } } },
    orgId: string,
    agentId: string,
  ) => kit.requireAgentManager(orgId, c.get('session').user.id, agentId);

  app.get('/api/orgs/:orgId/agents/:agentId/browser-desktop', async (c) => {
    const { orgId, agentId } = c.req.param();
    await kit.requireOrg(orgId, c.get('session').user.id);
    return c.json(await settingsBody(orgId, agentId));
  });

  app.patch('/api/orgs/:orgId/agents/:agentId/browser-desktop', async (c) => {
    const { orgId, agentId } = c.req.param();
    await managerOf(c, orgId, c.req.param('agentId'));
    const body = z
      .object({
        browserEnabled: z.boolean().optional(),
        desktopEnabled: z.boolean().optional(),
      })
      .strict()
      .refine((v) => Object.keys(v).length > 0)
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid settings');
    const agent = await agentOr404(orgId, agentId);
    const machine = await machineOf(orgId, agent.machineId);
    const warnings: string[] = [];
    if (body.data.desktopEnabled === true) {
      const caps = (machine?.capabilities ??
        null) as MachineCapabilities | null;
      if (
        caps?.desktop &&
        (caps.desktop.platform !== 'darwin' || caps.desktop.supported === false)
      )
        throw new HttpError(
          400,
          'desktop_unsupported_platform',
          'Desktop control is only available on macOS',
        );
      if (!desktopReady(caps)) warnings.push('desktop_permissions_missing');
    }
    await db
      .update(schema.agents)
      .set(body.data)
      .where(
        and(eq(schema.agents.id, agentId), eq(schema.agents.orgId, orgId)),
      );
    const kinds: Array<'browser' | 'desktop'> = [];
    if (body.data.browserEnabled === false && agent.browserEnabled)
      kinds.push('browser');
    if (body.data.desktopEnabled === false && agent.desktopEnabled)
      kinds.push('desktop');
    if (kinds.length) {
      // O aviso ao runner (`screen.stop`) e o relay saem do `onEnded` do serviço, uma vez só.
      await service.endAgentSessions(orgId, agentId, kinds, 'disabled');
      if (kinds.includes('desktop')) {
        const pending = await db
          .select({ runId: schema.approvals.runId })
          .from(schema.approvals)
          .where(
            and(
              eq(schema.approvals.orgId, orgId),
              eq(schema.approvals.agentId, agentId),
              eq(schema.approvals.status, 'pending'),
              inArray(schema.approvals.toolName, DESKTOP_APPROVAL_TOOLS),
            ),
          );
        for (const runId of new Set(pending.map((p) => p.runId)))
          await gateway.denyScreenApprovals(orgId, runId, 'disabled');
      }
    }
    await kit.publishTeamEvent({ type: 'agent.updated', orgId, agentId });
    return c.json({
      ...(await settingsBody(orgId, agentId)),
      ...(warnings.length ? { warnings } : {}),
    });
  });

  app.put(
    '/api/orgs/:orgId/agents/:agentId/browser-desktop/browser-domains',
    async (c) => {
      const { orgId, agentId } = c.req.param();
      await managerOf(c, orgId, c.req.param('agentId'));
      const body = z
        .object({
          domains: z
            .array(
              z
                .object({
                  domain: z.string().max(300),
                  freeActions: z.boolean().optional(),
                })
                .strict(),
            )
            .max(100),
        })
        .strict()
        .safeParse(await c.req.json().catch(() => null));
      if (!body.success)
        throw new HttpError(400, 'invalid_body', 'Invalid domains');
      await agentOr404(orgId, agentId);
      const seen = new Set<string>();
      const rows: Array<{ domain: string; freeActions: boolean }> = [];
      for (const entry of body.data.domains) {
        const domain = normalizeDomain(entry.domain);
        if (!domain)
          throw new HttpError(
            400,
            'invalid_domain',
            'Invalid or public-suffix domain',
          );
        if (seen.has(domain))
          throw new HttpError(400, 'invalid_body', 'Duplicate domain');
        seen.add(domain);
        rows.push({ domain, freeActions: entry.freeActions ?? false });
      }
      await db.transaction(async (tx) => {
        await tx
          .delete(schema.agentBrowserDomains)
          .where(eq(schema.agentBrowserDomains.agentId, agentId));
        if (rows.length)
          await tx
            .insert(schema.agentBrowserDomains)
            .values(
              rows.map((row) => ({ id: newId(), orgId, agentId, ...row })),
            );
      });
      await kit.publishTeamEvent({ type: 'agent.updated', orgId, agentId });
      return c.json({ domains: rows });
    },
  );

  app.put(
    '/api/orgs/:orgId/agents/:agentId/browser-desktop/desktop-apps',
    async (c) => {
      const { orgId, agentId } = c.req.param();
      await managerOf(c, orgId, c.req.param('agentId'));
      const body = z
        .object({
          apps: z
            .array(
              z
                .object({
                  bundleId: z.string().regex(BUNDLE_RE),
                  name: z.string().trim().min(1).max(100),
                })
                .strict(),
            )
            .max(50),
        })
        .strict()
        .safeParse(await c.req.json().catch(() => null));
      if (!body.success)
        throw new HttpError(400, 'invalid_body', 'Invalid apps');
      await agentOr404(orgId, agentId);
      if (
        new Set(body.data.apps.map((a) => a.bundleId)).size !==
        body.data.apps.length
      )
        throw new HttpError(400, 'invalid_body', 'Duplicate app');
      await db.transaction(async (tx) => {
        await tx
          .delete(schema.agentDesktopApps)
          .where(eq(schema.agentDesktopApps.agentId, agentId));
        if (body.data.apps.length)
          await tx.insert(schema.agentDesktopApps).values(
            body.data.apps.map((app) => ({
              id: newId(),
              orgId,
              agentId,
              ...app,
            })),
          );
      });
      await kit.publishTeamEvent({ type: 'agent.updated', orgId, agentId });
      return c.json({ apps: body.data.apps });
    },
  );

  app.post(
    '/api/orgs/:orgId/agents/:agentId/browser-desktop/browser-profile/reset',
    async (c) => {
      const { orgId, agentId } = c.req.param();
      await managerOf(c, orgId, c.req.param('agentId'));
      const agent = await agentOr404(orgId, agentId);
      const [active] = await db
        .select({ id: schema.screenSessions.id })
        .from(schema.screenSessions)
        .where(
          and(
            eq(schema.screenSessions.agentId, agentId),
            eq(schema.screenSessions.kind, 'browser'),
            isNull(schema.screenSessions.endedAt),
          ),
        );
      if (active)
        throw new HttpError(
          409,
          'browser_session_active',
          'A browser session is active',
        );
      const machine = await machineOf(orgId, agent.machineId);
      if (!machine || !hub.isOnline(machine.id))
        throw new HttpError(409, 'runner_offline', 'The runner is offline');
      if (resetInFlight.has(agentId))
        throw new HttpError(
          409,
          'reset_in_progress',
          'A reset is already in progress',
        );
      resetInFlight.add(agentId);
      void hub
        .deleteBrowserProfile(machine.id, agentId)
        .then(async (result) => {
          if (result.ok)
            await db
              .update(schema.agents)
              .set({ browserProfileResetAt: new Date() })
              .where(eq(schema.agents.id, agentId));
          // A UI mostra o resultado (inclusive a recusa `session_active` do runner).
          await publish({
            type: 'browser.profile.reset',
            orgId,
            agentId,
            ok: result.ok,
            ...(result.code ? { code: result.code } : {}),
          });
        })
        .catch(() => {})
        .finally(() => resetInFlight.delete(agentId));
      return c.json({ ok: true }, 202);
    },
  );

  app.get('/api/orgs/:orgId/machines/:machineId/permissions', async (c) => {
    const { orgId, machineId } = c.req.param();
    await kit.requireOrg(orgId, c.get('session').user.id);
    const machine = await machineOf(orgId, machineId);
    if (!machine || machine.id !== machineId)
      throw new HttpError(404, 'not_found', 'Machine not found');
    return c.json({ machineId, ...runnerView(machine) });
  });
  app.post(
    '/api/orgs/:orgId/machines/:machineId/permissions/recheck',
    async (c) => {
      const { orgId, machineId } = c.req.param();
      await ownerOf(c, orgId);
      const machine = await machineOf(orgId, machineId);
      if (!machine || machine.id !== machineId)
        throw new HttpError(404, 'not_found', 'Machine not found');
      if (!hub.isOnline(machineId))
        throw new HttpError(409, 'runner_offline', 'Runner is offline');
      if (!hub.sendToMachine(machineId, { type: 'capabilities.refresh' }))
        throw new HttpError(409, 'runner_offline', 'Runner is offline');
      return c.json({ machineId, refreshing: true }, 202);
    },
  );

  const runAccess = async (orgId: string, runId: string, userId: string) => {
    const member = await kit.requireOrg(orgId, userId);
    const roles = await service.viewerRoles(orgId, runId, member.id);
    if (!roles.exists)
      throw new HttpError(404, 'screen_not_found', 'Run not found');
    if (!roles.canSee)
      throw new HttpError(
        403,
        'screen_forbidden',
        'No access to this conversation',
      );
    return { member, roles };
  };

  app.get('/api/orgs/:orgId/runs/:runId/screen', async (c) => {
    const { orgId, runId } = c.req.param();
    const { member, roles } = await runAccess(
      orgId,
      runId,
      c.get('session').user.id,
    );
    const sessions = await service.listActive(orgId, runId);
    const [help] = await db
      .select()
      .from(schema.runHumanHelp)
      .where(
        and(
          eq(schema.runHumanHelp.runId, runId),
          eq(schema.runHumanHelp.status, 'pending'),
        ),
      );
    const visible = sessions.filter(
      (s) =>
        s.kind === 'browser' ||
        roles.isOwner ||
        roles.isStarter ||
        relay.controllerOf(s.id) === member.id,
    );
    const names = new Map<string, string>();
    for (const s of visible) {
      const controller = relay.controllerOf(s.id);
      if (!controller || names.has(controller)) continue;
      const [row] = await db
        .select({ name: schema.user.name })
        .from(schema.members)
        .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
        .where(eq(schema.members.id, controller));
      names.set(controller, row?.name ?? '');
    }
    return c.json({
      canControl: roles.isOwner || roles.isStarter,
      sessions: visible.map((s) => {
        const controller = relay.controllerOf(s.id);
        return {
          kind: s.kind,
          sessionId: s.id,
          controlledBy: controller
            ? { memberId: controller, name: names.get(controller) ?? '' }
            : null,
          helpRequested: help
            ? { motivo: help.motivo, at: help.requestedAt.toISOString() }
            : null,
          ...(s.expiresAt ? { expiresAt: s.expiresAt.toISOString() } : {}),
        };
      }),
    });
  });

  app.get('/api/orgs/:orgId/runs/:runId/evidence/:evidenceId', async (c) => {
    const { orgId, runId, evidenceId } = c.req.param();
    const { member } = await runAccess(orgId, runId, c.get('session').user.id);
    const desktop = (await service.listActive(orgId, runId)).find(
      (s) => s.kind === 'desktop',
    );
    const result = await service.getEvidence({
      orgId,
      runId,
      evidenceId,
      memberId: member.id,
      controllerMemberId: desktop ? relay.controllerOf(desktop.id) : null,
    });
    if (!result)
      throw new HttpError(404, 'screen_not_found', 'Evidence not found');
    if (result.hidden) return c.json({ hidden: true, kind: result.kind });
    const bytes = await service.readEvidence(result.path);
    // Só serve o que de fato é JPEG (FF D8 FF), nunca conteúdo adivinhado pelo navegador.
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
      throw new HttpError(404, 'screen_not_found', 'Evidence not found');
    return new Response(bytes as BodyInit, {
      headers: {
        'content-type': result.mime,
        'cache-control': 'private, max-age=60',
        'x-content-type-options': 'nosniff',
      },
    });
  });

  const relayError = (error: unknown): never => {
    if (error instanceof ScreenRelayError) {
      const status =
        error.code === 'not_owner_or_starter'
          ? 403
          : error.code === 'screen_control_taken'
            ? 409
            : error.code === 'screen_runner_unavailable'
              ? 503
              : error.code === 'screen_not_found'
                ? 404
                : 400;
      throw new HttpError(status, error.code, error.code);
    }
    throw error;
  };

  app.post('/api/orgs/:orgId/runs/:runId/screen/control', async (c) => {
    const { orgId, runId } = c.req.param();
    const { member } = await runAccess(orgId, runId, c.get('session').user.id);
    const body = z
      .object({
        sessionId: z.string().min(1),
        action: z.enum(['take', 'release']),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid control request');
    try {
      if (body.data.action === 'take')
        await relay.take({
          orgId,
          runId,
          sessionId: body.data.sessionId,
          memberId: member.id,
        });
      else {
        await relay.release({
          orgId,
          runId,
          sessionId: body.data.sessionId,
          memberId: member.id,
        });
        await gateway.resolveHelp({ orgId, runId, outcome: 'resolved' });
      }
    } catch (error) {
      relayError(error);
    }
    return c.json({
      ok: true,
      controlledBy: relay.controllerOf(body.data.sessionId),
    });
  });

  app.post('/api/orgs/:orgId/runs/:runId/screen/stop', async (c) => {
    const { orgId, runId } = c.req.param();
    const { roles } = await runAccess(orgId, runId, c.get('session').user.id);
    if (!roles.isOwner && !roles.isStarter)
      throw new HttpError(
        403,
        'not_owner_or_starter',
        'Only the owner or the starter can stop',
      );
    const body = z
      .object({ sessionId: z.string().min(1) })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid stop request');
    const session = (await service.listActive(orgId, runId)).find(
      (s) => s.id === body.data.sessionId,
    );
    if (!session)
      throw new HttpError(404, 'screen_not_found', 'Session not found');
    const member = await kit.requireOrg(orgId, c.get('session').user.id);
    // `screen.stop` sai do `onEnded` do serviço (uma única vez).
    const ended = await service.endSession({
      orgId,
      sessionId: session.id,
      reason: 'stopped_by_user',
      stoppedByMemberId: member.id,
    });
    relay.sessionEnded(runId, session.kind as 'browser' | 'desktop');
    await gateway.denyScreenApprovals(orgId, runId, 'stopped_by_user');
    await deps.cancelRun?.(runId);
    return c.json({ ok: true, ended: Boolean(ended) });
  });
}
