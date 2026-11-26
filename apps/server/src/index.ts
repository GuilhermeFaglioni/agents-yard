import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { db, pool, schema } from '@agents-yard/db';
import {
  createEngine,
  createGraphileQueue,
  createToolGateway,
  GatewayError,
  graphileTaskList,
} from '@agents-yard/engine';
import { eq } from 'drizzle-orm';
import { run, runMigrations } from 'graphile-worker';
import { createApp } from './app';
import { createAuth } from './auth';
import { env } from './env';
import { createMachineHub } from './machines/hub';
import { createRunnerBrain } from './machines/runner-brain';
import { createBrowserRealtime } from './realtime/browser';
import { createEngineEvents, createPgEventBus } from './realtime/events';
import { startServerRuntime } from './runtime';
import { createServer } from './server';

const trustedOrigins = [env.BETTER_AUTH_URL, 'http://localhost:5173'];
const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins,
});
const eventBus = createPgEventBus(pool as never);
let realtime!: ReturnType<typeof createBrowserRealtime>;
let hub!: ReturnType<typeof createMachineHub>;
const queue = createGraphileQueue();
const gateway = createToolGateway({
  db,
  queue,
  cleanupDevWorktree: async (orgId, teamId, rootTaskId) => {
    const result = await hub.gitWorktreeRemove(orgId, { teamId, rootTaskId });
    if (!result.ok)
      throw new Error(result.error?.message ?? 'Git worktree cleanup failed');
  },
  events: {
    publish: async (event) => {
      if (event.type === 'run.step') return realtime.publishStep(event);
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
      if (event.type === 'task.updated' || event.type === 'task.event' || event.type === 'task.overdue')
        return eventBus.publish(event);
      if (event.type === 'routine.run') return eventBus.publish(event);
      if (event.type === 'channel.unread' || event.type === 'notification')
        return eventBus.publish(event);
      if (event.type === 'channel.created' || event.type === 'message.created')
        return eventBus.publish(event);
      if (event.type === 'mcp_oauth.updated') return eventBus.publish(event);
      if (event.type === 'agent.rule.updated') return eventBus.publish(event);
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
hub = createMachineHub({
  db,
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
  mcpCall: async (call, turn) => {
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
            ? await gateway.permission(ctx, {
                tool: call.name ?? '',
                input: call.input,
                workdir: call.workdir,
                home: call.home,
                ...(sessionSkillsRoot ? { sessionSkillsRoot } : {}),
              })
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
const engine = createEngine({
  db,
  queue,
  gateway,
  cleanupDevWorktree: async (orgId, teamId, rootTaskId) => {
    const result = await hub.gitWorktreeRemove(orgId, { teamId, rootTaskId });
    if (!result.ok)
      throw new Error(result.error?.message ?? 'Git worktree cleanup failed');
  },
  brainFor: (agent) => createRunnerBrain(hub, agent.machineId),
  events: createEngineEvents(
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
  ),
});
realtime = createBrowserRealtime({ db, auth, engine, eventBus });
const app = createApp({
  db,
  auth,
  engine: { ...engine, gateway },
  eventBus,
  fileOperation: hub.fileOperation,
  cliCheck: hub.cliCheck,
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
    const firstTick = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 1_000);
    await db.transaction((tx) => queue.enqueue(tx, {
      name: 'maintenance.tick', payload: {}, jobKey: `maintenance:${firstTick.toISOString()}`, priority: 2, runAt: firstTick,
    }));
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
  expirePending: gateway.expirePending,
  serve: () => Bun.serve({ port: env.PORT, ...composed }),
  closeBrowser: () => realtime.closeAll(),
  closeDatabase: () => pool.end(),
});
console.log(`Agents Yard server listening on :${runtime.server.port}`);
process.once('SIGTERM', () => void runtime.shutdown());
process.once('SIGINT', () => void runtime.shutdown());
