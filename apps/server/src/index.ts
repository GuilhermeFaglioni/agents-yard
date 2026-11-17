import { db, pool } from '@agents-yard/db';
import {
  createEngine,
  createGraphileQueue,
  graphileTaskList,
} from '@agents-yard/engine';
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
const hub = createMachineHub({ db });
const eventBus = createPgEventBus(pool as never);
let realtime!: ReturnType<typeof createBrowserRealtime>;
const engine = createEngine({
  db,
  queue: createGraphileQueue(),
  brainFor: (agent) => createRunnerBrain(hub, agent.machineId),
  events: createEngineEvents(eventBus, (event) => realtime.publishDelta(event)),
});
realtime = createBrowserRealtime({ db, auth, engine, eventBus });
const app = createApp({ db, auth, engine, trustedOrigins });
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
  serve: () => Bun.serve({ port: env.PORT, ...composed }),
  closeBrowser: () => realtime.closeAll(),
  closeDatabase: () => pool.end(),
});
console.log(`Agents Yard server listening on :${runtime.server.port}`);
process.once('SIGTERM', () => void runtime.shutdown());
process.once('SIGINT', () => void runtime.shutdown());
