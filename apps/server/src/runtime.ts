type Worker = {
  stop(reason?: string): Promise<void>;
  kill(reason?: string): Promise<void>;
};

export async function startServerRuntime({
  concurrency,
  migrations,
  startWorker,
  recoverStaleRuns,
  serve,
  closeBrowser,
  closeDatabase = async () => {},
  setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval,
}: {
  concurrency: number;
  migrations: () => Promise<void>;
  startWorker: (concurrency: number) => Promise<Worker>;
  recoverStaleRuns: (staleAfterMs: number) => Promise<unknown>;
  serve: () => {
    stop(closeActiveConnections?: boolean): unknown;
    port?: number | undefined;
  };
  closeBrowser: () => Promise<void>;
  closeDatabase?: () => Promise<void>;
  setInterval?: (
    callback: () => void,
    milliseconds: number,
  ) => ReturnType<typeof globalThis.setInterval>;
  clearInterval?: (timer: ReturnType<typeof globalThis.setInterval>) => void;
}) {
  await migrations();
  const worker = await startWorker(concurrency);
  let recovery: Promise<unknown> | undefined;
  const recoveryTimer = setInterval(() => {
    // Sem sobreposição: se a anterior ainda roda, pula este tick.
    if (recovery) return;
    recovery = recoverStaleRuns(5 * 60_000)
      .catch((error) => console.error('Stale run recovery failed', error))
      .finally(() => {
        recovery = undefined;
      });
  }, 60_000);
  const server = serve();
  let shutdown: Promise<void> | undefined;
  return {
    server,
    worker,
    shutdown() {
      shutdown ??= (async () => {
        clearInterval(recoveryTimer);
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<false>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(false), 30_000);
          timeoutHandle.unref();
        });
        const stopped = worker.stop('SIGTERM').then(() => true);
        let graceful = false;
        try {
          graceful = await Promise.race([stopped, timeout]);
        } catch {
          /* Cleanup continues even if Graphile rejects its stop request. */
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }
        try {
          if (!graceful) {
            void stopped.catch(() => {});
            await worker.kill('shutdown timeout');
          }
        } finally {
          await recovery;
          await closeBrowser();
          server.stop(true);
          await closeDatabase();
        }
      })();
      return shutdown;
    },
  };
}
