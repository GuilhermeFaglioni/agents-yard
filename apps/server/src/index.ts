import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { db, newId, pool, schema } from '@agents-yard/db';
import {
  createEngine,
  createGraphileQueue,
  createScreenService,
  createToolGateway,
  GatewayError,
  graphileTaskList,
  inferenceLayerFromEnv,
} from '@agents-yard/engine';
import { embedderFromEnv } from '@agents-yard/providers';
import { and, eq, isNull } from 'drizzle-orm';
import { run, runMigrations } from 'graphile-worker';
import { createApp } from './app';
import { createAuth } from './auth';
import { env, trustedOriginsFor } from './env';
import { createMachineHub } from './machines/hub';
import { createRunnerBrain } from './machines/runner-brain';
import { dispatchMcpPermission } from './mcp-call';
import { createPushDispatcher } from './push/dispatcher';
import type { PushRouteDeps } from './push/routes';
import { parseVapidConfig, sendPush } from './push/webpush';
import { createBrowserRealtime } from './realtime/browser';
import {
  createEngineEvents,
  createPgEventBus,
  publishStepActivity,
  withTaskAgentActivity,
} from './realtime/events';
import { startServerRuntime } from './runtime';
import { createScreenRelay } from './screen/relay';
import { createScreenSink } from './screen/sink';
import { createServer } from './server';
import { whatsappDepsFromEnv, whatsappLimitsFromEnv } from './whatsapp/config';
import { startWhatsappWorker } from './whatsapp/worker';

const trustedOrigins = trustedOriginsFor({
  BETTER_AUTH_URL: env.BETTER_AUTH_URL,
  WEB_ORIGIN: Bun.env.WEB_ORIGIN,
});
const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins,
});
/** GUI-24 R3b: agente atribuído a uma tarefa, para publicar `agent.activity` em `task.updated`. */
const resolveTaskAgent = async (orgId: string, taskId: string) => {
  const [row] = await db
    .select({ agentId: schema.tasks.assigneeAgentId })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.orgId, orgId), eq(schema.tasks.id, taskId)));
  return row?.agentId ?? undefined;
};
const eventBus = withTaskAgentActivity(
  createPgEventBus(pool as never),
  resolveTaskAgent,
);
/** GUI-24: dono (org e agente) de uma run, para publicar `agent.activity` nos passos. */
const resolveRunOwner = async (runId: string) => {
  const [row] = await db
    .select({
      orgId: schema.agentRuns.orgId,
      agentId: schema.agentRuns.agentId,
    })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, runId));
  return row;
};
let realtime!: ReturnType<typeof createBrowserRealtime>;
let hub!: ReturnType<typeof createMachineHub>;
const queue = createGraphileQueue();
// Busca semântica (GUI-31): hash local por padrão; EMBEDDINGS_URL + EMBEDDINGS_MODEL ligam o endpoint HTTP.
const embedder = embedderFromEnv(Bun.env);
const gateway = createToolGateway({
  db,
  queue,
  embedder,
  whatsappLimits: whatsappLimitsFromEnv(env),
  endRunSessions: (orgId, runId, reason) =>
    screenService.endRunSessions(orgId, runId, reason),
  cleanupDevWorktree: async (orgId, teamId, rootTaskId) => {
    const result = await hub.gitWorktreeRemove(orgId, { teamId, rootTaskId });
    if (!result.ok)
      throw new Error(result.error?.message ?? 'Git worktree cleanup failed');
  },
  events: {
    publish: async (event) => {
      if (event.type === 'run.step') {
        await realtime.publishStep(event);
        await publishStepActivity(eventBus, event.step, resolveRunOwner);
        return;
      }
      if (event.type === 'approval.updated')
        return eventBus.publish({
          type: event.type,
          orgId: event.orgId,
          channelId: event.channelId,
          taskId: event.taskId,
          approvalId: event.approval.id,
        });
      if (event.type === 'question.updated')
        return eventBus.publish({
          type: event.type,
          orgId: event.orgId,
          channelId: event.channelId,
          taskId: event.taskId,
          questionId: event.question.id,
        });
      if (
        event.type === 'task.updated' ||
        event.type === 'task.event' ||
        event.type === 'task.overdue'
      )
        return eventBus.publish(event);
      if (event.type === 'routine.run') return eventBus.publish(event);
      if (event.type === 'channel.unread' || event.type === 'notification')
        return eventBus.publish(event);
      if (
        event.type === 'channel.created' ||
        event.type === 'message.created' ||
        event.type === 'conversation.updated'
      )
        return eventBus.publish(event);
      if (event.type === 'screen.event') {
        await eventBus.publish(event);
        if (event.event.type === 'browser.help.resolved') {
          const [agent] = await db
            .select({ machineId: schema.agents.machineId })
            .from(schema.agents)
            .where(eq(schema.agents.id, event.event.agentId));
          if (agent?.machineId)
            hub.sendToMachine(agent.machineId, {
              type: 'browser.help.resolved',
              runId: event.event.runId,
              outcome: event.event.outcome,
            });
        }
        return;
      }
      if (event.type === 'mcp_oauth.updated') return eventBus.publish(event);
      if (event.type === 'models.updated') return eventBus.publish(event);
      if (event.type === 'agent.rule.updated') return eventBus.publish(event);
      if (event.type === 'agent.goal.updated') return eventBus.publish(event);
      if (
        event.type === 'agent.updated' ||
        event.type === 'agent.budget_paused'
      )
        return eventBus.publish(event);
      await eventBus.publish({
        type: 'run.updated',
        orgId: event.orgId,
        channelId: event.channelId,
        runId: event.runId,
        ...(event.taskId ? { taskId: event.taskId } : {}),
      });
      const [run] = await db
        .select({ agentId: schema.agentRuns.agentId })
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, event.runId));
      if (run)
        await eventBus.publish({
          type: 'agent.activity',
          orgId: event.orgId,
          agentId: run.agentId,
        });
    },
  },
});
const evidenceDir = resolve(env.EVIDENCE_DIR);
const screenService = createScreenService({
  db,
  publish: (event) =>
    eventBus.publish({ type: 'screen.event', orgId: event.orgId, event }),
  denyApprovals: (orgId, runId, reason) =>
    gateway.denyScreenApprovals(orgId, runId, reason),
  evidence: {
    dir: evidenceDir,
    write: async (path, bytes) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    },
    read: async (path) => new Uint8Array(await readFile(path)),
    remove: async (path) => {
      await rm(path, { force: true });
    },
  },
  onEnded: (info) => {
    screenRelay.sessionEnded(info.runId, info.kind);
    const reason = (
      {
        expired: 'expired',
        run_ended: 'run_ended',
        stopped_by_user: 'stopped_by_user',
        disabled: 'disabled',
      } as Record<string, string>
    )[info.endReason];
    // Só as razões originadas no servidor vão ao runner; as do runner ele já conhece.
    if (reason)
      hub.sendToMachine(info.machineId, {
        type: 'screen.stop',
        runId: info.runId,
        sessionKind: info.kind,
        reason,
      });
  },
});
const screenRelay = createScreenRelay({
  sendToRunner: (machineId, frame) => hub.sendToMachine(machineId, frame),
  viewer: async (orgId, runId, memberId) => {
    const roles = await screenService.viewerRoles(orgId, runId, memberId);
    return {
      canSee: roles.canSee,
      isOwner: roles.isOwner,
      isStarter: roles.isStarter,
    };
  },
  findSession: async (orgId, runId, kind) => {
    const [row] = await db
      .select({
        sessionId: schema.screenSessions.id,
        machineId: schema.screenSessions.machineId,
      })
      .from(schema.screenSessions)
      .where(
        and(
          eq(schema.screenSessions.orgId, orgId),
          eq(schema.screenSessions.runId, runId),
          eq(schema.screenSessions.kind, kind),
          isNull(schema.screenSessions.endedAt),
        ),
      );
    return row ?? null;
  },
  publish: (event) =>
    eventBus.publish({ type: 'screen.event', orgId: event.orgId, event }),
  // Sigilo: o relay só registra metadados (nunca `text`/`key`).
  log: (name, meta) => console.warn(name, meta),
});
const screenSink = createScreenSink({
  db,
  service: screenService,
  relay: screenRelay,
  gateway,
  publish: (event) => eventBus.publish(event),
});
hub = createMachineHub({
  db,
  screen: screenSink,
  publishEvent: (event) => eventBus.publish(event),
  cliAuthorize: async (request, turn) => {
    const ctx = turn.turnCtx;
    const cli = turn.cliTools?.find((tool) => tool.id === request.cliToolId);
    if (
      !ctx ||
      !cli ||
      !/^[A-Za-z0-9_.+-]+$/.test(cli.command) ||
      request.argv.some((arg) => arg.includes('\0'))
    )
      return false;
    return gateway.authorizeCLI(ctx, {
      command: cli.command,
      argv: request.argv,
      workdir: request.cwd,
      home: request.home,
    });
  },
  mcpCall: async (call, turn, isActive) => {
    const ctx = turn.turnCtx;
    if (!ctx)
      return {
        type: 'mcp.result',
        id: call.id,
        ok: false,
        error: { code: 'forbidden', message: 'Turn context unavailable' },
      };
    try {
      const sessionSkillsRoot = turn.skills?.length
        ? (() => {
            const workdirParts = resolve(call.workdir).split(sep);
            const orgsIndex = workdirParts.lastIndexOf('orgs');
            const runnerHome =
              orgsIndex >= 0
                ? workdirParts.slice(0, orgsIndex).join(sep) || sep
                : resolve(call.home, '.agents-yard-runner');
            const sessionHash = createHash('sha256')
              .update(turn.sessionKey)
              .digest('hex');
            return resolve(
              runnerHome,
              'run',
              'skills',
              turn.orgId,
              turn.agent.id,
              `session-${sessionHash}`,
            );
          })()
        : undefined;
      const result =
        call.kind === 'list'
          ? { tools: await gateway.listTools(ctx) }
          : call.kind === 'permission'
            ? await dispatchMcpPermission(
                gateway,
                ctx,
                call,
                sessionSkillsRoot,
                isActive,
              )
            : await gateway.call(ctx, {
                name: call.name ?? '',
                input: call.input,
              });
      return { type: 'mcp.result', id: call.id, ok: true, result };
    } catch (error) {
      const code =
        error instanceof GatewayError
          ? error.code === 'Forbidden'
            ? 'forbidden'
            : error.code === 'ValidationError'
              ? 'invalid'
              : 'internal'
          : 'internal';
      return {
        type: 'mcp.result',
        id: call.id,
        ok: false,
        error: {
          code,
          message: error instanceof Error ? error.message : 'MCP call failed',
        },
      };
    }
  },
});
const engineEvents = createEngineEvents(
  eventBus,
  (event) => realtime.publishDelta(event),
  (event) => realtime.publishStep(event),
  async (_orgId, runId) => {
    const [row] = await db
      .select({ agentId: schema.agentRuns.agentId })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    return row?.agentId;
  },
  resolveRunOwner,
);
const decisionLayer = inferenceLayerFromEnv(process.env);
const engine = createEngine({
  db,
  queue,
  gateway,
  embedder,
  inference: decisionLayer,
  cleanupDevWorktree: async (orgId, teamId, rootTaskId) => {
    const result = await hub.gitWorktreeRemove(orgId, { teamId, rootTaskId });
    if (!result.ok)
      throw new Error(result.error?.message ?? 'Git worktree cleanup failed');
  },
  brainFor: (agent) => createRunnerBrain(hub, agent.machineId),
  events: engineEvents,
});
realtime = createBrowserRealtime({
  db,
  auth,
  engine,
  eventBus,
  screen: screenRelay,
});
const vapid = parseVapidConfig(env);
if (!vapid.enabled && vapid.reason !== 'missing')
  console.warn(
    `Push notifications disabled: VAPID configuration is ${vapid.reason} (generate keys with bun run push:vapid).`,
  );
const pushSend: PushRouteDeps['send'] = async (target, payload, options) =>
  vapid.enabled
    ? sendPush(target, payload, { keys: vapid.keys, ...options })
    : { result: 'error' };
// A assinatura segura uma conexão (LISTEN): sem soltá-la no desligamento, `pool.end()` nunca termina.
let pushSubscription: Promise<(() => unknown) | undefined> | undefined;
if (vapid.enabled) {
  const dispatcher = createPushDispatcher({ db, send: pushSend });
  pushSubscription = eventBus
    .subscribe((reference) => dispatcher.handle(reference))
    .catch((error) => {
      console.error('push dispatcher subscribe failed', error);
      return undefined;
    });
}
const whatsappConfig = whatsappDepsFromEnv(env);
if (whatsappConfig.warning) console.warn(whatsappConfig.warning);
// GUI-54 (R5, R8): fila de envio e respostas de agente a cada 3 s.
const whatsappWorker = whatsappConfig.deps
  ? startWhatsappWorker({
      db,
      provider: whatsappConfig.deps.provider,
      ...(whatsappConfig.deps.limits
        ? { limits: whatsappConfig.deps.limits }
        : {}),
      ...(whatsappConfig.deps.media
        ? { media: whatsappConfig.deps.media }
        : {}),
      transcriber: whatsappConfig.deps.transcriber ?? null,
      queue,
      events: engineEvents,
      cancelTask: (input) => engine.cancelTask(input),
      publish: (event) => eventBus.publish(event),
    })
  : undefined;
if (whatsappConfig.deps && whatsappWorker)
  whatsappConfig.deps.kick = whatsappWorker.kick;
const app = createApp({
  db,
  auth,
  engine: { ...engine, gateway },
  embedder,
  models: { decisionFromEnv: decisionLayer.primaryId, providerHub: hub },
  eventBus,
  fileOperation: hub.fileOperation,
  cliCheck: hub.cliCheck,
  screen: {
    service: screenService,
    relay: screenRelay,
    hub,
    gateway,
    cancelRun: (runId) => engine.cancelRun(runId),
    publish: (event) => eventBus.publish(event),
    rememberProfileDeletion: async (orgId, machineId, agentId) => {
      await db
        .insert(schema.profileDeletions)
        .values({ id: newId(), orgId, machineId, agentId });
    },
  },
  push: {
    config: vapid,
    extraHosts: (env.PUSH_EXTRA_HOSTS ?? '')
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean),
    send: pushSend,
  },
  setup: {
    ...(env.SETUP_CODE ? { setupCode: env.SETUP_CODE } : {}),
    ...(env.RUNNER_TOKEN ? { runnerToken: env.RUNNER_TOKEN } : {}),
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
  },
  ...(whatsappConfig.deps ? { whatsapp: whatsappConfig.deps } : {}),
  trustedOrigins,
});
if (env.NODE_ENV === 'production' && !process.env.TRUSTED_PROXY?.trim())
  console.warn(
    'TRUSTED_PROXY is not set: webhook IP rate limiting uses the direct peer address. Behind a reverse proxy, all senders share the proxy IP; set TRUSTED_PROXY to its address(es).',
  );
const composed = createServer({
  app,
  hub,
  realtime,
  production: env.NODE_ENV === 'production',
});

const runtime = await startServerRuntime({
  concurrency: env.WORKER_CONCURRENCY,
  migrations: async () => {
    await runMigrations({ pgPool: pool });
    const firstTick = new Date(
      Math.floor(Date.now() / 60_000) * 60_000 + 1_000,
    );
    await db.transaction((tx) =>
      queue.enqueue(tx, {
        name: 'maintenance.tick',
        payload: {},
        jobKey: `maintenance:${firstTick.toISOString()}`,
        priority: 2,
        runAt: firstTick,
      }),
    );
    // LISTEN pronto antes de servir: nenhum NOTIFY se perde na subida.
    await (realtime.ready as Promise<unknown>);
  },
  startWorker: (concurrency) =>
    run({
      pgPool: pool,
      taskList: graphileTaskList(engine),
      concurrency,
      // O desligamento é nosso (runtime.shutdown): o Graphile não pode matar o processo.
      noHandleSignals: true,
    }),
  recoverStaleRuns: engine.recoverStaleRuns,
  expirePending: async () => {
    await gateway.expirePending();
    await gateway.expireHelps();
    await screenService.purgeEvidence();
  },
  sweepScreens: async () => {
    await screenService.sweep();
    await gateway.expireHelps();
  },
  serve: () => Bun.serve({ port: env.PORT, ...composed }),
  closeBrowser: async () => {
    try {
      await (await pushSubscription)?.();
    } catch {
      /* A conexão pode já ter caído; o desligamento segue. */
    }
    await realtime.closeAll();
  },
  closeDatabase: () => pool.end(),
});
console.log(`Agents Yard server listening on :${runtime.server.port}`);
process.once('SIGTERM', () => {
  void whatsappWorker?.stop();
  void runtime.shutdown();
});
process.once('SIGINT', () => {
  void whatsappWorker?.stop();
  void runtime.shutdown();
});
