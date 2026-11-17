import { expect, it } from 'bun:test';
import { startServerRuntime } from './runtime';

it('R7: migrates before serving, runs configured worker, recovers and shuts down gracefully', async () => {
  const steps: string[] = [];
  let interval: (() => void) | undefined;
  const runtime = await startServerRuntime({
    concurrency: 3,
    migrations: async () => {
      steps.push('migrations');
    },
    startWorker: async (concurrency) => {
      steps.push(`worker:${concurrency}`);
      return {
        stop: async () => {
          steps.push('worker.stop');
        },
        kill: async () => {
          steps.push('worker.kill');
        },
      };
    },
    recoverStaleRuns: async (age) => {
      steps.push(`recover:${age}`);
    },
    setInterval: (fn) => {
      interval = fn;
      return 1 as unknown as ReturnType<typeof globalThis.setInterval>;
    },
    clearInterval: () => {
      steps.push('clear');
    },
    serve: () => {
      steps.push('serve');
      return {
        stop: () => {
          steps.push('server.stop');
        },
      };
    },
    closeBrowser: async () => {
      steps.push('browser.close');
    },
  });
  interval?.();
  await runtime.shutdown();
  expect(steps).toEqual([
    'migrations',
    'worker:3',
    'serve',
    'recover:300000',
    'clear',
    'worker.stop',
    'browser.close',
    'server.stop',
  ]);
});

it('R7: recuperação de execuções travadas não se sobrepõe e o shutdown espera a que está em andamento', async () => {
  let tick: (() => void) | undefined;
  let calls = 0;
  let finish: () => void = () => {};
  const order: string[] = [];
  const runtime = await startServerRuntime({
    concurrency: 1,
    migrations: async () => {},
    startWorker: async () => ({ stop: async () => {}, kill: async () => {} }),
    recoverStaleRuns: () => {
      calls += 1;
      return new Promise<void>((resolve) => {
        finish = () => {
          order.push('recovery.done');
          resolve();
        };
      });
    },
    setInterval: (fn) => {
      tick = fn;
      return 1 as unknown as ReturnType<typeof globalThis.setInterval>;
    },
    clearInterval: () => {},
    serve: () => ({ stop: () => {} }),
    closeBrowser: async () => {},
    closeDatabase: async () => {
      order.push('db.end');
    },
  });
  tick?.();
  tick?.();
  expect(calls).toBe(1);
  const shutdown = runtime.shutdown();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(order).toEqual([]);
  finish();
  await shutdown;
  expect(order).toEqual(['recovery.done', 'db.end']);
});

it('A11: expira pendências a cada minuto sem sobreposição e aguarda no shutdown', async () => {
  let tick: (() => void) | undefined;
  let calls = 0;
  let finish: () => void = () => {};
  const runtime = await startServerRuntime({
    concurrency: 1,
    migrations: async () => {},
    startWorker: async () => ({ stop: async () => {}, kill: async () => {} }),
    recoverStaleRuns: async () => {},
    expirePending: () => {
      calls++;
      return new Promise<void>((resolve) => (finish = resolve));
    },
    setInterval: (fn) => {
      tick = fn;
      return 2 as unknown as ReturnType<typeof globalThis.setInterval>;
    },
    clearInterval: () => {},
    serve: () => ({ stop: () => {} }),
    closeBrowser: async () => {},
  });
  tick?.();
  tick?.();
  expect(calls).toBe(1);
  const shutdown = runtime.shutdown();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(calls).toBe(1);
  finish();
  await shutdown;
});
