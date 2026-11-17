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
